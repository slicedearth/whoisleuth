import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Byte, Encoder } from '@nuintun/qrcode';
import { encode } from 'fast-png';

const EXECUTABLE = 'node_modules/@slicedearth/whoisleuth-cli/bin/whoisleuth.mjs';
const MAX_INSTALLATIONS = 4;
const MAX_RUNS = 25;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const COMMAND_TIMEOUT_MS = 60_000;

/** Runs inside the measured process. Memory covers the whole process; files cover its main thread, because document workers start clean. */
const OBSERVER = `import { registerHooks } from 'node:module';
import { writeFileSync } from 'node:fs';
const target = process.env.WHOISLEUTH_STARTUP_REPORT;
let files = 0, bytes = 0;
if (process.env.WHOISLEUTH_STARTUP_FILES) registerHooks({ load(url, context, next) {
  const result = next(url, context);
  if (url.startsWith('file:')) { files++; bytes += result.source?.length ?? 0; }
  return result;
} });
process.on('exit', () => writeFileSync(target, JSON.stringify({ peakKiB: process.resourceUsage().maxRSS, files, bytes })));
`;

type Installation = Readonly<{ label: string; executable: string }>;
type Options = Readonly<{ installations: readonly Installation[]; runs: number; json: boolean }>;
type Observation = Readonly<{ peakKiB: number; files: number; bytes: number }>;
export type StartupRow = Readonly<{
  label: string; medianMs: number; peakMiB: number; files: number; sourceBytes: number; exitCode: number | null; outputSha256: string;
}>;

export function parseStartupArguments(args: readonly string[]): Options {
  const usage = 'Usage: node tools/cli-startup.mts [--runs <count>] [--json] <label>=<installation directory> ...';
  let runs = 5, json = false;
  const installations: Installation[] = [];
  for (let index = 0; index < args.length; index++) {
    const value = args[index]!;
    if (value === '--json') json = true;
    else if (value === '--runs') {
      const count = args[++index] ?? '';
      if (!/^[1-9]\d?$/u.test(count) || Number(count) > MAX_RUNS) throw new TypeError(`--runs accepts 1 to ${MAX_RUNS}.`);
      runs = Number(count);
    } else {
      const match = /^([a-z0-9][a-z0-9-]{0,30})=(.+)$/u.exec(value);
      if (!match || installations.some(entry => entry.label === match[1])) throw new TypeError(usage);
      installations.push({ label: match[1]!, executable: path.resolve(match[2]!, EXECUTABLE) });
    }
  }
  if (!installations.length || installations.length > MAX_INSTALLATIONS) throw new TypeError(usage);
  return { installations, runs, json };
}

