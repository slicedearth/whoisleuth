import type { PDFWorker } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { assertMessageBytes } from './intake-report.mts';
import { singleMailboxDomain } from './mail-header-identity.mts';
import { phoneCandidateValue } from './intake-phones.mts';
import { MAX_DOCUMENT_TEXT_BYTES } from '../contracts/document-intake.mts';

export const PAYMENT_INPUT_FORMATS = ['text', 'email', 'pdf'] as const;
export type PaymentInputFormat = typeof PAYMENT_INPUT_FORMATS[number];
const PAYMENT_FIELDS = ['payment', 'replyTo', 'callback'] as const;
type Position = Readonly<{ part: 'text' | 'plain' | 'html' | 'page' | 'reply-to'; page: number | null; line: number | null }>;
type Coverage = 'observed' | 'not_found' | 'unreadable' | 'ambiguous' | 'incomplete';
type Value = Readonly<{ value: string; positions: readonly Position[] }>;
type Unusable = Extract<Coverage, 'ambiguous' | 'incomplete' | 'unreadable'>;
type Observation = Readonly<{ state: Coverage; positions: readonly Position[]; value?: string }>;
const MAX_LOCATIONS = 8;

// Deliberately narrow. A number on its own is not a destination; neither is
// an account number paired with a routing number from a different page/body.
const LABEL = /\b(bsb|account(?:[ \t]+number|[ \t]+no\.?)|iban|(?:callback|phone|telephone|tel)(?:[ \t]+number)?)\s*[:=][ \t\u00a0]*/giu;
const HORIZONTAL = /[ \t\u00a0\u202f]/gu;
function iban(value: string): string | null {
  const compact = value.replace(HORIZONTAL, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/u.test(compact)) return null;
  let check = 0;
  for (const char of compact.slice(4) + compact.slice(0, 4)) {
    const code = char.charCodeAt(0);
    check = code < 65 ? (check * 10 + code - 48) % 97 : (check * 100 + code - 55) % 97;
  }
  return check === 1 ? compact : null;
}
function collectField() {
  const values = new Map<string, Position[]>();
  const positions: Position[] = [];
  const unusable = new Set<Unusable>();
  return {
    add(entry: Value | { value: null; positions: readonly Position[] }, reason: Unusable = 'unreadable') {
      if (positions.length + entry.positions.length > MAX_LOCATIONS) { unusable.add('incomplete'); return; }
      positions.push(...entry.positions);
      if (entry.value === null) unusable.add(reason);
      else values.set(entry.value, [...(values.get(entry.value) ?? []), ...entry.positions]);
    },
    finish(incomplete = false): Observation {
      if (values.size > 1 || unusable.has('ambiguous')) return { state: 'ambiguous', positions };
      if (unusable.has('incomplete') || incomplete) return { state: 'incomplete', positions };
      if (unusable.has('unreadable')) return { state: 'unreadable', positions };
      if (!values.size) return { state: 'not_found', positions };
      const [value, foundAt] = values.entries().next().value!;
      return { state: 'observed', positions: foundAt, value };
    },
  };
}
function first(position: Position, line: number): Position { return { ...position, line }; }

