import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MONITOR_ALERT_SCHEMA, MONITOR_WEBHOOK_SECRET_ENV, MONITOR_WEBHOOK_URL_ENV,
  buildMonitorAlert, deliverMonitorAlert, monitorAlertSignature, monitorWebhookConfiguration,
} from '../lib/monitor-webhook.mts';

const SECRET = 'a'.repeat(40);
const summary = { watchlistId: '00000000-0000-4000-8000-000000000001', status: 'complete' as const, changes: 3, checkedAt: '2026-07-16T08:00:00.000Z' };

test('the alert webhook is off by default and fails closed on unsafe configuration', () => {
  assert.deepEqual(monitorWebhookConfiguration({}), { status: 'disabled' });
  assert.deepEqual(monitorWebhookConfiguration({ [MONITOR_WEBHOOK_URL_ENV]: '  ' }), { status: 'disabled' });
  for (const url of ['http://hooks.example/alert', 'https://hooks.example:8443/alert', 'https://user:pass@hooks.example/alert', 'https://hooks.example/alert#x', 'not a url', `https://hooks.example/${'a'.repeat(2_100)}`]) {
    assert.equal(monitorWebhookConfiguration({ [MONITOR_WEBHOOK_URL_ENV]: url }).status, 'unavailable', url);
  }
  assert.equal(monitorWebhookConfiguration({ [MONITOR_WEBHOOK_URL_ENV]: 'https://hooks.example/alert', [MONITOR_WEBHOOK_SECRET_ENV]: 'short' }).status, 'unavailable');
  assert.deepEqual(monitorWebhookConfiguration({ [MONITOR_WEBHOOK_URL_ENV]: 'https://hooks.example:443/alert', [MONITOR_WEBHOOK_SECRET_ENV]: SECRET }),
    { status: 'ready', url: 'https://hooks.example/alert', secret: SECRET });
});

test('alerts carry a bounded summary without domains or evidence', () => {
  const alert = buildMonitorAlert(summary);
  assert.deepEqual(Object.keys(alert).sort(), ['changeCount', 'checkedAt', 'event', 'limitation', 'runStatus', 'schema', 'version', 'watchlistId']);
  assert.equal(alert.schema, MONITOR_ALERT_SCHEMA);
  assert.equal(alert.watchlistId, summary.watchlistId);
  assert.throws(() => buildMonitorAlert({ ...summary, changes: 0 }));
  assert.throws(() => buildMonitorAlert({ ...summary, watchlistId: 'analyst-selected-label' }));
  assert.throws(() => buildMonitorAlert({ ...summary, checkedAt: 'later' }));
});

test('delivery posts once without following redirects, signs when configured and reports the outcome', async () => {
  const calls: Array<{ url: string; init: RequestInit; redirects: number | undefined }> = [];
  const respond = (status: number) => async (url: string, init: RequestInit = {}, redirects?: number) => {
    calls.push({ url, init, redirects });
    return new Response(status === 204 ? null : 'ignored body', { status });
  };
  const configuration = monitorWebhookConfiguration({ [MONITOR_WEBHOOK_URL_ENV]: 'https://hooks.example/alert', [MONITOR_WEBHOOK_SECRET_ENV]: SECRET });
  const alert = buildMonitorAlert(summary);
  assert.equal(await deliverMonitorAlert(configuration, alert, { fetcher: respond(204), now: () => 1_000_000 }), 'delivered');
  const [call] = calls;
  assert.equal(call!.url, 'https://hooks.example/alert');
  assert.equal(call!.redirects, 0);
  assert.equal(call!.init.method, 'POST');
  const headers = call!.init.headers as Record<string, string>;
  assert.equal(headers['X-WHOISleuth-Timestamp'], '1000');
  assert.equal(headers['X-WHOISleuth-Signature'], monitorAlertSignature(SECRET, '1000', String(call!.init.body)));
  assert.deepEqual(JSON.parse(String(call!.init.body)), alert);
  assert.equal(await deliverMonitorAlert(configuration, alert, { fetcher: respond(302) }), 'rejected');
  assert.equal(await deliverMonitorAlert(configuration, alert, { fetcher: async () => { throw new Error('blocked private address'); } }), 'failed');
  assert.equal(calls.length, 2, 'no retry after a rejection or failure');
  assert.equal(await deliverMonitorAlert(monitorWebhookConfiguration({}), alert, { fetcher: respond(204) }), null);
  const unsigned = monitorWebhookConfiguration({ [MONITOR_WEBHOOK_URL_ENV]: 'https://hooks.example/alert' });
  await deliverMonitorAlert(unsigned, alert, { fetcher: respond(204) });
  assert.equal((calls.at(-1)!.init.headers as Record<string, string>)['X-WHOISleuth-Signature'], undefined);
});

test('cycle cancellation aborts delivery and prevents a later attempt from starting', async () => {
  const cycle = new AbortController();
  const configuration = monitorWebhookConfiguration({ [MONITOR_WEBHOOK_URL_ENV]: 'https://hooks.example/alert' });
  const alert = buildMonitorAlert(summary);
  const signals: AbortSignal[] = [];
  const fetcher = async (_url: string, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal;
    assert.ok(signal);
    signals.push(signal);
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  const pending = deliverMonitorAlert(configuration, alert, { fetcher, signal: cycle.signal });
  cycle.abort();
  assert.equal(signals[0]?.aborted, true);
  assert.equal(await pending, 'failed');
  assert.equal(await deliverMonitorAlert(configuration, alert, { fetcher, signal: cycle.signal }), 'failed');
  assert.equal(signals.length, 1);
});
