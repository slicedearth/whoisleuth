import { REGISTRY_AUTHORITY_EDITIONS, reviewSelectedRegistryEdition,
  type RegistryAuthoritySelection, type SelectedRegistryEdition } from '../../../packages/investigation/registry-authority-edition.mts';

export type RegistryEditionRequest = Readonly<{ file: Blob; selection: RegistryAuthoritySelection }>;
export type RegistryEditionReply = { ok: true; review: SelectedRegistryEdition } | { ok: false };

export async function inspectSelectedRegistryFile({ file, selection }: RegistryEditionRequest): Promise<RegistryEditionReply> {
  if (!Object.hasOwn(REGISTRY_AUTHORITY_EDITIONS, selection.kind) || !(file instanceof Blob)
    || !file.size || file.size > REGISTRY_AUTHORITY_EDITIONS[selection.kind].maxBytes) return { ok: false };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    try { return { ok: true, review: await reviewSelectedRegistryEdition(selection, bytes) }; }
    finally { bytes.fill(0); }
  } catch { return { ok: false }; }
}
