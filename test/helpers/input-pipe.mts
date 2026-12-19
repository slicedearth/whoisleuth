import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { promisify } from 'node:util';

export async function inputPipe(t: TestContext, directory: string): Promise<string> {
  if (process.platform !== 'win32') {
    const filename = join(directory, 'input.pipe');
    await promisify(execFile)('mkfifo', [filename]);
    return filename;
  }
  const filename = '\\\\.\\pipe\\input-' + randomUUID();
  let connections = 0;
  const server = createServer(socket => { connections++; socket.destroy(); });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(filename, resolve);
  });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    assert.equal(connections, 0, 'Opening a file must not contact a pipe server.');
  });
  return filename;
}
