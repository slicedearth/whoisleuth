// Types for the dependency-free companion module loaded directly by the extension.
export declare const LINK_FILE_NAME: 'whoisleuth-intake-link.txt';
export declare const CONTEXT_FILE_NAME: 'whoisleuth-intake-context.json';
export declare const SOURCE_LABEL: 'Browser companion selection';
export declare const MAX_SELECTED_URL_LENGTH: 2048;
export declare const REFUSALS: Readonly<Record<'missing' | 'too_long' | 'unreadable' | 'unsupported_scheme' | 'credentials' | 'tab_changed' | 'page_unavailable', string>>;
export type RefusalReason = keyof typeof REFUSALS;
export type Refusal = Readonly<{ state: 'refused'; reason: RefusalReason; message: string }>;
export type Selection = Readonly<{ state: 'ready'; kind: 'link' | 'page'; url: string; hostname: string; path: string;
  queryRemoved: boolean; fragmentRemoved: boolean; seenOnHostname: string | null; selectedAt: string }>;
export declare function refusal(reason: RefusalReason): Refusal;
export declare function admitAddress(value: unknown): { ok: true; url: URL; queryRemoved: boolean; fragmentRemoved: boolean } | { ok: false; reason: RefusalReason };
export declare function prepareSelection(input: { kind: 'link' | 'page'; url: unknown; pageUrl?: unknown; selectedAt: string }): Selection | Refusal;
export declare function selectionTabRefusal(pending: { tabId: number; pageOrigin: string | null }, tab: { id?: number; url?: string } | undefined): Refusal | null;
export declare function pageOrigin(value: unknown): string | null;
export declare function navigationKeepsSelection(pending: { pageOrigin: string | null }, url: string | undefined): boolean;
export declare function buildIntakeHandoff(selection: Selection): {
  linkFileName: string; linkText: string; contextFileName: string;
  context: { schema: string; version: 1; context: { channel: 'website'; observedAt: string; sourceLabel: string; reference: string | null; observerLabel: null; vantageLabel: null } };
};
