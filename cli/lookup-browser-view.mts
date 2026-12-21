import type { UnknownRecord } from './saved-lookup.mts';
import type { CliLookupDiffDocument } from './lookup-diff.mts';
import { formatTerminalLookup, safeTerminalValue } from './formatters/terminal.mts';
import { formatSavedLookupFreshness } from './formatters/terminal-shared.mts';
import {
  BULK_DOMAIN_COMPARISON_FOCUSES, bulkComparisonStateInFocus, unresolvedBulkComparisonCount, type BulkDomainComparisonFocus,
} from '../packages/investigation/bulk-domain-comparison.mts';
import {
  presentTerminalOutput,
  tone,
  terminalCharacterWidth,
  wrapTerminalOutput,
  type TerminalEnvironment,
  type TerminalPalette,
} from './terminal-presentation.mts';

import { MIN_LOOKUP_BROWSER_HEIGHT, MIN_LOOKUP_BROWSER_WIDTH } from './terminal-input.mts';

const MAX_LOOKUP_BROWSER_HEIGHT = 80;
const MAX_LOOKUP_BROWSER_PANELS = 16;
const MAX_LOOKUP_BROWSER_SEARCH_BYTES = 256;
const MAX_LOOKUP_BROWSER_SEARCH_SCALARS = 80;
const MAX_LOOKUP_BROWSER_SEARCH_MATCHES = 256;
const ANSI_SEQUENCE_RE = /\u001b\[[0-?]*[ -/]*[@-~]/gu;

type LookupBrowserPanel = Readonly<{
  id: string;
  label: string;
  lines: readonly string[];
}>;

type LookupBrowserCollectionSource = Readonly<{
  source: string;
  state: string;
  complete: boolean;
  truncated: boolean;
  limitation: string | null;
}>;

type LookupBrowserSearchMatch = Readonly<{
  panelIndex: number;
  lineIndex: number;
  contentOffset: number;
  heading: boolean;
}>;

type LookupBrowserFrame = Readonly<{
  value: string;
  scrollOffset: number;
  maximumScrollOffset: number;
  pageSize: number;
  totalBodyLines: number;
}>;

function boundedHeight(value: unknown): number {
  const height = Number(value);
  if (!Number.isSafeInteger(height)) return 24;
  return Math.max(MIN_LOOKUP_BROWSER_HEIGHT, Math.min(MAX_LOOKUP_BROWSER_HEIGHT, height));
}

function panelId(value: string, index: number): string {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '');
  return normalized || `panel-${index + 1}`;
}

function terminalDisplayWidth(value: string): number {
  return Array.from(value.replace(ANSI_SEQUENCE_RE, ''))
    .reduce((total, character) => total + terminalCharacterWidth(character), 0);
}

function hardWrapTerminalLine(line: string, width: number): string[] {
  if (!line || terminalDisplayWidth(line) <= width) return [line];
  const lines: string[] = [];
  let current = '';
  let currentWidth = 0;
  for (const character of line) {
    const characterWidth = terminalCharacterWidth(character);
    if (current && currentWidth + characterWidth > width) {
      lines.push(current);
      current = '';
      currentWidth = 0;
    }
    current += character;
    currentWidth += characterWidth;
  }
  if (current || !lines.length) lines.push(current);
  return lines;
}

function clipTerminalLine(line: string, width: number): string {
  if (terminalDisplayWidth(line) <= width) return line;
  const maximumContentWidth = Math.max(1, width - 1);
  let clipped = '';
  let clippedWidth = 0;
  for (const character of line) {
    const characterWidth = terminalCharacterWidth(character);
    if (clippedWidth + characterWidth > maximumContentWidth) break;
    clipped += character;
    clippedWidth += characterWidth;
  }
  return `${clipped}…`;
}

function wrapLookupBrowserLines(value: string, width: number): string[] {
  const softlyWrapped = wrapTerminalOutput(`${value}\n`, width).replace(/\n$/u, '').split('\n');
  return softlyWrapped.flatMap((line) => hardWrapTerminalLine(line, width));
}

function buildLookupBrowserPanels(document: UnknownRecord): LookupBrowserPanel[] {
  const blocks = formatTerminalLookup(document, { detail: 'verbose' })
    .trimEnd()
    .split(/\n\n/gu)
    .slice(0, MAX_LOOKUP_BROWSER_PANELS);
  return blocks.flatMap((block, index) => {
    const [heading, ...lines] = block.split('\n');
    if (!heading?.endsWith(':') || lines.length === 0) return [];
    const label = heading.slice(0, -1);
    return [Object.freeze({
      id: panelId(label, index),
      label,
      lines: Object.freeze(lines),
    })];
  });
}