function instructions() {
  let clipped = false;
  const fields = { payment: collectField(), replyTo: collectField(), callback: collectField() };
  let remaining = MAX_DOCUMENT_TEXT_BYTES;
  function observe(value: string, origin: Position) {
    if (value.length > remaining) { clipped = true; return; }
    remaining -= value.length;
    const routing = collectField(), account = collectField();
    let line = 0;
    for (const text of value.split(/\r\n|\r|\n/u)) {
      line++;
      const at = first(origin, line);
      let pending: RegExpMatchArray | undefined;
      const add = (match: RegExpMatchArray, end: number) => {
        const label = match[1]!.toLowerCase();
        const offset = match.index! + match[0].length;
        const token = end - offset > 128 ? '' : text.slice(offset, end).trim();
        if (label === 'bsb') {
          const digits = token.replace(HORIZONTAL, '').replace('-', '');
          routing.add({ value: /^\d{3}-?\d{3}$/u.test(token.replace(HORIZONTAL, '')) ? digits : null, positions: [at] });
        } else if (label.startsWith('account')) {
          const digits = token.replace(HORIZONTAL, '');
          account.add({ value: /^\d{5,10}$/u.test(digits) ? digits : null, positions: [at] });
        } else if (label === 'iban') {
          const id = iban(token);
          fields.payment.add({ value: id ? 'iban:' + id : null, positions: [at] });
        } else {
          const candidate = phoneCandidateValue(token);
          fields.callback.add({ value: candidate.canonical ? candidate.canonical + (candidate.extension ? ' x' + candidate.extension : '') : null, positions: [at] });
        }
      };
      for (const match of text.matchAll(LABEL)) {
        if (!pending && text.slice(0, match.index).trim()) break;
        if (pending) add(pending, match.index!);
        pending = match;
      }
      if (pending) add(pending, text.length);
    }
    const bsb = routing.finish(), number = account.finish();
    if (bsb.state !== 'not_found' || number.state !== 'not_found') {
      fields.payment.add({
        value: bsb.value && number.value ? 'au:' + bsb.value + ':' + number.value : null,
        positions: [...bsb.positions, ...number.positions],
      }, bsb.state === 'ambiguous' || number.state === 'ambiguous' ? 'ambiguous'
        : bsb.state === 'incomplete' || number.state === 'incomplete' ? 'incomplete' : 'unreadable');
    }
  }
  const position = (part: Position['part'], page: number | null = null): Position => ({ part, page, line: null });
  return { fields, observe, position, clipped: () => clipped };
}

/** One unquoted plain-text body, never a joined thread or multipart text. */
export function plainPaymentInstruction(body: string) {
  const input = instructions();
  input.observe(body, input.position('plain'));
  return input.fields.payment.finish(input.clipped()).value ?? null;
}

async function readPaymentInput(bytes: Uint8Array, kind: PaymentInputFormat, reviewedAt: string, pdfWorker?: PDFWorker) {
  assertMessageBytes(bytes);
  const { fields, observe, position, clipped } = instructions();
  let incompleteText = false;
  try {
    if (kind === 'text') observe(new TextDecoder('utf-8', { fatal: true }).decode(bytes), position('text'));
    else if (kind === 'pdf') {
      const { reviewPdfInput } = await import('./pdf-intake.mts');
      const { report } = await reviewPdfInput(bytes, reviewedAt, pdfWorker, (text, page) => observe(text, position('page', page)));
      incompleteText ||= report.documentReview?.state !== 'reviewed';
    } else if (kind === 'email') {
      const { reviewMessageInput } = await import('./message-intake.mts');
      await reviewMessageInput(bytes, 'email', reviewedAt, undefined, {
        text: (value, format) => observe(value, position(format)),
        replyTo(headers) {
          if (!headers.length) return;
          fields.replyTo.add({ value: headers.length === 1 ? singleMailboxDomain(headers[0]!) : null,
            positions: [position('reply-to')] }, headers.length > 1 ? 'ambiguous' : 'unreadable');
        },
        incomplete() { incompleteText = true; },
      });
    } else throw new TypeError('Unsupported payment input format.');
  } catch {
    return {
      payment: fields.payment.finish(true), callback: fields.callback.finish(true), replyTo: fields.replyTo.finish(true),
    };
  }
  return {
    payment: fields.payment.finish(incompleteText || clipped()), callback: fields.callback.finish(incompleteText || clipped()), replyTo: fields.replyTo.finish(),
  };
}

/** No values, excerpts, full addresses, filenames, or account-derived hashes cross this boundary. */
export async function compareSelectedPaymentInputs(
  earlier: Readonly<{ bytes: Uint8Array; kind: PaymentInputFormat }>,
  incoming: Readonly<{ bytes: Uint8Array; kind: PaymentInputFormat }>,
  reviewedAt: string,
  pdfWorker?: PDFWorker,
) {
  const left = await readPaymentInput(earlier.bytes, earlier.kind, reviewedAt, pdfWorker);
  const right = await readPaymentInput(incoming.bytes, incoming.kind, reviewedAt, pdfWorker);
  return {
    comparisons: PAYMENT_FIELDS.map(id => {
      const { value: before, ...prior } = left[id];
      const { value: after, ...next } = right[id];
      return { id, state: before !== undefined && after !== undefined
        ? before === after ? 'same' as const : 'changed' as const
        : 'not_comparable' as const, prior, next };
    }),
  };
}
export type PaymentChangeReview = Awaited<ReturnType<typeof compareSelectedPaymentInputs>>;
