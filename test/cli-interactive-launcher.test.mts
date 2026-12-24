import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { canReadInteractiveLine, interactivePath } from '../cli/terminal-input.mts';
import { HELP_COMMANDS_BY_GROUP } from '../cli/command-reference.mts';
import { terminalDisplayWidth } from '../cli/lookup-browser-view.mts';

import {
  MAX_INTERACTIVE_ANSWER_BYTES,
  MAX_INTERACTIVE_ANSWER_SCALARS,
  boundedInteractiveAnswer,
  canLaunchInteractiveCli,
  launchInteractiveCli,
  readBoundedInteractiveLine,
} from '../cli/interactive-launcher.mts';

class LauncherInput extends EventEmitter {
  isTTY = true;
  isRaw = false;
  paused = true;
  setRawMode(value: boolean) { this.isRaw = value; }
  resume() { this.paused = false; }
  pause() { this.paused = true; }
  isPaused() { return this.paused; }
}

class LauncherOutput extends EventEmitter {
  isTTY = true;
  columns = 92;
  rows = 24;
  value = '';
  write(chunk: string) { this.value += chunk; return true; }
}

function launcherFixture() {
  return { input: new LauncherInput(), output: new LauncherOutput() };
}

function questionAnswers(values: readonly string[]) {
  let index = 0;
  return async () => values[index++] || '';
}

