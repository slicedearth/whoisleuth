// Runs the product as a later 3.x release whose Watchlist store has moved on, and prints what it writes and reads. The store
// version is 10 and the store keeps one more availability. It runs in a process of its own, because the changed modules must
// not reach another test.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

const LATER = {
  'packages/contracts/workspace-portability.mts': ['export const WATCHLIST_SCHEMA_VERSION = 9;', 'export const WATCHLIST_SCHEMA_VERSION = 10;'],
  'packages/workspace/watchlist-history.mts': ["  for_sale: 'For sale',", "  for_sale: 'For sale',\n  redemption: 'In redemption',"],
} as const;
const root = new URL('../../', import.meta.url).href;
registerHooks({ load(url, context, nextLoad) {
  const loaded = nextLoad(url, context), change = LATER[url.slice(root.length) as keyof typeof LATER];
  if (!url.startsWith(root) || !change) return loaded;
  const source = String(loaded.source);
  assert.equal(source.split(change[0]).length, 2, `${url} no longer holds the text that this changes`);
  return { ...loaded, source: source.replace(change[0], change[1]) };
} });

const contracts = await import('../../packages/contracts/workspace-portability.mts');
const store = await import('../../packages/workspace/watchlist-store.mts');
const { buildWorkspaceArchive } = await import('../../packages/workspace/workspace-archive.mts');
const records = JSON.parse(readFileSync(new URL('../fixtures/cli-release-3.0.0/watchlists-v9.records.json', import.meta.url), 'utf8')) as Record<string, any>;
const NOW = '2026-12-30T00:00:00.000Z';
const refusal = async (action: () => unknown): Promise<string> => { try { await action(); return 'accepted'; } catch (error) { return String(error); } };

const exported = store.buildWatchlistExport(records, NOW), stored = JSON.parse(store.serializeWatchlistStore(records));
const later = structuredClone(records);
later['Every field'].results[0].availability = 'redemption';
const archive = await buildWorkspaceArchive({ watchlists: records }, { generatedAt: NOW });
const laterStored = JSON.parse(store.serializeWatchlistStore(later));
const report = {
  storeVersion: contracts.WATCHLIST_SCHEMA_VERSION as number, storedVersion: stored.version as number,
  exported, plan: store.packWatchlistExchange(records), archived: archive.sections.watchlists,
  archivedVersion: archive.manifest.sections.find(section => section.id === 'watchlists')!.version,
  reopened: store.normalizeWatchlistStore(stored).watchlists, imported: store.mergeWatchlistStores({}, exported).watchlists,
  exportContract: contracts.WATCHLIST_EXPORT_COMPATIBILITY,
  storedAsFile: await refusal(() => store.mergeWatchlistStores({}, stored)),
  laterValueStored: store.normalizeWatchlistStore(laterStored).watchlists['Every field']!.results[0]!.availability,
  laterValueRefused: [await refusal(() => store.buildWatchlistExport(later, NOW)), await refusal(() => store.packWatchlistExchange(later)),
    await refusal(() => buildWorkspaceArchive({ watchlists: later }, { generatedAt: NOW }))],
};
export type LaterStoreReport = typeof report;
process.stdout.write(JSON.stringify(report));
