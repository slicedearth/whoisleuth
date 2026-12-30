export const DOCTOR_SCHEMA = 'whoisleuth.cli.doctor';
export const DOCTOR_VERSION = 1 as const;
export const DOCTOR_SUMMARY_SCHEMA = 'whoisleuth.cli.doctor-summary';
export const DOCTOR_SUMMARY_VERSION = 1 as const;
export const CLI_UPGRADE_REPORT_SCHEMA = 'whoisleuth.cli.upgrade-report';
export const CLI_UPGRADE_REPORT_VERSION = 1 as const;
/** Releases with a recorded command contract, oldest first. A report starts from one of these. Any other release is refused, not estimated. */
export const CLI_UPGRADE_SOURCE_RELEASES = Object.freeze(['2.14.0', '3.0.0'] as const);
export type CliUpgradeSourceRelease = typeof CLI_UPGRADE_SOURCE_RELEASES[number];
