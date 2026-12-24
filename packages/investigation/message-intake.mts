import type { Email } from 'postal-mime';
import type { DefaultTreeAdapterTypes } from 'parse5';
import { sha256ArtifactBytes } from '../evidence/artifact-integrity.mts';
import { createLinkIntake } from './link-intake.mts';
import { createIndicatorIntake, MAX_INTAKE_INDICATOR_TEXT } from './intake-indicators.mts';
import { reviewPhoneCandidates } from './intake-phones.mts';
import { AUTHENTICATION_METHODS, addressDomains, authenticationServiceDomains,
  dkimSigningDomains } from './mail-header-identity.mts';
import { createIntakeReport } from './intake-report.mts';
export { assertMessageBytes } from './intake-report.mts';
import { requestedActionHints } from './requested-action-hints.mts';
import { reviewMailAuthentication, aggregateMailAuthentication } from './mail-authentication-review.mts';
import { MAX_AUTHENTICATION_HEADERS, type MailAuthenticationHeader } from '../contracts/mail-authentication.mts';
import { MAX_MESSAGE_INTAKE_BYTES,
  MAX_MESSAGE_PARTS, MAX_MESSAGE_DEPTH, MAX_MESSAGE_HTML_NODES, MAX_INTAKE_URL_LENGTH,
  type IntakeLink, type MessageActionHint, type MessageIdentity, type MessageAuthenticationClaim,
  type MessageIntakeKind, type MessageIntakeResult } from '../contracts/message-intake.mts';

const HTML_TEXT_BLOCK = /^(?:address|article|aside|blockquote|body|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tr|ul)$/u;
const MAX_CALENDAR_LINES = 50_000;
const CALENDAR_LINK_FIELDS = new Set(['URL', 'DESCRIPTION', 'LOCATION', 'X-ALT-DESC', 'ATTACH']);

function calendarField(line: string) {
  let quoted = false, start = 0;
  const fields: string[] = [];
  for (let index = 0; index < Math.min(line.length, MAX_INTAKE_URL_LENGTH); index++) {
    const char = line[index];
    if (char === '"') quoted = !quoted;
    if (quoted || (char !== ';' && char !== ':')) continue;
    fields.push(line.slice(start, index));
    start = index + 1;
    if (char === ':') return { parameters: fields.slice(1), value: line.slice(start) };
  }
  return null;
}

export type SelectedEmailObserver = Readonly<{
  text: (value: string, format: 'plain' | 'html') => void;
  replyTo: (headers: readonly string[]) => void;
  incomplete: () => void;
}>;

type EmailPartDigest = MessageIntakeResult['report']['messageParts'][number];

/** All parsing is inert. Only HTTP(S) link targets are offered for deliberate collection. */
/** Each reviewed part's ARC headers, for a transient structure preview; they never enter the intake report. */
export type ArcHeaderObserver = (part: number, headers: readonly Readonly<{ name: string; value: string }>[]) => void;

