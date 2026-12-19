/** Opt-in offline measurement. No worker, Wasm or server enters the application build. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { build } from 'vite';
import { regionSearchPng } from '../../fixtures/region-search-example.mts';

async function compile() {
  const dir = await mkdtemp(join(tmpdir(), 'region-trial-'));
  try {
    const target = join(dir, 'score.wasm');
    execFileSync('rustc', ['--edition=2024', '--target=wasm32-unknown-unknown', '--crate-type=cdylib',
      '-C', 'panic=abort', '-C', 'opt-level=3', '-C', 'strip=symbols', 'tools/region-trial/score.rs', '-o', target]);
    const bytes = await readFile(target);
    assert.ok(bytes.length <= 65_536);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const built = await build({ configFile: false, logLevel: 'error', publicDir: false,
      define: { BUILD_HASH: JSON.stringify(hash) },
      build: { write: false, lib: { entry: resolve('frontend/region-trial.ts'), name: 'Trial', formats: ['iife'] } } });
    const output = Array.isArray(built) ? built[0] : built;
    if (!output || !('output' in output) || output.output.length !== 1) throw new Error('Expected one bundled trial worker.');
    return { worker: output.output[0].code, bytes, hash };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

const png = (...args: Parameters<typeof regionSearchPng>) => Buffer.from(regionSearchPng(...args)).toString('base64');
const reference = png(160, 150, [{ x: 9, y: 13, edge: 80 }]);
const candidates = [png(240, 210, [{ x: 30, y: 33, edge: 60 }]), png(384, 384), png(640, 560, [{ x: 108, y: 78, edge: 100 }]),
  png(377, 370, [{ x: 36, y: 64, edge: 80 }, { x: 200, y: 200, edge: 80 }]),
  png(960, 932), png(1170, 850, [{ x: 441, y: 160, edge: 80 }]), png(384, 370), reference];
async function measure(page: Page, wasm: string | null, url: string, masked: boolean) {
  return page.evaluate(async ({ reference, candidates, wasm, url, masked }) => {
    const decode = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    const file = (s: string) => new Blob([decode(s)], { type: 'image/png' });
    const input = { reference: file(reference), candidates: candidates.map(file), region: { x: 9, y: 13, width: 80, height: 80 },
      masks: masked ? [{ x: 9, y: 13, width: 30, height: 25 }] : [] };
    const start = performance.now();
    const bytes = wasm ? decode(wasm).buffer : null;
    const worker = new Worker(url);
    let timer: number | undefined;
    try {
      const response = await new Promise<{ error?: string; state?: string }>((resolve, reject) => {
        worker.onmessage = event => resolve(event.data);
        worker.onerror = () => reject(new Error('Could not run trial worker.'));
        timer = window.setTimeout(() => reject(new Error('Trial worker timed out.')), 15_000);
        worker.postMessage({ input, bytes }, bytes ? [bytes] : []);
      });
      const ms = performance.now() - start;
      // Compare the entire result, including the bytes of both previews.
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(response)));
      return { ms, state: response.error ?? response.state, digest: Array.from(new Uint8Array(digest)).join('.') };
    } finally { clearTimeout(timer); worker.terminate(); }
  }, { reference, candidates, wasm, url, masked });
}

const { worker, bytes, hash } = await compile();
const baseline = "default-src 'none'; script-src 'self'; worker-src 'self'";
const trial = "default-src 'none'; script-src 'wasm-unsafe-eval'; connect-src 'none'; worker-src 'none'";
const host = createServer((req, res) => {
  if (req.method !== 'GET' || !['/', '/worker.js', '/trial.js'].includes(req.url ?? '')) {
    res.writeHead(404).end(); return;
  }
  res.writeHead(200, { 'Content-Security-Policy': req.url === '/trial.js' ? trial : baseline,
    'Cache-Control': 'no-store', 'Content-Type': req.url === '/' ? 'text/html' : 'text/javascript' });
  res.end(req.url === '/' ? '<!doctype html><title>Image comparison</title>' : worker);
});
const report = (values: number[]) => {
  values.sort((a, b) => a - b);
  const percentile = (n: number) => Number(values[Math.ceil(n * values.length) - 1]!.toFixed(1));
  return { median: percentile(0.5), p95: percentile(0.95) };
};

await new Promise<void>(resolve => host.listen(0, '127.0.0.1', resolve));
try {
  const address = host.address();
  assert.ok(address && typeof address !== 'string');
  const wasm = bytes.toString('base64');
  console.log({ hash, moduleBytes: bytes.length, workerHash: createHash('sha256').update(worker).digest('hex') });
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage();
      await page.goto('http://127.0.0.1:' + address.port);
      assert.equal(await page.evaluate(async data => {
        try { await WebAssembly.compile(Uint8Array.from(atob(data), c => c.charCodeAt(0))); return 'compiled'; }
        catch (e) { return (e as Error).name; }
      }, wasm), 'CompileError');
      for (const url of ['/worker.js', '/trial.js']) {
        const policy = await page.evaluate(async path => {
          const worker = new Worker(path);
          let timer: number | undefined;
          try {
            return await new Promise<string>((resolve, reject) => {
              timer = window.setTimeout(() => reject(new Error('Worker did not answer.')), 15_000);
              worker.onmessage = event => resolve(event.data.error);
              worker.onerror = () => reject(new Error('Could not load trial worker.'));
              worker.postMessage(null);
            });
          } finally { clearTimeout(timer); worker.terminate(); }
        }, url);
        assert.equal(policy, 'EvalError');
      }
      assert.equal((await measure(page, wasm, '/worker.js', false)).state, 'CompileError');
      assert.equal((await measure(page, bytes.subarray(1).toString('base64'), '/trial.js', false)).state, 'TypeError');
      for (const masked of [false, true]) {
        const ts: number[] = [], rust: number[] = [];
        for (let i = 0; i < 20; i++) {
          let digest: string | undefined;
          for (const native of i % 2 ? [true, false] : [false, true]) {
            const result = await measure(page, native ? wasm : null, native ? '/trial.js' : '/worker.js', masked);
            assert.equal(result.state, 'searched');
            if (digest) assert.equal(result.digest, digest);
            digest = result.digest;
            (native ? rust : ts).push(result.ms);
          }
        }
        console.log(engine.name(), { masked, pairs: ts.length, typescript: report(ts), rust: report(rust) });
      }
    } finally { await browser.close(); }
  }
} finally { host.close(); }
