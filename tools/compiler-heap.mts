import { getHeapStatistics } from 'node:v8';

const TEST_PROJECT = 'test/tsconfig.json';
const TEST_PROJECT_HEAP_MIB = 3_072;
const HEAP_SIZE_OPTION = /(?:^|[\s"'])--[a-z_-]*(?:heap|space)[-_]size/u;

/**
 * Node options for one compiler process. The test project needs more than the
 * default heap on a computer with 8 GB of memory, so it alone gets 3 GiB there.
 * A larger default, or any heap size already chosen for Node, is left as it is.
 */
export function compilerHeapOptions(project: string, {
  heapLimitBytes = getHeapStatistics().heap_size_limit,
  execArgv = process.execArgv,
  nodeOptions = process.env.NODE_OPTIONS ?? '',
}: Readonly<{ heapLimitBytes?: number; execArgv?: readonly string[]; nodeOptions?: string }> = {}): readonly string[] {
  if (project !== TEST_PROJECT || heapLimitBytes >= TEST_PROJECT_HEAP_MIB * 1024 * 1024) return [];
  if ([nodeOptions, ...execArgv].some((option) => HEAP_SIZE_OPTION.test(option))) return [];
  return [`--max-old-space-size=${TEST_PROJECT_HEAP_MIB}`];
}