/** Saved Lookup diff review focus: every row, only recorded differences, or only unresolved rows. */
type LookupDiffFocus = BulkDomainComparisonFocus;
const LOOKUP_DIFF_FOCUS_ORDER = BULK_DOMAIN_COMPARISON_FOCUSES;
const LOOKUP_DIFF_FOCUS_LABELS: Readonly<Record<LookupDiffFocus, string>> = Object.freeze({
  all: 'All rows', differences: 'Differences', unresolved: 'Unresolved',
});

/**
 * Panels for one saved Lookup diff in a review focus. The comparison is never recalculated: rows keep their existing
 * states, and the overview always keeps every count, so an empty Differences view does not read as equivalence.
 */
function buildLookupDiffBrowserPanels(document: CliLookupDiffDocument, focus: LookupDiffFocus = 'all'): LookupBrowserPanel[] {
  const rows = document.comparison.rows.filter((row) => bulkComparisonStateInFocus(row.state, focus));
  const unresolved = unresolvedBulkComparisonCount(document.comparison.counts);
  const panels: LookupBrowserPanel[] = [{
    // The totals and any empty-view note come first, so they fit the smallest supported terminal.
    id: 'overview', label: 'Overview', lines: [
      `Rows: ${document.comparison.rows.length} · different: ${document.comparison.counts.different} · unresolved: ${unresolved}`,
      ...(focus === 'differences' && !rows.length
        ? [`No row is recorded as different. That is not equivalence: ${unresolved} row${unresolved === 1 ? ' is' : 's are'} unresolved.`] : []),
      `Showing: ${LOOKUP_DIFF_FOCUS_LABELS[focus]}${focus === 'all' ? '' : ` (${rows.length} of ${document.comparison.rows.length} rows)`} · f changes focus`,
      '',
      `Left: ${safeTerminalValue(document.left.domain)} · ${safeTerminalValue(document.left.generatedAt)}`,
      `Right: ${safeTerminalValue(document.right.domain)} · ${safeTerminalValue(document.right.generatedAt)}`,
      ...(document.freshnessReference ? [`Freshness clock: ${formatSavedLookupFreshness(document.comparison.freshness)}`] : []),
      ...Object.entries(document.comparison.counts).map(([state, count]) => `${state.replaceAll('_', ' ')}: ${count}`),
      '', ...document.limitations.map((value) => safeTerminalValue(value)),
    ],
  }];
  for (const category of new Set(rows.map((row) => row.category))) {
    panels.push({
      id: category, label: `${category[0]!.toUpperCase()}${category.slice(1)}`,
      lines: rows.filter((row) => row.category === category).flatMap((row) => [
        `${safeTerminalValue(row.label)} [${row.state.replaceAll('_', ' ')}]`,
        `  Left: ${safeTerminalValue(row.left)}`,
        `  Right: ${safeTerminalValue(row.right)}`,
        `  Source: ${safeTerminalValue(row.source)}`,
        ...row.limitations.map((value) => `  ${safeTerminalValue(value)}`), '',
      ]),
    });
  }
  return panels;
}

function browserTabLine(panels: readonly LookupBrowserPanel[], activeIndex: number, width: number): string {
  const labels = panels.map((panel, index) => index === activeIndex
    ? `[${index + 1} ${panel.label}]`
    : `${index + 1} ${panel.label}`);
  const complete = labels.join('  ');
  if (terminalDisplayWidth(complete) <= width) return complete;
  // Keep the current label intact before spending columns on neighbours.
  for (const [before, after] of [[1, 1], [0, 1], [1, 0], [0, 0]] as const) {
    const start = Math.max(0, activeIndex - before);
    const end = Math.min(labels.length, activeIndex + after + 1);
    const visible = (start ? '‹  ' : '') + labels.slice(start, end).join('  ') + (end < labels.length ? '  ›' : '');
    if (terminalDisplayWidth(visible) <= width) return visible;
  }
  return clipTerminalLine(labels[activeIndex]!, width);
}

function boundedTargetLine(query: string, width: number): string {
  return clipTerminalLine(`Target  ${query}`, width);
}

function boundedBrowserDimensions(options: Readonly<{ width?: number; height?: number }>): {
  width: number;
  height: number;
} {
  return {
    width: Math.max(MIN_LOOKUP_BROWSER_WIDTH, Math.min(160, Number.isSafeInteger(options.width) ? Number(options.width) : 100)),
    height: boundedHeight(options.height),
  };
}

