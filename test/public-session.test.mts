import assert from 'node:assert/strict';
import { test } from 'node:test';

import { classifyPublicSessionResponse, endSession, readSessionStatus } from '../frontend/src/lib/public-session.ts';
import { SMALL_JSON_RESPONSE_BYTES } from '../lib/bounded-json-response.mts';

test('distinguishes explicit anonymous sessions from an unavailable session check', () => {
  assert.equal(classifyPublicSessionResponse(true, { authenticated: true }), 'authenticated');
  assert.equal(classifyPublicSessionResponse(true, { authenticated: false }), 'anonymous');
  assert.equal(classifyPublicSessionResponse(false, { authenticated: false }), 'unavailable');
  assert.equal(classifyPublicSessionResponse(true, {}), 'unavailable');
  assert.equal(classifyPublicSessionResponse(true, 'malformed'), 'unavailable');
});

test('a sign-out deadline triggers one bounded status check without repeating the write', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests: [string, string][] = [];
  let signOutSignal: AbortSignal | null | undefined;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push([String(input), init?.method ?? 'GET']);
    if (init?.method === 'POST') {
      signOutSignal = init.signal;
      return new Promise<Response>(() => {});
    }
    return Response.json({ authenticated: false });
  });
  const result = endSession();
  assert.ok(signOutSignal);
  assert.equal(signOutSignal.aborted, false);
  t.mock.timers.tick(10_000);
  assert.equal(signOutSignal.aborted, true);
  assert.equal(await result, 'anonymous');
  assert.deepEqual(requests, [['/api/logout', 'POST'], ['/api/session', 'GET']]);
});

test('oversized replies cannot confirm either sign-out or a session status', async t => {
  const padding = 'x'.repeat(SMALL_JSON_RESPONSE_BYTES);
  let statusChecks = 0;
  t.mock.method(globalThis, 'fetch', async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') return Response.json({ ok: true, padding });
    return ++statusChecks === 1 ? Response.json({ authenticated: true }) : Response.json({ authenticated: false, padding });
  });
  assert.equal(await endSession(), 'authenticated');
  assert.equal(await readSessionStatus(), 'unavailable');
  assert.equal(statusChecks, 2);
});
