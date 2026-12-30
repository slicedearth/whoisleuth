import { getContext } from 'svelte';

export const CASE_READING = Symbol('case-reading');
type CaseReading = {
  reveal: (kind: 'pin' | 'decision', id: string) => Promise<void>;
};
export const caseReading = () => getContext<CaseReading | undefined>(CASE_READING);
