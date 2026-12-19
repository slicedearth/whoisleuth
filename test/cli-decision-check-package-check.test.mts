import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runCli } from '../cli/runner.mts';
import { checkInstalledDecisionChecks } from '../tools/cli-decision-check-package-check.mts';

test('the installed decision checks keep their separate results, redaction and strict exit status', async (context) => {
  for (const diagnostic of ['none', 'mx-changes-result', 'required-mx-drops-requirement', 'claim-prints-values', 'claim-echoes-selector', 'claim-group-reordered', 'claim-changes-state']) await context.test(diagnostic, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'whoisleuth-decision-checks-'));
    try {
      const labels: string[] = [];
      const checks = checkInstalledDecisionChecks(directory, async (args, label, expected = 0, diagnostics) => {
        let stdout = '', stderr = '';
        const deny = () => { throw new Error('A decision check attempted a network operation.'); };
        const code = await runCli(args, { stdout: { write(value) { stdout += value; } }, stderr: { write(value) { stderr += value; } },
          runUnifiedLookup: deny, safeFetch: deny, resolvePublicAddresses: deny, whoisQuery: deny, fetchHomepage: deny, collectTlsIntelligence: deny });
        assert.equal(code, expected, `${label}: ${stderr}`);
        if (diagnostics) assert.match(stderr, diagnostics); else assert.equal(stderr, '', label);
        labels.push(label);
        const result = JSON.parse(stdout);
        if (diagnostic === 'mx-changes-result' && label === 'offline passing intended MX review') result.result = { ...result.result, gate: { pass: false } };
        else if (diagnostic === 'required-mx-drops-requirement' && label === 'offline required MX mismatch') delete result.intendedChecks[0].required;
        else if (diagnostic === 'claim-prints-values' && label === 'offline matching claim check') result.claimReproduction.detail = 'mx-intended.example';
        else if (diagnostic === 'claim-echoes-selector' && label === 'offline matching claim check') result.claimReproduction.attachmentId = args.find(value => value.startsWith('--claim-file='))!.slice('--claim-file='.length);
        else if (diagnostic === 'claim-group-reordered' && label === 'offline grouped claim check') result.claimReproductions.reverse();
        else if (diagnostic === 'claim-changes-state' && label === 'offline contradicted claim check') result.state = 'changed';
        else return stdout;
        return JSON.stringify(result);
      });
      if (diagnostic === 'none') {
        await checks;
        assert.equal(labels.length, 17);
        assert.ok(labels.includes('offline recovery drill'));
        assert.ok(labels.includes('offline missing key sets'));
        assert.ok(labels.includes('offline grouped claim check'));
      } else await assert.rejects(checks, /changed|printed/u);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
