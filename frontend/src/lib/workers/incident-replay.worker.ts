import {
  incidentReplay,
  ReplayRefusal,
  type ReplaySelection,
} from '../analysis/incident-replay.ts';

self.onmessage = async (event: MessageEvent<ReplaySelection>) => {
  try {
    self.postMessage({ steps: await incidentReplay(event.data) });
  } catch (error) {
    self.postMessage({
      error:
        error instanceof ReplayRefusal ? error.message : 'Choose valid, readable Case exports.',
    });
  }
};