/** A small text document with one link. Offsets are computed so that the reader does not repair it. */
function samplePdf(): Buffer {
  const text = 'BT /F1 12 Tf 40 700 Td (Review https://portal.example.test/start) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0');
  });
  const start = body.length;
  return Buffer.from(`${body}xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => `${offset} 00000 n \n`).join('')}`
    + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`, 'latin1');
}

function sampleQrCode(): Uint8Array {
  const symbol = new Encoder().encode(new Byte('https://portal.example.test/start'));
  const width = (symbol.size + 8) * 4, pixels = new Uint8Array(width * width * 4).fill(255);
  for (let y = 0; y < symbol.size * 4; y++) for (let x = 0; x < symbol.size * 4; x++) {
    if (symbol.get(x >> 2, y >> 2)) pixels.fill(0, ((y + 16) * width + x + 16) * 4, ((y + 16) * width + x + 16) * 4 + 3);
  }
  return encode({ width, height: width, data: pixels, channels: 4 });
}

function commands(directory: string): readonly (readonly [string, readonly string[]])[] {
  const sample = (name: string, content: string | Uint8Array) => {
    const filename = path.join(directory, name);
    writeFileSync(filename, content);
    return filename;
  };
  const message = 'From: sender@example.test\r\nTo: analyst@example.test\r\nSubject: Sample\r\nContent-Type: text/plain\r\n\r\nReview https://portal.example.test/start\r\n';
  return [
    ['version', ['--version']],
    ['help', ['--help']],
    ['doctor', ['doctor']],
    ['lookup plan', ['lookup', 'example.test', '--plan']],
    ['workflow list', ['workflow-plan', '--list']],
    ['mail headers', ['mail-headers', sample('message.eml', message), '--json']],
    ['email', ['intake', 'email', sample('message.eml', message), '--json']],
    ['QR code', ['intake', 'qr', sample('code.png', sampleQrCode()), '--json']],
    ['PDF', ['intake', 'pdf', sample('document.pdf', samplePdf()), '--json']],
  ];
}

const median = (values: readonly number[]) => [...values].sort((left, right) => left - right)[Math.floor(values.length / 2)]!;
// Review times differ between runs; every other byte of the output must agree.
const stable = (output: string) => output.replaceAll(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/gu, '<time>');

export function measureStartup(options: Options): Readonly<Record<string, readonly StartupRow[]>> {
  for (const { label, executable } of options.installations) {
    if (!existsSync(executable)) throw new TypeError(`The ${label} installation has no command-line package.`);
  }
  const directory = mkdtempSync(path.join(tmpdir(), 'whoisleuth-cli-startup-'));
  try {
    const report = path.join(directory, 'report.json'), observer = path.join(directory, 'observer.mjs');
    writeFileSync(observer, OBSERVER);
    const run = (executable: string, args: readonly string[], files: boolean) => {
      rmSync(report, { force: true });
      const started = performance.now();
      const result = spawnSync(process.execPath, ['--import', pathToFileURL(observer).href, executable, ...args], {
        cwd: directory, encoding: 'utf8', maxBuffer: MAX_OUTPUT_BYTES, timeout: COMMAND_TIMEOUT_MS, windowsHide: true,
        env: { ...process.env, NO_COLOR: '1', WHOISLEUTH_STARTUP_REPORT: report, WHOISLEUTH_STARTUP_FILES: files ? '1' : '' },
      });
      const elapsed = performance.now() - started;
      if (result.error) throw new Error('A measured command did not finish.', { cause: result.error });
      return { elapsed, status: result.status, output: stable(result.stdout), ...JSON.parse(readFileSync(report, 'utf8')) as Observation };
    };
    return Object.fromEntries(commands(directory).map(([name, args]) => {
      const samples = options.installations.map(installation => ({ ...installation, elapsed: [] as number[], peak: [] as number[] }));
      // The first pass warms the file cache. Later passes alternate the order, so that neither side always runs first.
      for (let pass = 0; pass <= options.runs; pass++) {
        for (const sample of pass % 2 ? samples : [...samples].reverse()) {
          const { elapsed, peakKiB } = run(sample.executable, args, false);
          if (pass) { sample.elapsed.push(elapsed); sample.peak.push(peakKiB); }
        }
      }
      return [name, samples.map(({ label, executable, elapsed, peak }) => {
        const loaded = run(executable, args, true);
        return {
          label, medianMs: Math.round(median(elapsed)), peakMiB: Math.round(median(peak) / 1024), files: loaded.files,
          sourceBytes: loaded.bytes, exitCode: loaded.status, outputSha256: createHash('sha256').update(loaded.output).digest('hex'),
        };
      })];
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function formatStartup(measured: Readonly<Record<string, readonly StartupRow[]>>): string {
  return Object.entries(measured).flatMap(([name, rows]) => [
    `${name}${rows.every(row => row.outputSha256 === rows[0]!.outputSha256 && row.exitCode === rows[0]!.exitCode) ? '' : ' (output differs)'}`,
    ...rows.map(row => `  ${row.label.padEnd(16)}${String(row.medianMs).padStart(6)} ms${String(row.peakMiB).padStart(6)} MiB${String(row.files).padStart(6)} files${String(row.sourceBytes).padStart(10)} bytes loaded, exit ${row.exitCode}`),
  ]).join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    const options = parseStartupArguments(process.argv.slice(2));
    const measured = measureStartup(options);
    process.stdout.write(options.json
      ? `${JSON.stringify({ node: process.version, platform: `${process.platform}-${process.arch}`, runs: options.runs, commands: measured }, null, 2)}\n`
      : `Node ${process.version} on ${process.platform}-${process.arch}, median of ${options.runs}\n${formatStartup(measured)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'The startup comparison failed.'}\n`);
    process.exitCode = 1;
  }
}
