import { StringDecoder } from 'node:string_decoder';
import {
  MIN_LOOKUP_BROWSER_HEIGHT, MIN_LOOKUP_BROWSER_WIDTH, browserTooSmall, browseRestriction,
  terminalInputWasIdle, type TerminalInput as LookupBrowserInput,
} from './terminal-input.mts';

import type { LookupSourceSettlement } from '../lib/lookup.mts';
import type { UnknownRecord } from './saved-lookup.mts';
import type { CliLookupDiffDocument } from './lookup-diff.mts';
import type { CliCommandContext } from './runner-types.mts';
import { CliUsageError, hasUnsafeCliText } from './errors.mts';
import { safeTerminalValue } from './formatters/terminal.mts';
import {
  terminalPresentation,
  type TerminalEnvironment,
  type TerminalPalette,
  type WritableTerminal,
} from './terminal-presentation.mts';
import {
  MAX_LOOKUP_BROWSER_PANELS,
  MAX_LOOKUP_BROWSER_SEARCH_BYTES,
  MAX_LOOKUP_BROWSER_SEARCH_MATCHES,
  MAX_LOOKUP_BROWSER_SEARCH_SCALARS,
  boundedBrowserDimensions,
  boundedSearchText,
  buildLookupActionsFrame,
  buildLookupBrowserHelpFrame,
  buildLookupBrowserFrame,
  buildLookupBrowserPanels,
  buildLookupDiffBrowserPanels,
  LOOKUP_DIFF_FOCUS_ORDER,
  type LookupDiffFocus,
  buildLookupBrowserSearchFrame,
  buildLookupCollectionFrame,
  findLookupBrowserMatches,
  renderedPanelLineOffset,
  searchBodyWidth,
  renderLookupBrowser,
  terminalDisplayWidth,
  type LookupBrowserCollectionSource,
  type LookupBrowserPanel,
  type LookupBrowserSearchMatch,
} from './lookup-browser-view.mts';

