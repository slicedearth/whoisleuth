import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createPortableOperationStore, PORTABLE_OPERATION_STATE_FILE } from '../../lib/server/portable-operation-state.mts';
import { environmentWithoutV8Coverage } from './subprocess-environment.mts';

export function startPortableOperationProcess(directory: string, ...args: string[]) {
  const child = fork(new URL(import.meta.url), [directory, ...args], {
    execArgv: ['--import', new URL('../../tools/browser-server-egress-guard.mts', import.meta.url).href],
    env: environmentWithoutV8Coverage({}),
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const exit = once(child, 'exit');
  return {
    child, exit,
    async receive() {
      const [message] = await Promise.race([once(child, 'message'), exit.then(() => assert.fail('The operation process exited before responding.'))]);
      return message as unknown;
    },
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [directory, operation, value] = process.argv.slice(2);
  assert.ok(directory && process.send && process.disconnect);
  const send = process.send.bind(process);
  const disconnect = process.disconnect.bind(process);
  const key = 'state/kev';

  if (operation === 'update') {
    const store = createPortableOperationStore(directory, 'sources');
    const { version } = await store.read(key);
    assert.ok(version && value);
    process.once('message', async message => {
      assert.equal(message, 'commit');
      send({ changed: await store.compareAndSet(key, version, value) }, () => disconnect());
    });
    send({ version });
  } else {
    assert.equal(operation, 'interrupt');
    const database = new DatabaseSync(join(directory, PORTABLE_OPERATION_STATE_FILE));
    // A small page cache makes the pending write reach disk before commit.
    database.exec('PRAGMA cache_size=4; PRAGMA cache_spill=ON; BEGIN IMMEDIATE;');
    assert.equal(database.prepare("UPDATE entries SET value = ? WHERE family = 'sources' AND key = ?")
      .run(Buffer.alloc(1024 * 1024, 120), key).changes, 1);
    process.once('disconnect', () => database.close());
    send({ awaitingCommit: true });
  }
}
