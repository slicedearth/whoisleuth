export type DifferenceRun = Readonly<{ text: string; changed: boolean }>;

const MAX_SEQUENCE = 256;
const MAX_TEXT = 2048;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

export function comparableHostname(value: string) {
  return value.length <= 253 && /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/u.test(value) && !/^[\d.]+$/u.test(value);
}

/** Only magnify a literal one-position substitution. Never decode a name for display. */
export function hostnameSubstitution(before: string, after: string) {
  if (before.length !== after.length || !comparableHostname(before) || !comparableHostname(after)
      || /(?:^|\.)xn--/iu.test(before) || /(?:^|\.)xn--/iu.test(after)) return null;
  let index = 0;
  while (index < before.length && before[index] === after[index]) index++;
  if (index === before.length || before.slice(index + 1) !== after.slice(index + 1)
      || before[index] === '.' || after[index] === '.') return null;
  return { from: before[index]!, to: after[index]!, position: index + 1 };
}

/** Display one side of an already comparable pair. Never normalise the evidence.
 * Short strings use a common subsequence; for long values mark just the middle
 * between the shared ends. Keep very long values intact without diffing them. */
export function differenceRuns(value: string, other: string, hostname = false): readonly DifferenceRun[] {
  if (value === other || value.length > MAX_TEXT || other.length > MAX_TEXT) {
    return [{ text: value, changed: false }];
  }
  const a = Array.from(graphemes.segment(value), part => part.segment);
  const b = Array.from(graphemes.segment(other), part => part.segment);
  let start = 0, end = a.length, limit = b.length;
  while (start < end && a[start] === b[start]) start++;
  while (end > start && limit > start && a[end - 1] === b[limit - 1]) { end--; limit--; }
  const changed = new Uint8Array(a.length);
  changed.fill(1, start, end);
  const width = limit - start + 1;
  if (end > start && limit > start && Math.max(end, limit) - start <= MAX_SEQUENCE) {
    const lengths = new Uint16Array((end - start + 1) * width);
    const at = (i: number, j: number) => (i - start) * width + j - start;
    for (let i = end - 1; i >= start; i--) {
      for (let j = limit - 1; j >= start; j--) {
        lengths[at(i, j)] = a[i] === b[j] ? 1 + lengths[at(i + 1, j + 1)]!
          : Math.max(lengths[at(i + 1, j)]!, lengths[at(i, j + 1)]!);
      }
    }
    // Break ties on the same string even when rendering the other side.
    let i = start, j = start;
    while (i < end && j < limit) {
      if (a[i] === b[j]) { changed[i++] = 0; j++; continue; }
      const down = lengths[at(i + 1, j)]!, across = lengths[at(i, j + 1)]!;
      if (down > across || (down === across && value < other)) i++;
      else j++;
    }
  }
  // The ASCII label marker identifies the encoding, not a changed character.
  // These offsets match the grapheme indices only for ASCII hostnames.
  if (hostname && comparableHostname(value)) {
    for (const match of value.matchAll(/(?:^|\.)xn--/giu)) {
      const end = match.index + match[0].length;
      changed.fill(0, end - 4, end);
    }
  }
  const runs: DifferenceRun[] = [];
  for (let i = 0; i < a.length;) {
    let next = i + 1;
    while (next < a.length && changed[next] === changed[i]) next++;
    runs.push({ text: a.slice(i, next).join(''), changed: Boolean(changed[i]) });
    i = next;
  }
  return runs;
}
