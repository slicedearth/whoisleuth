import express from 'express';
import { STATUS_CODES } from 'node:http';
import type { Request, Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CANONICAL_TRAILING_SLASH_REDIRECTS,
  PERMANENT_ROUTE_REDIRECTS,
  PRERENDERED_HTML_FILE_OVERRIDES,
} from './lib/prerendered-routes.mts';
import { capabilityReport } from './lib/capabilities.mts';
import { portableOperationDirectory, portableOperationStatePresent } from './lib/server/portable-operation-state.mts';
import { registerNetworkApiRoutes, type NetworkRouteServices } from './lib/server/standalone-network-routes.mts';
import { registerPortableOperationRoutes } from './lib/server/standalone-portable-routes.mts';
import {
  isHttps, rateLimit, requestOriginContext, requireAuth, requireFeature, requireNetworkRequestAdmission,
  sendUnexpectedApiError, usesSecureCookies, type Next, type RequestLike, type ResponseLike,
} from './lib/server/standalone-request-boundary.mts';
import { scheduledMonitorRuntimeConfiguration } from './lib/scheduled-monitor-configuration.mts';
import {
  COOKIE_NAME,
  checkPassword,
  createSessionToken,
  isValidSessionToken,
  isTrustedOrigin,
  parseCookies,
  buildSessionCookie,
  buildClearCookie,
  isTrustedLoginOrigin,
  reportSessionSecretConfigurationWarning,
} from './lib/auth.mts';
import { checkContactRouteRateLimit, checkLoginRateLimit, checkPrerenderedHtmlRateLimit } from './lib/rate-limit.mts';
import { defaultOperationBudget } from './lib/operation-budget.mts';
import { MAX_API_JSON_BODY_BYTES, apiErrorResponseFor, httpResponseInterruptedError } from './lib/http.mts';
import { HTTP_BASELINE_CONTENT_SECURITY_POLICY, REGION_SEARCH_WORKER_POLICY } from './lib/security-headers.mts';
import {
  MAX_CONTACT_ROUTE_BODY_BYTES,
  contactRoutePublicConfig,
  parseContactRouteBody,
  verifyContactRoute,
} from './lib/contact-route.mts';

type StaticResponseLike = ResponseLike & {
  sendFile: (path: string, options: { root: string }, callback: (error?: unknown) => void) => unknown;
};

type ErrorNext = (error?: unknown) => void;

// Fixed build files are sent relative to the admitted build root. The hidden-file
// rule then applies only below that root, so a build inside a dot-directory is
// served, while hidden files and traversal inside the build stay refused.
const FIXED_BUILD_FILE = /^[a-z0-9][a-z0-9-]*\.html$/u;

function fixedBuildFile(filename: string): string {
  if (!FIXED_BUILD_FILE.test(filename)) throw new TypeError('A fixed build file must be a plain HTML filename.');
  return filename;
}

function sendPrerenderedHtmlFile(
  root: string,
  filename: string,
  res: StaticResponseLike,
  next: Next,
) {
  return res.sendFile(fixedBuildFile(filename), { root }, (error) => {
    if (error) next();
  });
}

