import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { readBoundedRegularFileWithin } from '../lib/bounded-file.mts';
import { boundedJsonLimitsForBytes, parseBoundedJsonObject } from '../packages/analysis/bounded-json.mts';
import {
  definePrivacyDataFlowCatalogue,
  serialisePrivacyDataFlowCatalogue,
  type PrivacyDataFlowCatalogue,
} from '../packages/contracts/privacy-data-flow-catalogue.mts';
import {
  MAX_PRIVACY_CATALOGUE_RETAINED_ARTIFACT_BYTES,
  PRIVACY_CATALOGUE_FIXTURE_FILE,
  PRIVACY_CATALOGUE_JSON_FILE,
  renderPrivacyCatalogueFixtureMetadata,
} from './privacy-data-flow-catalogue.mts';
import { PRIVACY_DATA_FLOW_CATALOGUE, renderPrivacyDataFlowCatalogueJson } from './privacy-data-flow-catalogue-renderer.mts';

function withoutCliDisplayText(catalogue: PrivacyDataFlowCatalogue) {
  return {
    ...catalogue,
    cliOperationFlows: catalogue.cliOperationFlows.map(({ title: _title, requestPurpose: _purpose, nonInferences, ...contract }) => ({
      ...contract,
      // boundaryFields puts the invariant first; the CLI reference prose is
      // next. Keep the list length and every other limitation and variant.
      nonInferences: nonInferences.map((text, index) => index === 1 ? null : text),
    })),
  };
}

/** Prove only this generated pair is presentation-only. Its source files
 * still take their ordinary dependency and contract checks. */
export async function privacyCatalogueWordingPaths(paths: readonly string[], base: string, repositoryRoot: string): Promise<readonly string[]> {
  if (!paths.includes(PRIVACY_CATALOGUE_JSON_FILE) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(base)) return [];
  const bound = MAX_PRIVACY_CATALOGUE_RETAINED_ARTIFACT_BYTES;
  const readHead = new TextDecoder('utf-8', { fatal: true });
  const readBase = (file: string) => readHead.decode(execFileSync('git', ['cat-file', 'blob', `${base}:${file}`],
    { cwd: repositoryRoot, maxBuffer: bound, timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] }));
  const readWorking = async (file: string) => readHead.decode(await readBoundedRegularFileWithin(repositoryRoot, file,
    { minimumBytes: 1, maximumBytes: bound, label: 'Generated privacy catalogue' }));
  try {
    const before = readBase(PRIVACY_CATALOGUE_JSON_FILE);
    const after = await readWorking(PRIVACY_CATALOGUE_JSON_FILE);
    if (before === after || after !== renderPrivacyDataFlowCatalogueJson()) return [];
    if (readBase(PRIVACY_CATALOGUE_FIXTURE_FILE) !== renderPrivacyCatalogueFixtureMetadata(before)
      || await readWorking(PRIVACY_CATALOGUE_FIXTURE_FILE) !== renderPrivacyCatalogueFixtureMetadata(after)) return [];
    const previous = definePrivacyDataFlowCatalogue(parseBoundedJsonObject(before, {
      label: 'Base privacy catalogue', maximumBytes: bound, limits: boundedJsonLimitsForBytes(bound),
    }));
    if (serialisePrivacyDataFlowCatalogue(previous) !== before
      || !isDeepStrictEqual(withoutCliDisplayText(previous), withoutCliDisplayText(PRIVACY_DATA_FLOW_CATALOGUE))) return [];
    return paths.filter(file => file === PRIVACY_CATALOGUE_JSON_FILE || file === PRIVACY_CATALOGUE_FIXTURE_FILE);
  } catch {
    // Missing revision, malformed content, stale generation and unreadable
    // inputs must all keep the conservative dependency plan.
    return [];
  }
}
