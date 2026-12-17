import { createCase, updateCase } from '../../../../packages/cases/case-record-operations.mts';
import type { CasePatch, CaseRecord } from '../../../../packages/cases/case-record-contracts.mts';
import { emptyCaseDraftStore, normalizeCaseDraftStore, removeCaseDraft } from '../../../../packages/cases/case-drafts.mts';
import type { CaseDraftReceipt } from '../../../../packages/contracts/case-drafts.mts';
import type { DraftStorage } from '../controllers/case-draft-recovery.ts';
import { appendCaseAction, appendCaseActionTransition } from '../../../../packages/cases/case-response-actions.mts';
import { countEvidenceLinkedCaseDecisions } from '../../../../packages/cases/case-response-model.mts';
import { buildCaseResponseReviewInputs } from '../../../../packages/cases/case-response-packet.mts';
import { caseIncidentTargets } from '../../../../packages/cases/case-workflow-metadata.mts';
import { caseResponseObjectChoices } from '../../../../packages/cases/case-response-object.mts';
import { caseRecheckAnswerContext } from '../../../../packages/cases/case-recheck-model.mts';
import { PLATFORM_REPORTING_ROUTES } from '../../../../packages/cases/platform-reporting-routes.mts';
import { readIncidentStages, reviewIncidentSequence } from '../../../../packages/investigation/incident-sequence-review.mts';
import type { CaptureManifestContext } from '../../../../packages/interchange/web-capture-import.mts';
import type { CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
import { readCaseAttachment, reviewCaseImageDerivation } from '../../../../packages/cases/case-attachment-model.mts';

export const CASE_PRACTICE_OBSERVED_AT = '2026-09-01T12:00:00.000Z';
export const CASE_PRACTICE_LATER_AT = '2026-09-02T12:00:00.000Z';
export const CASE_PRACTICE_JOURNEY_AT = '2026-09-03T12:00:00.000Z';
export const CASE_PRACTICE_INTAKE_TEXT = `Reported destination: https://case-practice.example/offer?campaign=fictional
Literal address: 192.0.2.17
SHA256: ${'a'.repeat(64)}`;

/** Fixed supplied text; these reviews never read the saved workspace or collect a target. */
export async function reviewCasePracticeInput(record: CaseRecord) {
  const source = record.evidencePins[0];
  if (record.domain !== 'case-practice.example' || !source) throw new TypeError('Use the supplied offer-page practice record.');
  const [{ reviewMessageInput }, { withIntakeDistributionContext }, { reviewDomainHistory }] = await Promise.all([
    import('../../../../packages/investigation/message-intake.mts'),
    import('../../../../packages/investigation/intake-context.mts'),
    import('../../../../packages/investigation/domain-history-review.mts'),
  ]);
  const reviewed = await reviewMessageInput(new TextEncoder().encode(CASE_PRACTICE_INTAKE_TEXT), 'text', CASE_PRACTICE_LATER_AT);
  const intake = withIntakeDistributionContext(reviewed.report, { channel: 'advertisement', observedAt: CASE_PRACTICE_OBSERVED_AT,
    sourceLabel: 'Fictional reporter account', reference: 'PRACTICE-7', observerLabel: 'Fictional reviewer', vantageLabel: 'Reported mobile viewport' });
  const history = reviewDomainHistory(record, { expectedChanges: [], retiredDependencies: [], registrationBoundaries: [{
    kind: 'review_boundary', occurredAt: CASE_PRACTICE_LATER_AT, source: 'Fictional relevance review',
    rationale: 'Reassess earlier relevance without asserting a deletion, re-registration or new owner.', snapshotIds: [], evidencePinIds: [source.id],
  }] }, CASE_PRACTICE_LATER_AT, 2);
  return { intake, history };
}

export async function previewCasePracticeContainment(record: CaseRecord, audience: 'internal' | 'trusted' | 'public', includeSupportingPin: boolean) {
  const source = record.evidencePins[0];
  const followUp = record.assertions.find(item => item.kind === 'next_step' && item.recheck?.baselinePinId === source?.id);
  if (!source || !followUp) throw new TypeError('The supplied practice follow-up is unavailable.');
  const { previewCaseContainmentHandoff } = await import('../../../../packages/cases/case-containment-handoff.mts');
  return previewCaseContainmentHandoff(record, { audience, recipientRole: 'security_operations', assertionIds: [followUp.id],
    evidencePinIds: includeSupportingPin ? [source.id] : [] }, CASE_PRACTICE_JOURNEY_AT);
}

/** Two detached draft selections, not changes to practice or its simulated deliveries. */
export async function previewCasePracticePackets(supplied: CaseRecord, signal?: AbortSignal): Promise<readonly [CaseHandoffCopy, CaseHandoffCopy]> {
  signal?.throwIfAborted();
  const source = structuredClone(supplied);
  const page = source.evidencePins[0]?.responseObject, advertisement = source.evidencePins[3]?.responseObject;
  const urls = casePracticeDefinition('credential-form').urls;
  if (source.domain !== 'case-practice.example' || page?.kind !== 'page' || page.identifier !== urls[0]
    || advertisement?.kind !== 'advertisement' || advertisement.identifier !== urls[1] || !source.evidencePins[2]) {
    throw new TypeError('Use the supplied offer-page practice record.');
  }
  const [{ buildCaseResponsePacket }, { readCaseHandoffCopy }] = await Promise.all([
    import('../../../../packages/cases/case-response-packet.mts'),
    import('../../../../packages/cases/case-handoff-comparison.mts'),
  ]);
  signal?.throwIfAborted();
  let detached = updateCase([source], source.id, { action: {
    type: 'internal_review', recipient: 'earlier-desk@example.invalid',
    contactSource: 'Fictional internal comparison only', routeObservedAt: CASE_PRACTICE_OBSERVED_AT,
    responseObjects: [page], contactLimitations: ['Reserved fictional recipient. No delivery or authority is claimed.'],
  } }, CASE_PRACTICE_JOURNEY_AT).record;
  const actionId = detached.actions.at(-1)!.id;
  const common = {
    profile: 'internal_soc', actionId, category: 'Fictional review comparison', affectedParty: 'Fictional example service',
    observedHarm: 'Supplied example only; no live observation, legal authority or external use is claimed.',
    observedAt: CASE_PRACTICE_OBSERVED_AT,
  };
  async function readDraft(record: CaseRecord, url: string, selectedEvidencePinIds: string[]) {
    signal?.throwIfAborted();
    const packet = (await buildCaseResponsePacket(record, { ...common, abusiveUrls: [url], selectedEvidencePinIds }, CASE_PRACTICE_JOURNEY_AT)).json;
    signal?.throwIfAborted();
    const bytes = new TextEncoder().encode(JSON.stringify(packet));
    try {
      const copy = await readCaseHandoffCopy(bytes);
      signal?.throwIfAborted();
      return copy;
    } finally { bytes.fill(0); }
  }
  const baseline = await readDraft(detached, page.identifier, [source.evidencePins[0]!.id, source.evidencePins[2]!.id]);
  detached = updateCase([detached], detached.id, { actionUpdate: {
    id: actionId, recipient: 'later-desk@example.invalid', responseObjects: [advertisement],
  } }, CASE_PRACTICE_JOURNEY_AT).record;
  const comparison = await readDraft(detached, advertisement.identifier, [source.evidencePins[3]!.id]);
  return [baseline, comparison];
}

export type CasePracticeInference = Readonly<{
  statements: readonly Readonly<{ text: string; exceedsEvidence: boolean; explanation: string }>[];
}>;

export const CASE_PRACTICE_SCENARIOS = [
  { id: 'credential-form', title: 'An ordinary-looking sign-in page',
    observation: 'The sample page repeats the text of an offer without using its brand name or logo. It asks for an email address and password. The form points to https://case-practice.example/collect, but nobody entered credentials.',
    assessment: 'Report the copied text and the password request separately. The example does not show who runs the site or who can file a copyright notice.',
    recheck: 'The next check timed out before the page could be reviewed.',
    question: 'Is the credential form still present?', conditions: 'Same unauthenticated page and viewport; require a complete later capture.',
    source: 'Fictional supplied capture', urls: ['https://case-practice.example/offer', 'https://distribution.example/ad/7'], routes: ['google-ad-report'],
    adequate: 'Name the page and what its form asks for. Give the date and source. Prepare a separate report for the ad, which goes to a different recipient.',
    inadequate: '“The name looks wrong. Take everything down.” This doesn’t say what was observed or which page or ad needs review.' },
  { id: 'compromised-page', title: 'An unexpected page on a legitimate site',
    observation: 'A capture of https://publisher.example/old-guide shows a request for login details. Another capture shows ordinary articles elsewhere on the site. Someone may have changed the old guide without permission, but we don’t know.', observedHostname: 'publisher.example',
    assessment: 'Focus on the old-guide page. An old registration, valid certificate or reputable provider doesn’t tell you who controls this page or whether it’s safe.',
    recheck: 'The next check never reached the old-guide page.',
    question: 'Does the old-guide page still request credentials?', conditions: 'Exact old-guide path, same unauthenticated desktop viewport.',
    source: 'Fictional exact-page capture', urls: ['https://publisher.example/old-guide'], routes: [],
    adequate: 'Give the page address, capture time and request for login details. Ask the site’s security contact to review that page, not the whole domain.',
    inadequate: '“The entire publisher is malicious.” The evidence is about one page and doesn’t show who changed it.' },
  { id: 'unobserved-lookalike', title: 'A new lookalike with no observed page',
    observation: 'The registration record shows a newly registered lookalike name. The page couldn’t be checked. A reported MX record shows where mail could be routed, not that anyone sent mail.',
    assessment: 'If you decide to watch the name, say what you know and what you still need to check.',
    recheck: 'The later page check also failed. We still don’t know what the page shows.',
    question: 'Is relevant web behaviour observable?', conditions: 'A complete public page observation would be needed; do not send mail or test recipients.',
    source: 'Fictional registration and DNS summary', urls: [], routes: [],
    adequate: 'Record the new registration and the mail record. Explain why monitoring is reasonable while the page remains unreviewed.',
    inadequate: '“New domain plus MX proves phishing.” Neither shows that anyone received a message or saw a password request.' },
  { id: 'related-hosts', title: 'Related hosts with different affected identities',
    observation: 'The accounts page claims to represent Service A. The jobs page claims to represent Service B. Both are under parent.example and share an IP address.',
    assessment: 'Record each page and the identity it claims separately. Sharing a domain or an IP address does not prove that the pages have the same operator.',
    recheck: 'The service-a recheck failed. It says nothing about service-b.',
    question: 'Is the service-a claim still observable?', conditions: 'Exact service-a page and claimed identity, not any sibling hostname.',
    source: 'Fictional separately scoped page captures', urls: ['https://accounts.parent.example/service-a', 'https://jobs.parent.example/service-b'], routes: [],
    adequate: 'List each page, its source and the identity it claims. Note the shared address as context, not proof of a connection.',
    inadequate: '“One IP, one operator.” The shared address doesn’t explain the different claims or establish who made them.',
    inference: { statements: [
      { text: 'The supplied captures show two different affected identities.', exceedsEvidence: false,
        explanation: 'The two pages claim to represent different services. The shared address doesn’t explain who runs them.' },
      { text: 'The shared parent and edge address prove one operator controls both pages.', exceedsEvidence: true,
        explanation: 'Shared infrastructure is a lead, not proof of common control. Each page and affected identity still needs its own evidence.' },
      { text: 'The failed service-a recheck does not establish the later state of service-b.', exceedsEvidence: false,
        explanation: 'The incomplete attempt concerns service-a. It supplies neither a later observation nor a removal finding for service-b.' },
    ] } satisfies CasePracticeInference },
  { id: 'fake-shop', title: 'A storefront promise and copied listing',
    observation: 'The shop listing copies a product description and makes a strong delivery promise. A customer says their order never arrived. The reviewer didn’t buy or inspect the product.', observedHostname: 'shop.example',
    assessment: 'Separate what the listing shows from what the customer reported. A complaint about delivery is not evidence of a counterfeit or grounds for a copyright report.',
    recheck: 'The listing review failed; the order allegation remains unverified.',
    question: 'Is the exact listing content still present?', conditions: 'Same public product URL; do not order or test payment.',
    source: 'Fictional listing capture and attributed allegation', urls: ['https://shop.example/products/item-seven'], routes: ['shopify-merchant', 'shopify-rights'],
    adequate: 'Give the exact listing and describe the customer’s account without unrelated personal details. Check which process fits the evidence.',
    inadequate: '“The item is cheap, so it’s counterfeit.” Price doesn’t establish what was sold or what arrived.' },
  { id: 'ad-redirect', title: 'An ad whose landing page changes',
    observation: 'The records connect ad #7 to an offer page. They show one redirect, but another step was not captured. A later report names a different destination.',
    assessment: 'Record the ad, the advertiser name shown, the redirects you can see and the page reached. A changed page or a closed report doesn’t tell you whether the ad stopped running.',
    recheck: 'The later check of the ad did not finish.',
    question: 'Does the same ad still lead to the offer?', conditions: 'Same supplied ad context and device; no automated ad clicking.',
    source: 'Fictional ad creative and navigation record', urls: ['https://distribution.example/ad/7', 'https://landing.example/offer', 'https://replacement.example/offer'], routes: ['google-ad-report'],
    adequate: 'Identify the ad by its number and give the route you can document. Keep a separate follow-up for whether the ad is still running.',
    inadequate: '“The page changed, so the ad is fixed.” No later check established what the ad now shows or where it goes.' },
  { id: 'social-payment', title: 'A profile leading to a payment lure',
    observation: 'A captured profile links to a public chat invitation that asks for a deposit. The reviewer did not join the chat or pay.',
    assessment: 'Record what the profile claims, what the invitation says and where the payment request appears. None requires contacting a person or making a payment.',
    recheck: 'A later public profile review failed; it cannot decide the invitation or payment destination’s status.',
    question: 'Does the profile still show the same public invitation?', conditions: 'The same public profile, without joining the chat or sending a message.',
    source: 'Fictional public profile and invitation captures', urls: ['https://social.example/profile/seven', 'https://messaging.example/invite/seven'], routes: ['telegram-abuse'],
    adequate: 'Cite the profile and the invitation separately. Include only the details needed to describe the request for payment.',
    inadequate: '“Send a deposit to see what happens.” That would expose the reviewer to harm and goes beyond checking the supplied evidence.' },
  { id: 'role-impersonation', title: 'An executive, support or recruitment claim',
    observation: 'The recruiter’s profile says they act for an executive and tells applicants to use a support channel not on the official list. Nobody has confirmed that the recruiter speaks for the executive.', observedHostname: 'social.example',
    assessment: 'Compare the contact details with the official list. Before reporting impersonation, check who is authorised to make that report.',
    recheck: 'The later profile review failed; the claimed identity remains unresolved.',
    question: 'Is the same role and contact claim still displayed?', conditions: 'Exact profile and approved baseline at the recorded times.',
    source: 'Fictional role claim and approved channel list', urls: ['https://social.example/recruiter/seven'], routes: ['linkedin-report'],
    adequate: 'Quote the role the profile claims and show how the contact details differ from the official list. Say who can make the report.',
    inadequate: '“They mention an executive, so anyone can file a rights notice.” The claim doesn’t give the reviewer that authority.' },
  { id: 'email-only', title: 'An email-only supplier claim',
    observation: 'An email summary says a supplier changed its payment details. The domain’s email authentication checks passed. No website or payment destination was reviewed.',
    assessment: 'An authenticated email does not prove the payment details are genuine. Check with the supplier using contact details you already trust.',
    recheck: 'No reply was available from the trusted contact, so the payment change is still unconfirmed.',
    question: 'Was the change confirmed through an approved channel?', conditions: 'Existing trusted contact route, not contact details supplied in the message.',
    source: 'Fictional minimised message and authentication summary', urls: [], routes: [],
    adequate: 'Record that the checks passed and that the supplier has not confirmed the change. Leave bank details out of the note.',
    inadequate: '“The email passed authentication, so pay the new account.” The checks don’t authorise the payment.' },
  { id: 'conditional-presentation', title: 'A QR lure with conditional presentation',
    observation: 'A phone capture of the QR link shows an offer. A desktop capture taken elsewhere shows an ordinary page.',
    assessment: 'Keep the address, screen size, place and time with each capture. These two captures were made under different conditions.',
    recheck: 'The next check under the original phone conditions failed. The desktop view doesn’t show what the phone would see.',
    question: 'Is the offer reproduced under the supplied mobile conditions?', conditions: 'Same supplied mobile viewport, location context and exact QR destination; additional active vantage collection is outside this exercise.',
    source: 'Fictional QR and conditional viewport captures', urls: ['https://conditional.example/offer'], routes: [],
    adequate: 'Describe the conditions of each capture and record that the repeat phone check was unavailable.',
    inadequate: '“The desktop page looks ordinary, so the QR report is false.” The captures were made under different conditions.' },
  { id: 'hosted-object', title: 'A credential request in a shared hosted form',
    observation: 'A form on a shared hosting service asks for a password. The account and form ID are known. Nobody submitted the form.', observedHostname: 'hosted.example',
    assessment: 'Review that form, not the whole hosting service. Other customers may use the same address, certificate or template.',
    recheck: 'The form could not be checked again. The hosting service being online doesn’t tell us whether the form is still there.',
    question: 'Does the exact hosted object still request credentials?', conditions: 'Same supplied object and access role without signing in or submitting responses.',
    source: 'Fictional shared-form capture', urls: ['https://hosted.example/forms/object-seven'], routes: ['google-drive-report'],
    adequate: 'Give the form ID, how it was accessed and what it asks for. Look for the provider’s form-specific reporting process.',
    inadequate: '“Block the whole hosting service.” The report concerns one form, not other customers’ content.' },
  { id: 'app-listing', title: 'An app listing, download site and backend',
    observation: 'An app listing claims to be official and links to a download site. Another record names a server the app may use. The reviewer did not install the app or check what the server does.',
    assessment: 'Keep the store listing, download and server separate. Removing the listing would not tell you whether the download or server still works.',
    recheck: 'The store listing could not be checked again.',
    question: 'Does the exact listing still make the official-service claim?', conditions: 'Same listing/package and locale; no installation, download execution or authentication.',
    source: 'Fictional listing and separate distribution summary', urls: ['https://app-store.example/listing/package-seven', 'https://download.example/app-seven'], routes: ['google-play-report'],
    adequate: 'Give the exact listing, app ID and developer name shown. Note that the download and server were not checked.',
    inadequate: '“The store took it down, so the app can’t work anywhere.” The status of the listing doesn’t establish that.' },
  { id: 'requested-amendment', title: 'A recipient asks for more evidence',
    observation: 'After receiving a report, the recipient asks for dated evidence from the offer page. The Case still has the reference for the original delivery.',
    assessment: 'Keep the original report as sent. Prepare a new draft linked to that delivery and the recipient’s request.',
    recheck: 'The later page check failed. Say so when preparing the new draft.',
    question: 'Is a complete later exact-page observation available?', conditions: 'Exact requested page and time scope; do not claim unavailable evidence was supplied.',
    source: 'Fictional recipient request and delivery record', urls: ['https://case-practice.example/offer'], routes: [],
    adequate: 'Under Requested evidence, select the earlier capture, explain the missing later result and prepare a separate draft for review.',
    inadequate: '“Replace the first report.” Doing so would hide what was sent before the recipient asked for more.' },
  { id: 'restored-dispute', title: 'A disputed report and a restored page',
    observation: 'The provider says it restored a page after a dispute. No later page check finished.',
    assessment: 'Record the restoration as the provider’s account. It doesn’t show whether the original behaviour returned or whether the complaint was justified.',
    recheck: 'A failed later capture cannot establish whether the restored page reproduces the originally reported behaviour.',
    question: 'Does restored content reproduce the specific earlier condition?', conditions: 'Exact page and earlier reported condition, with dispute context retained.',
    source: 'Fictional provider procedural statement', urls: ['https://restored.example/page-seven'], routes: [],
    adequate: 'Record what the provider said and leave the later page behaviour unknown until it can be checked.',
    inadequate: '“Restoration proves evasion.” The provider’s decision doesn’t tell you what is on the page now or why.' },
  { id: 'infrastructure-move', title: 'Related objects move infrastructure',
    observation: 'Two dated checks show different IP addresses and nameservers for the same page. The earlier captures show the same content. They don’t identify who runs the page.', observedHostname: 'moved.example',
    assessment: 'Record what changed in the network records separately from what was seen on the page.',
    recheck: 'The latest page check failed. The change in network records doesn’t show the page was removed.',
    question: 'Does the page condition persist after the observed infrastructure change?', conditions: 'Exact page and comparable source conditions; keep routing and content evidence separate.',
    source: 'Fictional dated routing and page summaries', urls: ['https://moved.example/page-seven'], routes: [],
    adequate: 'Give the addresses, nameservers, dates and sources. Leave the current page behaviour unknown.',
    inadequate: '“A new address proves the operator moved to avoid the report.” The network records do not explain why it changed.' },
  { id: 'unexpected-notice', title: 'An unexpected complaint or provider notice',
    observation: 'A notice claims to come from a provider. It asks for urgent payment and account verification. The sender has not been confirmed.',
    assessment: 'Check the notice through a provider contact you already trust. Do not use the notice’s own payment or sign-in link to verify it.',
    recheck: 'No confirmation was available through the trusted contact.',
    question: 'Was the notice independently verified through the official route?', conditions: 'Independently obtained official contact, never the payment or credential route in the notice.',
    source: 'Fictional minimised incoming notice', urls: [], routes: [],
    adequate: 'Record the notice reference and who supplied it. Note that the provider has not confirmed it.',
    inadequate: '“Pay now to prevent removal.” The notice’s source has not been verified.' },
  { id: 'identity-actions', title: 'Reported account and device actions',
    observation: 'The accounts describe seven things, from sign-in prompts to a support call. Some were seen on a screen; others were reported by people. They do not all show what happened to an account.',
    assessment: 'Say what was displayed, what someone says they did and what result was actually observed. A request for app access or an approval can matter even without a password form.',
    recheck: 'The account records are unavailable. Even if a page is removed, that doesn’t show that account access has been restored.',
    question: 'Are the reported account effects supported by authorised evidence?', conditions: 'Review the supplied account and device timeline through an independently known route; no authentication or live interaction in this exercise.',
    source: 'Fictional minimised incident accounts', urls: ['https://identity.example/instruction'], routes: [],
    adequate: 'Cite the source of each action and say which account results are still unknown. Do not include passwords or codes.',
    inadequate: '“No password field means nothing happened.” A person might have approved a prompt, granted app access or installed software instead.' },
  { id: 'trust-claim', title: 'An existing organisation and an unsupported campaign claim',
    observation: 'A directory lists an organisation. An offer page claims a partnership with it, but the page text and image name different organisers. No authorised source has confirmed the offer.',
    assessment: 'Keep the directory entry separate from the claim about the offer. The conflicting organiser names need checking, not an automatic verdict.',
    recheck: 'The independent partnership confirmation is unavailable; neither the directory entry nor a repeated logo answers that question.',
    question: 'Does an authorised source confirm this exact campaign relationship?', conditions: 'Exact claimed campaign and reference period; use supplied evidence only and leave missing authority unresolved.',
    source: 'Fictional supplied offer-page text', urls: ['https://offer.example/campaign'], routes: [],
    adequate: 'Use the directory only to show what it lists. Record both organiser names and say the partnership is unconfirmed.',
    inadequate: '“The organisation exists, so the offer is official.” The directory says nothing about the offer.',
    inference: { statements: [
      { text: 'The directory entry proves that this separate campaign is authorised.', exceedsEvidence: true,
        explanation: 'The entry concerns organisation existence, not authority for this campaign. The conflicting organiser accounts and unavailable partnership confirmation remain unresolved.' },
      { text: 'The supplied text and image describe different organisers.', exceedsEvidence: false,
        explanation: 'This is the stated difference between the supplied accounts. It does not decide which organiser or campaign claim is correct.' },
      { text: 'The claimed partnership has not been independently confirmed.', exceedsEvidence: false,
        explanation: 'Confirmation is unavailable in this fictional record. That is an evidence gap, not a finding of fraud or an endorsement.' },
    ] } satisfies CasePracticeInference },
  { id: 'dependent-sources', title: 'A submitted report and a later provider result',
    observation: 'A provider says it reused the analyst’s original report. Another page capture has its own source and time. A different provider result doesn’t say how it was produced.',
    assessment: 'Don’t count a reused report twice. Keep the separate capture and the result with an unknown method labelled by their own sources.',
    recheck: 'The follow-up check of the same page failed.',
    question: 'Is a complete later exact-page observation available?', conditions: 'Exact supplied page and comparable conditions; repeating the report is not another observation.',
    source: 'Fictional original analyst report', urls: ['https://reported.example/offer'], routes: [],
    adequate: 'Say which result reused the report. Keep the other observations separate and include the source limits in any handoff.',
    inadequate: '“My report and the response are two confirmations.” The provider says its response used the original report.',
    inference: { statements: [
      { text: 'The report and the response that reused it are independent observations.', exceedsEvidence: true,
        explanation: 'The response explicitly states that it reused the submitted report. Repetition is not a separate observation; the other documented source keeps its own attribution.' },
      { text: 'One provider response declares reuse of the submitted report.', exceedsEvidence: false,
        explanation: 'This records the provider’s stated method without extending that method to other results.' },
      { text: 'The method of the other provider result remains unknown.', exceedsEvidence: false,
        explanation: 'No method is supplied for that result. Its source grouping alone establishes neither dependence nor independence.' },
    ] } satisfies CasePracticeInference },
  { id: 'contradictory-sources', title: 'Two sources disagree',
    observation: 'One complete capture shows a form asking for login details. Another review says no form was seen, but doesn’t say which page or screen size it checked.', observedHostname: 'case-practice.example',
    assessment: 'Cite both sources and explain why they may not have checked the same thing.',
    recheck: 'The next capture timed out. It cannot resolve the earlier disagreement.', question: 'Is the credential form still present?', conditions: 'Same exact page and viewport for both source accounts.',
    source: 'Fictional supplied capture', urls: ['https://case-practice.example/offer'], routes: [],
    adequate: 'Keep both accounts and say which page and viewing conditions are missing from the second one.', inadequate: '“Keep only the account you agree with.” That would hide a relevant difference between the reports.',
    inference: { statements: [
      { text: 'The review that saw no form proves the complete capture was wrong.', exceedsEvidence: true,
        explanation: 'The review has no recorded path or viewport. These accounts cannot resolve each other without comparable scope; retain both and the uncertainty.' },
      { text: 'One supplied capture includes a credential form.', exceedsEvidence: false,
        explanation: 'This is limited to the attributed capture. It does not claim that every page or later visit shows the same form.' },
      { text: 'The later timeout leaves the earlier disagreement unresolved.', exceedsEvidence: false,
        explanation: 'A failed later capture adds no page content with which to decide between the earlier accounts.' },
    ] } satisfies CasePracticeInference },
  { id: 'provider-resolved', title: 'A provider says the report is resolved',
    observation: 'The provider says it resolved the complaint. The only later page check timed out.',
    assessment: 'Record the provider’s statement separately from the failed page check. A closed ticket does not prove the page is gone.',
    recheck: 'Review whether the original page condition was independently observed again. An incomplete capture cannot establish removal.', question: 'Is the reported page condition still observable?', conditions: 'Exact reported page with a complete comparable capture.',
    source: 'Fictional provider statement and page summary', urls: ['https://case-practice.example/offer'], routes: [],
    adequate: 'Say that the provider reported resolution, and that the later check could not confirm what happened to the page.', inadequate: '“The ticket is closed, so the page is gone.” We have not seen the page since the complaint.',
    inference: { statements: [
      { text: 'The provider reported resolution.', exceedsEvidence: false,
        explanation: 'This attributes the statement to the provider. It does not turn that statement into an independent observation.' },
      { text: 'The timeout supplies no independent later page content.', exceedsEvidence: false,
        explanation: 'The retained later capture is unavailable. Missing page content does not establish that the page or reported condition has disappeared.' },
      { text: 'The provider’s resolution confirms that the page has been removed.', exceedsEvidence: true,
        explanation: 'The provider reported an outcome, but the independent capture failed. A complete, comparable observation is still needed to assess the exact page condition.' },
    ] } satisfies CasePracticeInference },
] as const;
export type CasePracticeScenario = typeof CASE_PRACTICE_SCENARIOS[number]['id'];

/** Fictional metadata only, deliberately separate from the practice Case and original-file store. */
export function casePracticeImageLineage() {
  const base = readCaseAttachment({ id: 'fictional-image-base', fileName: 'fictional-base.png', mediaType: 'image/png',
    source: null, observedAt: null, retainedAt: CASE_PRACTICE_OBSERVED_AT, digestSha256: `sha256:${'a'.repeat(64)}`, byteLength: 100 });
  const redacted = readCaseAttachment({ ...base, id: 'fictional-image-redacted', fileName: 'fictional-redacted.png', digestSha256: `sha256:${'b'.repeat(64)}`, byteLength: 110,
    derivation: { method: 'png-regions-v1', sourceAttachmentId: base.id, source: { digestSha256: base.digestSha256, byteLength: base.byteLength },
      plan: { width: 20, height: 20, regions: [{ kind: 'redact', x: 2, y: 3, width: 5, height: 6 }] } } });
  const outlined = readCaseAttachment({ ...redacted, id: 'fictional-image-outlined', fileName: 'fictional-outlined.png', digestSha256: `sha256:${'c'.repeat(64)}`, byteLength: 120,
    derivation: { ...redacted.derivation!, sourceAttachmentId: redacted.id, source: { digestSha256: redacted.digestSha256, byteLength: redacted.byteLength },
      plan: { width: 20, height: 20, regions: [{ kind: 'outline', x: 1, y: 1, width: 10, height: 10 }] } } });
  return reviewCaseImageDerivation(outlined, [base, redacted, outlined])!;
}

/** Declared fictional capture context; no image bytes or page observations are supplied. */
export function casePracticeCaptureContexts(scenario: CasePracticeScenario): { first: CaptureManifestContext[]; second: CaptureManifestContext[] } | null {
  if (scenario !== 'conditional-presentation') return null;
  const context = (observedAt: string, vantageLabel: string | null, viewport: { width: number; height: number } | null): CaptureManifestContext => ({
    domain: 'conditional.example', observedAt, observerLabel: null, vantageLabel,
    completeness: viewport ? 'complete' : 'partial', pageBehaviour: null,
    conditions: viewport ? { browser: 'Fictional browser', browserVersion: '1.0', viewport, deviceScaleFactor: 1,
      locale: 'en-AU', timezone: 'UTC', colourScheme: 'light' } : null,
  });
  return {
    first: [context(CASE_PRACTICE_OBSERVED_AT, 'Fictional mobile location', { width: 390, height: 844 })],
    second: [context(CASE_PRACTICE_LATER_AT, 'Different fictional desktop location', { width: 1280, height: 720 }),
      context(CASE_PRACTICE_LATER_AT, null, null)],
  };
}

export function casePracticeDefinition(scenario: CasePracticeScenario) {
  const definition = CASE_PRACTICE_SCENARIOS.find(item => item.id === scenario);
  if (!definition) throw new TypeError('Unknown practice scenario.');
  return definition;
}
export function casePracticeRoutes(scenario: CasePracticeScenario) {
  const definition = casePracticeDefinition(scenario);
  return PLATFORM_REPORTING_ROUTES.filter(route => (definition.routes as readonly string[]).includes(route.id));
}

export function casePracticeFeedback(record: CaseRecord, initialPinIds: readonly string[], scenario: CasePracticeScenario) {
  const decision = record.decisions.at(-1);
  const hasWebsiteQuestion = casePracticeDefinition(scenario).urls.length > 0;
  return [
    { label: 'A new fact has a source and observation time', complete: record.evidencePins.some(pin => !initialPinIds.includes(pin.id) && pin.observedAt !== null && pin.source.trim().length > 0) },
    { label: scenario === 'contradictory-sources' ? 'The decision links both supplied source accounts' : 'The decision links retained evidence',
      complete: !!decision && (scenario === 'contradictory-sources'
        ? [initialPinIds[0], initialPinIds[2]].every(id => id && decision.evidencePinIds.includes(id))
        : countEvidenceLinkedCaseDecisions([decision], record.evidencePins) > 0) },
    { label: 'The later check is recorded as unavailable', complete: record.observedEffects.reviews.some(review => review.evidencePinId === initialPinIds[1] && review.state === 'unavailable' && (!hasWebsiteQuestion || review.recheck != null)) },
  ];
}

/** Small supplied incident examples, not collected events or a mechanism classifier. */
export function casePracticeIdentityReview() {
  const examples = [
    ['password', 'credential_entry', 'reported_action', 'A reporter says a password was entered; the account result is unconfirmed.'],
    ['approval', 'identity_prompt', 'retained_observation', 'A supplied screen requests repeated sign-in approvals; no completed approval event is retained.'],
    ['device-code', 'identity_prompt', 'reported_action', 'A reporter says a device code was entered; authorisation and account effects are unknown.'],
    ['session', 'other', 'imported_record', 'A supplied incident note alleges session theft; no account telemetry establishes that allegation.'],
    ['consent', 'consent', 'reported_action', 'A reporter says application consent was granted; the granted scope and later access are unconfirmed.'],
    ['installation', 'local_execution', 'reported_action', 'A reporter says software was installed; execution and device effects have not been independently observed.'],
    ['support-call', 'other', 'reported_action', 'A reporter says a support call requested installation; the caller’s authority and any resulting action are unknown.'],
  ] as const;
  const stages = readIncidentStages(examples.map(([id, kind, basis, description]) => ({
    id, kind, basis, description, occurredAt: id === 'approval' ? CASE_PRACTICE_OBSERVED_AT : null,
    hostname: id === 'approval' ? 'identity.example' : null, source: `Fictional supplied ${id} account`,
    reference: `practice-${id}`, referenceSha256: null, completeness: 'partial',
    limitations: ['Supplied minimised context only. No credentials, codes, tokens, authentication traces or personal account identifiers are retained.'],
  })));
  return { stages, review: reviewIncidentSequence(stages, CASE_PRACTICE_LATER_AT) };
}

function addPracticeScopeEvidence(record: CaseRecord, scenario: CasePracticeScenario): CaseRecord {
  type Fact = { label: string; value: string; source: string; hostname?: string; observedAt?: string | null; limitation: string };
  const facts: Partial<Record<CasePracticeScenario, Fact[]>> = {
    'compromised-page': [{ label: 'Separate ordinary root-page capture', value: 'The supplied https://publisher.example/ root shows ordinary articles. No old-guide path was examined in this root capture.', source: 'Fictional root-page capture', hostname: 'publisher.example', limitation: 'Root content, age and TLS do not establish the exact affected path’s safety or who controls it.' },
      { label: 'Control assessment remains unresolved', value: 'The analyst suspects an unauthorised page change but has no verified site-control evidence.', source: 'Fictional analyst assessment', observedAt: null, limitation: 'A hypothesis, not verified compromise, ownership or origin responsibility.' }],
    'hosted-object': [{ label: 'Unrelated tenant with shared infrastructure', value: 'A supplied unrelated tenant shows ordinary content on the same platform. Both tenants share an edge address, nameserver, certificate and template.', source: 'Fictional unrelated tenant capture', hostname: 'hosted.example', limitation: 'Shared platform context does not establish common control; the unrelated tenant is outside the affected response scope.' },
      { label: 'Redirect and destination remain distinct', value: 'The supplied hosted object points through a redirect service to a landing page. Registrant identity and origin responsibility are not established.', source: 'Fictional supplied navigation summary', limitation: 'No live navigation occurred; an intermediate service is not automatically the final destination or responsible origin.' }],
    'related-hosts': [{ label: 'Service A identity claim', value: 'The supplied accounts.parent.example/service-a capture claims to represent fictional Service A.', source: 'Fictional Service A capture', hostname: 'accounts.parent.example', limitation: 'Association records the supplied affected identity, not common control of sibling hosts.' },
      { label: 'Service B identity claim', value: 'The later supplied jobs.parent.example/service-b capture claims to represent fictional Service B.', source: 'Fictional Service B capture', hostname: 'jobs.parent.example', observedAt: CASE_PRACTICE_LATER_AT, limitation: 'A separate affected identity and time; the Service A evidence remains unchanged.' }],
    'ad-redirect': [{ label: 'Earlier landing page no longer reproduced', value: 'A supplied complete later capture of the earlier landing URL shows ordinary text under the stated comparable conditions.', source: 'Fictional later landing-page capture', hostname: 'landing.example', observedAt: CASE_PRACTICE_LATER_AT, limitation: 'This observation concerns only the earlier landing page, not the advertisement, replacement or harm reduction.' },
      { label: 'Replacement and advertisement remain unresolved', value: 'A supplied report names https://replacement.example/offer. Neither that replacement nor the advertisement was independently rechecked.', source: 'Fictional replacement report', observedAt: null, limitation: 'A reported replacement is not a verified navigation event, removal finding or campaign outcome.' }],
    'conditional-presentation': [{ label: 'Supplied mobile exact-path capture', value: 'The supplied mobile capture shows an offer at https://conditional.example/offer in the declared location context.', source: 'Fictional mobile exact-path capture', hostname: 'conditional.example', limitation: 'Supplied viewport, location and path conditions are declared, not independently verified.' },
      { label: 'Different desktop root capture', value: 'A supplied desktop capture at https://conditional.example/ shows ordinary text in another location.', source: 'Fictional desktop root capture', hostname: 'conditional.example', observedAt: CASE_PRACTICE_LATER_AT, limitation: 'Different path, viewport and location: this cannot refute the earlier exact-path mobile observation.' }],
    'requested-amendment': [{ label: 'Logo-only supplied image account', value: 'A supplied image shows a logo but no observed credential request or submission.', source: 'Fictional minimised image account', limitation: 'A logo alone does not establish credential collection, authority or wrongdoing. The original and any annotation must remain separate.' },
      { label: 'Observed edge, origin not established', value: 'The supplied network summary names an edge address; no origin host or responsible operator was established.', source: 'Fictional network summary', limitation: 'An edge or CDN address does not establish origin responsibility. Provider evidence requests remain distinct from prepared or delivered evidence.' }],
    'trust-claim': [{ label: 'Organisation-existence scope', value: 'A supplied directory entry records fictional organisation A. It does not mention the offer or a partnership.', source: 'Fictional directory excerpt', limitation: 'A record of organisation existence is not confirmation of this campaign or relationship.' },
      { label: 'Supplied campaign text claim', value: 'The supplied page text describes fictional organisation A as the organiser.', source: 'Fictional page text capture', hostname: 'offer.example', limitation: 'Publisher-authored campaign claim; authority has not been independently verified.' },
      { label: 'Different organiser in supplied image', value: 'The supplied image account names fictional organisation B as the organiser of the same offer.', source: 'Fictional image account', hostname: 'offer.example', limitation: 'Keep the conflicting account; textual or visual disagreement is not an automatic fraud finding.' }],
    'dependent-sources': [{ label: 'Provider explicitly reused the report', value: 'The supplied provider response states that it used the original analyst report without a new page observation.', source: 'Fictional provider response', observedAt: CASE_PRACTICE_LATER_AT, limitation: 'Documented report reuse, not a separately collected observation.' },
      { label: 'Separately documented page observation', value: 'A separately supplied capture describes the exact offer page at its stated observation time.', source: 'Fictional separate page capture', hostname: 'reported.example', limitation: 'Its separate source and time are retained; submission history alone does not verify independence.' },
      { label: 'Provider collection method unknown', value: 'Another supplied provider result does not describe how it obtained its finding.', source: 'Fictional opaque-method provider result', observedAt: null, limitation: 'Neither dependence nor independence can be inferred from the provider name or submitter.' }],
  };
  const selected = facts[scenario] ?? [];
  if (selected.length) record = updateCase([record], record.id, { evidencePins: selected.map(fact => ({
    label: fact.label, value: fact.value, source: fact.source, observedAt: fact.observedAt === undefined ? CASE_PRACTICE_OBSERVED_AT : fact.observedAt,
    ...(fact.hostname ? { observationHostname: fact.hostname } : {}), completeness: 'partial', sourceState: 'reviewed', limitations: [fact.limitation],
  })) }, CASE_PRACTICE_LATER_AT).record;
  if (scenario === 'identity-actions') record = updateCase([record], record.id, { evidencePins: casePracticeIdentityReview().stages.map(stage => ({
    label: `${stage.id} context`, value: stage.description, source: stage.source, observedAt: stage.occurredAt,
    completeness: stage.completeness, sourceState: 'reviewed', limitations: [...stage.limitations],
  })) }, CASE_PRACTICE_LATER_AT).record;
  if (scenario === 'related-hosts') record = updateCase([record], record.id, { brandProfileIds: ['practice-service-a', 'practice-service-b'] }, CASE_PRACTICE_LATER_AT).record;
  if (scenario === 'trust-claim') {
    const textPin = record.evidencePins.find(pin => pin.label === 'Supplied campaign text claim')!;
    const imagePin = record.evidencePins.find(pin => pin.label === 'Different organiser in supplied image')!;
    for (const [statement, textStance, imageStance] of [
      ['The displayed campaign relationship may be authorised.', 'supports', 'unresolved'],
      ['The displayed campaign relationship may be misattributed.', 'unresolved', 'supports'],
    ] as const) record = updateCase([record], record.id, { assertion: { kind: 'hypothesis', statement, state: 'open',
      rationale: 'The directory lists the organisation, but it does not confirm the offer. The text and image name different organisers.',
      evidenceRelations: [{ evidencePinId: textPin.id, stance: textStance }, { evidencePinId: imagePin.id, stance: imageStance }],
    } }, CASE_PRACTICE_LATER_AT).record;
  }
  if (scenario === 'dependent-sources') record = updateCase([record], record.id, { evidenceLink: {
    fromPinId: record.evidencePins.find(pin => pin.label === 'Provider explicitly reused the report')!.id,
    toPinId: record.evidencePins[0]!.id, kind: 'derived_from', basis: 'The supplied provider response explicitly describes reuse of the original report; no new observation was claimed.',
  } }, CASE_PRACTICE_LATER_AT).record;
  return record;
}

/** Fixed fictional material, never loaded from a saved workspace or target. */
export function createCasePracticeRecord(scenario: CasePracticeScenario = 'credential-form'): CaseRecord {
  const definition = casePracticeDefinition(scenario);
  const targetHostname = definition.urls.length ? new URL(definition.urls[0]!).hostname : null;
  const domain = targetHostname ?? 'case-practice.example';
  let initial = createCase({ domain, title: definition.title,
    note: 'Practice material only. No domain was contacted and no external report was submitted.' }, CASE_PRACTICE_OBSERVED_AT);
  for (const url of definition.urls) initial = updateCase([initial], initial.id, { incidentTarget: url }, CASE_PRACTICE_LATER_AT).record;
  const objects = scenario === 'credential-form' ? practiceJourneyObjects(initial) : [];
  const observationHostname = objects[0] ? targetHostname : 'observedHostname' in definition ? definition.observedHostname : null;
  const primaryLabel = scenario === 'requested-amendment' ? 'Original request and delivery context'
    : scenario === 'identity-actions' ? 'Supplied incident accounts'
      : scenario === 'dependent-sources' ? 'Original supplied report'
        : scenario === 'trust-claim' ? 'Supplied campaign claim summary' : observationHostname ? 'Earlier page' : 'Supplied evidence';
  const observed = updateCase([initial], initial.id, { evidencePins: [
    { label: primaryLabel, value: definition.observation,
      source: definition.source, observedAt: CASE_PRACTICE_OBSERVED_AT, ...(observationHostname ? { observationHostname } : {}),
      ...(objects[0] ? { responseObject: objects[0] } : {}),
      completeness: 'complete', sourceState: 'complete', limitations: ['Complete for this supplied record only.'] },
    { label: 'Later check incomplete', value: definition.recheck,
      source: 'Fictional later check', observedAt: CASE_PRACTICE_LATER_AT, ...(targetHostname ? { observationHostname: targetHostname } : {}),
      ...(objects[0] ? { responseObject: objects[0] } : {}),
      completeness: 'partial', sourceState: 'unavailable', limitations: [] },
  ] }, CASE_PRACTICE_LATER_AT);
  let result = updateCase(observed.cases, initial.id, { assertion: { kind: 'next_step',
      statement: definition.question, state: 'open',
    ...(scenario === 'credential-form' ? { evidenceRelations: [{ evidencePinId: observed.record.evidencePins[0]!.id, stance: 'unresolved' }] } : {}),
    ...(targetHostname ? { recheck: { targetHostname, baselinePinId: observed.record.evidencePins[0]!.id,
      ...(objects[0] ? { responseObject: objects[0] } : {}),
      conditions: definition.conditions },
    } : {}),
  } }, CASE_PRACTICE_LATER_AT).record;
  if (scenario === 'credential-form') {
    result = updateCase([result], result.id, { evidencePins: [
      { label: 'Reference offer text', value: 'The original fictional reference says “Review your account tools before the offer expires”. The candidate repeats this prose without a logo or brand name.',
        source: 'Fictional supplied reference page', observedAt: CASE_PRACTICE_OBSERVED_AT, observationHostname: 'reference.example',
        completeness: 'complete', sourceState: 'complete', limitations: ['Text correspondence is analyst supplied, not an automated similarity score or proof of copyright entitlement.'] },
      { label: 'Advertisement', value: 'The supplied evidence connects ad #7 to the offer page, but one step in between wasn’t captured.',
        source: 'Fictional supplied advertisement', observedAt: CASE_PRACTICE_OBSERVED_AT, observationHostname: 'distribution.example',
        responseObject: objects[1],
        completeness: 'partial', sourceState: 'complete', limitations: ['No later check showed whether the ad was still running.'] },
    ] }, CASE_PRACTICE_LATER_AT).record;
  }
  if (scenario === 'contradictory-sources') result = updateCase([result], result.id, { evidencePin: {
    label: 'Separate review reported no credential form', value: 'The supplied review says no credential form was seen; its path and viewport are not recorded.',
    source: 'Fictional external review', observedAt: CASE_PRACTICE_OBSERVED_AT, completeness: 'partial',
    limitations: ['Observation scope differs or is unknown. This is not evidence that the complete capture is wrong.'],
  } }, CASE_PRACTICE_LATER_AT).record;
  if (scenario === 'provider-resolved') {
    let actions = appendCaseAction([], { type: 'platform_report', recipient: 'Fictional provider review desk' }, CASE_PRACTICE_OBSERVED_AT);
    const actionId = actions[0]!.id;
    for (const [index, nextState] of (['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const).entries()) {
      actions = appendCaseActionTransition(actions, actionId, { nextState, sourceClass: 'analyst', provenance: 'fictional_practice' },
        new Date(Date.parse(CASE_PRACTICE_OBSERVED_AT) + (index + 1) * 60_000).toISOString());
    }
    actions = appendCaseActionTransition(actions, actionId, { nextState: 'acknowledged', sourceClass: 'provider', provenance: 'fictional_provider_statement',
      providerOutcome: 'provider_reports_resolved', outcomeDetail: 'The fictional provider reported resolution; independent effects were not checked.' }, CASE_PRACTICE_LATER_AT);
    result = { ...result, actions };
  }
  if (scenario === 'requested-amendment') {
    result = updateCase([result], result.id, { evidencePin: {
      label: 'Requested exact-page evidence', value: 'The supplied earlier offer-page capture requests an email address and password. No credentials were entered.',
      source: 'Fictional supplied capture', observedAt: CASE_PRACTICE_OBSERVED_AT, observationHostname: result.domain,
      completeness: 'complete', sourceState: 'complete', limitations: ['Dated supplied exact-page capture only; the later capture remains unavailable and reporter authority is unverified.'],
    } }, CASE_PRACTICE_LATER_AT).record;
    result = updateCase([result], result.id, { action: { type: 'security_contact_report', recipient: 'review@example.invalid',
      contactSource: 'Fictional practice recipient; no live contact', routeObservedAt: CASE_PRACTICE_OBSERVED_AT,
      contactLimitations: ['Synthetic delivery and request only. The digest does not identify a real exported packet.'] } }, CASE_PRACTICE_OBSERVED_AT).record;
    const actionId = result.actions[0]!.id;
    for (const nextState of ['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const) result = updateCase([result], result.id, {
      actionUpdate: { id: actionId, transition: { nextState, sourceClass: 'analyst', provenance: 'fictional_practice',
        reference: nextState === 'submitted' ? `response-packet-sha256:${'a'.repeat(64)}` : null } },
    }, CASE_PRACTICE_OBSERVED_AT).record;
    result = updateCase([result], result.id, { actionUpdate: { id: actionId, transition: {
      nextState: 'acknowledged', sourceClass: 'provider', provenance: 'fictional_provider_request', providerOutcome: 'more_information_requested',
      evidenceRequest: { id: 'practice-request', packetDigestSha256: 'a'.repeat(64), summary: 'Supply the dated exact-page evidence with its limitations.',
        dueAt: null, state: 'requested', evidencePinIds: [], rationale: '', previousEventIds: [] },
    } } }, CASE_PRACTICE_LATER_AT).record;
  }
  return addPracticeScopeEvidence(result, scenario);
}

const JOURNEY_SOURCE = 'Fictional practice recipient';
function practiceJourneyObjects(record: CaseRecord) {
  const choices = caseResponseObjectChoices(record);
  return casePracticeDefinition('credential-form').urls.map((identifier, index) => {
    const kind = index === 0 ? 'page' : 'advertisement';
    const object = choices.find(choice => choice.object.kind === kind && choice.object.identifier === identifier)?.object;
    if (!object) throw new Error('The exact fictional response object is no longer retained.');
    return object;
  });
}
export function casePracticeJourneyActions(record: CaseRecord) {
  return record.actions.filter(action => action.contactSource === JOURNEY_SOURCE)
    .sort((left, right) => Number(left.type !== 'security_contact_report') - Number(right.type !== 'security_contact_report'));
}
/** The exercise projects the same metadata-only material as the packet writer. */
export function casePracticeJourneyMaterials(record: CaseRecord) {
  return casePracticeJourneyActions(record).map((action, index) => buildCaseResponseReviewInputs(record, {
    profile: index === 0 ? 'security_contact' : 'application_platform', actionId: action.id,
    category: index === 0 ? 'Observed credential request; copied-content allegation separate' : 'Advertisement distributing the supplied offer',
    affectedParty: 'Fictional example service', abusiveUrls: [index === 0 ? 'https://case-practice.example/offer' : 'https://distribution.example/ad/7'],
    observedHarm: index === 0 ? 'The supplied exact page requested credentials; no credentials were entered. Rights authority is unverified.' : 'The supplied advertisement led to the offer; its later distribution state is unresolved.',
    observedAt: CASE_PRACTICE_OBSERVED_AT, selectedEvidencePinIds: index === 0 ? [record.evidencePins[0]!.id, record.evidencePins[2]!.id] : [record.evidencePins[3]!.id],
  }, CASE_PRACTICE_JOURNEY_AT));
}

function advancePracticeJourney(record: CaseRecord, operation: 'prepare' | 'deliver' | 'close-page', reviewed?: string): CaseRecord {
  const apply = (patch: CasePatch) => { record = updateCase([record], record.id, patch, CASE_PRACTICE_JOURNEY_AT).record; };
  const actions = casePracticeJourneyActions(record);
  const objects = practiceJourneyObjects(record);
  if (operation === 'prepare') {
    if (actions.length) throw new Error('The fictional recipient actions are already prepared.');
    if (!countEvidenceLinkedCaseDecisions(record.decisions, record.evidencePins)) throw new Error('Record an evidence-linked conclusion before preparing the fictional copies.');
    for (const [index, [type, recipient]] of ([['security_contact_report', 'page-review@example.invalid'], ['platform_report', 'ad-review@example.invalid']] as const).entries()) apply({ action: {
      type, recipient, contactSource: JOURNEY_SOURCE, routeObservedAt: CASE_PRACTICE_OBSERVED_AT, responseObjects: [objects[index]!],
      contactLimitations: ['Reserved fictional recipient, not a verified official route. No external authority or submission is claimed.'],
    } });
  } else if (operation === 'deliver') {
    if (actions.length !== 2 || actions.some(action => action.state !== 'drafting')) throw new Error('Prepare both fictional recipient copies before simulated delivery.');
    if (!reviewed || reviewed !== JSON.stringify(casePracticeJourneyMaterials(record))) throw new Error('The fictional recipient material changed. Review both current copies again.');
    for (const [index, action] of actions.entries()) for (const nextState of ['ready_for_review', 'reviewed', 'authorised', 'submitted'] as const) apply({ actionUpdate: {
      id: action.id, transition: { nextState, sourceClass: 'analyst', provenance: 'fictional_practice_only',
        reference: nextState === 'submitted' ? `Practice-only ${index === 0 ? 'page' : 'ad'} delivery reference` : null,
        outcomeDetail: 'Simulated exercise event only. No packet was exported, no legal authority established and no report submitted.' },
    } });
    apply({ actionUpdate: { id: actions[0]!.id, transition: { nextState: 'acknowledged', sourceClass: 'provider',
      provenance: 'fictional_provider_statement', providerOutcome: 'accepted_for_review', reference: 'Practice-only page acknowledgement',
      outcomeDetail: 'Fictional acknowledgement, not evidence of removal.' } } });
  } else {
    if (actions.length !== 2 || actions[0]!.state !== 'acknowledged' || actions[1]!.state !== 'submitted') throw new Error('Record the separate fictional deliveries before reviewing page closure.');
    const existingPinIds = new Set(record.evidencePins.map(pin => pin.id));
    apply({ evidencePin: { label: 'Complete later exact-page review', value: 'The supplied later offer page contains ordinary text and no credential form under the same unauthenticated viewport. The advertisement was not reviewed.',
      source: record.evidencePins[0]!.source, observedAt: CASE_PRACTICE_JOURNEY_AT, observationHostname: record.domain,
      responseObject: objects[0],
      completeness: 'complete', sourceState: 'complete', limitations: ['One exact page under supplied comparable conditions; no inference about ads, mail, ownership or safety.'] } });
    const pin = record.evidencePins.find(pin => !existingPinIds.has(pin.id))!;
    apply({ observedEffectReview: { state: 'not_reproduced', observedAt: pin.observedAt!, sourceClass: 'analyst', source: pin.source,
      completeness: pin.completeness, evidencePinId: pin.id, limitations: pin.limitations, responseObject: objects[0],
      recheck: caseRecheckAnswerContext(record.assertions[0]!, 'comparable') } });
    apply({ actionUpdate: { id: actions[0]!.id, transition: { nextState: 'terminal', sourceClass: 'analyst', provenance: 'fictional_independent_page_review',
      rationale: 'Close only the page action after the supplied complete comparable review. Advertisement distribution remains unresolved.' } } });
    const target = caseIncidentTargets(record).find(item => item.url === 'https://case-practice.example/offer');
    if (!target) throw new Error('The exact fictional page scope is no longer active.');
    apply({ incidentTargetResolution: target.id });
  }
  return record;
}

/** One document owns the practice Case and its drafts as a single commit unit. */
export function createCasePracticeSession(scenario: CasePracticeScenario = 'credential-form') {
  let record: CaseRecord | null = createCasePracticeRecord(scenario);
  let drafts = emptyCaseDraftStore();
  const current = () => { if (!record) throw new Error('This practice session has closed.'); return record; };
  const storage: DraftStorage = {
    read: async () => { current(); return structuredClone(drafts); },
    update: async change => {
      const id = current().id;
      const next = normalizeCaseDraftStore(change(structuredClone(drafts)));
      if (next.records.some(draft => draft.caseId !== id)) throw new Error('Practice drafts belong only to the fictional case.');
      drafts = next;
    },
  };
  return Object.freeze({
    storage,
    read: () => structuredClone(current()),
    edit(patch: CasePatch, receipt?: CaseDraftReceipt): CaseRecord {
      const before = current();
      const review = patch.observedEffectReview;
      if (review && typeof review === 'object' && 'state' in review && review.state === 'not_reproduced' && !('recheck' in review && review.recheck)) {
        throw new Error('“Not reproduced” needs a saved question and a complete later check. Record “unavailable” for this attempt.');
      }
      const next = updateCase([before], before.id, patch, CASE_PRACTICE_JOURNEY_AT).record;
      const nextDrafts = receipt ? removeCaseDraft(drafts, receipt, before.id) : drafts;
      record = next; drafts = nextDrafts;
      return structuredClone(next);
    },
    journey(operation: 'prepare' | 'deliver' | 'close-page', reviewed?: string): CaseRecord {
      if (scenario !== 'credential-form') throw new Error('The connected journey belongs only to the credential-page exercise.');
      const next = advancePracticeJourney(current(), operation, reviewed);
      record = next; return structuredClone(next);
    },
    close() { record = null; drafts = emptyCaseDraftStore(); },
  });
}