function recordValue(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const PORT = process.env.PORT || 3000;
const prerenderedHtmlRateLimit = rateLimit(checkPrerenderedHtmlRateLimit);

app.disable('x-powered-by');

app.use((req: RequestLike, res: ResponseLike, next: Next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', HTTP_BASELINE_CONTENT_SECURITY_POLICY);
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
});

app.use('/api', (_req: RequestLike, res: ResponseLike, next: Next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Serve the prerendered Svelte workspace. `npm start` builds it first;
// `extensions` lets routes such as /lookup resolve lookup.html without a
// catch-all SPA rewrite, so unknown paths still return a real 404.
function registerPrerenderedPages(target: ReturnType<typeof express>, buildRoot: string) {
  target.use('/_app/immutable', express.static(path.join(buildRoot, '_app', 'immutable'), {
    setHeaders(response, filename) {
      if (/^region-search\.worker-[\w-]+\.js$/u.test(path.basename(filename))
        && path.dirname(filename) === path.join(buildRoot, '_app', 'immutable', 'workers')) {
        response.setHeader('Content-Security-Policy', REGION_SEARCH_WORKER_POLICY);
      }
    },
    immutable: true,
    maxAge: '1y',
  }));
  for (const [sourcePath, canonicalPath] of [...PERMANENT_ROUTE_REDIRECTS, ...CANONICAL_TRAILING_SLASH_REDIRECTS]) {
    target.get(sourcePath, (req: RequestLike, res: ResponseLike, next: Next) => {
      if (req.path !== sourcePath) {
        next();
        return;
      }
      res.redirect(308, canonicalPath);
    });
  }
  // A prerendered route can also be the parent directory for other pages.
  // Serve its exact HTML file before express.static sees the directory and
  // redirects to a non-existent index file.
  for (const [routePath, htmlFile] of PRERENDERED_HTML_FILE_OVERRIDES) {
    target.get(routePath, prerenderedHtmlRateLimit, (_req: RequestLike, res: StaticResponseLike, next: Next) => {
      sendPrerenderedHtmlFile(buildRoot, htmlFile, res, next);
    });
  }
  target.use(express.static(buildRoot, { extensions: ['html'] }));
}

const svelteBuildDir = path.join(__dirname, 'frontend', 'build');
registerPrerenderedPages(app, svelteBuildDir);

const loginRateLimit = rateLimit(checkLoginRateLimit);
const contactRouteRateLimit = rateLimit(checkContactRouteRateLimit);
const parseApiJson = express.json({ limit: MAX_API_JSON_BODY_BYTES });
const parseContactRouteJson = express.json({ limit: MAX_CONTACT_ROUTE_BODY_BYTES });

app.post('/api/login', (req: RequestLike, res: ResponseLike, next: Next) => {
  if (!isTrustedLoginOrigin(req.headers, requestOriginContext(req))) return res.status(403).json({ error: 'Cross-site request blocked' });
  next();
}, loginRateLimit, parseApiJson, (req: RequestLike, res: ResponseLike) => {
  const password = recordValue(req.body, 'password') || '';
  if (!checkPassword(password)) {
    return res.status(401).json({ error: 'Incorrect password' });
  }
  res.setHeader('Set-Cookie', buildSessionCookie(createSessionToken(), { secure: usesSecureCookies(req) }));
  res.json({ ok: true });
});

app.get('/api/contact-route', (_req: RequestLike, res: ResponseLike) => {
  res.json(contactRoutePublicConfig());
});

app.post('/api/contact-route', contactRouteRateLimit, (req: RequestLike, res: ResponseLike, next: Next) => {
  if (!isTrustedOrigin(req.headers, requestOriginContext(req))) {
    return res.status(403).json({ error: 'Cross-site request blocked' });
  }
  next();
}, parseContactRouteJson, async (req: RequestLike, res: ResponseLike) => {
  const parsed = parseContactRouteBody(req.body);
  if (!parsed) return res.status(400).json({ error: 'Invalid request body' });
  const result = await verifyContactRoute(parsed.category, parsed.token);
  if (result.status === 'ok') {
    return res.status(200).json({ category: result.category, route: result.route });
  }
  if (result.status === 'unavailable') {
    return res.status(503).json({ error: 'Contact route is not configured' });
  }
  return res.status(result.status === 'invalid_request' ? 400 : 403).json({
    error: result.status === 'invalid_request'
      ? 'Invalid request body'
      : 'Contact verification failed',
  });
});

app.post('/api/logout', requireAuth, (req: RequestLike, res: ResponseLike) => {
  if (!isTrustedOrigin(req.headers, requestOriginContext(req))) {
    return res.status(403).json({ error: 'Cross-site request blocked' });
  }
  res.setHeader('Set-Cookie', buildClearCookie({ secure: isHttps(req) }));
  res.json({ ok: true });
});

app.get('/api/session', (req: RequestLike, res: ResponseLike) => {
  const cookies = parseCookies(req.headers.cookie);
  res.json({ authenticated: isValidSessionToken(cookies[COOKIE_NAME]) });
});

const operationDirectory = portableOperationDirectory();
app.get('/api/capabilities', requireAuth, async (_req: RequestLike, res: ResponseLike) => {
  res.json(capabilityReport('express', process.env, defaultOperationBudget, {
    portableMonitoringStoreReady: scheduledMonitorRuntimeConfiguration().status === 'ready'
      && operationDirectory !== null && await portableOperationStatePresent(operationDirectory),
  }));
});

registerNetworkApiRoutes(app);
registerPortableOperationRoutes(app);

// Keep API failures inside the same bounded JSON contract as ordinary route
// responses. Body-parser errors otherwise reach Express's HTML error page and
// may expose stack traces and filesystem paths outside production mode.
function apiErrorHandler(error: unknown, _req: RequestLike, res: ResponseLike, next: ErrorNext) {
  if (res.headersSent) return next(httpResponseInterruptedError());
  const response = apiErrorResponseFor(error);
  return res.status(response.statusCode).json(response.body);
}

app.use('/api', apiErrorHandler);
app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Endpoint not found', errorCode: 'NOT_FOUND' });
});

function registerNotFoundPage(target: ReturnType<typeof express>, root: string, filename = '404.html') {
  const file = fixedBuildFile(filename);
  target.use(prerenderedHtmlRateLimit, (req: Request, res: Response) => {
    res.status(404).setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.type('text/plain').send('Not found\n');
    return sendPrerenderedHtmlFile(root, file, res, () => {
      if (!res.headersSent && !res.destroyed) res.status(404).type('text/plain').send('Not found\n');
    });
  });
}

registerNotFoundPage(app, svelteBuildDir);

// Static-file and non-API errors must not fall through to the environment-
// dependent development renderer, which includes internal stack traces.
function pageErrorHandler(error: unknown, _req: Request, res: Response, next: ErrorNext) {
  if (res.headersSent) return next(httpResponseInterruptedError());
  const candidate = recordValue(error, 'statusCode') ?? recordValue(error, 'status');
  const status = typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
  if (status === 416) {
    const range = recordValue(recordValue(error, 'headers'), 'Content-Range');
    if (typeof range === 'string' && /^bytes \*\/[0-9]{1,20}$/u.test(range)) res.setHeader('Content-Range', range);
  }
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).type('text/plain').send(`${STATUS_CODES[status] ?? 'Request failed'}\n`);
}

app.use(pageErrorHandler);

function startServer() {
  reportSessionSecretConfigurationWarning();
  return app.listen(PORT, (error: Error | undefined) => {
    if (error) throw error;
    console.log(`WHOIS/RDAP tool listening on http://localhost:${PORT}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startServer();
}

export { app, isHttps, usesSecureCookies, requestOriginContext, requireAuth, requireNetworkRequestAdmission, rateLimit, requireFeature, apiErrorHandler, pageErrorHandler, registerNetworkApiRoutes, registerPortableOperationRoutes, sendPrerenderedHtmlFile, sendUnexpectedApiError, registerNotFoundPage, registerPrerenderedPages, startServer };
export type { NetworkRouteServices };
