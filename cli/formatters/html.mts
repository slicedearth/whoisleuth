import { REPORT_READING_NOTE, buildLookupEvidenceReport, cleanReportText } from './evidence-report.mts';
import type { ComparisonField, LookupEvidenceReport, LookupEvidenceReportOptions, PublicationComparisonField, ReportField, ReportGroup } from './evidence-report.mts';

function escapeHtml(value: unknown, fallback = 'Not reported'): string {
  return cleanReportText(value, fallback)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Only fixed presentation tokens reach attributes. Never infer a source
// outcome from a registrar name, a score, a response code or other free text.
function stateAttribute(value: string): string {
  const state = value.toLowerCase();
  if (/^(?:complete|success|current|equivalent)$/u.test(state)) return ' data-state="reported"';
  if (/^(?:failed|error|conflict)$/u.test(state)) return ' data-state="attention"';
  if (/^(?:(?:rdap|whois|registrar|registry) )?(?:only|redacted|incomplete|partial|stale|rate limited)$/u.test(state)) return ' data-state="limited"';
  return ' data-state="neutral"';
}

const LITERAL_FIELDS = new Set([
  'Generated', 'Submitted', 'Input hostname', 'Registrable domain', 'Domain', 'Name servers',
  'Registry object ID', 'Registrar IANA ID', 'Created', 'Expires', 'Last updated', 'Fetched',
  'Observed', 'Queried', 'MX hosts', 'Origin host', 'Selected address', 'Address range',
  'CIDR ranges', 'Certificate fingerprint', 'SOA primary server', 'SOA serial',
]);

function renderFields(fields: ReportField[], diagnostics = false): string {
  const items = fields.map(({ label, value }) => {
    const status = /^(?:Source status|DNS status|Probe status|TLS status|Reconciliation)$| health$/u.test(label)
      || diagnostics && /^(?:RDAP|Registrar RDAP|WHOIS|Availability|Observed network context)$/u.test(label);
    const literal = LITERAL_FIELDS.has(label) && value !== 'Not reported';
    const attribute = status ? stateAttribute(value) : literal ? ' data-literal' : '';
    const text = escapeHtml(value);
    const content = /^https?:\/\//iu.test(text) ? text.replace(/(?<!\/)\/(?!\/)/gu, '/<wbr>') : text;
    return `<div${attribute}><dt>${escapeHtml(label)}</dt><dd>${content}</dd></div>`;
  });
  return `<dl class="fields">${items.join('')}</dl>`;
}

function renderGroups(groups: ReportGroup[]): string {
  return `<div class="card-grid">${groups.map((group) => `<section class="card"><h3>${escapeHtml(group.title)}</h3>${renderFields(group.fields)}</section>`).join('')}</div>`;
}

function renderComparison(comparison: { fields: (ComparisonField | PublicationComparisonField)[]; omitted: number }): string {
  const first = comparison.fields[0];
  if (!first) return '<p class="empty">No comparable normalised fields were published.</p>';
  const [caption, left, right] = 'rdap' in first
    ? ['Normalised registry publication comparison', 'RDAP', 'WHOIS']
    : ['Normalised registry and registrar RDAP publication comparison', 'Registry RDAP', 'Registrar RDAP'];
  const rows = comparison.fields.map(field => {
    const values = 'rdap' in field ? [field.rdap, field.whois] : [field.registry, field.registrar];
    const result = `<span${stateAttribute(field.status)}>${escapeHtml(field.status)}</span>`;
    return `<tr><th scope="row">${escapeHtml(field.label)}</th><td>${result}</td><td>${escapeHtml(values[0])}</td><td>${escapeHtml(values[1])}</td></tr>`;
  }).join('');
  const omitted = comparison.omitted
    ? `<p class="omission">${escapeHtml(comparison.omitted)} additional comparison fields omitted.</p>`
    : '';
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${caption}"><table><caption>${caption}</caption><thead><tr><th scope="col">Field</th><th scope="col">Result</th><th scope="col">${left}</th><th scope="col">${right}</th></tr></thead><tbody>${rows}</tbody></table></div>${omitted}`;
}

function formatLookupEvidenceHtml(
  document: unknown,
  options: LookupEvidenceReportOptions = {},
): string {
  const report: LookupEvidenceReport = buildLookupEvidenceReport(document, options);
  const title = `Lookup evidence report: ${report.title}`;
  // Fixed titles only. The offline report has no active links, even for navigation.
  const sections: [string, string][] = [
    ['Query', renderFields(report.query)],
    ['Assessment', renderFields(report.assessment)],
    ['Registry sources', renderGroups(report.registryGroups)],
  ];
  if (report.registrarStanding.length) sections.push(['Registrar standing', renderFields(report.registrarStanding)]);
  if (report.registryInterpretation.length) sections.push(['Registry interpretation', renderFields(report.registryInterpretation)]);
  sections.push(['Registry-source comparison', renderFields(report.comparison.health) + renderComparison(report.comparison)]);
  if (report.registrarComparison.fields.length) {
    sections.push(['Registry / registrar RDAP comparison',
      renderFields(report.registrarComparison.health) + renderComparison(report.registrarComparison)]);
  }
  sections.push(
    ['Network evidence', renderGroups(report.networkGroups)],
    ['Collection diagnostics', renderFields(report.diagnostics, true)],
    ['Limitations', `<ul>${report.limitations.map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`],
  );
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <meta name="referrer" content="no-referrer">
  <title>${escapeHtml(title)}</title>
  <style>
    :root{color-scheme:light;--paper:#f0f4f8;--sheet:#fff;--ink:#162638;--muted:#475e72;--rule:#c4d1db;--accent:#06617d;--limited:#875000;--attention:#a12c32}
    @media(prefers-color-scheme:dark){
      :root{color-scheme:dark;--paper:#0c1420;--sheet:#132131;--ink:#edf5ff;--muted:#afc5d8;--rule:#394f64;--accent:#7adef7;--limited:#ffd185;--attention:#ff9b95}
    }
    *{box-sizing:border-box;min-width:0}
    body{margin:0;background:var(--paper);color:var(--ink);font:1rem/1.55 system-ui,sans-serif;overflow-wrap:anywhere}
    main{width:min(74rem,94%);margin:auto;padding:2rem 0}
    header,.block{background:var(--sheet);padding:clamp(1rem,3vw,2rem);border:1px solid var(--rule)}
    header{border-top:.36rem solid var(--accent)}
    h1,h2,h3{line-height:1.2;margin:0 0 1rem}
    h1{font-size:clamp(1.55rem,4vw,2.5rem);letter-spacing:-.025em}
    h2{font-size:1.34rem}h3{font-size:1.08rem;color:var(--accent)}
    .eyebrow{margin:0 0 .6rem;color:var(--accent);font-size:.82rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
    .notice,.reading{max-width:80ch}.notice,.empty,.omission,footer{color:var(--muted)}
    .reading{border-left:.25rem solid var(--accent);padding-left:1rem}
    .block,footer,.contents{margin-top:1rem}
    .contents{border-top:1px solid var(--rule);padding-top:.75rem;font-size:.9rem}
    .contents ol{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,15rem),1fr));gap:.35rem 1rem;padding:0;margin:.5rem 0 0}
    .contents li{list-style-position:inside;margin:0}
    .contents li::marker,.number{color:var(--accent);font-variant-numeric:tabular-nums;font-weight:700}
    .section-title{display:flex;gap:.55rem;break-inside:avoid;break-after:avoid}.number{line-height:1.2;font-size:1.34rem}
    .fields,.card-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,26rem),1fr));gap:0 1.5rem;margin:0}
    .fields div{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:.8rem;padding:.55rem 0;border-top:1px solid var(--rule)}
    dt{color:var(--muted)}dd{margin:0}dd,td{font-size:.94rem;line-height:1.5;font-variant-numeric:tabular-nums}
    [data-literal] dd{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
    .card{margin-top:1rem}.card .fields{display:block}
    .table-scroll{margin-top:1rem;overflow:auto}
    table{width:100%;min-width:36rem;table-layout:fixed;border-collapse:collapse}
    caption{text-align:left;color:var(--muted);padding-bottom:.5rem}
    th,td{border:1px solid var(--rule);padding:.6rem;text-align:left;vertical-align:top}
    thead th{background:var(--paper)}
    [data-state]{--tone:var(--muted);--edge:dotted}
    [data-state=reported]{--tone:var(--accent);--edge:solid}
    [data-state=limited]{--tone:var(--limited);--edge:dashed}
    [data-state=attention]{--tone:var(--attention);--edge:double}
    [data-state] dd,span[data-state]{display:block;color:var(--tone);font-weight:700;border-left:.3rem var(--edge) currentColor;padding-left:.55rem}
    ul{margin:0;padding-left:1.3rem}ul li+li{margin-top:.5rem}footer{font-size:.9rem}
    @media screen and (max-width:35rem){main{padding-top:1rem}.fields div{grid-template-columns:1fr;gap:.1rem}}
    @media print{
      :root{color-scheme:light;--paper:white;--sheet:white;--ink:black;--muted:#333;--rule:#999;--accent:black;--limited:black;--attention:black}
      body,dd,td{font-size:10pt;line-height:1.35}
      main{width:100%;padding:0}header,.block{padding:.5rem 0;border:0;border-top:1pt solid}
      .contents{font-size:9pt;break-inside:avoid}.contents ol{grid-template-columns:repeat(3,1fr)}
      .block{orphans:3;widows:3}.card h3+dl>div:first-child{break-before:avoid}.block>ul{break-inside:avoid-page}
      h1{font-size:17pt}h2,.number{font-size:14pt}h3{font-size:12pt}h1,h2,h3,caption{break-after:avoid}
      .fields,.card-grid{display:block}.fields div{padding:.18rem 0;grid-template-columns:1fr 2fr}
      .fields div,tr,li{break-inside:avoid}.table-scroll{overflow:visible}table{min-width:0}
      thead{display:table-header-group}th,td{padding:.3rem}
    }
  </style>
</head>
<body>
<main>
  <header>
    <p class="eyebrow">WHOISleuth evidence</p>
    <h1>${escapeHtml(title)}</h1>
    <p class="notice">${escapeHtml(report.notice)}</p>
    <p class="reading">${escapeHtml(REPORT_READING_NOTE)}</p>
    ${renderFields(report.metadata)}
    <div class="contents"><strong>Contents</strong><ol>${sections.map(([name]) => `<li>${name}</li>`).join('')}</ol></div>
  </header>
  ${sections.map(([name, body], index) => `<section class="block" aria-label="${name}"><div class="section-title"><span class="number" aria-hidden="true">${index + 1}.</span><h2>${name}</h2></div>${body}</section>`).join('\n  ')}
  <footer>Offline, self-contained report. No scripts, forms, external resources, or active links are included.${report.attribution ? `<br>${escapeHtml(report.attribution)}` : ''}</footer>
</main>
</body>
</html>
`;
}

export { formatLookupEvidenceHtml };
export type { ComparisonField, LookupEvidenceReport, PublicationComparisonField, ReportField, ReportGroup };
