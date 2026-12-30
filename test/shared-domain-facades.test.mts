import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SHARED_DOMAIN_FACADES } from '../tools/verification-facade-contracts.mts';

describe('shared domain compatibility facades', () => {
  for (const [facadeFile, ownerFile] of SHARED_DOMAIN_FACADES) {
    const facadePath = `../${facadeFile}`;
    const ownerPath = `../${ownerFile}`;
    test(`${facadePath} retains every canonical runtime export identity`, async () => {
      const [facade, owner] = await Promise.all([import(facadePath), import(ownerPath)]);
      assert.deepEqual(Object.keys(facade).sort(), Object.keys(owner).sort(), facadePath);
      for (const key of Object.keys(owner)) {
        assert.strictEqual(facade[key], owner[key], `${facadePath}#${key}`);
      }
    });
  }

  test('keeps browser adapters on the shared contract identities', async () => {
    const [demo, tabContracts, localDefinitions, localManifest] = await Promise.all([
      import('../frontend/src/lib/analysis/demo-model.ts'),
      import('../packages/contracts/tab-portability.mts'),
      import('../frontend/src/lib/browser-local-data-definitions.ts'),
      import('../packages/contracts/browser-local-collection-manifest.mts'),
    ]);
    assert.strictEqual(demo.SYNTHETIC_DEMO_VERSION, tabContracts.SYNTHETIC_DEMO_VERSION);
    assert.strictEqual(demo.SYNTHETIC_DEMO_EXPORT_SCHEMA, tabContracts.SYNTHETIC_DEMO_EXPORT_SCHEMA);
    assert.deepEqual(
      localDefinitions.BROWSER_LOCAL_COLLECTIONS.map(({ id, label, schemaVersion, minimumReadableVersion, acceptsUnversionedLegacy, maximumBytes, maximumRecords, newerFormatCloses }) => (
        { id, label, schemaVersion, minimumReadableVersion, acceptsUnversionedLegacy, maximumBytes, maximumRecords, newerFormatCloses }
      )),
      localManifest.BROWSER_LOCAL_COLLECTION_MANIFEST,
    );
  });
});
