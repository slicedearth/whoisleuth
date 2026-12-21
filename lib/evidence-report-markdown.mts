import {
  MAX_REPORT_LIST_ITEMS,
  MAX_REPORT_VALUE_LENGTH,
  REPORT_READING_NOTE,
  buildLookupEvidenceReport,
  cleanReportText,
} from './evidence-report.mts';
import type {
  ComparisonField,
  LookupEvidenceReport,
  LookupEvidenceReportOptions,
  PublicationComparisonField,
  ReportField,
  ReportGroup,
} from './evidence-report.mts';

function escapeMarkdownValue(value: unknown, fallback = 'Not reported'): string {
  return cleanReportText(value, fallback)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/([\\`*_{}\[\]()#+\-.!|=~])/g, '\\$1')
    .replace(/:/g, '\\:')
    .replace(/@/g, '\\@');
}

function appendFields(lines: string[], fields: ReportField[]): void {
  for (const field of fields) lines.push(`- **${field.label}:** ${escapeMarkdownValue(field.value)}`);
}

function appendGroups(lines: string[], groups: ReportGroup[]): void {
  for (const group of groups) {
    lines.push('', `### ${group.title}`, '');
    appendFields(lines, group.fields);
  }
}

function formatLookupEvidenceMarkdown(
  document: unknown,
  options: LookupEvidenceReportOptions = {},
): string {
  const report: LookupEvidenceReport = buildLookupEvidenceReport(document, options);
  const lines = [
    `# Lookup evidence report: ${escapeMarkdownValue(report.title)}`,
    '', `> ${report.notice}`, '', REPORT_READING_NOTE, '',
  ];
  appendFields(lines, report.metadata);
  lines.push('', '## Query', '');
  appendFields(lines, report.query);
  lines.push('', '## Assessment', '');
  appendFields(lines, report.assessment);
  lines.push('', '## Registry sources');
  appendGroups(lines, report.registryGroups);
  if (report.registrarStanding.length) {
    lines.push('', '## Registrar standing', '');
    appendFields(lines, report.registrarStanding);
  }
  if (report.registryInterpretation.length) {
    lines.push('', '## Registry interpretation', '');
    appendFields(lines, report.registryInterpretation);
  }
  lines.push('', '## Registry-source comparison', '');
  appendFields(lines, report.comparison.health);
  if (!report.comparison.fields.length) {
    lines.push('- No comparable normalised fields were published.');
  } else {
    for (const field of report.comparison.fields) {
      lines.push(`- **${escapeMarkdownValue(field.label)}:** ${escapeMarkdownValue(field.status)}`,
        `  - **RDAP:** ${escapeMarkdownValue(field.rdap)}`,
        `  - **WHOIS:** ${escapeMarkdownValue(field.whois)}`);
    }
    if (report.comparison.omitted) lines.push(`- ${report.comparison.omitted} additional comparison fields omitted.`);
  }
  if (report.registrarComparison.fields.length) {
    lines.push('', '## Registry / registrar RDAP comparison', '');
    appendFields(lines, report.registrarComparison.health);
    for (const field of report.registrarComparison.fields) {
      lines.push(`- **${escapeMarkdownValue(field.label)}:** ${escapeMarkdownValue(field.status)}`,
        `  - **Registry RDAP:** ${escapeMarkdownValue(field.registry)}`,
        `  - **Registrar RDAP:** ${escapeMarkdownValue(field.registrar)}`);
    }
    if (report.registrarComparison.omitted) lines.push(`- ${report.registrarComparison.omitted} additional comparison fields omitted.`);
  }
  lines.push('', '## Network evidence');
  appendGroups(lines, report.networkGroups);
  lines.push('', '## Collection diagnostics', '');
  appendFields(lines, report.diagnostics);
  lines.push('', '## Limitations', '');
  for (const limitation of report.limitations) lines.push(`- ${limitation}`);
  if (report.attribution) {
    lines.push('', '---', '', report.attribution);
  }
  lines.push('');
  return lines.join('\n');
}

const MAX_MARKDOWN_LIST_ITEMS = MAX_REPORT_LIST_ITEMS;
const MAX_MARKDOWN_VALUE_LENGTH = MAX_REPORT_VALUE_LENGTH;

export {
  MAX_MARKDOWN_LIST_ITEMS,
  MAX_MARKDOWN_VALUE_LENGTH,
  escapeMarkdownValue,
  formatLookupEvidenceMarkdown,
};
export type {
  ComparisonField,
  LookupEvidenceReport,
  LookupEvidenceReportOptions,
  PublicationComparisonField,
  ReportField,
  ReportGroup,
};
