// Runtime-neutral public product metadata. Rendering this contract performs no
// navigation, collection, storage access, environment discovery, or request.

export const PUBLIC_CLI_LOOKUP_SAMPLES = Object.freeze({
  earlier: Object.freeze({ id: 'saved-lookup-earlier', filename: 'earlier.json' }),
  later: Object.freeze({ id: 'saved-lookup-later', filename: 'later.json' }),
});

const METHODOLOGY_TOPICS = Object.freeze([
  Object.freeze({
    id: 'authority',
    title: 'How to tell whether a domain is registered',
    summary: 'Authoritative registration publications take precedence. If they are inconclusive, positive authoritative DNS delegation can support registered status at medium confidence. That means the parent zone lists nameservers for the domain. Missing DNS never proves availability. A website, mail service or analyst report alone cannot decide registration.',
    states: Object.freeze(['complete', 'partial', 'unavailable', 'unsupported', 'conflicting', 'stale']),
  }),
  Object.freeze({
    id: 'families',
    title: 'Keep each source separate',
    summary: 'A registry record, DNS answer, network route, certificate, connection, HTTP response and captured page each describe something different. Read each with its own source and limits. Imported files, local records and analyst notes also keep their own origins.',
    states: Object.freeze(['observed', 'derived', 'imported', 'analyst-authored']),
  }),
  Object.freeze({
    id: 'evidence-state',
    title: 'When a check cannot answer the question',
    summary: 'A timeout does not mean a record is missing. Check whether the source answered, which fields it returned and when. Skipped, blocked, unsupported, rate-limited, incomplete, unreadable and stale results leave questions open.',
    states: Object.freeze(['complete', 'partial', 'unavailable', 'unsupported', 'conflicting', 'stale']),
  }),
  Object.freeze({
    id: 'triage',
    title: 'Use scores to decide what to review first',
    summary: 'Risk and Opportunity help prioritise work. Read the factors, scoring version and limitations before comparing scores. Neither score proves ownership, legitimacy, safety or harmful intent.',
    states: Object.freeze(['explainable', 'versioned', 'bounded', 'secondary']),
  }),
  Object.freeze({
    id: 'review-items',
    title: 'Review Items and explicit decisions',
    summary: 'The inbox keeps earlier decisions and can reopen an item when relevant evidence changes. A blank field is not a decision. Record your choice explicitly.',
    states: Object.freeze(['due', 'acknowledged', 'snoozed', 'dismissed', 'reopened']),
  }),
  Object.freeze({
    id: 'modes',
    title: 'Choose the right kind of check',
    summary: 'Fast, Deep, Compact, Bulk and monitoring differ in what they request, save and score. Check the collection plan, including what happens if a request fails or you cancel. Offline review works with evidence you supply.',
    states: Object.freeze(['fast', 'deep', 'compact', 'bulk', 'offline', 'monitor']),
  }),
  Object.freeze({
    id: 'jobs',
    title: 'Three analyst jobs',
    summary: 'Investigate to collect and review evidence. Respond to record a decision and prepare a request. Assure to check what changed, verify saved files and review controls.',
    states: Object.freeze(['investigate', 'respond', 'assure']),
  }),
  Object.freeze({
    id: 'non-inference',
    title: 'What the evidence cannot prove',
    summary: 'Two similar sites can share a server without sharing an operator. A certificate, score, registry entry, resemblance or missing record alone cannot tell you who controls a site, whether it is safe or lawful, or what anyone intended.',
    states: Object.freeze(['no safety verdict', 'no ownership claim', 'no attribution claim', 'no intent claim']),
  }),
] as const);

const COVERAGE_DISTINCTIONS = Object.freeze([
  Object.freeze({ id: 'implemented', label: 'What the software can check', description: 'The catalogue lists features built into the software, where they run and what evidence they can return.' }),
  Object.freeze({ id: 'reviewed', label: 'What we test', description: 'Repeatable examples or checks against a versioned specification test how a feature handles results and failures. They do not test live services.' }),
  Object.freeze({ id: 'runtime', label: 'Which sources responded during your lookup', description: 'Check the source status and observation time in your own result. A listed service may not have answered that request.' }),
  Object.freeze({ id: 'optional', label: 'What needs extra setup', description: 'Some checks require a site setting, a specific mode, a file, credentials or separate authorisation.' }),
  Object.freeze({ id: 'unsupported', label: 'What is outside the scope', description: 'For example, preparing a response does not send it, and ordinary Lookup does not start a separate active check.' }),
  Object.freeze({ id: 'partial', label: 'What a partial result means', description: 'A source may fail or reach a limit before returning all the data. An omitted field does not prove that the record is missing.' }),
] as const);

