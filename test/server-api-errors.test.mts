import { request as httpRequest, type Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { stat } from 'node:fs/promises';
import { format } from 'node:util';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { recordValue, requiredValue, stringValue } from './value-assertions.mts';
import { deferred } from './deferred.mts';
import type { NetworkRouteServices } from '../server.mts';
import { CtCollectionError } from '../lib/ct-search.mts';

process.env.SITE_PASSWORD = process.env.SITE_PASSWORD || 'test-only-secret';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-only-session-signing-secret';
// Route fixtures below exercise the enabled opt-in paths; their default-off state is asserted separately.
process.env.WHOISLEUTH_RESOLVER_COMPARISON_ENABLED = '1';
process.env.WHOISLEUTH_WEB_ARCHIVE_HISTORY_ENABLED = '1';

const { app, apiErrorHandler, pageErrorHandler, registerNetworkApiRoutes } = await import('../server.mts');
const { buildSessionCookie, createSessionToken } = await import('../lib/auth.mts');
const { defaultOperationBudget, operationClassFor } = await import('../lib/operation-budget.mts');
const { createAvailabilityHandler } = await import('../netlify/functions/availability.mts');
const { createDomainPostureHandler } = await import('../netlify/functions/domain-posture.mts');
const { createRdapHandler } = await import('../netlify/functions/rdap.mts');
const { createWhoisHandler } = await import('../netlify/functions/whois.mts');

let server: Server | null = null;
let origin = '';
let fixtureServer: Server | null = null;
let fixtureOrigin = '';
const serviceCalls: Array<readonly [string, unknown, unknown?, unknown?]> = [];

function serviceFailure(value: unknown): void {
  if (value === 'throw.test') throw new Error('/private/path fixture upstream failure');
}

const fixtureServices = {
  runUnifiedLookup: async (classified: { value: string }, options: unknown) => {
    serviceFailure(classified.value);
    serviceCalls.push(['lookup', classified.value, options]);
    return { fixture: 'lookup-result' };
  },
  createLookupHttpResponse: (query: string, classified: { value: string }, result: unknown) => ({
    fixtureRoute: 'lookup', query, normalized: classified.value, result,
  }),
  fetchRdapRecord: async (_type: string, value: string) => {
    serviceFailure(value);
    serviceCalls.push(['rdap', value]);
    return value === 'missing.test' || value === 'example.gt' ? null : { fixtureRdap: true };
  },
  searchRdapNameserver: async (nameserver: unknown, scope: unknown) => {
    serviceFailure(nameserver);
    serviceCalls.push(['rdap-nameserver-search', nameserver, scope]);
    return { fixtureSearch: true, nameserver, scope };
  },
  buildWhoisChain: async (query: string) => {
    serviceFailure(query);
    serviceCalls.push(['whois', query]);
    return [];
  },
  parseWhoisChain: (_chain: unknown, domain?: string) => ({ fixtureParsed: true, domain }),
  checkDomainAvailability: async (domain: string, options: unknown) => {
    serviceFailure(domain);
    serviceCalls.push(['availability', domain, options]);
    return { fixtureAvailability: true };
  },
  searchCertificateTransparency: async (query: unknown) => {
    serviceFailure(query);
    if (query === 'timeout.test') throw new CtCollectionError('CT_TIMEOUT');
    if (query === 'broad.test') throw new CtCollectionError('CT_QUERY_TOO_BROAD');
    serviceCalls.push(['ct-search', query]);
    return { fixtureCt: true };
  },
  checkDomainPosture: async (domain: string, options: unknown) => {
    serviceFailure(domain);
    serviceCalls.push(['domain-posture', domain, options]);
    return { fixturePosture: true };
  },
  collectResolverComparison: async (hostname: string, resolvers: unknown, options: unknown) => {
    serviceFailure(hostname);
    serviceCalls.push(['resolver-compare', hostname, resolvers, options]);
    return { hostname, fixtureComparison: true };
  },
  collectWebArchiveHistory: async (domain: string, options: unknown) => {
    serviceFailure(domain);
    serviceCalls.push(['web-archive-history', domain, options]);
    return { domain, fixtureArchive: true };
  },
} as unknown as NetworkRouteServices;

before(async () => {
  server = await new Promise<Server>((resolve, reject) => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  origin = `http://127.0.0.1:${address.port}`;

  const fixtureApp = express();
  registerNetworkApiRoutes(fixtureApp, fixtureServices);
  fixtureApp.use('/static-fixture', express.static(fileURLToPath(new URL('./fixtures', import.meta.url))));
  fixtureApp.get('/page-error', (_req, _res, next) => next(new Error('/private/path unexpected fixture detail')));
  fixtureApp.use('/api', apiErrorHandler);
  fixtureApp.use(pageErrorHandler);
  fixtureServer = await new Promise<Server>((resolve, reject) => {
    const listener = fixtureApp.listen(0, '127.0.0.1', () => resolve(listener));
    listener.once('error', reject);
  });
  const fixtureAddress = fixtureServer.address();
  assert.ok(fixtureAddress && typeof fixtureAddress !== 'string');
  fixtureOrigin = `http://127.0.0.1:${fixtureAddress.port}`;
});

after(async () => {
  await Promise.all([server, fixtureServer].filter((entry): entry is Server => entry !== null).map((entry) => (
    new Promise<void>((resolve, reject) => {
      entry.close((error) => error ? reject(error) : resolve());
    })
  )));
});

async function postLogin(body: string, requestOrigin = origin): Promise<Response> {
  return fetch(`${origin}/api/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: requestOrigin,
    },
    body,
  });
}

test('non-API errors remain bounded without production mode and preserve range semantics', async () => {
  const fileSize = (await stat(new URL('./fixtures/cli-lookup-v2.json', import.meta.url))).size;
  const valid = await fetch(`${fixtureOrigin}/static-fixture/cli-lookup-v2.json`, { headers: { Range: 'bytes=0-3' } });
  assert.equal(valid.status, 206);
  assert.equal((await valid.arrayBuffer()).byteLength, 4);
  for (const method of ['GET', 'HEAD']) {
    const rejected = await fetch(`${fixtureOrigin}/static-fixture/cli-lookup-v2.json`, { method, headers: { Range: `bytes=${fileSize + 1}-` } });
    assert.equal(rejected.status, 416);
    assert.equal(rejected.headers.get('content-range'), `bytes */${fileSize}`);
    assert.equal(rejected.headers.get('cache-control'), 'no-store');
    assert.match(rejected.headers.get('content-type')!, /^text\/plain/u);
    assert.equal(await rejected.text(), method === 'HEAD' ? '' : 'Range Not Satisfiable\n');
  }
  const unexpected = await fetch(`${fixtureOrigin}/page-error`);
  assert.equal(unexpected.status, 500);
  assert.equal(await unexpected.text(), 'Internal Server Error\n');
});

for (const environment of ['development', 'production']) {
  for (const [surface, handler] of [['API', apiErrorHandler], ['page', pageErrorHandler]] as const) {
    test(`post-header ${surface} errors terminate incomplete responses with safe ${environment} diagnostics`, { timeout: 5_000 }, async (t) => {
      const privateError = Object.assign(new Error('private-message-sentinel', {
        cause: new Error('private-cause-sentinel'),
      }), {
        stack: 'Error: private-message-sentinel\n    at private-stack-sentinel',
        detail: 'private-property-sentinel',
        upstream: { authorization: 'private-nested-sentinel' },
      });
      const failAfterHeaders = deferred<void>();
      const logged = deferred<void>();
      const diagnostics: unknown[][] = [];
      t.mock.method(console, 'error', (...values: unknown[]) => {
        diagnostics.push(values);
        logged.resolve();
      });

      const fixture = express();
      // Exercise the framework's real default logger, which suppresses test-mode errors.
      fixture.set('env', environment);
      fixture.get('/interrupted', async (_request, response, next) => {
        response.status(200).setHeader('Content-Type', 'text/plain');
        response.setHeader('Content-Length', '32');
        response.write('public prefix');
        await failAfterHeaders.promise;
        next(privateError);
      });
      // Each boundary must be safe without relying on another error handler.
      fixture.use(handler);
      const listener = await new Promise<Server>((resolve, reject) => {
        const listener = fixture.listen(0, '127.0.0.1', () => resolve(listener));
        listener.once('error', reject);
      });
      t.after(async () => {
        failAfterHeaders.resolve();
        listener.closeAllConnections();
        await new Promise<void>((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
      });
      const address = listener.address();
      assert.ok(address && typeof address !== 'string');
      const outcome = new Promise<{
        status: number | undefined; body: string; complete: boolean; aborted: boolean; ended: boolean;
      }>((resolve, reject) => {
        const request = httpRequest(`http://127.0.0.1:${address.port}/interrupted`, response => {
          let body = '';
          let ended = false;
          response.on('data', (chunk: Buffer) => {
            body += chunk.toString('utf8');
            // Release the failure only after the client has received the partial response.
            failAfterHeaders.resolve();
          });
          response.once('end', () => { ended = true; });
          response.on('error', () => {});
          response.once('close', () => resolve({
            status: response.statusCode, body, complete: response.complete, aborted: response.aborted, ended,
          }));
        });
        t.after(() => request.destroy());
        request.once('error', reject);
        request.end();
      });

      const [response] = await Promise.all([outcome, logged.promise]);
      assert.deepEqual(response, { status: 200, body: 'public prefix', complete: false, aborted: true, ended: false });
      assert.equal(diagnostics.length, 1, 'the interruption must still produce a diagnostic');
      const diagnostic = format(...diagnostics[0]!);
      assert.doesNotMatch(diagnostic, /private-(?:message|cause|stack|property|nested)-sentinel/u);
      assert.match(diagnostic, /HTTP response interrupted after headers were sent\./u);
      const error = diagnostics[0]![0];
      assert.ok(error instanceof Error);
      assert.notEqual(error, privateError);
      assert.equal(error.stack, 'Error: HTTP response interrupted after headers were sent.');
      assert.equal(error.cause, undefined);
      assert.deepEqual(Object.keys(error), []);
    });
  }
}