function boundedSearchText(value: unknown): string {
  const text = typeof value === 'string' ? value : '';
  if (Buffer.byteLength(text, 'utf8') > MAX_LOOKUP_BROWSER_SEARCH_BYTES
    || Array.from(text).length > MAX_LOOKUP_BROWSER_SEARCH_SCALARS
    || /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u.test(text)) {
    throw new RangeError(`Lookup browser search is limited to ${MAX_LOOKUP_BROWSER_SEARCH_SCALARS} characters and ${MAX_LOOKUP_BROWSER_SEARCH_BYTES} UTF-8 bytes.`);
  }
  return text;
}

function findLookupBrowserMatches(
  panels: readonly LookupBrowserPanel[],
  query: string,
): { matches: LookupBrowserSearchMatch[]; truncated: boolean } {
  const normalized = boundedSearchText(query).trim().toLocaleLowerCase('en-US');
  if (!normalized) return { matches: [], truncated: false };
  const matches: LookupBrowserSearchMatch[] = [];
  let truncated = false;
  outer: for (let panelIndex = 0; panelIndex < panels.length; panelIndex += 1) {
    const panel = panels[panelIndex]!;
    const lines = [panel.label, ...panel.lines];
    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex]!.toLocaleLowerCase('en-US');
      let previous = 0;
      let contentOffset = 0;
      for (let start = line.indexOf(normalized); start >= 0; start = line.indexOf(normalized, start + normalized.length)) {
        if (matches.length >= MAX_LOOKUP_BROWSER_SEARCH_MATCHES) {
          truncated = true;
          break outer;
        }
        // Count only content: spaces and indentation change when the terminal reflows.
        contentOffset += line.slice(previous, start).replace(/\s/gu, '').length;
        previous = start;
        matches.push(Object.freeze({ panelIndex, lineIndex: Math.max(0, lineIndex - 1), contentOffset, heading: !lineIndex }));
      }
    }
  }
  return { matches, truncated };
}

export function searchBodyWidth(width: number): number {
  return width - 2; // Reserve the match pointer and its space before wrapping.
}

function renderedPanelLineOffset(panel: LookupBrowserPanel, lineIndex: number, width: number, contentOffset = 0): number {
  let offset = 0;
  for (let index = 0; index < lineIndex && index < panel.lines.length; index++) {
    offset += wrapLookupBrowserLines(panel.lines[index]!, width).length;
  }
  if (contentOffset) {
    const rows = wrapLookupBrowserLines(panel.lines[lineIndex] ?? '', width);
    for (const row of rows.slice(0, -1)) {
      contentOffset -= row.toLocaleLowerCase('en-US').replace(/\s/gu, '').length;
      if (contentOffset < 0) break;
      offset++;
    }
  }
  return offset;
}

function renderStandaloneBrowserFrame(
  lines: readonly string[],
  options: Readonly<{ width?: number; height?: number; color?: boolean; palette?: TerminalPalette }>,
): string {
  const { width, height } = boundedBrowserDimensions(options);
  const clipped = lines.slice(0, height).map((line) => clipTerminalLine(line, width));
  // The alternate screen owns the full viewport. A line feed on its last
  // row scrolls the title away before the next redraw.
  return presentTerminalOutput(clipped.join('\n'), {
    color: options.color === true,
    interactive: true,
    palette: options.palette || 'auto',
    width: null,
  });
}

function displayMode(value: unknown): string {
  if (value === 'fast') return 'Fast';
  if (value === 'deep') return 'Deep';
  return safeTerminalValue(value, 'unknown mode');
}

function buildLookupBrowserHelpFrame(
  document: UnknownRecord | null,
  options: Readonly<{
    query?: string;
    mode?: string;
    collecting?: boolean;
    /** The saved Lookup diff review, which offers the f focus control. */
    diffFocus?: boolean;
    width?: number;
    height?: number;
    color?: boolean;
    palette?: TerminalPalette;
  }> = {},
): string {
  const query = safeTerminalValue(document?.query ?? options.query, 'unknown target');
  const mode = displayMode(document?.mode ?? options.mode);
  return renderStandaloneBrowserFrame([
    'WHOISleuth evidence browser help',
    boundedTargetLine(query, boundedBrowserDimensions(options).width),
    `Mode    ${mode}`,
    '',
    options.collecting ? 'Collection' : 'Panels',
    options.collecting
      ? '  q / Ctrl-C  cancel collection'
      : '  ←/→ h/l Tab  move panels · 1-9 select',
    options.collecting
      ? '  Progress is not saved.'
      : '  ↑/↓ j/k PgUp/PgDn Home/End  scroll',
    options.collecting ? '  ? / Esc  return to collection progress' : '  / search panels · n/N next/previous',
    ...(options.diffFocus ? ['  f  All → Differences → Unresolved'] : []),
    ...(options.collecting ? [] : ['  ? / Esc  return · q quit']),
  ], options);
}