const CLI_PUBLIC_GUIDANCE = Object.freeze({
  operationModes: Object.freeze([
    Object.freeze({
      id: 'hosted-console', title: 'Hosted console', availability: 'Website', packageManifest: null,
      task: 'Investigate in the browser and keep cases, brands and watchlists together.',
      prerequisites: 'A supported browser and access to the console. Nothing to install locally.',
      requests: 'Collection goes through the website service and runs from its host. Optional sources depend on that deployment; each action discloses what it sends.',
      storage: 'Saved work stays in the current browser profile. Unencrypted workspaces are plaintext; encrypted named workspaces are optional. Separately configured scheduled monitoring has its own limited hosted storage.',
      offline: 'Selected-file analysis and retained-evidence review run locally after the page loads. The hosted website is not an offline installation.',
      href: '/resources', linkLabel: 'Console task guide',
    }),
    Object.freeze({
      id: 'local-console', title: 'Local application', availability: 'Local archive only', packageManifest: 'packages/local-application/package.json',
      task: 'Use the console with a filesystem workspace on your own computer.',
      prerequisites: 'A verified, locally assembled archive. Open its private launch link; no hosted login is used.',
      requests: 'Explicit collection runs from your computer. Start with --offline to disable collection; starting the application does not investigate a target.',
      storage: 'Records, drafts and originals live in the selected SQLite folder in plaintext. Encrypted portable backups are separate. Appearance preferences remain browser-local.',
      offline: 'The installed application serves its own pages over loopback. With --offline, review saved work and selected files without collection. Loopback cookies are host-scoped, not isolated by port; use a dedicated browser profile alongside other local servers.',
      href: '#local-application', linkLabel: 'Local application setup',
    }),
    Object.freeze({
      id: 'main-cli', title: 'Command-line tool', availability: 'Public npm package', packageManifest: 'packages/cli/package.template.json',
      task: 'Collect, inspect and verify evidence from a terminal or an explicit workflow.',
      prerequisites: 'Install the public package or run its help once; check the installed version and command help.',
      requests: 'Networked commands run from your computer, not the hosted service. Plans and commands labelled offline do not collect evidence; doctor is offline unless --network is selected.',
      storage: 'Commands use deliberately selected local inputs and output files, not the browser workspace. Ordinary files are plaintext; encrypted-package commands are separate.',
      offline: 'After installation, offline commands need only their declared local inputs. Package installation or updating can require a registry download.',
      href: '#start', linkLabel: 'CLI installation commands',
    }),
    Object.freeze({
      id: 'rendered-capture', title: 'Capture companion', availability: 'Separate local archive only', packageManifest: 'packages/web-capture/package.json',
      task: 'Render one explicitly authorised page or compare two existing captures offline.',
      prerequisites: 'Its own verified local archive. Rendering also needs the separately installed matching browser and supported sandbox; help and comparison do not.',
      requests: 'An authorised capture executes page JavaScript and contacts admitted resource operators from your computer. The browser and pinned collector enforce the companion’s request boundaries. It is not part of the main CLI or hosted console.',
      storage: 'Screenshots and minimised manifests are local output files, unencrypted. Screenshots can contain sensitive visible content; review them before sharing.',
      offline: 'Comparison of supplied captures makes no request. Capturing a page and explicitly downloading the browser require network access.',
      href: '#capture-companion', linkLabel: 'Capture companion setup',
    }),
  ]),
  launch: 'whoisleuth',
  firstPlan: 'whoisleuth example.test --plan',
  runOnce: Object.freeze([
    'npx --ignore-scripts @slicedearth/whoisleuth-cli --help',
    'npx --ignore-scripts @slicedearth/whoisleuth-cli example.test --plan --json',
  ]),
  install: Object.freeze([
    'npm install -g --ignore-scripts @slicedearth/whoisleuth-cli',
    'whoisleuth doctor',
  ]),
  update: Object.freeze([
    'npm install -g --ignore-scripts @slicedearth/whoisleuth-cli@latest',
    'whoisleuth --version',
    'whoisleuth doctor',
  ]),
  verification: Object.freeze([
    'Confirm Node.js 24 or later and compare whoisleuth --version with the reviewed release you intended to install.',
    'Review the scoped package identity, source location, licence, notices and registry-provided integrity or provenance metadata before relying on an installation.',
    'A matching package digest detects changed bytes; it does not establish who operated the terminal or whether observed evidence is true or current.',
    'Release-specific final evidence is published only with the reviewed release; this page does not claim a future release has completed that assurance.',
  ]),
  localArchive: Object.freeze({
    install: 'npm install --offline --ignore-scripts --omit=optional ./reviewed-local-archive.tgz',
    initialize: 'npx --no-install whoisleuth-local --workspace ./review-workspace --init --offline',
    reopen: 'npx --no-install whoisleuth-local --workspace ./review-workspace --offline',
    checkContents: 'npx --no-install whoisleuth-local --workspace ./review-workspace --check-contents',
    verification: Object.freeze([
      'Use the selected candidate report to check packageName, packageVersion, applicationVersion and archiveSha256. The local package and enclosed application have separate versions.',
      'Keep the archive and its .sha256 file together under their original names. In that folder, run shasum -a 256 -c *.sha256 on macOS or sha256sum -c *.sha256 on Linux. In PowerShell, compare the Get-FileHash result with archiveSha256. Do not install unless they match.',
      'A matching digest shows that the archive is the one the report describes. It does not establish publisher identity or evidence accuracy.',
      'Archive assembly downloads existing pinned dependencies. Installation from the bundled reviewed archive stays offline with scripts disabled; this channel is not a public npm release.',
    ]),
    upgrade: Object.freeze([
      'Stop every instance using the workspace, then keep an unchanged private whole-folder recovery copy. SQLite and that copy are plaintext.',
      'Verify the new archive against its own report and install it in a separate folder. Make a second copy to rehearse with, and leave the recovery copy untouched.',
      'Run --check-contents on the rehearsal copy, then open it offline without --init. Check saved records, recovery drafts and original files, not just that it starts.',
      'If saved collections need a newer format, --check-contents lists them, and the Console waits for “Convert and open” before it writes anything. The earlier application then refuses the converted workspace and changes nothing. To go back, open a copy of the untouched recovery copy with the earlier installation. Keep both until you have finished checking.',
      'An unsupported workspace version must remain unchanged. Use a compatible application or supported portable backup; never edit a schema marker to force opening.',
    ]),
  }),
  commonWorkflows: Object.freeze([
    Object.freeze({ id: 'plan', input: 'Domain name', output: 'Collection plan', label: 'Plan before collection', command: 'whoisleuth lookup example.test --deep --plan --json' }),
    Object.freeze({ id: 'review', input: 'Review input', output: 'Evidence review', label: 'Review supplied evidence offline', command: 'whoisleuth review-evidence evidence.json --json' }),
    Object.freeze({ id: 'inspect', input: 'Saved Lookup', output: 'Terminal view', label: 'Browse a saved Lookup offline', command: `whoisleuth view ${PUBLIC_CLI_LOOKUP_SAMPLES.earlier.filename} --browse` }),
    Object.freeze({ id: 'browse-diff', input: 'Saved Lookup', output: 'Terminal view', label: 'Explore a retained comparison', command: `whoisleuth diff ${PUBLIC_CLI_LOOKUP_SAMPLES.earlier.filename} ${PUBLIC_CLI_LOOKUP_SAMPLES.later.filename} --browse` }),
    Object.freeze({ id: 'compare', input: 'Saved Lookup', output: 'Comparison report', label: 'Compare retained observations', command: `whoisleuth diff ${PUBLIC_CLI_LOOKUP_SAMPLES.earlier.filename} ${PUBLIC_CLI_LOOKUP_SAMPLES.later.filename} --json` }),
    Object.freeze({ id: 'recipes', input: 'No file', output: 'Recipe list', label: 'Discover fixed workflow recipes', command: 'whoisleuth workflow-plan --list --json' }),
    Object.freeze({ id: 'open-case', input: 'Domain name', output: 'Case file', label: 'Create an offline case file', command: 'whoisleuth case open --domain example.test --output cases.json' }),
    Object.freeze({ id: 'explain', input: 'Recipe ID', output: 'Recipe plan', label: 'Explain one recipe', command: 'whoisleuth workflow-plan --explain evidence-handoff' }),
    Object.freeze({ id: 'case-handoff', input: 'Case file', output: 'Handoff packet', label: 'Prepare a reviewed public handoff', command: 'whoisleuth case-pack cases.json --audience public --reviewed --json' }),
  ]),
  exitCodes: Object.freeze([
    Object.freeze({ code: 0, meaning: 'Command completed; individual evidence sources may still be partial or inconclusive.' }),
    Object.freeze({ code: 2, meaning: 'Command, option, input, or standard-input shape was invalid.' }),
    Object.freeze({ code: 3, meaning: 'The requested collection, lookup, or comparison could not run.' }),
    Object.freeze({ code: 4, meaning: 'A bounded operation completed partially or met an explicit failure policy.' }),
    Object.freeze({ code: 70, meaning: 'Unexpected CLI bootstrap failure.' }),
    Object.freeze({ code: 130, meaning: 'The analyst cancelled; no partial final result was emitted.' }),
    Object.freeze({ code: 143, meaning: 'The process received SIGTERM; no partial final result was emitted.' }),
  ]),
  configuration: Object.freeze([
    'Version-1 local profiles can set only safe presentation, Fast-mode, bounded concurrency, observer and vantage defaults.',
    'Profiles cannot add a target, enable Deep collection, choose an output path, approve network work, or set a failure policy.',
    'Explicit command options override defaults from the same option group.',
  ]),
  handoffs: Object.freeze([
    'Browser exports and CLI artefacts remain separate versioned documents; compatibility and privacy projections are checked before import or packaging.',
    'A browser handoff prepares or imports reviewed local material. It does not upload, submit, publish, enforce, or start monitoring.',
  ]),
  interchangeRecipes: Object.freeze([
    Object.freeze({
      id: 'workspace-verification',
      label: 'Check a browser workspace before restoring it',
      commands: Object.freeze([
        'whoisleuth verify-artifact workspace.json --json',
        'whoisleuth interchange-report workspace.json --json',
      ]),
      result: 'Review structure, section integrity, supported versions and the proposed browser import before applying any records.',
    }),
    Object.freeze({
      id: 'lookup-replay',
      label: 'Continue a CLI Lookup in the browser',
      commands: Object.freeze([
        'whoisleuth lookup example.test --deep --json --output lookup.json',
        'whoisleuth export lookup.json --output evidence.json',
      ]),
      result: 'Keep lookup.json as the private CLI original for offline browsing and comparisons. The export command validates it and creates privacy-minimised evidence.json for Replay exported evidence in the console. Replay validates that separate file before showing it; saving to a Case remains your choice.',
    }),
    Object.freeze({
      id: 'case-handoff',
      label: 'Prepare a reviewed case handoff',
      commands: Object.freeze([
        'whoisleuth case-pack cases.json --audience public --reviewed --json --output case-pack.json',
        'whoisleuth sharing-review case-pack.json --marking clear --recipient-scope public --purpose "Reviewed evidence handoff" --human-reviewed --personal-data-reviewed --redactions-confirmed --json',
      ]),
      result: 'Verify the output digest and review the audience projection before deliberately sharing the separate file.',
    }),
  ]),
  boundaries: Object.freeze([
    'Offline commands may read only deliberately selected bounded files or standard input and make no request.',
    'Network commands run from the local machine and disclose the selected target only to the source classes declared by that command.',
    'Authorised active commands require their dedicated acknowledgement and never enter Lookup, Bulk, monitoring, or an automatic recipe.',
    'Redirected and machine-readable output contains no ANSI; file output is bounded, private, atomic and refuses replacement without --force.',
  ]),
});

export {
  CLI_PUBLIC_GUIDANCE,
  COVERAGE_DISTINCTIONS,
  METHODOLOGY_TOPICS,
};