test('expected certificate-search failures retain actionable bounded HTTP responses', async () => {
  const cookie = buildSessionCookie(createSessionToken(), { secure: false }).split(';')[0]!;
  for (const [query, status, code] of [['timeout.test', 504, 'CT_TIMEOUT'], ['broad.test', 422, 'CT_QUERY_TOO_BROAD']] as const) {
    const response = await fetch(`${fixtureOrigin}/api/ct-search?q=${query}`, { headers: { cookie, 'sec-fetch-site': 'same-origin' } });
    assert.equal(response.status, status);
    const result = await response.json();
    assert.equal(result.errorCode, code);
    assert.match(result.error, /narrower keyword/u);
    assert.doesNotMatch(result.error, /\.test|private/u);
  }
});

async function expectSanitizedJson(response: Response, statusCode: number, expectedBody: unknown) {
  assert.equal(response.status, statusCode);
  assert.match(response.headers.get('content-type') || '', /^application\/json\b/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  const text = await response.text();
  assert.deepEqual(JSON.parse(text), expectedBody);
  assert.doesNotMatch(text, /SyntaxError|PayloadTooLargeError|node_modules|whois-rdap-tool|at\s+\S+/i);
}

describe('Express API request-body errors', () => {
  test('compressed JSON preserves login and contact validation, bounds and process survival', async () => {
    const loginBody = JSON.stringify({ password: process.env.SITE_PASSWORD });
    const contactBody = JSON.stringify({ category: 'privacy', token: 'test-token', message: 'not accepted' });
    for (const [encoding, compress] of [
      ['gzip', gzipSync], ['deflate', deflateSync], ['br', brotliCompressSync],
    ] as const) {
      for (const [route, body, expectedStatus] of [
        ['login', loginBody, 200], ['contact-route', contactBody, 400],
      ] as const) {
        const response = await fetch(`${origin}/api/${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Content-Encoding': encoding, Origin: origin },
          body: new Uint8Array(compress(body)),
        });
        assert.equal(response.status, expectedStatus, `${route}: ${encoding}`);
        await response.arrayBuffer();
      }
    }
    // A complete gzip frame plus trailing bytes used to leave an unhandled
    // decoder error after the JSON parser had already returned successfully.
    const trailing = Buffer.concat([gzipSync(loginBody), Buffer.from([0]), Buffer.alloc(100 * 1024, 0x58)]);
    const response = await fetch(`${origin}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', Origin: origin },
      body: trailing,
    });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    const oversized = await fetch(`${origin}/api/contact-route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', Origin: origin },
      body: new Uint8Array(gzipSync(JSON.stringify({ token: 'x'.repeat(9 * 1024) }))),
    });
    assert.equal(oversized.status, 413);
    assert.equal((await oversized.json()).errorCode, 'REQUEST_TOO_LARGE');
    const healthy = await postLogin(loginBody);
    assert.equal(healthy.status, 200);
    await healthy.arrayBuffer();
  });

  test('reject cross-site requests before attempting to parse their bodies', async () => {
    const response = await postLogin('{bad', 'https://outside.example');
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Cross-site request blocked' });
  });

  test('return bounded JSON for malformed JSON without parser details', async () => {
    await expectSanitizedJson(await postLogin('{bad'), 400, {
      error: 'Invalid request body',
      errorCode: 'INVALID_REQUEST_BODY',
    });
  });

  test('return bounded JSON for request bodies over one MiB', async () => {
    const oversizedBody = JSON.stringify({ password: 'x'.repeat(1024 * 1024) });
    await expectSanitizedJson(await postLogin(oversizedBody), 413, {
      error: 'Request bodies are limited to 1 MiB.',
      errorCode: 'REQUEST_TOO_LARGE',
    });
  });
});

describe('Express API response parity', () => {
  test('keeps the public contact route narrow and fail-closed', async () => {
    const configuration = await fetch(`${origin}/api/contact-route`);
    assert.equal(configuration.status, 200);
    const configurationBody = recordValue(await configuration.json());
    assert.deepEqual(Object.keys(configurationBody).sort(), ['available', 'categories', 'siteKey']);
    assert.equal(Object.hasOwn(configurationBody, 'route'), false);

    const extraField = await fetch(`${origin}/api/contact-route`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
      },
      body: JSON.stringify({
        category: 'privacy',
        token: 'test-token',
        message: 'this draft must stay local',
      }),
    });
    assert.equal(extraField.status, 400);
    assert.deepEqual(await extraField.json(), { error: 'Invalid request body' });
  });

  test('preserves success and expected validation responses', async () => {
    const session = requiredValue(buildSessionCookie(createSessionToken(), { secure: false }).split(';')[0]);
    const success = await fetch(`${origin}/api/session`, {
      headers: { Cookie: session },
    });
    assert.equal(success.status, 200);
    assert.deepEqual(await success.json(), { authenticated: true });

    const capabilities = await fetch(`${origin}/api/capabilities`, {
      headers: { Cookie: session },
    });
    assert.equal(capabilities.status, 200);
    assert.equal(recordValue(await capabilities.json()).runtime, 'express');

    const privateQuery = 'private analyst note not a valid domain';
    for (const route of ['lookup', 'rdap', 'whois', 'availability', 'domain-posture']) {
      const expectedError = await fetch(`${origin}/api/${route}?q=${encodeURIComponent(privateQuery)}`, {
        headers: { Cookie: session, Origin: origin, 'Sec-Fetch-Site': 'same-origin' },
      });
      assert.equal(expectedError.status, 400, route);
      const expectedBody = recordValue(await expectedError.json());
      assert.equal(stringValue(expectedBody.error), 'Invalid query', route);
      assert.equal(JSON.stringify(expectedBody).includes(privateQuery), false, route);
      if (route === 'lookup') assert.equal(expectedBody.errorCode, 'INVALID_QUERY');
    }
  });

  test('sanitizes unexpected errors without exposing internal details', () => {
    let statusCode: number | null = null;
    let body: unknown = null;
    const response = {
      headersSent: false,
      setHeader() {
        return response;
      },
      status(value: number) {
        statusCode = value;
        return response;
      },
      json(value: unknown) {
        body = value;
        return value;
      },
      redirect() {
        return response;
      },
    };
    apiErrorHandler(
      new Error('/private/path secret upstream detail'),
      { protocol: 'https', headers: {}, query: {}, path: '/api/test' },
      response,
      () => assert.fail('unexpected errors should be handled before next()'),
    );
    assert.equal(statusCode, 500);
    assert.deepEqual(body, {
      error: 'Internal server error',
      errorCode: 'INTERNAL_ERROR',
    });
    assert.doesNotMatch(JSON.stringify(body), /private|secret|upstream|path/i);
  });
});

describe('fixture-injected Express network routes', () => {
  function sessionCookie(): string {
    return requiredValue(buildSessionCookie(createSessionToken(), { secure: false }).split(';')[0]);
  }

  async function request(route: string): Promise<Response> {
    return fetch(`${fixtureOrigin}${route}`, {
      headers: { Cookie: sessionCookie(), Origin: fixtureOrigin, 'Sec-Fetch-Site': 'same-origin' },
    });
  }

  const hostedHandlers = {
    availability: createAvailabilityHandler({ checkDomainAvailability: fixtureServices.checkDomainAvailability }),
    'domain-posture': createDomainPostureHandler({ checkDomainPosture: fixtureServices.checkDomainPosture }),
    rdap: createRdapHandler({ fetchRdapRecord: fixtureServices.fetchRdapRecord }),
    whois: createWhoisHandler({ buildWhoisChain: fixtureServices.buildWhoisChain, parseWhoisChain: fixtureServices.parseWhoisChain }),
  };

  async function compareHosts(route: keyof typeof hostedHandlers, params: Record<string, string>) {
    const before = serviceCalls.length;
    const standalone = await request(`/api/${route}?${new URLSearchParams(params)}`);
    const hosted = await hostedHandlers[route]({
      httpMethod: 'GET', headers: { cookie: sessionCookie(), host: 'console.example', 'sec-fetch-site': 'same-origin' },
      queryStringParameters: params,
    });
    const body = await standalone.json();
    assert.equal(hosted.statusCode, standalone.status, route);
    assert.deepEqual(JSON.parse(hosted.body ?? ''), body, route);
    return { status: standalone.status, body, calls: serviceCalls.slice(before) };
  }

  test('metadata-only requests do not run collection GET handlers', async () => {
    const before = serviceCalls.length;
    const headers = { Cookie: sessionCookie(), Origin: fixtureOrigin, 'Sec-Fetch-Site': 'same-origin' };
    for (const route of ['lookup', 'rdap', 'rdap-nameserver-search', 'whois', 'availability',
      'ct-search', 'domain-posture', 'web-archive-history', 'resolver-compare']) {
      const reply = await fetch(`${fixtureOrigin}/api/${route}`, { method: 'HEAD', headers });
      assert.equal(reply.status, 405, route);
      assert.equal(await reply.text(), '', route);
    }
    assert.equal(serviceCalls.length, before);
    const fixture = await fetch(`${fixtureOrigin}/static-fixture/cli-lookup-v2.json`, { method: 'HEAD' });
    assert.equal(fixture.status, 200, 'static HEAD retains its ordinary metadata response');
  });

  test('resolver comparison stays off until the operator opts in, before validation or collection', async () => {
    serviceCalls.length = 0;
    delete process.env.WHOISLEUTH_RESOLVER_COMPARISON_ENABLED;
    try {
      for (const route of ['/api/resolver-compare?q=child.example.test&resolvers=cloudflare,google', '/api/resolver-compare?q=child.example.test&resolvers=google,google']) {
        const response = await request(route);
        assert.equal(response.status, 503);
        const payload = await response.json() as { errorCode: string; error: string };
        assert.equal(payload.errorCode, 'FEATURE_DISABLED');
        assert.match(payload.error, /not enabled for this deployment/u);
      }
      assert.equal(serviceCalls.length, 0);
    } finally { process.env.WHOISLEUTH_RESOLVER_COMPARISON_ENABLED = '1'; }
  });

  test('resolver comparison preserves exact-host selection and rejects invalid recipients before collection', async () => {
    serviceCalls.length = 0;
    const invalid = await request('/api/resolver-compare?q=child.example.test&resolvers=google,google');
    assert.equal(invalid.status, 400);
    assert.equal(serviceCalls.length, 0);
    const response = await request('/api/resolver-compare?q=child.example.test&resolvers=cloudflare,google');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { hostname: 'child.example.test', fixtureComparison: true });
    assert.equal(serviceCalls.length, 1);
    assert.deepEqual(serviceCalls[0]?.slice(0, 3), ['resolver-compare', 'child.example.test', ['cloudflare', 'google']]);
    assert.ok((serviceCalls[0]?.[3] as { signal?: AbortSignal }).signal instanceof AbortSignal);
  });

  test('web archive history stays off until the operator opts in, then sends only a validated domain', async () => {
    serviceCalls.length = 0;
    delete process.env.WHOISLEUTH_WEB_ARCHIVE_HISTORY_ENABLED;
    try {
      const response = await request('/api/web-archive-history?q=archive-review.example');
      assert.equal(response.status, 503);
      assert.equal((await response.json() as { errorCode: string }).errorCode, 'FEATURE_DISABLED');
      assert.equal(serviceCalls.length, 0);
    } finally { process.env.WHOISLEUTH_WEB_ARCHIVE_HISTORY_ENABLED = '1'; }
    for (const invalid of ['https%3A%2F%2Farchive-review.example%2F', '192.0.2.1', '%20archive-review.example']) {
      assert.equal((await request(`/api/web-archive-history?q=${invalid}`)).status, 400, invalid);
    }
    assert.equal(serviceCalls.length, 0);
    const response = await request('/api/web-archive-history?q=Archive-Review.example');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { domain: 'archive-review.example', fixtureArchive: true });
    assert.deepEqual(serviceCalls[0]?.slice(0, 2), ['web-archive-history', 'archive-review.example']);
    assert.ok((serviceCalls[0]?.[2] as { signal?: AbortSignal }).signal instanceof AbortSignal);
  });

  test('disconnected individual routes cancel collectors, retain their lease until settlement and send no late response', async () => {
    const routes = [
      { route: 'rdap?q=example.test', feature: 'rdap', service: 'fetchRdapRecord', optionsIndex: 2 },
      { route: 'rdap-nameserver-search?nameserver=ns.example.test&scope=test', feature: 'rdap_nameserver_search', service: 'searchRdapNameserver', optionsIndex: 2 },
      { route: 'whois?q=example.test', feature: 'whois', service: 'buildWhoisChain', optionsIndex: 1 },
      { route: 'availability?q=example.test', feature: 'availability', service: 'checkDomainAvailability', optionsIndex: 1 },
      { route: 'ct-search?q=example', feature: 'certificate_transparency', service: 'searchCertificateTransparency', optionsIndex: 1 },
      { route: 'domain-posture?q=example.test', feature: 'domain_posture', service: 'checkDomainPosture', optionsIndex: 1 },
      { route: 'resolver-compare?q=child.example.test&resolvers=cloudflare,google', feature: 'resolver_comparison', service: 'collectResolverComparison', optionsIndex: 2 },
      { route: 'web-archive-history?q=archive-review.example', feature: 'web_archive_history', service: 'collectWebArchiveHistory', optionsIndex: 1 },
    ];
    for (const { route, feature, service, optionsIndex } of routes) {
      const started = deferred<AbortSignal>(), cancelled = deferred<void>();
      const complete = deferred<unknown>();
      const fixture = express();
      let lateWrites = 0;
      let parsedChains = 0;
      fixture.use((_request, response, next) => {
        const json = response.json.bind(response);
        response.json = body => { if (response.destroyed) lateWrites += 1; return json(body); };
        next();
      });
      registerNetworkApiRoutes(fixture, { ...fixtureServices,
        parseWhoisChain(...args) {
          parsedChains += 1;
          return fixtureServices.parseWhoisChain(...args);
        },
        [service]: async (...args: unknown[]) => {
          const signal = (args[optionsIndex] as { signal: AbortSignal }).signal;
          assert.ok(signal instanceof AbortSignal, service);
          signal.addEventListener('abort', () => cancelled.resolve(), { once: true });
          started.resolve(signal);
          return complete.promise;
        },
      });
      const listener = await new Promise<Server>(resolve => {
        const listener = fixture.listen(0, '127.0.0.1', () => resolve(listener));
      });
      const address = listener.address(); assert.ok(address && typeof address !== 'string');
      const localOrigin = `http://127.0.0.1:${address.port}`;
      const active = async () => (await defaultOperationBudget.status()).find(item => item.id === operationClassFor(feature))!.active;
      const before = await active(); assert.equal(typeof before, 'number');
      const request = httpRequest(`${localOrigin}/api/${route}`, { headers: {
        Cookie: sessionCookie(), Origin: localOrigin, 'Sec-Fetch-Site': 'same-origin',
      } }, () => assert.fail('disconnected request must not receive a result'));
      request.on('error', () => {});
      try {
        request.end();
        const signal = await started.promise;
        assert.equal(await active(), before! + 1, service);
        request.destroy();
        await cancelled.promise;
        assert.equal(signal.aborted, true);
        assert.equal(await active(), before! + 1, `${service} must retain its capacity while its collector drains`);
        if (service === 'buildWhoisChain') complete.resolve([]);
        else complete.reject(new Error('fixture collector drained'));
        // Yield to the completed promise chain, not an elapsed-time guess.
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.equal(await active(), before, service);
        assert.equal(lateWrites, 0, service);
        assert.equal(parsedChains, 0, service);
      } finally {
        request.destroy(); complete.reject(new Error('fixture cleanup'));
        await new Promise<void>((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
      }
    }
  });

  test('covers every successful route projection without upstream traffic', async () => {
    serviceCalls.length = 0;
    const routes = [
      ['/api/lookup?q=example.test&fast=true&compact=1&intelligence=true&malware=1&ioc=true&security_txt=1', 'lookup'],
      ['/api/rdap?q=example.test', 'rdap'],
      ['/api/rdap-nameserver-search?nameserver=ns1.example.test&scope=test', 'rdap-nameserver-search'],
      ['/api/whois?q=example.test', 'whois'],
      ['/api/availability?q=example.test&fast=1', 'availability'],
      ['/api/ct-search?q=Example', 'ct-search'],
      ['/api/domain-posture?q=example.test&selectors=active&retiredSelectors=retired&mailProfile=parked', 'domain-posture'],
    ] as const;

    for (const [route, expectedService] of routes) {
      const response = await request(route);
      assert.equal(response.status, 200, route);
      assert.ok(JSON.stringify(await response.json()).includes('fixture'), route);
      assert.equal(serviceCalls.at(-1)?.[0], expectedService, route);
    }
    const lookupOptions = serviceCalls.find(([service]) => service === 'lookup')?.[2] as Record<string, unknown>;
    assert.equal(lookupOptions.fast, true);
    assert.equal(lookupOptions.compact, true);
    assert.equal(lookupOptions.externalIntelligence, true);
    assert.equal(lookupOptions.malwareHostIntelligence, true);
    assert.equal(lookupOptions.malwareIocIntelligence, true);
    assert.equal(lookupOptions.securityTxt, true);
  });

  test('both posture transports enforce the combined selector budget and the explicit inherited-DNS opt-in', async () => {
    const q = 'portal.example.test';
    const selectors = Array.from({ length: 10 }, (_, index) => `selector${index}`);
    for (const includeInheritedDns of [undefined, '1'] as const) {
      const active = includeInheritedDns ? selectors.slice(0, 9) : selectors;
      const result = await compareHosts('domain-posture', {
        q, selectors: active.join(','), retiredSelectors: 'selector0,retired-one,retired-two', mailProfile: 'parked',
        ...(includeInheritedDns ? { includeInheritedDns } : {}),
      });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, { fixturePosture: true });
      assert.equal(result.calls.length, 2);
      for (const [owner, domain, raw] of result.calls) {
        const options = recordValue(raw);
        assert.equal(owner, 'domain-posture');
        assert.equal(domain, 'example.test');
        assert.deepEqual(options.dkimSelectors, active);
        assert.deepEqual(options.retiredDkimSelectors, includeInheritedDns ? ['retired-one'] : []);
        assert.equal(options.mailProtectionProfile, 'parked');
        assert.equal(options.includeInheritedDns, includeInheritedDns ? true : undefined);
      }
      assert.ok(recordValue(result.calls[0]?.[2]).signal instanceof AbortSignal);
      assert.equal(recordValue(result.calls[1]?.[2]).signal, undefined);
    }
    const rejected: Record<string, string>[] = [{}, { q: '192.0.2.1' }, { q, includeInheritedDns: 'true' }, { q, includeInheritedDns: '0' }];
    for (const params of rejected) {
      const result = await compareHosts('domain-posture', params);
      assert.equal(result.status, 400);
      assert.equal(result.calls.length, 0);
    }
    const before = serviceCalls.length;
    assert.equal((await request('/api/domain-posture?q=example.test&includeInheritedDns=1&includeInheritedDns=1')).status, 400);
    assert.equal(serviceCalls.length, before);
  });

  test('both availability transports preserve registration identity and only collect exact-host service evidence in Deep', async t => {
    const generatedAt = new Date().toISOString();
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(generatedAt) });
    const q = 'portal.example.test';
    for (const fast of [undefined, '1', 'true'] as const) {
      const result = await compareHosts('availability', { q, ...(fast ? { fast } : {}) });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, {
        applicable: true, domain: 'example.test', inputHostname: q, registrableDomain: 'example.test', isSubdomain: true, fixtureAvailability: true, generatedAt,
      });
      assert.equal(result.calls.length, 2);
      for (const [owner, domain, raw] of result.calls) {
        assert.equal(owner, 'availability');
        assert.equal(domain, 'example.test');
        assert.equal(recordValue(raw).fast, Boolean(fast));
        assert.equal(recordValue(raw).observationHostname, fast ? undefined : q);
      }
    }
    const inapplicable = await compareHosts('availability', { q: '192.0.2.1' });
    assert.equal(inapplicable.status, 200);
    assert.equal(inapplicable.calls.length, 0);
    assert.deepEqual(inapplicable.body, { applicable: false, type: 'ipv4' });
    const rejected: Record<string, string>[] = [{}, { q: 'not a domain' }];
    for (const params of rejected) {
      const result = await compareHosts('availability', params);
      assert.equal(result.status, 400);
      assert.equal(result.calls.length, 0);
    }
  });

  test('both registration transports preserve submitted and collected identities without mixing RDAP and WHOIS', async t => {
    const generatedAt = new Date().toISOString();
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(generatedAt) });
    const cases = [
      {
        q: '  Portal.Example.TEST  ', collected: 'example.test',
        identity: { query: 'Portal.Example.TEST', type: 'domain', inputHostname: 'portal.example.test', registrableDomain: 'example.test' },
      },
      { q: '192.0.2.1', collected: '192.0.2.1', identity: { query: '192.0.2.1', type: 'ipv4' } },
      { q: 'AS64496', collected: 'AS64496', identity: { query: 'AS64496', type: 'asn' } },
    ];
    for (const route of ['rdap', 'whois'] as const) {
      for (const { q, collected, identity } of cases) {
        const result = await compareHosts(route, { q });
        const domain = identity.registrableDomain;
        assert.equal(result.status, 200);
        assert.deepEqual(result.calls, [[route, collected], [route, collected]]);
        assert.deepEqual(result.body, route === 'rdap' ? { ...identity, generatedAt, fixtureRdap: true } : {
          ...identity, generatedAt, chain: [], parsed: { fixtureParsed: true, ...(domain ? { domain } : {}) },
        });
      }
      const rejected: Record<string, string>[] = [{}, { q: 'not a domain' }];
      for (const params of rejected) {
        const result = await compareHosts(route, params);
        assert.equal(result.status, 400);
        assert.deepEqual(result.calls, []);
      }
    }
    const missing = await compareHosts('rdap', { q: 'missing.test' });
    assert.equal(missing.status, 404);
    assert.deepEqual(missing.calls, [['rdap', 'missing.test'], ['rdap', 'missing.test']]);
  });

  test('POST Lookup admits selected URLs through the same authenticated network guards', async () => {
    const url = 'https://portal.example.test/review?a=private-example#local-fragment';
    const send = (suffix = '', origin = fixtureOrigin, payload = JSON.stringify({ url })) => fetch(`${fixtureOrigin}/api/lookup?q=portal.example.test${suffix}`, {
      method: 'POST', headers: { Cookie: sessionCookie(), Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, body: payload,
    });
    serviceCalls.length = 0;
    const response = await send();
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /private-example|local-fragment/);
    assert.equal((serviceCalls[0]?.[2] as Record<string, unknown>).selectedUrl, 'https://portal.example.test/review?a=private-example');
    for (const response of [await send('&fast=1'), await send('&compact=1'), await send('', 'https://other.invalid'), await send('', fixtureOrigin, '{')]) {
      assert.ok([400, 403].includes(response.status));
    }
    assert.equal(serviceCalls.length, 1);
  });

  test('selected URL bodies reject declared and streamed excess and invalid UTF-8 before collection', async () => {
    const { MAX_LOOKUP_SELECTION_BODY_BYTES } = await import('../lib/lookup-selected-request.mts');
    const send = (bytes: Buffer, declared: boolean) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      const request = httpRequest(`${fixtureOrigin}/api/lookup?q=portal.example.test`, { method: 'POST', headers: {
        Cookie: sessionCookie(), Origin: fixtureOrigin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
        ...(declared ? { 'Content-Length': String(bytes.length) } : { 'Transfer-Encoding': 'chunked' }),
      } }, (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode!, body: Buffer.concat(chunks).toString('utf8') }));
        response.on('error', reject);
      });
      request.on('error', reject);
      request.setTimeout(5_000, () => request.destroy(new Error('Fixture request did not complete.')));
      if (declared) request.end(bytes);
      else request.write(bytes);
    });
    serviceCalls.length = 0;
    for (const declared of [true, false]) {
      const response = await send(Buffer.alloc(MAX_LOOKUP_SELECTION_BODY_BYTES + 1, 'x'), declared);
      assert.equal(response.status, 413);
      assert.deepEqual(JSON.parse(response.body), { error: 'Selected URL request is too large.' });
    }
    const invalid = await send(Buffer.from([0xc3, 0x28]), true);
    assert.equal(invalid.status, 400);
    assert.deepEqual(JSON.parse(invalid.body), { error: 'Invalid request encoding.' });
    assert.equal(serviceCalls.length, 0);
  });

  test('ambiguous availability selections never broaden Fast collection', async () => {
    const before = serviceCalls.length;
    for (const suffix of ['&q=example.test', '&fast=1&fast=1', '&fast=0&%66ast=true', '&fast=', '&fast=yes']) {
      const response = await request(`/api/availability?q=example.test${suffix}`);
      assert.equal(response.status, 400);
      assert.doesNotMatch(await response.text(), /example\.test/u);
    }
    assert.equal(serviceCalls.length, before);
  });

  test('preserves missing-query and non-domain responses without calling services', async () => {
    for (const route of ['lookup', 'rdap', 'whois', 'availability', 'ct-search', 'domain-posture', 'resolver-compare', 'web-archive-history']) {
      const beforeCalls = serviceCalls.length;
      const response = await request(`/api/${route}`);
      assert.equal(response.status, 400, route);
      assert.equal(serviceCalls.length, beforeCalls, route);
    }

    const beforeAvailability = serviceCalls.length;
    const availability = await request('/api/availability?q=192.0.2.1');
    assert.equal(availability.status, 200);
    assert.deepEqual(await availability.json(), { applicable: false, type: 'ipv4' });
    assert.equal(serviceCalls.length, beforeAvailability);

    const beforePosture = serviceCalls.length;
    const posture = await request('/api/domain-posture?q=192.0.2.1');
    assert.equal(posture.status, 400);
    assert.equal(serviceCalls.length, beforePosture);
  });

  test('retains RDAP no-registry state and sanitizes every service failure', async () => {
    const beforeCalls = serviceCalls.length;
    const missing = await request('/api/rdap?q=missing.test');
    assert.equal(missing.status, 404);
    assert.match(String(recordValue(await missing.json()).error), /No RDAP registry found/u);
    const absentFromCatalogue = await request('/api/rdap?q=example.gt');
    assert.equal(absentFromCatalogue.status, 404);
    const unavailable = recordValue(await absentFromCatalogue.json());
    assert.equal(unavailable.source, undefined);
    assert.match(String(unavailable.error), /No RDAP registry found.*via IANA bootstrap/u);
    assert.doesNotMatch(String(unavailable.error), /collection was not attempted/u);
    assert.deepEqual(serviceCalls.slice(beforeCalls), [['rdap', 'missing.test'], ['rdap', 'example.gt']]);

    const routes = [
      '/api/lookup?q=throw.test',
      '/api/rdap?q=throw.test',
      '/api/rdap-nameserver-search?nameserver=throw.test&scope=test',
      '/api/whois?q=throw.test',
      '/api/availability?q=throw.test',
      '/api/ct-search?q=throw.test',
      '/api/domain-posture?q=throw.test',
      '/api/resolver-compare?q=throw.test&resolvers=cloudflare,google',
      '/api/web-archive-history?q=throw.test',
    ];
    for (const route of routes) {
      const response = await request(route);
      assert.equal(response.status, 500, route);
      const text = await response.text();
      assert.equal(JSON.parse(text).error, 'Internal server error', route);
      assert.doesNotMatch(text, /private|upstream|path|fixture failure/iu, route);
    }
  });
});
