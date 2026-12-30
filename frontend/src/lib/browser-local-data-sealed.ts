import {
  readLocalDataRecords, verifyLocalDataCapture,
  type AnyLocalDataCollectionDefinition, type BrowserLocalDataCodec, type CapturedLocalDataCollection,
} from './browser-local-data-content.ts';

type SealedCodec = NonNullable<BrowserLocalDataCodec['sealed']>;

/** Authenticate one captured collection and open its records as JSON bytes, for a worker that receives no key. */
export async function openSealedLocalData(definition: AnyLocalDataCollectionDefinition, capture: CapturedLocalDataCollection, codec: BrowserLocalDataCodec, sealed: SealedCodec) {
  await verifyLocalDataCapture(definition, capture, codec);
  return { manifest: capture.manifest, records: await readLocalDataRecords(definition, capture.records,
    record => sealed.open({ collection: definition.id, lookupKey: record.lookupKey, payload: record.payload, maximumBytes: definition.maximumBytes })) };
}

/** Check that every record that a worker read belongs where it was stored. */
export async function confirmSealedLocalData(definition: AnyLocalDataCollectionDefinition, { records }: CapturedLocalDataCollection, ids: readonly string[], sealed: SealedCodec) {
  await readLocalDataRecords(definition, ids.map((id, place) => ({ id, lookupKey: records[place]!.lookupKey })),
    record => sealed.confirm({ collection: definition.id, ...record }));
}
