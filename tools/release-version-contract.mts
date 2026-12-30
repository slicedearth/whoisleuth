// Dependency-free identity of the release version report. Importing it does not load the check, which also runs before installation.
export const RELEASE_VERSION_CHECK_SCHEMA = 'whoisleuth.release-version-check';
export const RELEASE_VERSION_CHECK_VERSION = 2;

// Each release that is recorded has a folder of fixtures, and one file in it holds the CLI contract. The contract check
// writes these files. The release check compares them with the release tags and does not load the contract check.
export const RELEASE_FIXTURES_PATH = 'test/fixtures';
export const cliContractRecordPath = (release: string): string => `cli-release-${release}/contract.json`;
