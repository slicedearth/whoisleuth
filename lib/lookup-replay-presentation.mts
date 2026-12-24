import type { LookupEvidenceReplay } from './lookup-evidence-replay.mts';

// The validated replay bounds facts and source notes. Keep the notes at
// source level so a long answer set cannot multiply them in print or text.
export function replayPresentation(replay: Pick<LookupEvidenceReplay, 'sources' | 'facts'>) {
  const sources = new Map(replay.sources.map(source => [source.id, source]));
  return {
    sources: replay.sources,
    facts: replay.facts.map(fact => {
      const source = sources.get(fact.sourceId);
      return {
        ...fact,
        observedAt: source?.observedAt ?? null,
        limitationCount: source?.limitations.length ?? 0,
      };
    }),
  };
}
