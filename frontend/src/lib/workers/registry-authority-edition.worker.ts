import { inspectSelectedRegistryFile, type RegistryEditionReply, type RegistryEditionRequest } from '../registry-authority-edition-worker-model.ts';

const worker = self as unknown as {
  onmessage: ((event: MessageEvent<RegistryEditionRequest>) => void) | null;
  postMessage: (reply: RegistryEditionReply) => void;
};

worker.onmessage = async ({ data }) => {
  worker.onmessage = null;
  worker.postMessage(await inspectSelectedRegistryFile(data));
};
