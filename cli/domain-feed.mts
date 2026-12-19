import { openFileForInspection } from '../lib/bounded-file.mts';
import { DOMAIN_FEED_LIMITS } from '../packages/monitoring/domain-feed-selection.mts';
import { CliUsageError } from './errors.mts';

/** Stream one descriptor-bound local regular file; URLs, pipes and symlinks are not inputs. */
export async function* readDomainFeedFile(source: string, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  if (!source || /^[a-z][a-z0-9+.-]*:\/\//iu.test(source)) throw new CliUsageError('Domain feed review requires an explicit local regular file, not a URL.');
  if (signal?.aborted) throw new DOMException('Feed reading was cancelled.', 'AbortError');
  const { handle, before } = await openFileForInspection(source, 'The domain feed', signal ? { signal } : {});
  let stream: ReturnType<typeof handle.createReadStream> | undefined;
  const abort = () => stream?.destroy(new DOMException('Feed reading was cancelled.', 'AbortError'));
  try {
    if (signal?.aborted) throw new DOMException('Feed reading was cancelled.', 'AbortError');
    if (!before.isFile()) throw new CliUsageError('The domain feed must be a regular file.');
    if (before.size > DOMAIN_FEED_LIMITS.bytes) throw new CliUsageError('The domain feed exceeds its 256 MiB raw-byte ceiling.');
    stream = handle.createReadStream({ autoClose: false, highWaterMark: 64 * 1024 });
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    let bytes = 0;
    for await (const chunk of stream) {
      if (signal?.aborted) throw new DOMException('Feed reading was cancelled.', 'AbortError');
      if (!(chunk instanceof Uint8Array) || chunk.byteLength > DOMAIN_FEED_LIMITS.bytes - bytes)
        throw new CliUsageError('The domain feed exceeds its raw-byte ceiling.');
      bytes += chunk.byteLength; yield chunk;
    }
    const after = await handle.stat({ bigint: true });
    if (BigInt(bytes) !== before.size || after.size !== before.size || before.dev !== after.dev || before.ino !== after.ino
      || after.mtimeNs !== before.mtimeNs || after.ctimeNs !== before.ctimeNs)
      throw new CliUsageError('The domain feed changed while it was being read; no review was produced.');
  } finally {
    signal?.removeEventListener('abort', abort);
    stream?.destroy();
    await handle.close();
  }
}
