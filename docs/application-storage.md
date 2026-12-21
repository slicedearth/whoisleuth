# Back up and share your work

[Application guide](application-guide.md)

## Browser-local storage and archives

Use **Manage browser workspaces** on the Dashboard to keep investigations apart.
A new workspace leaves the default one unchanged. Save your edits before switching,
because switching reloads the Dashboard; other tabs keep their own workspace. The
current workspace is named above console pages and beside the backup and import
controls.

Export each workspace separately, and open the destination workspace before
reviewing an import. Workspace names and tab state are not part of a backup. To
delete a workspace, switch away, close its other tabs and confirm its name.
Workspaces share the browser's storage quota, and names do not create separate
permissions.

Ordinary workspaces are stored as plaintext in this browser profile (IndexedDB);
encrypted workspaces need their own passphrase. Clearing site data removes the
workspace, while downloaded files stay wherever you saved them. Read failures,
quota errors and unsupported versions are always reported rather than hidden.

Import checks the whole archive before merging, and a section missing from the
archive never deletes local data. **Review exact Case changes** compares one saved
Case with the proposed result of the existing merge rules. Inspect what would be
added or changed, or show the unchanged values. If saved
Cases change after this review, refresh the comparison before adding data.
**Review exact Brand Profile and Watchlist changes** shows which selected records
would be added, changed or kept, with saved and proposed field values. Inspect
active Watchlist membership separately from retained observations, and refresh
the preview if the selection or saved records change before applying it.
**Space used by this workspace** shows recorded collection sizes, local limits and
the distinct original-file bytes referenced per collection. It does not read or
verify original bytes, measure physical disk use or predict free browser quota.
Encrypted archives protect the downloaded file;
they do not protect an open console. See the
[Case and workspace contracts](case-contracts.md) for supported versions and
[browser-local data](browser-local-data.md) for migration, concurrency, quota,
recovery and deletion.

## Reports, imports and exports

To import existing reconnaissance results, choose the dnsx or httpx format. The
preview keeps exact hostnames, supplied observation times and a digest of each
original row, and marks collection completeness as unknown. Review the proposed
Case facts before saving; the
[external-findings guide](external-findings-import.md#existing-reconnaissance-results)
covers the matching CLI conversion.

In the external-findings preview, **Explain a field** compares an accepted value
with the exact Case field it would become. For findings JSON or CSV, **Show in
selected original** highlights the exact source text and its location in the file;
for WACZ, **Show selected archive provenance** shows the package, member and record
it came from. These views are temporary and are never printed or exported.

Exports are always deliberate. Review them before sharing:

- a full saved Lookup can include the target, endpoints, raw RDAP publications,
  WHOIS bodies and publicly published contact data;
- Lookup evidence exports leave out raw registration payloads and expanded
  contacts (current schema 32 and supported schemas 27–31; the older schema 26
  can contain public contact fields);
- Case, workspace and every Case-pack audience can identify investigated
  hostnames and contain your analyst records; even public packs keep Case, pin and
  decision identifiers, tags, decision summaries and rationale;
- graph, campaign and defensive exports identify their selected scope; and
- screenshots from authorised local capture show whatever was rendered on screen.

Importers check an entire file before previewing or merging it. Merges never
replace a local record with an older or undated one, and records that would exceed
capacity are skipped rather than evicting saved work; anything skipped is reported.
STIX, MISP and external findings stay attributed to their source, and future
schemas are refused before any partial import. The import preview separates
accepted claims from source objects and relationships, flags missing references
and conversion losses, and keeps the source file's digest.

The CLI can verify supported files, compare saved observations, inspect workspace
archives and prepare sharing reviews offline; see
[offline artefact verification](https://www.whoisleuth.com/cli/commands#command-verify-artifact)
and the [interchange fidelity report](https://www.whoisleuth.com/cli/commands#command-interchange-report).

### Browser and CLI handoffs

**Package and review evidence files** on Dashboard packages selected files, with
optional source declarations and observation times, as a ZIP, a new folder or a
**BagIt 1.0** package. BagIt keeps the bytes unchanged with SHA-512 manifests and
never downloads files listed in `fetch.txt`. **Encrypt package download** protects
the manifest and every file in a single `.wlep` file; keep its passphrase
separately, because it cannot be reset. Ordinary ZIPs, folders and capsule-only JSON
are unencrypted. Lookup's **Download evidence package** includes the capsule with
its Lookup JSON, and **Download capsule** keeps the standalone format.

Reviewing a package shows every entry, its digest and the packaging record before
anything is imported. Verified workspace files open the usual merge preview, JSON
can be read inline, PNGs can be viewed locally, and every verified file can be
downloaded. Packaging does not redact anything.

For each handoff, export deliberately, verify the file, read its interchange report
and then preview the import:

- For a browser workspace, run `verify-artifact workspace.json --json` and
  `interchange-report workspace.json --json` before using the Dashboard import
  preview.
- For a CLI Lookup, keep the private `lookup.json`, then run
  `whoisleuth export lookup.json --output evidence.json` and open it with
  **Replay exported evidence** in browser Lookup. The saved Lookup and the evidence
  export are different formats.
- To read evidence in the CLI, run `whoisleuth view evidence.json`, or
  `whoisleuth diff first.json second.json` for two exports of one target, whether
  they came from the CLI or **Export evidence JSON** in the browser. Both read the
  file exactly as browser replay does, and `diff` keeps the order you give.
- For a Case handoff, choose the audience, run `sharing-review` on the separate
  package and review its redaction manifest before sharing.

Maintainers can run `npm run interchange:roundtrip` to take one reserved-domain
workspace through browser export, CLI verification, browser merge and re-export.

---

[Application guide](application-guide.md)
