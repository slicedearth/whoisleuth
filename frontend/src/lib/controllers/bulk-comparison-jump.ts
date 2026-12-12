// Where a result opened from a domain comparison sits in the current Bulk view, and whether the same ordered
// comparison is still shown. Pure placement rules: the page owns focus, scrolling and state.

export type ComparisonJumpPlacement = Readonly<{
  /** Position in all results; -1 once the result is gone. */
  index: number;
  /** Position in the filtered and sorted results; -1 when the filters exclude it. */
  position: number;
  /** The 1-based page holding the result, or 0 when the filters exclude it. */
  page: number;
  /** Actually mounted: on the current page, or explicitly revealed on its own while the filters exclude it. */
  shown: boolean;
}>;

export function comparisonJumpPlacement<T>(input: Readonly<{
  target: T | null;
  results: readonly T[];
  filtered: readonly T[];
  pageSize: number;
  currentPage: number;
  revealed: boolean;
}>): ComparisonJumpPlacement {
  const index = input.target === null ? -1 : input.results.indexOf(input.target);
  const position = index === -1 ? -1 : input.filtered.indexOf(input.target as T);
  const page = position === -1 ? 0 : Math.floor(position / input.pageSize) + 1;
  const shown = index !== -1 && (position !== -1 ? page === input.currentPage : input.revealed);
  return Object.freeze({ index, position, page, shown });
}

/** The comparison still compares exactly these results, in this order. */
export function sameComparisonPair<T>(comparisonShown: boolean, candidates: readonly (T | undefined)[], pair: readonly [T, T]): boolean {
  return comparisonShown && candidates[0] === pair[0] && candidates[1] === pair[1];
}
