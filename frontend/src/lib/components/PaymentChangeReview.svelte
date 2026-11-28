<script lang="ts">
  import { onDestroy } from 'svelte';
  import { MAX_MESSAGE_INTAKE_BYTES } from '../../../../packages/contracts/message-intake.mts';
  import type { PaymentChangeReview, PaymentInputFormat } from '../../../../packages/investigation/payment-change-review.mts';
  import { runPaymentReviewWorker } from '#lib/message-intake-worker.ts';
  import LocalFileInput from './LocalFileInput.svelte';

  let { disabled = false }: { disabled?: boolean } = $props();
  let open = $state(false);
  let earlier = $state.raw<File | null>(null), incoming = $state.raw<File | null>(null);
  let review = $state.raw<PaymentChangeReview | null>(null);
  let busy = $state(false), error = $state('');
  let operation: AbortController | null = null;
  const format = (file: File): PaymentInputFormat | null => {
    if (/\.pdf$/iu.test(file.name)) return 'pdf';
    if (/\.eml$/iu.test(file.name)) return 'email';
    return /\.txt$/iu.test(file.name) ? 'text' : null;
  };
  const states = { same: 'Same supplied value', changed: 'Different supplied values', not_comparable: 'Not comparable' };
  const fieldLabels = { payment: 'Payment destination', replyTo: 'Reply-To domain', callback: 'Callback number' };
  const coverage = { observed: 'Found', not_found: 'Not found in reviewed text', unreadable: 'Could not read one supported value',
    ambiguous: 'Conflicting values', incomplete: 'Review incomplete' };
  type Position = PaymentChangeReview['comparisons'][number]['prior']['positions'][number];
  function label(position: Position) {
    if (position.part === 'reply-to') return 'Outer Reply-To header';
    const part = position.page !== null ? 'Page ' + position.page
      : position.part === 'html' ? 'Extracted HTML email text' : position.part === 'plain' ? 'Plain email body' : 'Text file';
    return position.line === null ? part : part + ', line ' + position.line;
  }
  function cancel() { operation?.abort(); operation = null; busy = false; }
  function changed() { cancel(); review = null; error = ''; }
  function toggle(event: Event & { currentTarget: HTMLDetailsElement }) {
    open = event.currentTarget.open;
    if (!open) { changed(); earlier = null; incoming = null; }
  }
  onDestroy(cancel);
  async function compare() {
    if (disabled || busy || !earlier || !incoming) return;
    changed();
    const left = format(earlier), right = format(incoming);
    if (!left || !right) { error = 'Choose PDF, EML or TXT files.'; return; }
    const controller = new AbortController();
    operation = controller; busy = true;
    try {
      const next = await runPaymentReviewWorker({ kind: 'payment-change', earlier: { kind: left, file: earlier },
        incoming: { kind: right, file: incoming }, reviewedAt: new Date().toISOString() }, controller.signal);
      if (operation === controller) review = next;
    } catch (cause) {
      if (operation === controller) error = cause instanceof Error ? cause.message : 'Comparison unavailable.';
    } finally { if (operation === controller) cancel(); }
  }
</script>

<details class="payment-review" ontoggle={toggle}>
  <summary>Review a payment change</summary>
  {#if open}
    <p>Compare a file you already trust with a new payment request. Review checks labelled BSB and account numbers, IBANs, international callback numbers and the outer Reply-To domain. For a multipart email, select its invoice separately; the message body isn’t compared. Scanned text isn’t read.</p>
    <div class="file-pair">
      <LocalFileInput label="Earlier trusted file" bind:file={earlier} onselect={changed} accept=".pdf,.eml,.txt" maximumBytes={MAX_MESSAGE_INTAKE_BYTES} {disabled} />
      <LocalFileInput label="New payment request" bind:file={incoming} onselect={changed} accept=".pdf,.eml,.txt" maximumBytes={MAX_MESSAGE_INTAKE_BYTES} {disabled} />
    </div>
    <div class="actions">
      <button class="btn" type="button" disabled={disabled || busy || !earlier || !incoming} onclick={() => void compare()}>Compare payment details</button>
      {#if busy}<button class="btn" type="button" onclick={cancel}>Cancel comparison</button>{/if}
      <span role="status">{busy ? 'Comparing selected files locally…' : review ? 'Comparison ready' : ''}</span>
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if review}
      <p><strong>Check changed details using an independently sourced contact.</strong> Matching values don’t confirm a request is authorised. No details were saved.</p>
      <dl class="comparisons">
        {#each review.comparisons as item (item.id)}
          <div>
            <dt>{fieldLabels[item.id]}</dt>
            <dd><strong>{states[item.state]}</strong>
              <div class="file-pair">
                {#each [{ name: 'Earlier', evidence: item.prior }, { name: 'New', evidence: item.next }] as side (side.name)}
                  <p><b>{side.name}:</b> {coverage[side.evidence.state]}{#if side.evidence.positions.length}<br />{[...new Set(side.evidence.positions.map(label))].join(' · ')}{/if}</p>
                {/each}
              </div>
            </dd>
          </div>
        {/each}
      </dl>
    {/if}
  {/if}
</details>

<style>
  .payment-review{min-width:0;border-bottom:1px solid var(--border);padding:12px 0}
  summary{cursor:pointer;min-height:32px;padding-block:4px;line-height:1.5}
  .file-pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr));gap:10px;min-width:0}
  .actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-block:12px}
  .comparisons{display:grid;gap:8px}
  .comparisons>div{padding:12px;border:1px solid var(--border);border-radius:var(--radius-sm)}
  dt{font-weight:600;color:var(--muted)}
  dd{margin:0}
  dd p{margin:4px 0 0;font-size:var(--text-sm)}
  @media print{.payment-review{display:none}}
</style>
