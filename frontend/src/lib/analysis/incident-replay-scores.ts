import type { ReplaySteps } from './incident-replay.ts';

export const MAX_REPLAY_FILES = 8;

export function validReplaySelection(files: readonly Blob[], fixed = false) {
  if (fixed ? files.length !== 1 : files.length < 2 || files.length > MAX_REPLAY_FILES) return false;
  return files.reduce((bytes, file) => bytes + file.size, 0) <= 16 * 1024 * 1024;
}

export type ReplayAssessment = {
  family: string;
  use: 'practice' | 'assessment';
  label: 'incident' | 'benign' | 'unknown';
  step: ReplaySteps[number];
};

export function addAssessment(prior: readonly ReplayAssessment[], next: ReplayAssessment) {
  if (prior.length >= 100 || !/^[a-z0-9_-]{1,40}$/u.test(next.family))
    throw new TypeError('Use a short family alias and at most 100 decisions per session.');
  if (prior.some((item) => item.step.digest === next.step.digest))
    throw new TypeError('Already assessed in this session.');
  if (
    next.use === 'assessment' &&
    next.step.riskCohort &&
    prior.some(
      (item) =>
        item.use === 'assessment' &&
        item.step.riskCohort &&
        item.step.riskCohort !== next.step.riskCohort,
    )
  ) {
    throw new TypeError(
      'Risk model or collection depth differs. Clear the replay session before assessing this set.',
    );
  }
  if (prior.some((item) => item.family === next.family && item.use !== next.use)) {
    throw new TypeError('Keep each template family in practice or assessment, not both.');
  }
  return [...prior, next];
}

export function replayScores(history: readonly ReplayAssessment[], rule: 'baseline' | 'candidate') {
  let known = 0;
  let unknown = 0;
  let abstained = 0;
  let correct = 0;
  let falsePositives = 0;
  for (const entry of history) {
    if (entry.use === 'practice') continue;
    if (entry.label === 'unknown') {
      unknown++;
      continue;
    }
    known++;
    if (entry.step[rule] === 'abstain') {
      abstained++;
      continue;
    }
    if ((entry.step[rule] === 'match') === (entry.label === 'incident')) correct++;
    else if (entry.label === 'benign') falsePositives++;
  }
  return { known, unknown, abstained, correct, falsePositives };
}

/** A small private fixture references the original without duplicating it. */
export function falsePositiveFixture(entry: ReplayAssessment) {
  if (entry.label !== 'benign' || ![entry.step.baseline, entry.step.candidate].includes('match'))
    return null;
  return {
    originalSha256: entry.step.digest,
    event: entry.step.event,
    knownBy: entry.step.known,
    expected: 'no match',
    baseline: entry.step.baseline,
    candidate: entry.step.candidate,
  };
}
