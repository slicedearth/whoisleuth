import { plainPaymentInstruction } from '../../../../packages/investigation/payment-change-review.mts';
import { normalizeExplicitIsoTimestamp } from '../../../../packages/evidence/observation.mts';

const MAX_IDENTITIES = 96;
type Part = {
  file:number; part:number; attached:boolean; digest:string; id:string | null; reply:string | null;
  time:string | null; sender:string | null; route:string | null; payment:string | null; quoted:boolean;
};
type Headers = readonly {key:string; value:string}[];

function mailbox(value: string | null) {
  const address = value && /^(?:[^<>,;]*<([^<>]+)>|([^<>]+))$/u.exec(value);
  if (!address) return null;
  const match = /^([a-z0-9_.+-]{1,64})@([a-z0-9.-]{1,253})$/iu.exec(address[1] ?? address[2]!);
  return match ? match[1] + '@' + match[2]!.toLowerCase() : null;
}
function oneId(value:string | null) {
  return value && /^<[^<>\s]{1,250}>$/u.test(value) ? value : null;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function declaredDate(raw: string | null) {
  const parts = /^(?:([a-z]{3}), )?(\d{1,2}) ([a-z]{3}) (\d{4}) (\d\d:\d\d:\d\d) ([+-]\d{4}|gmt|utc)$/u.exec(raw?.toLowerCase() ?? '');
  if (!parts) return null;
  const month = MONTHS.indexOf(parts[3]!) + 1;
  const date = parts[4] + '-' + String(month).padStart(2, '0') + '-' + parts[2]!.padStart(2, '0');
  const offset = parts[6]!;
  const zone = offset.length === 3 ? 'Z' : offset.slice(0, 3) + ':' + offset.slice(3);
  const recorded = normalizeExplicitIsoTimestamp(date + 'T' + parts[5] + zone);
  if (!recorded || (parts[1] && WEEKDAYS[new Date(date).getUTCDay()] !== parts[1])) return null;
  return recorded;
}

export function supplierConversation() {
  const parts: Part[] = [];
  let clipped = false;
  function observe(file:number, identity:{part:number;parentPart:number|null;digestSha256:string}, headers:Headers, plain:string | null) {
    if (parts.length >= MAX_IDENTITIES) { clipped = true; return; }
    const one = (name:string) => {
      const selected = headers.filter(header => header.key === name);
      return selected.length === 1 && selected[0]!.value.length <= 500 ? selected[0]!.value.trim() : null;
    };
    const sender = mailbox(one('from'));
    const route = headers.some(row => row.key === 'reply-to') ? mailbox(one('reply-to')) : sender;
    const body = plain && plain.length <= 65536 ? plain : null;
    const boundary = body?.search(/^[ \t]*(?:>|on [^\n]{0,300} wrote:|[- ]{2,}(?:original|forwarded) message|from:|begin forwarded message:)/imu) ?? -1;
    const current = boundary === -1 ? body : body!.slice(0,boundary);
    parts.push({file,part:identity.part,attached:identity.parentPart !== null,digest:identity.digestSha256,
      id:oneId(one('message-id')),reply:oneId(one('in-reply-to')),time:declaredDate(one('date')),sender,route,
      payment:current ? plainPaymentInstruction(current) : null,quoted:boundary !== -1});
  }
  function finish(files: readonly string[]) {
    const originals = parts.filter(item => files[item.file] !== 'unavailable');
    const rows = originals.map(item => {
      const parents = item.reply ? originals.filter(value => value.id === item.reply) : [];
      const conflict = !!item.id && originals.some(value => value.id === item.id && value.digest !== item.digest);
      const previous = parents.find(row => !row.attached) ?? parents[0];
      const status = clipped ? 'Review limit reached' : conflict || parents.some(row => row.digest !== previous?.digest)
        ? 'Same message ID, different bytes · check originals and line endings'
        : !item.reply ? 'No single reply reference' : !previous ? 'Request the original named in this reply'
        : !item.time || !previous.time || item.time <= previous.time ? 'Message dates do not establish order'
        : !item.sender || !previous.sender || item.sender !== previous.sender ? 'Different or missing sender address'
        : 'Same stated sender';
      const compare = (key:'route'|'payment') => status !== 'Same stated sender' || !previous?.[key] || !item[key]
        ? 'Unknown' : previous[key] === item[key] ? 'Same' : 'Changed';
      return {file:item.file,part:item.part,attached:item.attached,time:item.time,quoted:item.quoted,status,
        route:compare('route'),payment:compare('payment'),
        parents:parents.map(parent => ({file:parent.file,part:parent.part,attached:parent.attached}))};
    }).sort((a,b) => (a.time ?? '~').localeCompare(b.time ?? '~'));
    return {rows,clipped,first:rows.find(row => row.payment === 'Changed' || row.route === 'Changed')?.time ?? null};
  }
  return {observe,finish};
}
export type ConversationReview = ReturnType<ReturnType<typeof supplierConversation>['finish']>;