function buildLookupBrowserSearchFrame(
  document: UnknownRecord,
  query: string,
  notice: string,
  options: Readonly<{ width?: number; height?: number; color?: boolean; palette?: TerminalPalette }> = {},
): string {
  const available = boundedBrowserDimensions(options).width - 'Search  '.length;
  let visible = query || 'type a bounded term';
  if (terminalDisplayWidth(visible) > available) {
    const characters = Array.from(visible);
    let start = characters.length;
    let remaining = available - 1;
    while (start && (remaining -= terminalCharacterWidth(characters[start - 1]!)) >= 0) start--;
    visible = '…' + characters.slice(start).join('');
  }
  return renderStandaloneBrowserFrame([
    'WHOISleuth evidence browser search',
    boundedTargetLine(safeTerminalValue(document.query, 'unknown target'), boundedBrowserDimensions(options).width),
    `Mode    ${displayMode(document.mode)}`,
    '',
    `Search  ${visible}`,
    notice || 'Search covers only the bounded text rendered in the evidence panels.',
    '',
    'Enter find · Backspace edit · Esc cancel',
  ], options);
}

function buildLookupCollectionFrame(
  queryValue: unknown,
  modeValue: 'fast' | 'deep',
  sources: readonly LookupBrowserCollectionSource[],
  options: Readonly<{ width?: number; height?: number; color?: boolean; palette?: TerminalPalette }> = {},
): string {
  const { width, height } = boundedBrowserDimensions(options);
  const query = safeTerminalValue(queryValue, 'unknown target');
  const mode = displayMode(modeValue);
  const header = [
    'WHOISleuth evidence browser',
    boundedTargetLine(query, width),
    `Mode    ${mode}`,
    'Collection in progress:',
  ];
  const footer = ['? help · progress is transient', 'q/Esc/Ctrl-C cancel'];
  const bodyCapacity = Math.max(1, height - header.length - footer.length);
  const body = modeValue === 'fast'
    ? [
        'Registration evidence  collecting',
        'Fast mode waits for the final bounded result.',
        'Per-source states are not fabricated.',
      ]
    : sources.flatMap((source) => {
        const state = source.state === 'pending'
          ? 'pending'
          : `${source.state}${source.complete ? ' · complete' : ' · incomplete'}${source.truncated ? ' · truncated' : ''}`;
        const limitation = source.state !== 'pending' && source.limitation
          ? ` · ${source.limitation}`
          : '';
        return [clipTerminalLine(`${source.source.replaceAll('_', ' ')}  ${state}${limitation}`, width)];
      });
  const visible = body.slice(0, bodyCapacity);
  if (body.length > visible.length && visible.length) {
    visible[visible.length - 1] = `+${body.length - visible.length + 1} source states not visible at this height`;
  }
  return renderStandaloneBrowserFrame([...header, ...visible, ...footer], {
    ...options,
    width,
    height,
  });
}

