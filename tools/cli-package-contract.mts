// Dependency-free report identity and resource bounds shared by assembly and
// registry verification. Importing these values does not load package builders.
export const CLI_PACKAGE_REPORT_SCHEMA = 'whoisleuth.cli-package-check';
export const CLI_PACKAGE_REPORT_VERSION = 3;
export { CLI_SOURCE_EXECUTABLE } from './cli-source-executable.mts';

export const CLI_PACKAGE_SUPPORT_FILES = Object.freeze([
  ['packages/cli/README.md', 'README.md'],
  ['docs/cli.md', 'docs/cli.md'],
  ['docs/cli-lookup.md', 'docs/cli-lookup.md'],
  ['docs/cli-specialist.md', 'docs/cli-specialist.md'],
  ['docs/cli-collection.md', 'docs/cli-collection.md'],
  ['docs/cli-cases.md', 'docs/cli-cases.md'],
  ['docs/cli-packages.md', 'docs/cli-packages.md'],
  ['docs/cli-workflows.md', 'docs/cli-workflows.md'],
  ['docs/cli-automation.md', 'docs/cli-automation.md'],
  ['docs/cli-reference.md', 'docs/cli-reference.md'],
  ['docs/contextual-reviews.md', 'docs/contextual-reviews.md'],
  ['docs/offline-intake-context.md', 'docs/offline-intake-context.md'],
  ['docs/infrastructure-observations.md', 'docs/infrastructure-observations.md'],
  ['DISCLOSURE', 'DISCLOSURE'],
  ['LICENSE', 'LICENSE'],
  ['NOTICE', 'NOTICE'],
  ['SECURITY.md', 'SECURITY.md'],
  ['TRADEMARKS.md', 'TRADEMARKS.md'],
  ['LICENSES/Retire.js-Apache-2.0.txt', 'LICENSES/Retire.js-Apache-2.0.txt'],
] as const);

// Emergency work bound, not a release inventory or a refactoring budget.
// Each phase may visit at most 4,096 items; independent byte limits and process
// deadlines also apply. For tar validation this bounds header/padding overhead
// to 4 MiB (two 512-byte records per entry), in addition to unpacked file bytes.
export { MAX_PACKAGE_PROCESSING_ITEMS as MAX_CLI_PACKAGE_PROCESSING_ITEMS } from './package-resource-bounds.mts';
export const MAX_CLI_PACKAGE_PACKED_BYTES = 2 * 1024 * 1024;
// Compilation and copied support files share this finite output allowance. It
// is not tied to the source limits below or to an earlier release size.
export const MAX_CLI_PACKAGE_UNPACKED_BYTES = 16 * 1024 * 1024;
/**
 * What the CLI package may read from the repository. Program modules and the
 * guides, licences and manifests that travel with them have separate limits, so
 * neither can use the room of the other. The total is a limit of its own: a
 * change to one of the others cannot raise it. Other packages keep the shared
 * limit in package-resource-bounds.
 */
export const MAX_CLI_MODULE_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_CLI_DOCUMENT_SOURCE_BYTES = 512 * 1024;
export const MAX_CLI_TOTAL_SOURCE_BYTES = 8 * 1024 * 1024 + 512 * 1024;

export type CliPackageReport = Readonly<{
  schema: typeof CLI_PACKAGE_REPORT_SCHEMA;
  version: typeof CLI_PACKAGE_REPORT_VERSION;
  packageName: string;
  packageVersion: string;
  sourceModuleCount: number;
  packedEntryCount: number;
  packedBytes: number;
  unpackedBytes: number;
  runtimeDependencies: Readonly<Record<string, string>>;
  installedChecks: readonly string[];
  publicationEnabled: boolean;
  archiveFilename: string | null;
  archiveSha256: string | null;
}>;
