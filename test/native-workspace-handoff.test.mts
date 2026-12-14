import { test } from 'node:test';
import { checkWorkspaceFixture, makeWorkspaceFixture } from './native-workspace-fixture.mts';

test('encrypted restore matches both Case originals by bytes despite case-only filename differences', async () => {
  await checkWorkspaceFixture(await makeWorkspaceFixture());
});
