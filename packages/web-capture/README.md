# WHOISleuth rendered capture companion

This optional package captures explicitly authorised public, domain-hosted
web pages. It opens one URL by default, with an optional selected sequence.
Its browser runtime is independent of the main CLI and website.
IP-literal targets are rejected so every successful manifest remains compatible
with the domain-only Cases importer. It is separate
from the distributable WHOISleuth CLI and is never enabled by the hosted
application.
The [installation-mode comparison](https://www.whoisleuth.com/cli#choose-mode)
explains how this companion differs from the console and main CLI.

## Install a local candidate

The companion is not published to a package registry. From a repository checkout,
build and verify an installable archive into a new directory outside the checkout:

```sh
npm run capture:package:check -- --candidate ../capture-candidate
```

The candidate report identifies the archive, digest, pinned dependencies and
installed checks. It includes notices for its own runtime dependencies; the
repository advisory check also covers them without adding them to the application.
Install the generated archive in a separate directory:

```sh
npm install --offline --ignore-scripts --omit=optional /path/to/generated-archive.tgz
./node_modules/.bin/whoisleuth-capture --help
node ./node_modules/@slicedearth/whoisleuth-web-capture/node_modules/playwright/cli.js install chromium
./node_modules/.bin/whoisleuth-capture https://example.test --output-dir ./capture-example --authorize-rendered-capture
./node_modules/.bin/whoisleuth-capture compare ./official/manifest.json ./candidate/manifest.json --json
```

In PowerShell, choose **PowerShell** in the Case before copying a capture
command. From the installation directory, check the same entry point offline:

```powershell
node ./node_modules/@slicedearth/whoisleuth-web-capture/runtime/packages/web-capture/bin/whoisleuth-capture.mjs --help
```

The archive bundles its reviewed runtime dependencies. Optional file-watching
dependencies are omitted; capture and comparison do not use them. Installation
can stay offline without selecting newer transitive versions.

Browser installation is explicit and downloads the matching browser; help and
offline comparison do not need it. The browser sandbox remains enabled. On
Linux, install the operating-system libraries required by the browser and ensure
the operating system permits its sandbox. Some distributions require an
[executable-specific user-namespace profile](https://chromium.googlesource.com/chromium/src/+/main/docs/security/apparmor-userns-restrictions.md).
Capture fails closed when the sandbox cannot start; it does not fall back to an
unsandboxed browser. The companion has its own version; it is not an additional main-CLI command.

Maintainers can add `--browser-smoke` before `--candidate` to exercise the installed
archive with an already installed browser and synthetic response fixtures.
It honours `PLAYWRIGHT_BROWSERS_PATH` and never downloads a browser automatically.

For an existing development checkout, the equivalent commands are:

```sh
npm run capture:local -- https://example.test --output-dir ./capture-example --authorize-rendered-capture
npm run capture:compare -- ./official/manifest.json ./candidate/manifest.json --json
```

## Output and collection boundaries

For a selected sequence, add `--navigation-plan ./navigation.json` to the capture
command. The private local plan lists 1–4 subsequent exact URLs:

```json
{"schema":"whoisleuth.capture-navigation-plan","version":1,"urls":["https://example.test/next"]}
```

All URLs are validated before collection starts. Each opens in a fresh page in
the same disposable browser context; no button is clicked or form submitted.
The sequence shares the normal request, host, byte and deadline limits rather
than multiplying them. Its manifest links each selected origin to the preceding
and resulting capture. A blocked or unavailable step stops the sequence, retains
earlier captures and marks remaining steps not attempted. Cancellation publishes
no output. Selected paths and queries remain in the private input plan, not in
the structured selection history.

The destination must not already exist. The package writes a fixed-size PNG,
a sanitised DOM digest per retained page containing hashes and element counts
rather than page text or HTML, and a version 4
`whoisleuth.web-capture-manifest` that can be reviewed before import into Cases.
Screenshot bytes are limited to 10 MiB and DOM-digest bytes to 1 MiB across the
whole sequence; the manifest remains limited to 1 MiB. Each capture also retains
a control-sanitised page title of up to 300 characters. File permissions are
private where the platform supports POSIX modes.
If a later refused navigation leaves a browser error page, the partial manifest
retains request accounting and labels the screenshot as the resulting browser
state. It claims no final origin, title, DOM digest or page-element observations.
These partial manifests can be imported into Cases; rendered comparison requires
DOM evidence and explains its absence instead of comparing the error page as
target content. A failed initial navigation produces no capture.
Capture conditions record the browser version, 1024 × 768 viewport, scale 1,
`en-US` locale, UTC timezone and light colour scheme. Optional `--observer` and
`--vantage` labels are declarations, not verified identities or locations.
The structured manifest and DOM-digest fields exclude resource paths, queries,
raw DOM, and body text as dedicated fields, but the page-controlled title may
itself reproduce a path or query. The screenshot necessarily preserves visible
rendered content and may include page text or a page-reflected path or query
until the operator deletes the output directory.
Rendered DOM counts are capped at 20,000 and the body text-node sequence is
hashed only through a valid UTF-8 boundary within 256 KiB. Reaching either bound marks the
capture partial so the resulting artefact remains accepted by the
offline comparator without implying that the omitted page content was absent.

Page observations retain fulfilled navigation, script and frame response origins,
response status and CSP-header presence; admitted script bodies are SHA-256 hashed.
The final top-level document contributes at most 500 script, frame and form
observations, including inline-script hashes, integrity-attribute presence,
default form destinations and password-field counts. Inline script text is
hashed only when it fits the 256 KiB aggregate admission; it is never retained.
Fixed wording matches describe requested actions without retaining commands or
body text. Clipboard API writes are refused and counted for the final page.
No form is submitted, and an attribute or policy header is not a verification.

The request-channel ledger records the first 500 attempts, including navigation,
scripts, frames, stylesheets, images, fonts, media, XHR, fetch, beacons and event
streams. It separates responses supplied to the page from refusals and failed
collection, with an explicit collector-started flag. No request body, header,
path or query enters the ledger. Only public-address-validated origins are
retained; filling missing destinations never triggers another request. Omitted
attempts and unattributed direct-connection refusals remain explicit counts.
Disabled transports and interactions not exercised are recorded separately.
The existing request, host, transfer and deadline limits still apply.

The offline `compare` command accepts selected version-2–4 manifests. Before
comparing them it verifies the declared artefact sizes, SHA-256 digests, and
screenshot perceptual hashes against the local files. It then reports exact
equality for complete bounded preorder element-tag sequences and body text-node
sequences, screenshot dHash distance, bounded count changes, page identity,
and request-domain overlap as separate components. The tag sequence does not
encode nesting or attributes, and the legacy `visibleText` field includes body
text nodes that CSS or non-rendered containers may hide; neither field proves
exact DOM or visual equality. Equal truncated prefixes are reported as
unavailable rather than equal. If either capture is partial, request-domain and
technology set relationships are also unavailable because omitted activity can
change them; retained counts and shared observations remain visible for review.
The comparator makes no request, prints no input
paths, reports only the page-title equality state rather than either title,
emits `whoisleuth.web-capture-comparison` version 6, and produces no combined
similarity or maliciousness score. Page observations are compared separately:
script hashes, policy presence, form destinations, navigation order and wording.
Duplicate observations retain their multiplicity. Historical manifests have no
page observations; partial capture does not establish an unchanged dependency
set, and not re-observed never means removed.

Version 6 retains separately attributed capture and DOM-digest limitations and
adds the selected capture ordinal and sequence completion state. For a manifest
with several captures, select each explicitly with `--left-capture 1` and/or
`--right-capture 2` (one-based). Two distinct captures in the same manifest may
be compared. A sequence with a blocked step stays qualified even when both
selected captures were retained.
Historical comparison output is not rewritten; this is an output-only contract,
not a comparison-document importer. The selected manifest paths are used exactly,
including meaningful spaces, and are never copied into comparison output.

The comparison also checks every decoded screenshot pixel on a white background,
reporting changed counts and a grid of source-pixel coordinates. It never resizes
different-sized images. Repeat `--mask left,top,width,height` to exclude up to 64
rectangles from both images; overlaps count once and original files stay unchanged.
Excluding every pixel produces no agreement result. Masks, capture times and
declared conditions appear in the report. Older captures without conditions remain
unknown. Browser, timing, locale and shared-cache differences can affect appearance;
neither matching pixels nor distinct labels establish independent collection or
worldwide takedown.

During collection, a first interrupt requests the same bounded transport and
browser shutdown and owned-output cleanup used by the total-run deadline, then
exits with status 130. Cleanup never removes replaced directories or unrelated
files. A second interrupt forces emergency exit and may leave incomplete output;
inspect it before removing anything. Comparison remains an offline operation.

Collection executes page JavaScript. Each admitted resource operator receives
the exact requested URL, including path and query, and ordinary allowlisted
request headers. Structured manifest and digest fields keep only the target
hostname, final HTTP(S) origin, one control-sanitised page title of up to 300
characters, admitted public resource hostnames and the minimised observations above. They contain no dedicated
request-path or query fields, but the title may itself reproduce a path or query.
It accepts at most 100 HTTP(S)
requests and 30 request hostnames, blocks credentials, non-default ports,
service workers, dedicated and shared workers, downloads, WebSockets, WebRTC, WebTransport, non-HTTP
protocols, and hosts resolving to private or reserved addresses. The hostname
bound applies to browser-requested hosts even when resolution or response
collection fails. Only hosts that successfully pass public-address resolution
are retained in the manifest.
Every allowed request uses the shared connection-pinned
transport before its bounded response is supplied to the disposable browser.
Direct browser connections are refused by a deny-only loopback proxy through
browser shutdown; speculative DNS and direct QUIC are disabled. Refused direct
attempts leave the capture partial without retaining their destinations or
content. The proxy never forwards traffic or replaces the pinned collector.
Cookies, authorisation headers, and request bodies are not forwarded. Each
response body is read up to 4 MiB, with concurrent reads reserving from one
shared 24 MiB application-level response-body budget. Lower-level transport
buffering is outside that byte budget. Run this package only for targets you
are authorised to render, inside a disposable and network-restricted
environment when the target is untrusted.