function buildLookupBrowserFrame(
  document: UnknownRecord,
  options: Readonly<{
    activeIndex?: number;
    panels?: readonly LookupBrowserPanel[];
    scrollOffset?: number;
    width?: number;
    height?: number;
    color?: boolean;
    palette?: TerminalPalette;
    environment?: TerminalEnvironment;
    searchStatus?: string;
    searchMatch?: LookupBrowserSearchMatch;
    /** The saved Lookup diff review focus, shown in the status line and footer controls. */
    diffFocus?: LookupDiffFocus;
  }> = {},
): LookupBrowserFrame {
  const panels = options.panels ?? buildLookupBrowserPanels(document);
  const { width, height } = boundedBrowserDimensions(options);
  if (!panels.length) return Object.freeze({
    value: `${clipTerminalLine('WHOISleuth evidence browser', width)}\n${clipTerminalLine('No bounded terminal panels were available.', width)}`,
    scrollOffset: 0,
    maximumScrollOffset: 0,
    pageSize: 0,
    totalBodyLines: 0,
  });
  const activeIndex = Math.max(0, Math.min(panels.length - 1, Number.isSafeInteger(options.activeIndex) ? Number(options.activeIndex) : 0));
  const panel = panels[activeIndex]!;
  const query = safeTerminalValue(document.query, 'unknown target');
  const mode = displayMode(document.mode);
  const header = [
    'WHOISleuth evidence browser',
    boundedTargetLine(query, width),
    `Mode    ${clipTerminalLine(mode, Math.max(1, width - 8))}`,
    browserTabLine(panels, activeIndex, width),
    `${options.searchMatch?.heading ? '› ' : ''}${panel.label}:`,
  ];
  const footerLineCount = 2;
  const match = options.searchMatch;
  const bodyWidth = match ? searchBodyWidth(width) : width;
  const body = wrapLookupBrowserLines(panel.lines.join('\n'), bodyWidth);
  if (match && !match.heading) {
    const hit = renderedPanelLineOffset(panel, match.lineIndex, bodyWidth, match.contentOffset);
    if (hit < body.length) body[hit] = `› ${body[hit]}`;
  }
  const bodyCapacity = Math.max(1, height - header.length - footerLineCount);
  const maximumScrollOffset = Math.max(0, body.length - bodyCapacity);
  const requestedScrollOffset = Number.isSafeInteger(options.scrollOffset) ? Number(options.scrollOffset) : 0;
  const scrollOffset = Math.max(0, Math.min(maximumScrollOffset, requestedScrollOffset));
  const visibleBody = body.slice(scrollOffset, scrollOffset + bodyCapacity);
  const firstVisibleLine = body.length ? scrollOffset + 1 : 0;
  const lastVisibleLine = body.length ? scrollOffset + visibleBody.length : 0;
  const focus = options.diffFocus ? ` · ${LOOKUP_DIFF_FOCUS_LABELS[options.diffFocus]}` : '';
  const footer = [
    options.searchStatus || `View ${activeIndex + 1}/${panels.length} · lines ${firstVisibleLine}-${lastVisibleLine}/${body.length}${focus}`,
    options.diffFocus ? '←→ ↑↓ / find f focus ? help q quit' : '←→ panels ↑↓ scroll / find ? help q quit',
  ].map((line) => clipTerminalLine(line, width));
  const rendered = renderStandaloneBrowserFrame([...header, ...visibleBody, ...footer], options);
  let value = rendered;
  if (options.color) {
    // Decorate only the chrome, after clipping. Evidence and plain output stay untouched.
    const lines = rendered.split('\n');
    const palette = options.palette ?? 'auto';
    lines[0] = tone(lines[0]!.trimEnd(), 'accent', palette);
    lines[3] = header[3]!.replace(/\[\d+ [^\]]+\]/u, tab => `\u001b[7m${tab}\u001b[0m`);
    lines[lines.length - 1] = footer[1]!.replace(/(^| )(←→|↑↓|\/|f|\?|q)(?= )/gu,
      (_, space: string, key: string) => space + tone(key, 'accent', palette));
    value = lines.join('\n');
  }
  return Object.freeze({
    value,
    scrollOffset,
    maximumScrollOffset,
    pageSize: bodyCapacity,
    totalBodyLines: body.length,
  });
}

function renderLookupBrowser(
  document: UnknownRecord,
  options: Readonly<{
    activeIndex?: number;
    scrollOffset?: number;
    width?: number;
    height?: number;
    color?: boolean;
    palette?: TerminalPalette;
    environment?: TerminalEnvironment;
  }> = {},
): string {
  return buildLookupBrowserFrame(document, options).value;
}

export {
  LOOKUP_DIFF_FOCUS_ORDER,
  MIN_LOOKUP_BROWSER_HEIGHT,
  MAX_LOOKUP_BROWSER_PANELS,
  MAX_LOOKUP_BROWSER_SEARCH_BYTES,
  MAX_LOOKUP_BROWSER_SEARCH_MATCHES,
  MAX_LOOKUP_BROWSER_SEARCH_SCALARS,
  boundedBrowserDimensions,
  boundedSearchText,
  buildLookupBrowserHelpFrame,
  buildLookupBrowserFrame,
  buildLookupBrowserPanels,
  buildLookupDiffBrowserPanels,
  buildLookupBrowserSearchFrame,
  buildLookupCollectionFrame,
  findLookupBrowserMatches,
  renderedPanelLineOffset,
  renderLookupBrowser,
  terminalDisplayWidth,
};
export type {
  LookupDiffFocus,
  LookupBrowserCollectionSource,
  LookupBrowserFrame,
  LookupBrowserPanel,
  LookupBrowserSearchMatch,
};
