import { createLinkIntake, type LinkIntake } from '../../../../packages/investigation/link-intake.mts';
import { MAX_INTAKE_LINKS, MAX_INTAKE_URL_LENGTH } from '../../../../packages/contracts/message-intake.mts';
import { parseCredentialFreeHttpUrl } from '../../../../packages/evidence/lookup-target.mts';

// Plain pasted input is separate from the broader file/document intake budget.
export const MAX_PUBLIC_LINK_TEXT_BYTES = 64 * 1024;
export const MAX_PUBLIC_LINK_URL_BYTES = MAX_INTAKE_URL_LENGTH;
export const PUBLIC_LINK_EXAMPLE = Object.freeze({
  input: 'hxxps://signin.example/?next=https%3A%2F%2Faccounts.example%2Fverify',
  displayedText: 'portal.example',
});
export type PublicLinkInputKind = 'link' | 'text';
export type PublicLinkInspection = Readonly<
  { state: 'reviewed'; intake: LinkIntake } | { state: 'unavailable'; message: string }
>;

export function publicLinkInputFits(value: string, maximum: number): boolean {
  return value.length <= maximum && new TextEncoder().encode(value).byteLength <= maximum;
}

/** What a review left out. A full list does not show that more links existed, only that any more would be missing. */
export function publicLinkScopeNote(intake: LinkIntake): string | null {
  if (!intake.bounded) return intake.rejected > 0 ? 'Some addresses were excluded from review.' : null;
  return intake.links.length >= MAX_INTAKE_LINKS
    ? `This review lists up to ${MAX_INTAKE_LINKS} addresses, so any others may be left out.`
    : 'Only part of the input was examined.';
}

/** Read only an admitted target. Escaping a byte can expand it to three characters.
 * Keep path text behind a separate disclosure and never decode it as another URL. */
export function publicLinkParts(link: LinkIntake['links'][number], target: LinkIntake['targets'][number] | undefined) {
  if (!target || target.id !== link.id) return null;
  const url = parseCredentialFreeHttpUrl(target.exactUrl, MAX_PUBLIC_LINK_URL_BYTES * 3);
  if (!url || url.port || url.origin !== link.origin || url.hostname !== link.hostname) return null;
  const path = url.pathname;
  let segments = 0;
  for (let i = 1; i < path.length; i++) {
    if (path[i] !== '/' && path[i - 1] === '/') segments++;
  }
  return {
    protocol: url.protocol,
    path,
    pathLabel: path === '/' ? '/ (root)' : `${segments} non-empty segment${segments === 1 ? '' : 's'}`,
  };
}

/** Inert supplied input only: no resolution, collection, persistence or export. */
export function inspectPublicLinks(kind: PublicLinkInputKind, input: string, displayedText = ''): PublicLinkInspection {
  const maximum = kind === 'link' ? MAX_PUBLIC_LINK_URL_BYTES : MAX_PUBLIC_LINK_TEXT_BYTES;
  if (!publicLinkInputFits(input, maximum) || !publicLinkInputFits(displayedText, MAX_PUBLIC_LINK_URL_BYTES)) {
    return { state: 'unavailable', message: 'This input exceeds the local review size limit. Review a smaller selection.' };
  }
  if (!input.trim()) return { state: 'unavailable', message: 'Enter a link or paste text to review.' };
  try {
    const parser = createLinkIntake();
    if (kind === 'link') parser.add(input, 'text', displayedText);
    else parser.addText(input);
    return { state: 'reviewed', intake: parser.result() };
  } catch {
    return { state: 'unavailable', message: 'This input could not be reviewed locally. Saved work has not been changed.' };
  }
}
