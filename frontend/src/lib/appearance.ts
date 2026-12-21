export const APPEARANCE_STORAGE_KEY = 'whoisleuth:appearance:v1';
export const APPEARANCE_CHANGE_EVENT = 'whoisleuth:appearance-change';

// The mounted Console owns this presentation choice. It is not persisted with
// browser preferences or investigation data, and cannot change collection.
export const CONSOLE_PRESENTATION_CONTEXT = Symbol('console-presentation');
export type ConsolePresentation = 'desk' | 'bench' | 'journal';
export interface ConsolePresentationContext {
  readonly current: ConsolePresentation;
  readonly reading: boolean;
  toggleReading(origin: HTMLElement): void;
}

export interface AppearancePreference {
  density: 'comfortable' | 'compact' | 'spacious';
  effects: 'full' | 'minimal';
  consoleStyle: 'desk' | 'terminal';
}

export function readingDensity(value: unknown): AppearancePreference['density'] {
  return value === 'compact' || value === 'spacious' ? value : 'comfortable';
}

// Keep the original density keys for previously saved preferences.
export function parseAppearancePreference(value: unknown): AppearancePreference {
  const match = typeof value === 'string' && value.length <= 28
    ? /^(comfortable|compact|spacious):(full|minimal)(:terminal)?$/u.exec(value) : null;
  return {
    density: readingDensity(match?.[1]),
    effects: match?.[2] === 'minimal' ? 'minimal' : 'full',
    consoleStyle: match?.[3] ? 'terminal' : 'desk',
  };
}

export function serialiseAppearancePreference(value: AppearancePreference): string {
  const density = readingDensity(value.density);
  return `${density}:${value.effects === 'minimal' ? 'minimal' : 'full'}${value.consoleStyle === 'terminal' ? ':terminal' : ''}`;
}

function currentAppearance(): AppearancePreference {
  if (typeof document === 'undefined') return parseAppearancePreference(null);
  const { density, effects, consoleStyle } = document.documentElement.dataset;
  return parseAppearancePreference(`${density}:${effects}${consoleStyle === 'terminal' ? ':terminal' : ''}`);
}

export function readAppearancePreference(): AppearancePreference {
  if (typeof window === 'undefined') return parseAppearancePreference(null);
  try {
    const stored = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    return stored === null ? currentAppearance() : parseAppearancePreference(stored);
  } catch {
    return currentAppearance();
  }
}

export function applyAppearancePreference(value: AppearancePreference): void {
  if (typeof document === 'undefined') return;
  const preference = parseAppearancePreference(serialiseAppearancePreference(value));
  document.documentElement.dataset.density = preference.density;
  document.documentElement.dataset.effects = preference.effects;
  document.documentElement.dataset.consoleStyle = preference.consoleStyle;
}

export function setAppearancePreference(value: AppearancePreference): boolean {
  const serialised = serialiseAppearancePreference(value);
  let persisted = false;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(APPEARANCE_STORAGE_KEY, serialised);
      persisted = true;
    } catch { /* The document preference still works with unavailable storage. */ }
    window.dispatchEvent(new CustomEvent(APPEARANCE_CHANGE_EVENT, { detail: serialised }));
  }
  applyAppearancePreference(parseAppearancePreference(serialised));
  return persisted;
}

export function observeAppearancePreference(callback: (value: AppearancePreference) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const update = (value: unknown) => {
    const preference = parseAppearancePreference(value);
    applyAppearancePreference(preference);
    callback(preference);
  };
  const storage = (event: StorageEvent) => {
    if (event.key === APPEARANCE_STORAGE_KEY || event.key === null) update(event.newValue);
  };
  const change = (event: Event) => update((event as CustomEvent<unknown>).detail);
  window.addEventListener('storage', storage);
  window.addEventListener(APPEARANCE_CHANGE_EVENT, change);
  return () => {
    window.removeEventListener('storage', storage);
    window.removeEventListener(APPEARANCE_CHANGE_EVENT, change);
  };
}
