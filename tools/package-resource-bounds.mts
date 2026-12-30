// Emergency processing bounds shared by package construction; these are not release inventory baselines.
export const MAX_PACKAGE_PROCESSING_ITEMS = 4_096;
export const MAX_PACKAGE_GRAPH_BYTES = 8 * 1024 * 1024;
export const MAX_PACKAGE_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_PACKAGE_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_PACKAGE_COMPILER_CONTEXT_BYTES = 32 * 1024 * 1024;
export const MAX_PACKAGE_COMPILER_CONTEXT_FILE_BYTES = 8 * 1024 * 1024;
export const PACKAGE_PROCESS_TIMEOUT_MS = 120_000;

/** The installed CLI runner and the release report must accept the same labels. */
export function assertInstalledCliCheckLabel(label: unknown): void {
  if (typeof label !== 'string' || !label || label.length > 80) {
    throw new TypeError('An installed check label must be a string of 1 to 80 characters.');
  }
}
