import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareSelectedPaymentInputs, type PaymentInputFormat } from '../packages/investigation/payment-change-review.mts';
import { selectedPdfFixture } from '../fixtures/selected-input-examples.mts';

const reviewedAt = '2026-10-01T00:00:00Z';
const data = (value: string | Uint8Array, kind: PaymentInputFormat = 'text') => ({
  kind, bytes: typeof value === 'string' ? new TextEncoder().encode(value) : value,
});
const invoice = 'BSB: 000-000\nAccount number: 123456789\nPhone: +61 2 5550 0101';
const row = (report: Awaited<ReturnType<typeof compareSelectedPaymentInputs>>, id: string) => report.comparisons.find(item => item.id === id)!;

test('escaped text in comments cannot turn a changed reply route into the same domain', async () => {
  const mail = (address: string) => data('Reply-To: ' + address + '\r\n\r\nBody', 'email');
  const earlier = mail('user@work.example.test');
  for (const suffix of ['', '(comment)', '(\\.\\t\\e\\s\\t)', '(note(\\)\\.)test)']) {
    const comparison = await compareSelectedPaymentInputs(earlier, mail('user@work.example' + suffix), reviewedAt);
    assert.equal(row(comparison, 'replyTo').state, 'changed', suffix);
  }
  const quoted = mail('"user\\"name"@work.example.test');
  assert.equal(row(await compareSelectedPaymentInputs(earlier, quoted, reviewedAt), 'replyTo').state, 'same');
});

test('locates changed payment evidence in a real PDF and outer email without returning private values', async () => {
  const pdf = data(selectedPdfFixture(false, invoice.split('\n')), 'pdf');
  const mail = data('Reply-To: private@reply.example\r\nContent-Type: text/html\r\n\r\n<div>BSB: 000-000</div><div>Account number: 987654321</div><p>Phone: +61 2 5550 0101</p><script>BSB: 010-999</script>', 'email');
  const result = await compareSelectedPaymentInputs(pdf, mail, reviewedAt);
  assert.equal(row(result, 'payment').state, 'changed');
  assert.equal(row(result, 'payment').prior.positions[0]?.page, 1);
  assert.equal(row(result, 'payment').next.positions[0]?.part, 'html');
  assert.equal(row(result, 'callback').state, 'same');
  assert.equal(row(result, 'replyTo').prior.state, 'not_found');
  assert.equal(row(result, 'replyTo').next.positions[0]?.part, 'reply-to');
  assert.doesNotMatch(JSON.stringify(result), /123456789|987654321|5550|private@|reply\.example/u);
});

test('a reformatted invoice matches, but missing, conflicting and unpaired fields do not', async () => {
  const changes = [
    ['New layout\nAccount no.: 123 456 789\nBSB:000000', 'same'],
    ['BSB: 000000\nAccount number: unreadable', 'not_comparable'],
    ['Our account has changed. 123456789', 'not_comparable'],
    ['BSB: 000000\nBSB: 010101\nAccount number: 123456789', 'not_comparable'],
  ] as const;
  for (const [newInvoice, state] of changes) {
    const comparison = await compareSelectedPaymentInputs(data(invoice), data(newInvoice), reviewedAt);
    assert.equal(row(comparison, 'payment').state, state);
  }
  const encrypted = await compareSelectedPaymentInputs(data(invoice), data(selectedPdfFixture(true), 'pdf'), reviewedAt);
  assert.equal(row(encrypted, 'payment').next.state, 'incomplete');
  const conflict = await compareSelectedPaymentInputs(data(invoice), data(changes[3][0]), reviewedAt);
  assert.equal(row(conflict, 'payment').next.state, 'ambiguous');
});

test('cannot join a destination across MIME parts and does not treat non-comparable phone syntax as unchanged', async () => {
  const mime = data('Reply-To: operator@reply.example\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain\r\n\r\nBSB: 000000\r\n--x\r\nContent-Type: text/plain\r\n\r\nAccount number: 123456789\r\n--x--\r\n', 'email');
  const after = data('Reply-To: different@REPLY.example\r\nContent-Type: text/plain\r\n\r\nBSB: 000000\r\nAccount number: 123456789\r\nCallback: 02 5550 0101', 'email');
  const result = await compareSelectedPaymentInputs(mime, after, reviewedAt);
  assert.equal(row(result, 'payment').prior.state, 'incomplete');
  assert.equal(row(result, 'payment').state, 'not_comparable');
  assert.equal(row(result, 'callback').next.state, 'unreadable');
  assert.equal(row(result, 'replyTo').state, 'same');
  for (const replyTo of ['Name <private@reply.example> stray@other.example', 'stray@other.example <private@reply.example>']) {
    const malformed = data(`Reply-To: ${replyTo}\r\n\r\nInvoice`, 'email');
    const badReply = await compareSelectedPaymentInputs(after, malformed, reviewedAt);
    assert.equal(row(badReply, 'replyTo').state, 'not_comparable');
    assert.equal(row(badReply, 'replyTo').next.state, 'unreadable');
  }
  const quotedDisplay = data('Reply-To: "Team @ Vendor" (office) <operator@reply.example>\r\n\r\nInvoice', 'email');
  assert.equal(row(await compareSelectedPaymentInputs(after, quotedDisplay, reviewedAt), 'replyTo').state, 'same');
});