const ENTER_ALTERNATE_SCREEN = '\u001b[?1049h\u001b[?25l';
const LEAVE_ALTERNATE_SCREEN = '\u001b[?25h\u001b[?1049l';
const CLEAR_SCREEN = '\u001b[2J\u001b[H';
const ESCAPE_SEQUENCE_WAIT_MS = 40;
const MAX_PENDING_INPUT_LENGTH = 512;
const MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES = 2_048;
const COMPLETE_CSI_RE = /^\u001b\[[0-?]*[ -/]*[@-~]/u;

type LookupBrowserOutput = WritableTerminal & {
  on?(event: 'resize', listener: () => void): unknown;
  off?(event: 'resize', listener: () => void): unknown;
};

type LookupBrowserOptions = Readonly<{
  input: LookupBrowserInput;
  output: LookupBrowserOutput;
  environment?: TerminalEnvironment;
  color?: boolean;
  palette?: TerminalPalette;
  signal?: AbortSignal;
}>;

type LookupBrowserCollectionContext = Readonly<{
  signal: AbortSignal;
  onSourceSettled(settlement: LookupSourceSettlement): void;
}>;

type LookupBrowserOperationOptions = LookupBrowserOptions & Readonly<{
  query: string;
  mode: 'fast' | 'deep';
  plannedSources?: readonly string[];
  collect(context: LookupBrowserCollectionContext): UnknownRecord | Promise<UnknownRecord>;
}>;

function canBrowseLookup(
  input: LookupBrowserInput | null | undefined,
  output: LookupBrowserOutput | null | undefined,
  environment: TerminalEnvironment = process.env,
): boolean {
  return browseRestriction(input, output, environment) === null;
}

export type OfflineBrowserDependencies = Readonly<{
  stdin?: LookupBrowserInput;
  environment?: TerminalEnvironment;
  signal?: AbortSignal;
}>;

export function offlineBrowserOptions(
  sources: readonly (string | null)[], dependencies: OfflineBrowserDependencies, context: CliCommandContext, color: boolean,
): LookupBrowserOptions {
  if (sources.some(source => !source || source === '-')) {
    throw new CliUsageError('--browse requires named files because interactive stdin is reserved for navigation.');
  }
  const input = dependencies.stdin || process.stdin;
  const environment = dependencies.environment || process.env;
  const restriction = browseRestriction(input, context.stdout, environment);
  if (restriction) throw new CliUsageError(restriction);
  return { input, output: context.stdout, environment, color, palette: context.presentation(color).palette,
    ...(dependencies.signal ? { signal: dependencies.signal } : {}) };
}

type InternalLookupBrowserOptions = LookupBrowserOptions & Readonly<{
  document?: UnknownRecord;
  panels?: readonly LookupBrowserPanel[];
  /** Only the saved Lookup diff review supplies this; it rebuilds panels from the same comparison for each focus. */
  diffPanels?: (focus: LookupDiffFocus) => readonly LookupBrowserPanel[];
  query?: string;
  mode?: 'fast' | 'deep';
  plannedSources?: readonly string[];
  collect?: LookupBrowserOperationOptions['collect'];
}>;

function runLookupBrowserSession(options: InternalLookupBrowserOptions): Promise<UnknownRecord> {
  const environment = options.environment || process.env;
  const restriction = browseRestriction(options.input, options.output, environment);
  if (restriction) throw new TypeError(restriction);
  if (options.signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  if (!options.document && (!options.collect || !options.query || !options.mode)) {
    throw new TypeError('Lookup browser collection requires a target, mode, and collection operation.');
  }
  const input = options.input;
  const output = options.output;
  const previousRaw = input.isRaw === true;
  const wasIdle = terminalInputWasIdle(input);
  const collectionController = new AbortController();
  const collectionSignal = options.signal
    ? AbortSignal.any([options.signal, collectionController.signal])
    : collectionController.signal;
  const sourceOrder = [...(options.plannedSources || [])];
  if (sourceOrder.length > 16
    || new Set(sourceOrder).size !== sourceOrder.length
    || sourceOrder.some((source) => !/^[a-z][a-z0-9_]{0,39}$/u.test(source))) {
    throw new TypeError('Lookup browser planned sources are invalid or exceed their bound.');
  }
  const sourceStates = new Map<string, LookupBrowserCollectionSource>(sourceOrder.map((source) => [source, Object.freeze({
    source,
    state: 'pending',
    complete: false,
    truncated: false,
    limitation: null,
  })]));
  const settledSourceIds = new Set<string>();
  let document: UnknownRecord | null = options.document || null;
  let collecting = document === null;
  let panels = document ? [...(options.panels || buildLookupBrowserPanels(document))] : [];
  let activeIndex = 0;
  let diffFocus: LookupDiffFocus = 'all';
  let scrollOffset = 0;
  let maximumScrollOffset = 0;
  let pageSize = 1;
  let settled = false;
  let pendingInput = '';
  let escapeTimer: ReturnType<typeof setTimeout> | null = null;
  let view: 'normal' | 'help' | 'search' | 'palette' = 'normal';
  let actionIndex = 0;
  let searchDraft = '';
  let searchNotice = '';
  let searchQuery = '';
  let searchMatches: LookupBrowserSearchMatch[] = [];
  let searchMatchIndex = 0;
  let searchTruncated = false;
  let renderedWidth = 100;
  // Keep one in-memory return point, not a history of navigation or queries.
  // The panel and match arrays are replaced, never mutated, on each jump.
  const position = () => ({
    panels, activeIndex, diffFocus, scrollOffset, renderedWidth,
    searchQuery, searchMatches, searchMatchIndex, searchTruncated,
  });
  let previous: ReturnType<typeof position> | null = null;
  let inputDecoder = new StringDecoder('utf8');

  return new Promise<UnknownRecord>((resolve, reject) => {
    const render = () => {
      if (browserTooSmall(output)) {
        const hint = `Resize ${MIN_LOOKUP_BROWSER_WIDTH}x${MIN_LOOKUP_BROWSER_HEIGHT} q quit`;
        output.write(CLEAR_SCREEN + hint.slice(0, Math.max(0, (output.columns ?? hint.length + 1) - 1)));
        return;
      }
      const presentation = terminalPresentation(output, options.color !== false, environment, options.palette);
      const geometry = {
        width: presentation.width ?? output.columns ?? 100,
        ...(output.rows !== undefined ? { height: output.rows } : {}),
        color: presentation.color,
        palette: presentation.palette,
      };
      renderedWidth = boundedBrowserDimensions(geometry).width;
      let value: string;
      if (view === 'help') {
        value = buildLookupBrowserHelpFrame(document, {
          ...geometry,
          ...(options.query ? { query: options.query } : {}),
          ...(options.mode ? { mode: options.mode } : {}),
          collecting,
          ...(options.diffPanels ? { diffFocus: true } : {}),
        });
      } else if (view === 'palette') {
        value = buildLookupActionsFrame(actions().map(action => action.label), actionIndex, searchDraft, searchNotice, geometry);
      } else if (view === 'search' && document) {
        value = buildLookupBrowserSearchFrame(document, searchDraft, searchNotice, geometry);
      } else if (collecting) {
        value = buildLookupCollectionFrame(
          options.query,
          options.mode || 'fast',
          sourceOrder.map((source) => sourceStates.get(source)!),
          geometry,
        );
      } else if (document) {
        const searchStatus = searchQuery
          ? searchMatches.length
            ? `Match ${searchMatchIndex + 1}/${searchMatches.length}${searchTruncated ? '+' : ''} · ${safeTerminalValue(searchQuery, 'search')}`
            : `No matches · ${safeTerminalValue(searchQuery, 'search')}`
          : undefined;
        const frame = buildLookupBrowserFrame(document, {
          panels,
          activeIndex,
          scrollOffset,
          canGoBack: previous !== null,
          ...geometry,
          environment,
          ...(searchStatus ? { searchStatus } : {}),
          ...(searchMatches.length ? { searchMatch: searchMatches[searchMatchIndex]! } : {}),
          ...(options.diffPanels ? { diffFocus } : {}),
        });
        scrollOffset = frame.scrollOffset;
        maximumScrollOffset = frame.maximumScrollOffset;
        pageSize = Math.max(1, frame.pageSize);
        value = frame.value;
      } else {
        throw new Error('Lookup browser has no collection or final document to render.');
      }
      output.write(CLEAR_SCREEN);
      output.write(value);
    };
    const redraw = () => {
      try { render(); } catch (error) {
        if (collecting && !collectionController.signal.aborted) collectionController.abort(error);
        finish(error instanceof Error ? error : new Error('Lookup browser could not redraw.'));
      }
    };
    const cleanup = async (): Promise<Error | null> => {
      let failure: Error | null = null;
      const attempt = (operation: () => unknown) => {
        try { operation(); } catch (error) {
          failure ||= error instanceof Error ? error : new Error('Lookup browser terminal cleanup failed.');
        }
      };
      if (escapeTimer) clearTimeout(escapeTimer);
      escapeTimer = null;
      attempt(() => input.off?.('data', onData));
      attempt(() => input.off?.('end', onEnd));
      attempt(() => output.off?.('resize', onResize));
      attempt(() => options.signal?.removeEventListener('abort', onAbort));
      if (wasIdle) {
        attempt(() => input.pause?.());
        // Standard input stops the underlying read on a later tick. Restoring
        // the console while it is still pending can disconnect the shell.
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      attempt(() => input.setRawMode?.(previousRaw));
      attempt(() => output.write(LEAVE_ALTERNATE_SCREEN));
      return failure;
    };
    const finish = async (error?: Error) => {
      if (settled) return;
      settled = true;
      const cleanupFailure = await cleanup();
      if (error && cleanupFailure) {
        reject(new AggregateError(
          [error, cleanupFailure],
          `${error.message}; terminal cleanup also failed: ${cleanupFailure.message}`,
        ));
      } else if (error || cleanupFailure) reject(error || cleanupFailure!);
      else if (document) resolve(document);
      else reject(new Error('Lookup browser closed without a final document.'));
    };
    const clearSearch = () => {
      searchQuery = '';
      searchMatches = [];
      searchMatchIndex = 0;
      searchTruncated = false;
    };
    const movePanel = (offset: number) => {
      if (!panels.length) return;
      previous = position();
      activeIndex = (activeIndex + offset + panels.length) % panels.length;
      scrollOffset = 0;
      clearSearch();
      redraw();
    };
    const scrollBy = (offset: number) => {
      scrollOffset = Math.max(0, Math.min(maximumScrollOffset, scrollOffset + offset));
      redraw();
    };
    const scrollTo = (offset: number) => {
      scrollOffset = Math.max(0, Math.min(maximumScrollOffset, offset));
      redraw();
    };
    const cancelCollection = () => {
      const error = new DOMException('Aborted', 'AbortError');
      if (!collectionController.signal.aborted) collectionController.abort(error);
      finish(error);
    };
    const handleEscape = () => {
      if (view !== 'normal') {
        view = 'normal';
        searchDraft = '';
        searchNotice = '';
        redraw();
      } else if (collecting) cancelCollection();
      else finish();
    };
    const scheduleEscapeAction = () => {
      if (escapeTimer) return;
      escapeTimer = setTimeout(() => {
        escapeTimer = null;
        pendingInput = '';
        handleEscape();
      }, ESCAPE_SEQUENCE_WAIT_MS);
    };
    const scheduleIncompleteCsiDiscard = () => {
      if (escapeTimer) return;
      escapeTimer = setTimeout(() => {
        escapeTimer = null;
        pendingInput = '';
      }, ESCAPE_SEQUENCE_WAIT_MS);
    };
    const applySearchMatch = () => {
      const match = searchMatches[searchMatchIndex];
      if (!match) return;
      activeIndex = match.panelIndex;
      const panel = panels[match.panelIndex];
      scrollOffset = panel && !match.heading ? renderedPanelLineOffset(panel, match.lineIndex, searchBodyWidth(renderedWidth), match.contentOffset) : 0;
      redraw();
    };
    const onResize = () => {
      if (!browserTooSmall(output) && searchMatches.length) {
        const match = searchMatches[searchMatchIndex];
        const panel = match ? panels[match.panelIndex] : null;
        const width = boundedBrowserDimensions(output.columns === undefined ? {} : { width: output.columns }).width;
        if (match && panel && !match.heading) scrollOffset = renderedPanelLineOffset(panel, match.lineIndex, searchBodyWidth(width), match.contentOffset);
      }
      redraw();
    };
    const goBack = () => {
      if (!previous) return;
      const saved = previous;
      previous = position();
      ({ panels, activeIndex, diffFocus, scrollOffset, searchQuery, searchMatches, searchMatchIndex, searchTruncated } = saved);
      if (renderedWidth !== saved.renderedWidth && searchMatches.length) applySearchMatch();
      else redraw();
    };
    const commitSearch = () => {
      previous = position();
      searchQuery = searchDraft.trim();
      const result = findLookupBrowserMatches(panels, searchQuery);
      searchMatches = result.matches;
      searchTruncated = result.truncated;
      searchMatchIndex = 0;
      view = 'normal';
      searchDraft = '';
      searchNotice = '';
      if (searchMatches.length) applySearchMatch();
      else redraw();
    };
    const moveSearchMatch = (offset: number) => {
      if (!searchMatches.length) return;
      if (searchMatches.length > 1) previous = position();
      searchMatchIndex = (searchMatchIndex + offset + searchMatches.length) % searchMatches.length;
      applySearchMatch();
    };
    const openView = (next: typeof view) => {
      view = next;
      searchDraft = '';
      searchNotice = '';
      actionIndex = 0;
      redraw();
    };
    const cycleFocus = () => {
      if (!options.diffPanels) return;
      // Keep the panel if it still exists. Matches belong to the previous focus.
      const currentId = panels[activeIndex]?.id;
      previous = position();
      diffFocus = LOOKUP_DIFF_FOCUS_ORDER[(LOOKUP_DIFF_FOCUS_ORDER.indexOf(diffFocus) + 1) % LOOKUP_DIFF_FOCUS_ORDER.length]!;
      panels = [...options.diffPanels(diffFocus)];
      activeIndex = Math.max(0, panels.findIndex(panel => panel.id === currentId));
      scrollOffset = 0;
      clearSearch();
      redraw();
    };
    // Only local view operations. Filter the panel labels, never hidden evidence
    // or a command catalogue, and never interpret the draft as an instruction.
    const actions = () => {
      const items = panels.slice(0, MAX_LOOKUP_BROWSER_PANELS).map((panel, index) => ({
        label: `Panel ${index + 1} · ${safeTerminalValue(panel.label)}`, run: () => movePanel(index - activeIndex),
      }));
      items.push(
        { label: 'Search evidence', run: () => openView('search') },
        { label: 'Help and shortcuts', run: () => openView('help') },
        { label: 'Top of panel', run: () => { previous = position(); scrollTo(0); } },
        { label: 'Bottom of panel', run: () => { previous = position(); scrollOffset = Number.MAX_SAFE_INTEGER; redraw(); } },
      );
      if (previous) items.push({ label: 'Back to previous position', run: goBack });
      if (options.diffPanels) items.push({ label: 'Cycle comparison focus', run: cycleFocus });
      if (searchMatches.length) items.push(
        { label: 'Next match', run: () => moveSearchMatch(1) },
        { label: 'Previous match', run: () => moveSearchMatch(-1) },
      );
      if (searchQuery) items.push({ label: 'Clear search', run: () => { previous = position(); clearSearch(); redraw(); } });
      const terms = searchDraft.trim().toLowerCase().split(/\s+/u);
      return items.filter(item => terms.every(term => item.label.toLowerCase().includes(term)));
    };
    const selectAction = () => {
      if (searchNotice) return;
      const selected = actions()[actionIndex];
      if (!selected) return;
      view = 'normal';
      searchDraft = '';
      selected.run();
    };
    const editing = () => view === 'search' || view === 'palette';
    const appendSearchCharacter = (character: string) => {
      const candidate = `${searchDraft}${character}`;
      try {
        searchDraft = boundedSearchText(candidate);
        actionIndex = 0;
        searchNotice = '';
      } catch (error) {
        searchNotice = error instanceof Error ? error.message : 'Search input exceeds its bound.';
      }
      redraw();
    };
    const processSearchCharacter = (character: string): boolean => {
      if (!editing()) return false;
      if (character === '\r' || character === '\n') {
        if (view === 'palette') selectAction();
        else commitSearch();
        return true;
      }
      if (character === '\u0008' || character === '\u007f') {
        searchDraft = Array.from(searchDraft).slice(0, -1).join('');
        actionIndex = 0;
        searchNotice = '';
        redraw();
        return true;
      }
      if (!hasUnsafeCliText(character)) {
        appendSearchCharacter(character);
      } else {
        searchNotice = 'Search input is not valid bounded UTF-8 text.';
        redraw();
      }
      return true;
    };
    const processPendingInput = () => {
      while (pendingInput && !settled) {
        if (pendingInput.startsWith('\u001b')) {
          if (pendingInput.length === 1) {
            scheduleEscapeAction();
            return;
          }
          if (pendingInput[1] === '[') {
            const sequence = pendingInput.match(COMPLETE_CSI_RE)?.[0];
            if (!sequence) {
              if (pendingInput.length < MAX_PENDING_INPUT_LENGTH) { scheduleIncompleteCsiDiscard(); return; }
              pendingInput = '';
              return;
            }
            pendingInput = pendingInput.slice(sequence.length);
            if (!browserTooSmall(output) && view === 'palette' && (sequence === '\u001b[A' || sequence === '\u001b[B')) {
              const count = actions().length;
              if (count) actionIndex = (actionIndex + count + (sequence.endsWith('A') ? -1 : 1)) % count;
              redraw();
            } else if (!browserTooSmall(output) && !collecting && view === 'normal') {
              if (sequence === '\u001b[D' || sequence === '\u001b[Z') movePanel(-1);
              else if (sequence === '\u001b[C') movePanel(1);
              else if (sequence === '\u001b[A') scrollBy(-1);
              else if (sequence === '\u001b[B') scrollBy(1);
              else if (sequence === '\u001b[5~') scrollBy(-pageSize);
              else if (sequence === '\u001b[6~') scrollBy(pageSize);
              else if (sequence === '\u001b[H' || sequence === '\u001b[1~') scrollTo(0);
              else if (sequence === '\u001b[F' || sequence === '\u001b[4~') scrollTo(maximumScrollOffset);
            }
            continue;
          }
          pendingInput = pendingInput.slice(1);
          handleEscape();
          continue;
        }
        const character = Array.from(pendingInput)[0]!;
        pendingInput = pendingInput.slice(character.length);
        if (character === '\u0003') {
          if (collecting) cancelCollection();
          else finish(new DOMException('Aborted', 'AbortError'));
          return;
        }
        if (character === '\u0004') {
          cancelCollection();
          return;
        }
        const quit = character === 'q' || character === 'Q';
        if (browserTooSmall(output) ? !quit : processSearchCharacter(character)) continue;
        if (character === '?') {
          view = view === 'help' ? 'normal' : 'help';
          redraw();
          continue;
        }
        if (quit) {
          if (collecting) cancelCollection();
          else finish();
          return;
        }
        if (collecting || view === 'help') continue;
        if (character === '\r' || character === '\n') { finish(); return; }
        if (character === '/') openView('search');
        else if (character === ':') openView('palette');
        else if (character === 'b' || character === 'B') goBack();
        else if (character === 'f' || character === 'F') cycleFocus();
        else if (character === 'n') moveSearchMatch(1);
        else if (character === 'N') moveSearchMatch(-1);
        else if (character === '\t' || character === 'l' || character === 'L') movePanel(1);
        else if (character === 'h' || character === 'H') movePanel(-1);
        else if (character === 'j' || character === 'J') scrollBy(1);
        else if (character === 'k' || character === 'K') scrollBy(-1);
        else if (/^[1-9]$/u.test(character)) {
          const requested = Number(character) - 1;
          if (requested < panels.length) movePanel(requested - activeIndex);
        }
      }
    };
    const discardInput = (notice = `Search input is limited to ${MAX_LOOKUP_BROWSER_SEARCH_SCALARS} characters and ${MAX_LOOKUP_BROWSER_SEARCH_BYTES} UTF-8 bytes.`) => {
      inputDecoder = new StringDecoder('utf8');
      pendingInput = '';
      if (editing()) {
        searchNotice = notice;
        redraw();
      }
    };
    const onData = (chunk: unknown) => {
      if (escapeTimer) clearTimeout(escapeTimer);
      escapeTimer = null;
      let rawChunk: Buffer;
      if (Buffer.isBuffer(chunk)) {
        if (chunk.length > MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES) return discardInput();
        rawChunk = chunk;
      } else {
        const supplied = String(chunk ?? '');
        if (supplied.length > MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES
          || Buffer.byteLength(supplied, 'utf8') > MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES) return discardInput();
        rawChunk = Buffer.from(supplied, 'utf8');
      }
      const value = inputDecoder.write(rawChunk);
      if (value.includes('\ufffd')) return discardInput('Search input must be valid UTF-8 text.');
      const combinedInput = `${pendingInput}${value}`;
      if (combinedInput.length > MAX_PENDING_INPUT_LENGTH) return discardInput();
      pendingInput = combinedInput;
      processPendingInput();
    };
    const onEnd = () => cancelCollection();
    const onAbort = () => {
      const suppliedReason = options.signal?.reason;
      const error = suppliedReason instanceof Error && suppliedReason.name !== 'AbortError'
        ? suppliedReason
        : new DOMException('Aborted', 'AbortError');
      if (collecting && !collectionController.signal.aborted) collectionController.abort(error);
      finish(error);
    };
    const onSourceSettled = (settlement: LookupSourceSettlement) => {
      if (settled || !collecting) return;
      if (!sourceStates.has(settlement.source) || settledSourceIds.has(settlement.source)) {
        const error = new Error('Lookup browser received an unplanned or duplicate source settlement.');
        if (!collectionController.signal.aborted) collectionController.abort(error);
        finish(error);
        return;
      }
      settledSourceIds.add(settlement.source);
      const limitation = typeof settlement.fragment?.limitation === 'string'
        ? safeTerminalValue(settlement.fragment.limitation, 'Source limitation unavailable')
        : null;
      sourceStates.set(settlement.source, Object.freeze({
        source: settlement.source,
        state: settlement.state,
        complete: settlement.complete,
        truncated: settlement.truncated,
        limitation,
      }));
      redraw();
    };
    const startCollection = () => {
      if (settled || !collecting || !options.collect) return;
      void new Promise<void>((resolve) => setImmediate(resolve))
        .then(() => {
          if (settled || collectionSignal.aborted) {
            throw collectionSignal.reason || new DOMException('Aborted', 'AbortError');
          }
          return options.collect!({ signal: collectionSignal, onSourceSettled });
        })
        .then((nextDocument) => {
          if (settled) return;
          if (!nextDocument || typeof nextDocument !== 'object' || Array.isArray(nextDocument)) {
            throw new TypeError('Lookup collection did not return one final document.');
          }
          document = nextDocument;
          panels = buildLookupBrowserPanels(nextDocument);
          collecting = false;
          view = 'normal';
          activeIndex = 0;
          scrollOffset = 0;
          redraw();
        })
        .catch((error: unknown) => {
          if (settled) return;
          finish(error instanceof Error ? error : new Error('Lookup collection failed.'));
        });
    };

    try {
      output.write(ENTER_ALTERNATE_SCREEN);
      input.on?.('data', onData);
      input.on?.('end', onEnd);
      output.on?.('resize', onResize);
      options.signal?.addEventListener('abort', onAbort, { once: true });
      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      input.setRawMode?.(true);
      if (settled) return;
      render();
      if (settled) return;
      input.resume?.();
      startCollection();
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Lookup browser could not start.'));
    }
  });
}

function browseLookupDocument(document: UnknownRecord, options: LookupBrowserOptions): Promise<void> {
  return runLookupBrowserSession({ ...options, document }).then(() => undefined);
}

export function browseOfflinePanels(
  query: string, mode: string, panels: readonly LookupBrowserPanel[], options: LookupBrowserOptions,
): Promise<void> {
  return runLookupBrowserSession({ ...options, document: { query, mode }, panels }).then(() => undefined);
}

function browseLookupComparison(document: CliLookupDiffDocument, options: LookupBrowserOptions, observations: readonly string[] = []): Promise<void> {
  return runLookupBrowserSession({ ...options, document: { query: `${document.left.domain} ↔ ${document.right.domain}`, mode: 'offline comparison' },
    panels: buildLookupDiffBrowserPanels(document, 'all', observations),
    diffPanels: (focus) => buildLookupDiffBrowserPanels(document, focus, observations) }).then(() => undefined);
}

function browseLookupOperation(options: LookupBrowserOperationOptions): Promise<UnknownRecord> {
  return runLookupBrowserSession(options);
}

export {
  MAX_LOOKUP_BROWSER_PANELS,
  MAX_LOOKUP_BROWSER_INPUT_CHUNK_BYTES,
  MAX_LOOKUP_BROWSER_SEARCH_BYTES,
  MAX_LOOKUP_BROWSER_SEARCH_MATCHES,
  MAX_LOOKUP_BROWSER_SEARCH_SCALARS,
  browseLookupOperation,
  browseLookupDocument,
  browseLookupComparison,
  boundedSearchText,
  buildLookupBrowserHelpFrame,
  buildLookupBrowserFrame,
  buildLookupBrowserPanels,
  buildLookupDiffBrowserPanels,
  buildLookupBrowserSearchFrame,
  buildLookupCollectionFrame,
  canBrowseLookup,
  findLookupBrowserMatches,
  renderedPanelLineOffset,
  renderLookupBrowser,
  terminalDisplayWidth,
};
export type {
  LookupBrowserCollectionContext,
  LookupBrowserInput,
  LookupBrowserOperationOptions,
  LookupBrowserOptions,
  LookupBrowserOutput,
  LookupBrowserPanel,
};
