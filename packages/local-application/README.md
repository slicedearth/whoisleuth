# WHOISleuth local application

The optional local application serves the existing console on your computer and
keeps saved records, review drafts and retained files in one selected folder.
It is separate from the command-line evidence tool and rendered-capture companion.
See the [installation-mode comparison](https://www.whoisleuth.com/cli#choose-mode)
to choose between the browser, filesystem-local and terminal workflows.

## Run

This package is currently distributed as a locally assembled archive, not a
published npm release. Obtain its `local-application-package-report.json` from
the reviewed candidate and check `packageName`, `packageVersion`,
`applicationVersion` and `archiveSha256`. The package version is separate from
the application version inside it.

A candidate folder holds the archive, a `.sha256` checksum file, the report and
a copy of these instructions. Keep the archive's original name, open a terminal
in that folder and check it before installation:

```sh
# macOS
shasum -a 256 -c *.sha256
# Linux
sha256sum -c *.sha256
```

Continue only if the command reports `OK`. In PowerShell, run
`Get-FileHash -Algorithm SHA256` on the archive and compare the result with
`archiveSha256` in the report. Do not install if the values differ. A matching
digest shows that the archive is the one the report describes. It does not
establish publisher identity or evidence accuracy, so obtain the whole folder
from the review you intended to trust.

Install the verified archive in a folder of its own, with scripts disabled.
Replace the example name with the archive's name:

```sh
npm install --offline --ignore-scripts --omit=optional ./reviewed-local-archive.tgz
npx --no-install whoisleuth-local --workspace ./investigation --init --offline
```

Use Node.js 24.19 or newer. Open the private launch link printed in the terminal.
The server accepts only `127.0.0.1` requests with its own session and origin. The
link is a credential for that running instance; do not share it. There is no
hosting password, external account, telemetry or automatic browser installation.
The archive bundles its reviewed runtime dependencies. Installation can stay
offline and does not select newer transitive versions.
Loopback cookies are host-scoped, not port-isolated. Other servers visited on
`127.0.0.1` in the same browser profile can receive them. Use a dedicated browser
profile when running other local servers; per-port cookie names only prevent
name collisions.

Omit `--init` to reopen a workspace. Omit `--offline` to enable the same deliberate
collection actions as the console; those requests then originate from this
computer. Use only targets you are authorised to assess. `--port 0` selects an
available port; select a fixed free port to retain the browser origin used for
appearance preferences and temporary page state. Port 80 is refused, because
browsers leave it out of the address that a workspace checks.

## If it does not start

Each message says what to do next, and none includes your folder path. A failed
start never replaces or repairs an existing workspace.

| Message | What to do |
| --- | --- |
| No workspace was found | Check the path. Add `--init` only to create a new workspace. |
| The folder that would hold the workspace does not exist | Create that folder first, or correct the path. |
| The selected folder already holds a workspace | Omit `--init` to open it. |
| Private permissions are required | Limit the folder and its files to your own account. |
| The port is already in use, or is port 80 | Choose another `--port`, or `--port 0` for any free port. |
| Another program is using this workspace | Stop every instance, then try again. |
| The database is damaged, or a collection could not be verified | Keep the folder as it is. Open a recovery copy, or restore a workspace backup into a new folder. |
| Saved by a newer application | Use that version, or a recovery copy from before the upgrade. |

## Storage and recovery

With all instances stopped, run
`npx --no-install whoisleuth-local --workspace ./investigation --check-workspace`
before reopening a copied or existing workspace. It checks the database header,
filesystem access and supported journal mode without starting the Console,
opening SQLite or printing saved records or paths. A transaction journal blocks
the check; stop every instance and review recovery if it remains. A passing
check does not verify database contents or replace a backup rehearsal.

Use `--check-contents` instead of `--check-workspace` to verify the contents as
well. It opens the stopped workspace read-only, runs the database integrity
check, then rebuilds each saved collection as the Console does when it opens,
and compares each original file with the digest and length that its Case
records. It prints counts, saved formats and missing originals, but no records,
names or paths. It needs no session or port, and it never repairs, migrates or
rewrites anything. A Case can refer to an original that was not restored, so a
missing original is counted rather than reported as damage. A collection that
was never saved is left out, unless opening the workspace would add it in a
format that closes the workspace to 2.14. The check fails if records or files
remain for a collection whose own entry is missing. It accepts every earlier saved
format that the Console can open. If a newer application saved the Watchlists, saved
Case views or investigation templates, the check verifies every other collection first
and still fails, because it cannot read that section. A passing check shows that the
saved records are intact, not that their evidence is accurate.

The check also says what opening the workspace would do. If collections would be
converted, it lists each saved format beside the current one, and says whether
WHOISleuth 2.14 can open the workspace afterwards. The Console then shows a review
first and writes nothing until you choose **Convert and open**. A workspace without
saved records is converted without a review.

The selected folder contains `workspace.sqlite` and may briefly contain its
transaction journal. Saved collections and evidence files share atomic writes;
concurrent tabs use revision checks. A lost acknowledgement is checked against
its exact commit receipt. An unknown outcome requires reopening and inspecting
saved work, not blindly repeating a write.

The database is **not encrypted**. On systems with POSIX permissions, the folder
and files must be private to the current user; the application does not silently
change existing permissions. Use operating-system access controls and disk
encryption. Clearing browser site data does not delete this folder. Browser
preferences and temporary page state are not filesystem-backed.

Use the console’s encrypted workspace backup and evidence-file package controls
for portable recovery. Backups exclude unfinished forms and recovery drafts.
To rehearse recovery, start with another new folder and `--init --offline`, import
the backup, restore its original files or evidence package, and compare the
restored records and file-verification results. Keep the source folder unchanged.
An archive import adds selected data using the existing merge rules; it is not a
destructive database replacement.

Stop the application with Ctrl+C before moving, deleting or copying the folder.
Copy the whole folder only after **all** instances using it have stopped. A
filesystem copy is not an encrypted export. Unsupported database versions are
rejected without rewriting them; use a compatible application or a supported
portable backup instead.

## Upgrade an existing installation

1. Stop **all** instances using the workspace before copying it. Make a private
   whole-folder recovery copy, including retained originals, and keep it
   unchanged. That copy is plaintext, not an encrypted portable backup.
2. Verify the new candidate archive against its own report. Install it in a
   separate application directory; do not overwrite the only working
   installation or replace its dependency files piecemeal.
3. Make a **separate rehearsal copy** from the untouched recovery copy. Run the
   new installation's `--check-contents` on it, then start
   the new installation against that rehearsal folder, with
   `--workspace ./upgrade-rehearsal --offline` and **without** `--init`.
   The first line printed at startup gives the application and package
   versions. Compare both with the candidate report, then check saved records,
   recovery drafts and original-file integrity.
   Browser-only preferences do not move with SQLite.
4. Stop the rehearsal instance before reopening the original workspace from
   the new installation, again without `--init`. Retain the earlier application
   and untouched recovery copy until verification is complete.

Before a newer application converts saved collections to a newer format, the
Console lists them and waits for **Convert and open**. **Leave unchanged** writes
nothing, so the earlier application can still open the folder. After the
conversion, the earlier application shows that the whole workspace is unavailable,
and changes nothing. An older installation may say only that the workspace request
failed validation. This version still opens the other collections when only the
Watchlists, saved Case views or investigation templates were saved in a newer format,
but nothing can be changed there. To go back, open a fresh copy of the untouched
recovery copy with the earlier installation. Work saved only in the newer application
is not in that copy, so export it from the newer application first if you need to keep
it.

Select the same workspace folder when launching from another installation
directory. Relative paths resolve from the directory where you run the command;
use an explicit absolute path when that directory changes.

If the new or earlier application refuses a workspace version, leave the
database unchanged. Do not edit its schema marker to force it open. Use a
compatible application or rehearse restoration from a supported portable
backup into a separate new workspace. A successful launch alone is not a
complete recovery or downgrade check.

## Temporary folder references

In Dashboard's **Workspace details**, the optional **Temporary restart shortlist**
can hold the folder shown by the current launch or labelled references you supply.
It is a page-local selection aid, not a verified launch history or folder picker.
Paths are revealed deliberately and never inserted into executable commands.
The current folder's format is reported from the validation performed at launch,
not a new filesystem inspection. Other supplied paths remain **Not checked**.
Lock observation is unavailable; a successful launch does not establish that
another process holds no lock. No lock is acquired or cleared to display this
information. Remove and clear affect
references only; closing the panel, leaving or reloading clears the shortlist.
Stop the process and choose the other folder explicitly using the existing
reopen instructions. The application does not switch or scan folders.

## Development

From a checked-out repository with dependencies installed:

```sh
npm run build
npm run local:app -- --workspace ../investigation --init --offline
npm run local:package:check -- --candidate /tmp/local-application-candidate
```

With the project's Chromium test browser already installed, run
`npm run local:package:check -- --browser-recovery` to also rehearse recovery
against the installed archive. The fixture uses disposable offline workspaces:
it imports an encrypted backup, rejects a non-matching original, and verifies
the recovered bytes against the unchanged file reference after restart. It also
imports a populated historical Case export and checks retained response history
after restart. The recovery check needs neither the normal web test server nor
its sign-in fixture. The default package check does not require a browser.

Package verification uses the existing source-closure compiler and verified
production-build identity. Assembly downloads lockfile-pinned dependencies into
a fresh isolated cache; it does not select updates. The archive then bundles
those dependencies and is installed and exercised offline with scripts disabled
in an isolated directory. Verification does not publish the package.