export async function reviewMessageInput(bytes: Uint8Array, kind: MessageIntakeKind, reviewedAt: string, qrText?: readonly string[], selectedEmail?: SelectedEmailObserver, onEmailPart?: (value: EmailPartDigest, headers: Email['headers'], plain: string | null) => void, onArcHeaders?: ArcHeaderObserver): Promise<MessageIntakeResult> {
  const base = await createIntakeReport(bytes, kind, reviewedAt);
  if (!['text', 'email', 'calendar', 'qr'].includes(kind)) throw new TypeError('Use the selected-file intake entry point for this format.');
  const links = createLinkIntake(), indicators = createIndicatorIntake(), identities: MessageIdentity[] = [], authenticationClaims: MessageAuthenticationClaim[] = [];
  const actionHints = new Set<MessageActionHint>(), bounds = new Set<string>();
  const authenticationHeaders: MailAuthenticationHeader[] = [];
  const messageParts: Array<{ part: number; parentPart: number | null; digestSha256: string; byteLength: number }> = [];
  let omittedAuthenticationHeaders = 0;
  let partialAuthentication = false;
  let reviewedParts = 0, unreviewedAttachments = 0, decodedBytes = 0;
  const text = (value: string, source: 'text' | 'calendar', partId: string, includeIndicators = true) => {
    for (const hint of requestedActionHints(value)) actionHints.add(hint);
    links.addText(value, source, kind === 'email' ? { partId, page: null } : undefined);
    if (includeIndicators) indicators.addText(value, source, { partId, page: null });
  };
  async function html(value: string, partId: string, observer?: SelectedEmailObserver) {
    const { parse, defaultTreeAdapter } = await import('parse5');
    // parse5 never renders, loads resources, or runs supplied script.
    let allocated = 0;
    const htmlBound = new Error('HTML work bound');
    const admit = () => { if (++allocated > MAX_MESSAGE_HTML_NODES) throw htmlBound; };
    let tree: DefaultTreeAdapterTypes.Document;
    try {
      tree = parse(value, { treeAdapter: { ...defaultTreeAdapter,
        createElement(...args) { admit(); return defaultTreeAdapter.createElement(...args); },
        createTextNode(...args) { admit(); return defaultTreeAdapter.createTextNode(...args); },
        createCommentNode(...args) { admit(); return defaultTreeAdapter.createCommentNode(...args); },
      } });
    } catch (cause) { if (cause !== htmlBound) throw cause; bounds.add('HTML nodes'); observer?.incomplete(); return; }
    const queue: Array<DefaultTreeAdapterTypes.Node | null> = [tree];
    const indicatorText: string[] = [];
    let indicatorCharacters = 0, indicatorOverflow = false;
    const appendIndicatorText = (value: string) => {
      if (indicatorOverflow) return;
      if (value.length > MAX_INTAKE_INDICATOR_TEXT - indicatorCharacters) {
        indicatorOverflow = true;
        indicatorText.length = 0;
        indicators.markPartial();
        return;
      }
      indicatorCharacters += value.length;
      indicatorText.push(value);
    };
    let nodes = 0;
    while (queue.length) {
      const node = queue.pop()!;
      if (node === null) { appendIndicatorText('\n'); continue; }
      if (++nodes > MAX_MESSAGE_HTML_NODES) { bounds.add('HTML nodes'); observer?.incomplete(); break; }
      if ('tagName' in node) {
        const attrs = new Map(node.attrs.map(attr => [attr.name, attr.value]));
        if (node.tagName === 'a' && attrs.has('href')) {
          const shown: string[] = [], children = [...node.childNodes];
          let count = 0;
          while (children.length && ++count <= MAX_MESSAGE_HTML_NODES) {
            const child = children.pop()!;
            if ('value' in child) shown.push(child.value);
            if ('childNodes' in child) children.push(...child.childNodes);
          }
          links.add(attrs.get('href')!, 'html_link', shown.reverse().join('').trim(), null, 0, { partId, page: null });
        }
        if (node.tagName === 'form' && attrs.has('action')) links.add(attrs.get('action')!, 'html_form', '', null, 0, { partId, page: null });
        if ((node.tagName === 'iframe' || node.tagName === 'frame') && attrs.has('src')) links.add(attrs.get('src')!, 'html_frame', '', null, 0, { partId, page: null });
        if (node.tagName === 'script' || node.tagName === 'style') continue;
        if (HTML_TEXT_BLOCK.test(node.tagName)) {
          appendIndicatorText('\n');
          queue.push(null);
        } else if (node.tagName === 'br' || node.tagName === 'td' || node.tagName === 'th') appendIndicatorText(' ');
      }
      if ('value' in node) {
        text(node.value, 'text', partId, false);
        // Inline markup must not separate a credential label from its value.
        // Block boundaries keep unrelated visible paragraphs independently usable.
        appendIndicatorText(node.value.replace(/\s+/gu, ' '));
      }
      if ('childNodes' in node) for (let index = node.childNodes.length - 1; index >= 0; index--) queue.push(node.childNodes[index]!);
    }
    if (!indicatorOverflow) {
      const visibleText = indicatorText.join('');
      indicators.addText(visibleText, 'text', { partId, page: null });
      observer?.text(visibleText, 'html');
    } else observer?.incomplete();
  }
  function calendar(value: string, partId: string) {
    const unfolded = value.replace(/\r?\n[ \t]/gu, '');
    // No attendee names, addresses, descriptions or event identifiers enter the report.
    let lines = 0;
    for (const [line] of unfolded.matchAll(/[^\r\n]+/gu)) {
      if (++lines > MAX_CALENDAR_LINES) { bounds.add('Calendar lines'); break; }
      const name = /^[A-Z-]{1,32}(?=[:;]|$)/iu.exec(line)?.[0]?.toUpperCase();
      if (!name || !CALENDAR_LINK_FIELDS.has(name)) continue;
      const field = calendarField(line);
      if (name === 'ATTACH') {
        // A supplied URI can be reviewed as text; its body, like inline
        // binary data, was not inspected or opened.
        unreviewedAttachments++;
        if (!field || field.parameters.some(parameter => /^ENCODING=/iu.test(parameter))) continue;
        const valueTypes = field.parameters.filter(parameter => /^VALUE=/iu.test(parameter));
        if (valueTypes.length && (valueTypes.length !== 1 || !/^VALUE=(?:URI|"URI")$/iu.test(valueTypes[0]!))) continue;
        links.add(field.value, 'calendar', '', null, 0, { partId, page: null });
      } else if (field) {
        text(field.value.replace(/\\n/giu, '\n').replace(/\\([,;\\])/gu, '$1'), 'calendar', partId);
      } else {
        bounds.add('Unreviewed calendar field');
      }
    }
  }
  function identity(part: number, role: MessageIdentity['role'], domains: readonly string[]) {
    for (const domain of domains) identities.push({ part, role, domain });
  }
  function headers(mail: Email, part: number) {
    // The parser's header limits already bound this list; the preview applies its own per-part bound.
    onArcHeaders?.(part, mail.headers.filter(header => header.key.startsWith('arc-')).map(header => ({ name: header.key, value: header.value })));
    const sourceReview = reviewMailAuthentication(mail.headers.map(header => ({ name: header.key, value: header.value })), part, MAX_AUTHENTICATION_HEADERS - authenticationHeaders.length);
    authenticationHeaders.push(...sourceReview.headers);
    omittedAuthenticationHeaders += sourceReview.omittedHeaders;
    partialAuthentication ||= sourceReview.headers.some(header => !['parsed', 'none'].includes(header.state));
    if (sourceReview.omittedHeaders) bounds.add('Authentication headers');
    const values = (name: string) => mail.headers.filter(header => header.key === name).map(header => header.value);
    identity(part, 'from', addressDomains(values('from')));
    identity(part, 'reply_to', addressDomains(values('reply-to')));
    identity(part, 'return_path', addressDomains(values('return-path')));
    identity(part, 'dkim', dkimSigningDomains(values('dkim-signature')));
    const reported = values('authentication-results');
    identity(part, 'authentication_service', authenticationServiceDomains(reported));
    const aggregate = aggregateMailAuthentication(sourceReview);
    for (const method of AUTHENTICATION_METHODS) {
      const claim = aggregate[method];
      if (claim.observations) authenticationClaims.push({ part, method, result: claim.state });
    }
  }
  async function message(input: Uint8Array, depth: number, parentPart: number | null): Promise<void> {
    if (depth > MAX_MESSAGE_DEPTH || reviewedParts >= MAX_MESSAGE_PARTS) { bounds.add('Message nesting or parts'); unreviewedAttachments++; return; }
    decodedBytes += input.byteLength;
    if (decodedBytes > MAX_MESSAGE_INTAKE_BYTES * 2) { bounds.add('Decoded message bytes'); unreviewedAttachments++; return; }
    const { default: PostalMime } = await import('postal-mime');
    let mail: Email;
    try { mail = await PostalMime.parse(input, { maxNestingDepth: MAX_MESSAGE_DEPTH, maxHeadersSize: 256 * 1024, rfc822Attachments: true, forceRfc822Attachments: true, attachmentEncoding: 'arraybuffer' }); }
    catch { throw new TypeError('The message could not be decoded within the MIME nesting and header limits. No input was retained.'); }
    const part = ++reviewedParts;
    const identity = { part, parentPart, digestSha256: parentPart === null ? base.source.digestSha256 : await sha256ArtifactBytes(input), byteLength: input.byteLength };
    messageParts.push(identity);
    if (onEmailPart) {
      const types = mail.headers.filter(header => header.key === 'content-type');
      const plain = types.length <= 1 && !mail.attachments.length &&
        (types[0]?.value.split(';', 1)[0]?.trim().toLowerCase() ?? 'text/plain') === 'text/plain';
      onEmailPart(identity, mail.headers, plain ? mail.text ?? null : null);
    }
    headers(mail, part);
    const observer = parentPart === null ? selectedEmail : undefined;
    observer?.replyTo(mail.headers.filter(header => header.key === 'reply-to').map(header => header.value));
    if (observer) {
      const types = mail.headers.filter(header => header.key === 'content-type');
      const outerType = types[0]?.value.split(';', 1)[0]?.trim().toLowerCase() ?? 'text/plain';
      // PostalMime exposes joined/synthesised text, not source-owned body
      // parts. Never assemble a payment destination from such a join.
      if (types.length > 1 || !['text/plain', 'text/html'].includes(outerType) || mail.attachments.length) {
        observer.incomplete();
        return;
      }
      if (outerType === 'text/html' && mail.html) await html(mail.html, 'message-1', observer);
      else if (outerType === 'text/plain' && mail.text) observer.text(mail.text, 'plain');
      else observer.incomplete();
      return;
    }
    if (mail.text) {
      text(mail.text, 'text', `message-${part}`);
    }
    if (mail.html) await html(mail.html, `message-${part}`);
    for (const attachment of mail.attachments) {
      if (reviewedParts >= MAX_MESSAGE_PARTS) { bounds.add('Message parts'); unreviewedAttachments++; continue; }
      const body = typeof attachment.content === 'string' ? new TextEncoder().encode(attachment.content) : new Uint8Array(attachment.content);
      if (attachment.mimeType === 'message/rfc822') await message(body, depth + 1, part);
      else if (attachment.mimeType === 'text/calendar') {
        const calendarPart = ++reviewedParts;
        messageParts.push({ part: calendarPart, parentPart: part, digestSha256: await sha256ArtifactBytes(body), byteLength: body.byteLength });
        calendar(new TextDecoder().decode(body), `message-${calendarPart}`);
      }
      else { unreviewedAttachments++; }
    }
  }
  if (kind === 'email') await message(bytes, 0, null);
  else if (kind === 'qr') {
    if (!Array.isArray(qrText) || qrText.length > MAX_MESSAGE_PARTS || qrText.some(value => typeof value !== 'string' || value.length > 8_192)) throw new TypeError('QR review requires bounded decoded text.');
    reviewedParts = qrText.length;
    for (const value of qrText) {
      for (const hint of requestedActionHints(value)) actionHints.add(hint);
      links.addQr(value);
    }
  } else {
    reviewedParts = 1;
    const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (kind === 'calendar') calendar(value, 'input'); else text(value, 'text', 'input');
  }
  const result = links.result();
  for (const limitation of result.limitations) bounds.add(limitation);
  if (result.bounded) bounds.add('Link extraction');
  const indicatorResult = indicators.result();
  if (indicatorResult.indicatorCoverage.state === 'partial') bounds.add('Indicator extraction');
  const phoneReview = kind === 'text' ? reviewPhoneCandidates(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), base.source.digestSha256) : undefined;
  return { report: { ...base,
    coverage: { state: bounds.size || unreviewedAttachments || partialAuthentication ? 'partial' : 'reviewed', reviewedParts, unreviewedAttachments, rejectedLinks: result.rejected, boundsReached: [...bounds] },
    identities, authenticationClaims, authenticationReview: { headers: authenticationHeaders, omittedHeaders: omittedAuthenticationHeaders }, messageParts,
    ...indicatorResult, links: result.links, actionHints: [...actionHints] }, targets: result.targets, ...(phoneReview ? { phoneReview } : {}) };
}
