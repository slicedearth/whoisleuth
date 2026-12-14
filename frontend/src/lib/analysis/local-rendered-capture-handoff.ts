import { quoteCommandArgument, type CommandShell } from '../../../../packages/analysis/command-argument.mts';
import { MAX_CASE_INCIDENT_URL_LENGTH, parseIncidentUrlContext } from '../../../../packages/cases/case-incident-context.mts';

export type LocalRenderedCaptureHandoff = Readonly<{
  command: string;
  exactUrl: string;
  hostname: string;
  outputDirectory: string;
  manifestPath: string;
}>;

function captureDirectory(hostname: string, now: Date): string {
  const host = hostname.replace(/[^a-z0-9.-]+/giu, '-').replace(/^-+|-+$/gu, '').slice(0, 60) || 'target';
  const timestamp = now.toISOString().replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z');
  return `~/whoisleuth-capture-${host}-${timestamp}`;
}

export function buildLocalRenderedCaptureHandoff(
  incidentUrl: unknown,
  now: Date = new Date(),
  shell: CommandShell = 'posix',
): LocalRenderedCaptureHandoff {
  const parsed = parseIncidentUrlContext(incidentUrl);
  if (!parsed) throw new Error('A retained absolute HTTP(S) Incident URL is required for rendered capture.');
  const url = new URL(parsed.exactUrl);
  if (url.port) {
    throw new Error('Local rendered capture does not support a non-default target port.');
  }
  const outputDirectory = captureDirectory(parsed.hostname, now);
  const target = quoteCommandArgument(parsed.exactUrl, shell, MAX_CASE_INCIDENT_URL_LENGTH);
  // Avoid a batch shim reinterpreting URL characters. Native executables
  // also need the home directory expanded explicitly in PowerShell.
  const executable = shell === 'powershell'
    ? 'node ./node_modules/@slicedearth/whoisleuth-web-capture/runtime/packages/web-capture/bin/whoisleuth-capture.mjs'
    : './node_modules/.bin/whoisleuth-capture';
  const destination = shell === 'powershell' ? `"$HOME/${outputDirectory.slice(2)}"` : outputDirectory;
  return Object.freeze({
    command: `${executable} ${target} --output-dir ${destination} --authorize-rendered-capture`,
    exactUrl: parsed.exactUrl,
    hostname: parsed.hostname,
    outputDirectory,
    manifestPath: `${outputDirectory}/manifest.json`,
  });
}
