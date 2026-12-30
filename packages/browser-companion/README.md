# WHOISleuth local intake companion

An optional, unpacked Chromium extension that prepares one link you choose for
WHOISleuth's private intake. It is a local prototype: it is not published to an
extension store, is never installed by the WHOISleuth application and makes no
network request.

## What it does

- **Right-click a link → Prepare this link for WHOISleuth intake.** The
  companion removes the query and fragment and keeps the selected address,
  the source page's origin and the selection time in session memory for that
  tab. A badge shows that a selection is ready to preview from the toolbar.
- **Use this page's address.** In the companion, this button prepares the
  current tab's own address, using the temporary access that clicking the
  toolbar button grants.
- **Save link file / Save context declaration.** Downloads a plain-text file
  holding only the address, with its query and fragment removed, and an optional
  `whoisleuth.intake-context` version-1 declaration: channel `website`, the
  selection time, a fixed source label and `Seen on <host>` when known.
  If that reference exceeds 160 characters, the preview explains why the
  declaration omits it rather than shortening the hostname.

It refuses non-web addresses (`chrome:`, `file:`, `data:`, `javascript:`),
embedded credentials and over-long addresses. A refusal clears the previous
selection and badge for that tab without saving either address. The popup
can show the reason once.

If the selected tab is closed or replaced, navigates anywhere whose address the
companion cannot see or on another origin, or is no longer the active tab when
you save, the selection is discarded and you are asked to select again. A popup
that is still open saves only the selection it shows: if that one was cleared or
replaced meanwhile, no file is saved and the newer selection is kept. Going
away and coming back does not restore it. The popup and the service worker take
turns to change a tab's selection. If a change is under way when you save, no
file is saved and the popup asks you to try again. The popup cannot notice a
change that the browser reports after its last check.

## Permissions

`activeTab`, `contextMenus` and `storage` (session memory only). There are no
host permissions, content scripts, injected scripts, cookie or form access, and
no automatic navigation or refetching. The extension pages' content security
policy sets `connect-src 'none'`.

## Use it locally

Use a disposable browser profile so your everyday profile is unchanged:

1. Start Chromium or Chrome with a new empty profile directory, for example
   `--user-data-dir="$(mktemp -d)"`.
2. Open `chrome://extensions`, turn on **Developer mode**, choose **Load
   unpacked** and select this `packages/browser-companion` directory.
3. Open a page you are authorised to review, right-click a link and choose
   **Prepare this link for WHOISleuth intake**, then open the companion from the
   toolbar.
4. Save the link file. In WHOISleuth, open **Lookup → Review a message, link or
   selected file**, choose **Pasted text or links** and select the file under
   **Or select a text file**. At the command line, use
   `whoisleuth intake text whoisleuth-intake-link.txt --intake-context whoisleuth-intake-context.json`.

The intake reader validates both files; the intake report omits URL paths,
queries and fragments.

## Automated check

`test/browser-companion.test.mts` covers the selection rules, refusals and the
handoff through the real intake readers. `e2e/browser-companion.spec.ts` loads
the actual unpacked extension into full Chromium with a disposable profile and
reserved `.example` pages served by the test, then previews a selection, saves
both files, checks refusal when the tab changes, and opens the link file in
WHOISleuth's intake review. Browser automation cannot press the toolbar button
or open a native context menu, so that test gives its temporary copy of the
extension a host permission limited to the two reserved test origins in place
of the `activeTab` grant those gestures provide. The shipped manifest is
asserted unchanged. Run it after a frontend build:

```sh
npx playwright test e2e/browser-companion.spec.ts --workers=1
```