describe('interactive CLI launcher', () => {
  test('separates command previews and shows position when the menu is clipped or filtered', async () => {
    for (const [columns, rows] of [[40, 12], [80, 24], [120, 32]] as const) {
      for (const color of [false, true]) {
        const { input, output } = launcherFixture();
        Object.assign(output, { columns, rows });
        const pending = launchInteractiveCli({ input, output, environment: { TERM: 'xterm', NO_COLOR: color ? '' : '1' } });
        const frame = (chunk = '') => {
          if (chunk) input.emit('data', chunk);
          const raw = output.value.split('\u001b[2J\u001b[H').at(-1)!;
          assert.equal(raw.includes('\u001b['), color);
          const text = raw.replace(/\u001b\[[0-9;]+m/gu, '');
          const lines = text.split('\n');
          assert.ok(lines.length <= rows && lines.every(line => terminalDisplayWidth(line) < columns), text);
          assert.ok(text.includes('Esc cancel · q + Enter quit'));
          return text.replace(/\s+/gu, ' ');
        };
        const first = frame();
        if (rows === 12) assert.match(first, /^WHOISleuth · 1\/17 /u);
        else assert.doesNotMatch(first, /\d+\/\d+/u);
        assert.match(first, /Lookup · confirm before collecting › 1 Fast Lookup/u);
        assert.ok(first.includes('─ Equivalent: whoisleuth lookup "<target>" --fast --plan'));
        const groups = new Set<string>();
        for (const [index, key] of [...'23456789vbsirauq'].entries()) {
          const next = frame('\u001b[B');
          assert.ok(next.includes('› ' + key + ' '), next);
          if (rows === 12) assert.ok(next.startsWith(`WHOISleuth · ${index + 2}/17 `), next);
          if (rows === 32) assert.doesNotMatch(next, /\d+\/\d+/u);
          if (key === '9') assert.ok(next.includes('verify-artifact --package --pick-claim -- "<zip>"'), next);
          if (key === 'v') assert.ok(next.includes('verify-artifact -- "<file>" For ZIP, add --package before --'), next);
          assert.doesNotMatch(next, /(?<!")<\w+>/u);
          for (const title of ['Plan and discover', 'Review saved evidence', 'Command help']) {
            if (next.includes(title + ' · offline')) groups.add(title);
          }
        }
        assert.equal(groups.size, 3);
        const filtered = frame('doctor');
        assert.match(filtered, /WHOISleuth · 1\/\d+/u);
        assert.ok(filtered.includes('Equivalent: whoisleuth doctor --help'));
        const noMatch = frame('/private-example.json');
        assert.match(noMatch, /No command selected/u);
        assert.doesNotMatch(noMatch, /private-example|Equivalent:/u);
        input.emit('data', '\u0003');
        await assert.rejects(pending, { name: 'AbortError' });
      }
    }
  });

  test('filters by typing, navigates split arrow keys and only opens command help from text matches', async () => {
    for (const [chunks, expected] of [
      [['\u001b', '[', 'B', '\u001b[B', '\u001b[B\r'], ['commands']],
      [['3', '\u007f4\r'], ['commands']],
      [['doct', 'or\r'], ['doctor', '--help']],
      [['\u001b[A\r'], null],
    ] as const) {
      const { input, output } = launcherFixture();
      output.columns = 40;
      output.rows = 12;
      const pending = launchInteractiveCli({ input, output, environment: { TERM: 'xterm' } });
      assert.match(output.value, /Type to filter/u);
      output.emit('resize');
      for (const chunk of chunks) input.emit('data', chunk);
      assert.deepEqual(await pending, expected);
      assert.equal(input.isRaw, false);
      assert.equal(input.paused, true);
      assert.equal(input.listenerCount('data'), 0);
      assert.equal(output.listenerCount('resize'), 0);
      assert.ok(output.value.includes('\u001b[?1049l'));
      for (const frame of output.value.split('\u001b[2J\u001b[H').slice(1)) {
        const lines = frame.split('\u001b[?1049l')[0]!.split('\n');
        assert.ok(lines.length <= 12 && lines.every(line => terminalDisplayWidth(line) < 40));
      }
    }
  });

  test('bounded launcher search cancels cleanly on interrupted or unsupported key sequences', async () => {
    for (const chunk of ['\u001b[99~', '\u0003', 'a'.repeat(81)]) {
      const { input, output } = launcherFixture();
      const pending = launchInteractiveCli({ input, output, environment: { TERM: 'xterm' } });
      input.emit('data', chunk);
      await assert.rejects(pending, { name: chunk.startsWith('a') ? 'CliUsageError' : 'AbortError' });
      assert.equal(input.isRaw, false);
      assert.equal(output.listenerCount('resize'), 0);
      assert.ok(output.value.endsWith('\u001b[?1049l'));
    }
  });

  test('previews a shell-safe command with compatible flags without returning executable arguments', async () => {
    const preview = async (answers: readonly string[]) => {
      const { input, output } = launcherFixture();
      const argv = await launchInteractiveCli({ input, output, question: questionAnswers(['b', ...answers]), environment: { TERM: 'xterm' } });
      assert.equal(argv, null);
      return output.value;
    };
    const lookup = await preview(['lookup', 'posix', 'example.test', '--deep', '--fast', '--plan', '--observer', "Sam's $(value)", '']);
    assert.match(lookup, /Choose a compatible option/u);
    assert.match(lookup, /Preview only · POSIX shell · nothing executed\nIf run: offline/u);
    assert.ok(lookup.endsWith(`whoisleuth 'lookup' '--deep' '--plan' '--observer' 'Sam'"'"'s $(value)' 'example.test'\n`));
    const view = await preview(['view', 'powershell', '"C:\\Saved Files\\Sam\'s file.json"', '--json', 'undo', '--plain', '']);
    assert.doesNotMatch(view.slice(view.lastIndexOf('If run:')), /--(?:browse|previous|source-cache|source-digest)/u);
    assert.ok(view.endsWith("& whoisleuth 'view' '--plain' 'C:\\Saved Files\\Sam''s file.json'\n"));
    assert.doesNotMatch(await preview(['lookup', '', 'example.test', 'q']), /If run:/u);
    const requirement = await preview(['lookup', 'posix', 'example.test', '--save-lookup', 'saved.json', '', '--browse', '']);
    assert.match(requirement, /Needed: --browse/u);
    assert.match(requirement, /Cannot preview: --save-lookup requires --browse/u);
    assert.match(requirement, /If run: network requests possible/u);
  });

  test('starts with numbered choices and keeps a masked draft as inputs and flags change', async () => {
    for (const columns of [40, 100]) {
      const { input, output } = launcherFixture();
      output.columns = columns;
      const answers = ['b', '3', 'posix', 'private-a.json', 'private-b.json', '--output', 'private-c.json', 'undo', 'q'];
      const frames: string[] = [];
      const result = await launchInteractiveCli({ input, output, environment: { TERM: 'xterm' }, question: async prompt => {
        frames.push(output.value + prompt);
        output.value = '';
        return answers.shift()!;
      } });
      assert.equal(result, null);
      assert.equal(answers.length, 0);
      assert.match(frames[1]!, /1  lookup[\s\S]+2  view[\s\S]+3  diff[\s\S]+Esc or q cancels/u);
      assert.match(frames[4]!, /Arguments: sources ×1/u);
      assert.match(frames[5]!, /Draft: diff · posix\nArguments: sources ×2\nSelected: none/u);
      assert.match(frames[7]!, /Selected: --output\nEnter previews · Esc or q cancels/u);
      assert.match(frames[8]!, /Selected: none/u);
      assert.doesNotMatch(frames.join(''), /private-|If run:/u);
      const lists = frames.filter(frame => frame.includes('Available:'));
      assert.equal(lists.length, 3);
      for (const frame of lists) {
        const flags = frame.split('Available:\n')[1]!.split('\nDraft:')[0]!;
        assert.ok(flags.split('\n').every(line => line.startsWith('  --') && terminalDisplayWidth(line) < columns));
        if (columns === 100) assert.match(flags, /--\S+ {2,}--/u);
      }
    }
  });

  test('cancels from a command search, shell, positional or option value without a preview', async () => {
    for (const answers of [['q'], ['view', 'q'], ['1', 'posix', 'q'], ['1', 'posix', 'example.test', '--observer', 'q']]) {
      const { input, output } = launcherFixture();
      assert.equal(await launchInteractiveCli({
        input, output, question: questionAnswers(['b', ...answers]), environment: { TERM: 'xterm' },
      }), null);
      assert.doesNotMatch(output.value, /If run:|whoisleuth '/u);
    }
  });

  test('treats a quoted or dropped path as one literal and rejects ambiguous selections', async () => {
    assert.equal(interactivePath('"C:\\My Files\\a.json" '), 'C:\\My Files\\a.json');
    assert.equal(interactivePath("'/Saved Files/$(literal).json' "), '/Saved Files/$(literal).json');
    assert.equal(interactivePath('/Saved\\ Files/a\\ \\(copy\\).json '), '/Saved Files/a (copy).json');
    assert.equal(interactivePath('~/folder/$NAME.json'), '~/folder/$NAME.json');
    for (const value of ['"unfinished', '"one" "two"', '""', 'https://example.test/a', '\\\\server\\file', 'bad\npath']) {
      assert.throws(() => interactivePath(value), { name: 'CliUsageError' });
    }
    assert.deepEqual(await launchInteractiveCli({
      ...launcherFixture(), question: questionAnswers(['6', '"-one file.json"', '/Saved\\ Files/two.json']), environment: { TERM: 'xterm' },
    }), ['diff', '--browse', '--', '-one file.json', '/Saved Files/two.json']);
  });

  test('opens offline help by task, returns to the launcher and requires a named file for verification', async () => {
    const run = async (...answers: string[]) => {
      const terminal = launcherFixture();
      const argv = await launchInteractiveCli({ ...terminal, environment: { TERM: 'xterm' }, question: questionAnswers(answers) });
      assert.match(terminal.output.value, /registration first, DNS fallback for domains/u);
      assert.doesNotMatch(terminal.output.value, /--private|private\.zip|Start this collection/u);
      return argv;
    };
    for (const group of Object.keys(HELP_COMMANDS_BY_GROUP) as (keyof typeof HELP_COMMANDS_BY_GROUP)[]) {
      assert.deepEqual(await run(group[0]!, '1'), [HELP_COMMANDS_BY_GROUP[group][0], '--help']);
    }
    assert.deepEqual(await run('i', 'b', 's', '--browse'), ['commands', '--find', '--browse']);
    assert.deepEqual(await run('i', '', 's', '--browse'), ['commands', '--find', '--browse']);
    assert.equal(await run('a', 'q'), null);
    assert.equal(await run('s', ''), null);
    assert.equal(await run('v', ''), null);
    await assert.rejects(run('v', '-'), /named local file/u);
  });

  test('selects the full verifier from file bytes rather than the name without printing the path', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'launcher-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const { PUBLIC_EXAMPLE: evidence } = await import('../frontend/src/lib/generated/public-example-outputs/claim-check-package.ts');
    const { PUBLIC_EXAMPLE: saved } = await import('../frontend/src/lib/generated/public-example-outputs/saved-lookup-earlier.ts');
    const zip = join(dir, 'private archive.json'), lookup = join(dir, 'private lookup');
    const input = join(dir, 'other.zip');
    await writeFile(zip, Buffer.from(evidence.binaryBase64, 'base64'));
    await writeFile(lookup, saved.content);
    await writeFile(input, '{}');
    const { input: terminal, output } = launcherFixture();
    const verify = (path: string) => launchInteractiveCli({
      input: terminal, output, environment: { TERM: 'xterm' }, question: questionAnswers(['v', path]),
    });
    assert.deepEqual(await verify(zip), ['verify-artifact', '--package', '--', zip]);
    assert.deepEqual(await verify(lookup), ['verify-artifact', '--', lookup]);
    assert.deepEqual(await verify(input), ['verify-artifact', '--', input]);
    await writeFile(input, '');
    await assert.rejects(verify(input), /non-empty regular file/u);
    await assert.rejects(verify(dir), /regular file|local file/u);
    await assert.rejects(verify(join(dir, 'missing')), { message: 'Could not open the saved file. Choose a readable local file, not a link or folder.' });
    assert.ok(!output.value.includes(dir));
  });

  test('at 40 by 12 the shortcuts and each page of command help fit above the prompt', async () => {
    for (const group of Object.keys(HELP_COMMANDS_BY_GROUP) as (keyof typeof HELP_COMMANDS_BY_GROUP)[]) {
      const terminal = launcherFixture();
      terminal.output.columns = 40;
      terminal.output.rows = 12;
      const pages: string[] = [];
      let answered = 0;
      const argv = await launchInteractiveCli({
        ...terminal, environment: { TERM: 'xterm' },
        question: async prompt => {
          const frame = terminal.output.value;
          terminal.output.value = '';
          const lines = (frame + prompt).split('\n');
          assert.ok(lines.length <= 12, frame);
          assert.ok(lines.every(line => terminalDisplayWidth(line) < 40), frame);
          assert.ok(++answered < 40);
          if (answered === 1) {
            assert.match(frame, /Fast Lookup.*Deep Lookup/u);
            assert.match(frame, /Verify a file/u);
            return group[0]!;
          }
          pages.push(frame);
          const count = Number(frame.match(/Help · \w+ · \d+\/(\d+)/u)?.[1]);
          assert.ok(count > 1);
          if (pages.length < count) return 'n';
          if (pages.length === count) return 'p';
          assert.equal(frame, pages.at(-3));
          return 'q';
        },
      });
      assert.equal(argv, null);
      for (const command of HELP_COMMANDS_BY_GROUP[group]) assert.ok(pages.join('').includes(`  ${command} [`), command);
    }
  });

  test('routes offline saved review and comparison to the existing browser without a collection confirmation', async () => {
    for (const [answers, expected] of [
      [['5', '-retained.json'], ['view', '--browse', '--', '-retained.json']],
      [['6', 'left.json', 'right.json'], ['diff', '--browse', '--', 'left.json', 'right.json']],
      [['7'], ['review-evidence', '--assist-proof', 'ct']],
      [['8'], ['review-evidence', '--assist-proof', 'timestamp']],
      [['9', '-review.zip'], ['verify-artifact', '--package', '--pick-claim', '--', '-review.zip']],
    ]) {
      assert.deepEqual(await launchInteractiveCli({ ...launcherFixture(), question: questionAnswers(answers!), environment: { TERM: 'xterm' } }), expected);
    }
  });
  test('bounded line prompts do not inherit full-screen browser dimensions', () => {
    const { input, output } = launcherFixture();
    output.columns = 20;
    output.rows = 4;
    assert.equal(canReadInteractiveLine(input, output, { TERM: 'dumb' }), true);
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'dumb' }), false);
    assert.equal(canReadInteractiveLine(input, output, { CI: '1' }), false);
    input.isTTY = false;
    assert.equal(canReadInteractiveLine(input, output, {}), false);
  });
  test('requires the complete evidence-browser terminal capability boundary', () => {
    const { input, output } = launcherFixture();
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'xterm-256color' }), true);

    input.isTTY = false;
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'xterm-256color' }), false);
    input.isTTY = true;
    output.isTTY = false;
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'xterm-256color' }), false);
    output.isTTY = true;
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'dumb' }), false);
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'xterm', CI: '1' }), false);
    output.columns = 39;
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'xterm' }), false);
    output.columns = 92;
    output.rows = 11;
    assert.equal(canLaunchInteractiveCli(input, output, { TERM: 'xterm' }), false);
  });

  test('returns ordinary explicit argv for confirmed Fast and Deep lookups', async () => {
    const fast = launcherFixture();
    assert.deepEqual(await launchInteractiveCli({
      ...fast,
      environment: { TERM: 'xterm' },
      question: questionAnswers(['1', 'example.test', 'y']),
    }), ['lookup', 'example.test', '--fast', '--browse']);
    assert.match(fast.output.value, /Fast Lookup/u);
    assert.match(fast.output.value, /Mode: Fast/u);
    assert.match(fast.output.value, /Domain evidence \(conditional\)/u);
    assert.match(fast.output.value, /normalised target is sent/u);
    assert.match(fast.output.value, /Network requests made: no/u);
    assert.match(fast.output.value, /Collection requires network: yes/u);

    const deep = launcherFixture();
    assert.deepEqual(await launchInteractiveCli({
      ...deep,
      environment: { TERM: 'xterm' },
      question: questionAnswers(['2', 'example.test', 'yes']),
    }), ['lookup', 'example.test', '--deep', '--browse']);
    assert.match(deep.output.value, /Deep Lookup/u);
    assert.match(deep.output.value, /Mode: Deep/u);
    assert.match(deep.output.value, /Registrar RDAP \(conditional\)/u);
    assert.match(deep.output.value, /bounded DNS, HTTP, TLS/u);
    assert.match(deep.output.value, /Collection requires network: yes/u);
  });

  test('keeps commands and workflow planning offline and defaults collection confirmation to no', async () => {
    const commands = launcherFixture();
    assert.deepEqual(await launchInteractiveCli({
      ...commands,
      environment: { TERM: 'xterm' },
      question: questionAnswers(['4']),
    }), ['commands']);

    const workflow = launcherFixture();
    assert.deepEqual(await launchInteractiveCli({
      ...workflow,
      environment: { TERM: 'xterm' },
      question: questionAnswers(['3', '1', 'example.test']),
    }), ['workflow-plan', 'domain-triage', 'example.test']);

    const cancelled = launcherFixture();
    assert.equal(await launchInteractiveCli({
      ...cancelled,
      environment: { TERM: 'xterm' },
      question: questionAnswers(['1', 'example.test', '']),
    }), null);
  });

  test('recovers from mistakes but never retries collection confirmation', async () => {
    const run = async (answers: string[]) => {
      const fixture = launcherFixture();
      const result = await launchInteractiveCli({ ...fixture, environment: { TERM: 'xterm' }, question: questionAnswers(answers) });
      return { result, text: fixture.output.value };
    };
    const declined = await run(['0', '2', 'note.json', 'example.test', 'maybe', 'y']);
    assert.equal(declined.result, null);
    assert.match(declined.text, /Choose a listed number/u);
    assert.match(declined.text, /Closed without starting collection/u);
    assert.doesNotMatch(declined.text, /note\.json/u);
    assert.match((await run([''])).text, /Closed without/u);
    assert.deepEqual((await run(['3', '0', '1', 'example.test'])).result, ['workflow-plan', 'domain-triage', 'example.test']);
    await assert.rejects(run(['0', '0', '0', '1', 'example.test', 'y']), /Choose a listed number/u);
  });

  test('rejects ambiguous targets, invalid selections, controls, and over-bound answers', async () => {
    const ambiguous = launcherFixture();
    await assert.rejects(launchInteractiveCli({
      ...ambiguous,
      environment: { TERM: 'xterm' },
      question: questionAnswers(['1', 'report.json']),
    }), /unambiguous domain/u);

    const invalid = launcherFixture();
    await assert.rejects(launchInteractiveCli({
      ...invalid,
      environment: { TERM: 'xterm' },
      question: questionAnswers(['9']),
    }), { name: 'CliUsageError' });

    assert.throws(() => boundedInteractiveAnswer('safe\u202eunsafe'), /bounded text/u);
    assert.throws(() => boundedInteractiveAnswer('safe\u009bunsafe'), /bounded text/u);
    for (const character of ['\u00ad', '\u034f', '\u180e', '\u200d', '\u2060', '\ufe0f']) {
      assert.throws(() => boundedInteractiveAnswer(`safe${character}unsafe`), /bounded text/u);
    }
    assert.throws(
      () => boundedInteractiveAnswer('界'.repeat(Math.floor(MAX_INTERACTIVE_ANSWER_BYTES / 3) + 2)),
      /bounded text/u,
    );
    assert.throws(
      () => boundedInteractiveAnswer('x'.repeat(MAX_INTERACTIVE_ANSWER_SCALARS + 1)),
      /bounded text/u,
    );
  });

  test('reads one bounded raw line and restores raw, paused, and listener state', async () => {
    const { input, output } = launcherFixture();
    const reading = readBoundedInteractiveLine('Target: ', { input, output });
    assert.equal(input.isRaw, true);
    assert.equal(input.paused, false);
    input.emit('data', 'example.tesx');
    input.emit('data', '\u007ft\r');
    assert.equal(await reading, 'example.test');
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
    assert.equal(input.listenerCount('end'), 0);
    assert.equal(output.value, 'Target: example.tesx\b \bt\n');
  });

  test('backspace removes one grapheme and clears its terminal cells across chunks', async () => {
    for (const [glyph, erase] of [['e\u0301', '\b \b'], ['界', '\b\b  \b\b'], ['😀', '\b\b  \b\b']] as const) {
      const { input, output } = launcherFixture();
      const reading = readBoundedInteractiveLine('Target: ', { input, output });
      for (const byte of Buffer.from('a' + glyph)) input.emit('data', Buffer.from([byte]));
      input.emit('data', '\u007fb\r');
      assert.equal(await reading, 'ab');
      assert.equal(output.value, 'Target: a' + glyph + erase + 'b\n');
    }
  });

  test('decodes UTF-8 scalars split across terminal chunks and rejects malformed sequences', async () => {
    for (const character of ['é', '界', '😀']) {
      const { input, output } = launcherFixture();
      const reading = readBoundedInteractiveLine('Value: ', { input, output });
      const encoded = Buffer.from(character);
      for (const byte of encoded) input.emit('data', Buffer.from([byte]));
      input.emit('data', Buffer.from('\r'));
      assert.equal(await reading, character);
      assert.equal(output.value, `Value: ${character}\n`);
    }

    const malformed = launcherFixture();
    const reading = readBoundedInteractiveLine('Value: ', malformed);
    malformed.input.emit('data', Buffer.from([0xe7]));
    malformed.input.emit('data', Buffer.from('\r'));
    await assert.rejects(reading, /bounded text without control characters/u);
    assert.equal(malformed.input.listenerCount('data'), 0);

    const c1Control = launcherFixture();
    const rejected = readBoundedInteractiveLine('Value: ', c1Control);
    c1Control.input.emit('data', Buffer.from('\u009b'));
    await assert.rejects(rejected, /bounded text without control characters/u);
    assert.equal(c1Control.output.value, 'Value: ');

    const defaultIgnorable = launcherFixture();
    const defaultIgnorableReading = readBoundedInteractiveLine('Value: ', defaultIgnorable);
    defaultIgnorable.input.emit('data', Buffer.from('\u00ad'));
    await assert.rejects(defaultIgnorableReading, /bounded text without control characters/u);
    assert.equal(defaultIgnorable.output.value, 'Value: ');
  });

  test('aborts without retaining partial input and still restores terminal state', async () => {
    const { input, output } = launcherFixture();
    const reading = readBoundedInteractiveLine('Target: ', { input, output });
    input.emit('data', 'partial');
    input.emit('data', '\u0003');
    await assert.rejects(reading, { name: 'AbortError' });
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
    assert.equal(input.listenerCount('end'), 0);
  });

  test('settles with both the original failure and a terminal cleanup failure', async () => {
    const { input, output } = launcherFixture();
    const originalSetRawMode = input.setRawMode.bind(input);
    input.setRawMode = (enabled: boolean) => {
      if (!enabled) throw new Error('fixture raw restore failure');
      originalSetRawMode(enabled);
    };
    const reading = readBoundedInteractiveLine('Target: ', { input, output });
    input.emit('data', '\u0003');
    await assert.rejects(reading, /Aborted; terminal cleanup also failed: fixture raw restore failure/u);
    assert.equal(input.listenerCount('data'), 0);
    assert.equal(input.listenerCount('end'), 0);
  });

  test('attaches listeners before resume can flush buffered input', async () => {
    const { input, output } = launcherFixture();
    input.resume = () => {
      input.paused = false;
      input.emit('data', Buffer.from('ready\r'));
    };
    assert.equal(await readBoundedInteractiveLine('Value: ', { input, output }), 'ready');
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('restores state when the signal aborts during raw-mode setup', async () => {
    const { input, output } = launcherFixture();
    const controller = new AbortController();
    const originalSetRawMode = input.setRawMode.bind(input);
    input.setRawMode = (enabled: boolean) => {
      originalSetRawMode(enabled);
      if (enabled) controller.abort();
    };
    await assert.rejects(readBoundedInteractiveLine('Value: ', {
      input, output, signal: controller.signal,
    }), { name: 'AbortError' });
    assert.equal(input.isRaw, false);
    assert.equal(input.paused, true);
    assert.equal(input.listenerCount('data'), 0);
  });

  test('rejects an over-bound chunk before decoding or echoing it', async () => {
    const { input, output } = launcherFixture();
    const reading = readBoundedInteractiveLine('Value: ', { input, output });
    input.emit('data', Buffer.alloc(MAX_INTERACTIVE_ANSWER_BYTES + 1, 0x61));
    await assert.rejects(reading, /bounded text without control characters/u);
    assert.equal(output.value, 'Value: ');
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount('data'), 0);
  });
});
