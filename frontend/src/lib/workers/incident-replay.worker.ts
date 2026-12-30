import {
  incidentReplay,
  readReplayRules,
  ReplayRefusal,
  type ReplaySelection,
} from '../analysis/incident-replay.ts';

self.onmessage = async (event: MessageEvent<ReplaySelection | { ruleFile: Blob; at: string }>) => {
  try {
    if ('ruleFile' in event.data) {
      self.postMessage({ archive: await readReplayRules(event.data.ruleFile, event.data.at) });
    } else {
      self.postMessage({ steps: await incidentReplay(event.data) });
    }
  } catch (error) {
    self.postMessage({
      error:
        error instanceof ReplayRefusal ? error.message : 'Choose valid, readable Case exports.',
    });
  }
};
