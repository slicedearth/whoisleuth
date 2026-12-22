import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runCli } from '../cli/runner.mts';
import { checkInstalledSigningTrust } from '../tools/cli-signing-package-check.mts';

test('the installed signing packet exercises current trust states and rejects weakened package outputs', async () => {
  for (const diagnostic of ['none', 'private-key', 'legacy-shape', 'mismatch', 'policy', 'privacy', 'quiet']) {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-signing-packet-'));
    const invocations: string[] = [];
    try {
      const packet = checkInstalledSigningTrust(fileURLToPath(new URL('..', import.meta.url)), directory, async (args, label, expected = 0, reason) => {
        let stdout = '', stderr = '';
        const code = await runCli(args, { stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } } });
        assert.equal(code, expected, stderr);
        if (reason) assert.match(stderr, reason);
        else assert.equal(stderr, '');
        invocations.push(label);
        if (diagnostic === 'private-key' && label === 'offline evidence signing') return `${stdout}PRIVATE KEY`;
        if (diagnostic === 'legacy-shape' && label === 'offline signature verification') return '{}';
        if (diagnostic === 'mismatch' && label === 'offline signer key mismatch') return '{}';
        if (diagnostic === 'policy' && label === 'offline signer revoked policy') {
          const report = JSON.parse(stdout); report.trust.state = 'trusted'; return JSON.stringify(report);
        }
        if (diagnostic === 'privacy' && label === 'offline signer unknown policy') {
          const report = JSON.parse(stdout); report.note = 'Unrelated private review note'; return JSON.stringify(report);
        }
        if (diagnostic === 'quiet' && label === 'quiet signer trusted policy') return 'unexpected';
        return stdout;
      });
      if (diagnostic === 'none') {
        await packet;
        assert.deepEqual(invocations, [
          'offline evidence signing', 'offline signature verification', 'offline signer key mismatch',
          ...['trusted', 'retired', 'revoked', 'unknown'].flatMap(state => [`offline signer ${state} policy`, `quiet signer ${state} policy`]),
        ]);
      }
      else await assert.rejects(packet, /Installed (?:signing|signature|signer trust|quiet signer)/u);
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
});
