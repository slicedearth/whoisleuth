// Only the extension APIs used by this unpacked, dependency-free companion.
type CompanionTab = { id?: number; url?: string };
type SelectionInfo = { menuItemId: string | number; linkUrl?: string; pageUrl?: string };
type PendingSelection = {
  tabId: number;
  pageOrigin: string | null;
  selection: ReturnType<typeof import('./companion-core.js').prepareSelection>;
};
type Listener<Args extends unknown[]> = { addListener(callback: (...args: Args) => void): void };

declare const chrome: {
  readonly runtime: {
    onInstalled: Listener<[]>;
    onMessage: Listener<[{ type: string; tabId: number }, unknown, (message: string | null) => void]>;
    sendMessage(request: { type: 'take-refusal'; tabId: number }): Promise<string | null>;
  };
  readonly action: {
    setBadgeText(options: { tabId: number; text: string }): Promise<void>;
    openPopup(): Promise<void>;
  };
  readonly contextMenus: {
    create(options: { id: string; title: string; contexts: ['link'] }): void;
    onClicked: Listener<[SelectionInfo, CompanionTab | undefined]>;
  };
  readonly tabs: {
    onRemoved: Listener<[number]>;
    onReplaced: Listener<[number, number]>;
    onUpdated: Listener<[number, { status?: string; url?: string }, CompanionTab]>;
    query(filter: { active: true; windowId: number }): Promise<CompanionTab[]>;
  };
  readonly windows: { getLastFocused(filter: { windowTypes: ['normal'] }): Promise<{ id?: number }> };
  readonly storage: {
    session: {
      get(key: string): Promise<Record<string, PendingSelection | undefined>>;
      set(values: Record<string, PendingSelection>): Promise<void>;
      remove(key: string): Promise<void>;
    };
  };
};
