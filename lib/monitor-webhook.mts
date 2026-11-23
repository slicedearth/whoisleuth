// Optional, operator-configured alert for hosted monitoring. It is off unless
// an HTTPS destination is configured, posts one bounded summary per completed
// scheduled run that recorded changes, and never carries names, domains,
// observations or other evidence. Delivery uses the SSRF-safe fetch path, follows no
// redirect, reads no response body and never retries; the monitoring cycle's
// outcome does not depend on it.

import { createHmac } from 'node:crypto';
import type { ScheduledMonitorRunSummary } from '../packages/monitoring/scheduled-monitor-dispatcher.mts';
import { normalizedFetchUrl, safeFetch } from './safe-fetch.mts';
import { whoisleuthRequestHeaders } from './outbound-identity.mts';

type EnvironmentInput = Record<string, unknown>;

export const MONITOR_WEBHOOK_URL_ENV = 'WHOISLEUTH_MONITOR_WEBHOOK_URL';
export const MONITOR_WEBHOOK_SECRET_ENV = 'WHOISLEUTH_MONITOR_WEBHOOK_SECRET';
export const MONITOR_ALERT_SCHEMA = 'whoisleuth.monitor-alert';
export const MONITOR_ALERT_VERSION = 1;
export const MONITOR_WEBHOOK_TIMEOUT_MS = 5_000;
const MAX_WEBHOOK_URL_LENGTH = 2_048;
const MIN_SECRET_LENGTH = 32;
const MAX_SECRET_LENGTH = 256;
// Hosted creation generates UUIDs. Other IDs may be legal in storage but are not shared.
const HOSTED_WATCHLIST_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_CHANGE_COUNT = 1_000_000;

export type MonitorWebhookConfiguration =
  | Readonly<{ status: 'disabled' }>
  | Readonly<{ status: 'unavailable'; reason: string }>
  | Readonly<{ status: 'ready'; url: string; secret: string | null }>;

export type MonitorAlert = Readonly<{
  schema: typeof MONITOR_ALERT_SCHEMA;
  version: typeof MONITOR_ALERT_VERSION;
  event: 'watchlist_changed';
  watchlistId: string;
  runStatus: 'complete' | 'partial';
  changeCount: number;
  checkedAt: string;
  limitation: string;
}>;

export type MonitorWebhookOutcome = 'delivered' | 'rejected' | 'failed';
export type MonitorWebhookCycleSummary = Readonly<{
  status: MonitorWebhookConfiguration['status'];
  attempted: number;
} & Record<MonitorWebhookOutcome, number>>;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function monitorWebhookConfiguration(env: EnvironmentInput | null | undefined = process.env): MonitorWebhookConfiguration {
  const source = env && typeof env === 'object' && !Array.isArray(env) ? env : {};
  const raw = text(source[MONITOR_WEBHOOK_URL_ENV]);
  if (!raw) return Object.freeze({ status: 'disabled' });
  let url: URL;
  try {
    if (raw.length > MAX_WEBHOOK_URL_LENGTH) throw new TypeError('too long');
    // Share the transport's URL, credentials and port admission before the
    // cycle reports ready. DNS and address checks still occur at delivery.
    url = new URL(normalizedFetchUrl(raw));
    if (url.protocol !== 'https:' || url.hash) throw new TypeError('unsupported alert URL');
  } catch {
    return Object.freeze({ status: 'unavailable', reason: `${MONITOR_WEBHOOK_URL_ENV} must be an absolute HTTPS URL on the default port without credentials or a fragment.` });
  }
  const secret = text(source[MONITOR_WEBHOOK_SECRET_ENV]);
  if (secret && (secret.length < MIN_SECRET_LENGTH || secret.length > MAX_SECRET_LENGTH)) {
    return Object.freeze({ status: 'unavailable', reason: `${MONITOR_WEBHOOK_SECRET_ENV} must contain ${MIN_SECRET_LENGTH}–${MAX_SECRET_LENGTH} characters when set.` });
  }
  return Object.freeze({ status: 'ready', url: url.href, secret: secret || null });
}

export function buildMonitorAlert(summary: ScheduledMonitorRunSummary): MonitorAlert {
  if (typeof summary.watchlistId !== 'string' || !HOSTED_WATCHLIST_UUID_RE.test(summary.watchlistId)) {
    throw new TypeError('A monitoring alert requires a generated hosted watchlist ID.');
  }
  if (!Number.isSafeInteger(summary.changes) || summary.changes < 1 || summary.changes > MAX_CHANGE_COUNT) throw new TypeError('A monitoring alert requires a bounded positive change count.');
  if (!['complete', 'partial'].includes(summary.status)) throw new TypeError('A monitoring alert requires a completed run status.');
  const checkedAt = new Date(summary.checkedAt);
  if (!Number.isFinite(checkedAt.getTime())) throw new TypeError('A monitoring alert requires a valid check time.');
  return Object.freeze({
    schema: MONITOR_ALERT_SCHEMA,
    version: MONITOR_ALERT_VERSION,
    event: 'watchlist_changed',
    watchlistId: summary.watchlistId,
    runStatus: summary.status,
    changeCount: summary.changes,
    checkedAt: checkedAt.toISOString(),
    limitation: 'A recorded change is a difference between compact scheduled observations, not a verdict. Review the watchlist history in the console.',
  });
}

export function monitorAlertSignature(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export async function deliverMonitorAlert(
  configuration: MonitorWebhookConfiguration,
  alert: MonitorAlert,
  dependencies: Readonly<{ fetcher?: typeof safeFetch; signal?: AbortSignal; now?: () => number }> = {},
): Promise<MonitorWebhookOutcome | null> {
  if (configuration.status !== 'ready') return null;
  if (dependencies.signal?.aborted) return 'failed';
  const body = JSON.stringify(alert);
  const timestamp = String(Math.trunc((dependencies.now ?? Date.now)() / 1000));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MONITOR_WEBHOOK_TIMEOUT_MS);
  const signal = dependencies.signal ? AbortSignal.any([dependencies.signal, controller.signal]) : controller.signal;
  try {
    const response = await (dependencies.fetcher ?? safeFetch)(configuration.url, {
      method: 'POST',
      headers: whoisleuthRequestHeaders({
        'Content-Type': 'application/json',
        'X-WHOISleuth-Timestamp': timestamp,
        ...(configuration.secret ? { 'X-WHOISleuth-Signature': monitorAlertSignature(configuration.secret, timestamp, body) } : {}),
      }),
      body,
      signal,
    }, 0);
    await response.body?.cancel().catch(() => {});
    if (signal.aborted) return 'failed';
    return response.ok ? 'delivered' : 'rejected';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}
