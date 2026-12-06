# 2026-12-06 — Cycle 13: MCP journey layer, phase 5 (files and export), released

Commit e8ccc13c on `cycle13/mcp-journey`. Owner-approved.

## What changed

**export** (`POST /workspaces/{id}/exports`, presentations.generate) downloads a lane as PDF, PowerPoint or Keynote at any time.
- It runs the Download dialog's own packaging step (`packagePresentation`, shared through a journey port and capability-checked).
- It follows measuring and rendering for up to about 45 s, then answers a download link. Content already rendered is reused (m46).
- If the file is not ready in time it answers `pending` with `wait_for_job`; calling again with the same key continues.

**/download/{version_id}?format=…** is the link Claude gives.
- It carries no secret.
- Signed in to Studio: a 302 to the file's access-checked content route. Signed out: a 401 "Sign in to download" page.
- Invalid id or format: 400.
- Deviation from the plan: no HMAC token and no new secret. Only people with access can download. Connecting Claude already requires signing in to Studio in that browser.

**check_export** (`GET /export-checks`): a slide-by-slide outline, missing pictures, an up-to-date flag against the current review fingerprint, current blocking issues, and the slide pictures as one contact-sheet image.

**bring_in_file** (`POST /workspaces/{id}/files`) imports from Google Drive ("anyone with the link"), Dropbox or public https links:

| Kind | Upload purpose | Largest file |
|---|---|---|
| breakdown | specs (then read into roles) | 20 MB |
| logo, agency_logo | client logo (then set on the workspace) | 5 MB |
| video | candidate video (then scanned) | 100 MB |
| supporting_file | candidate support | 20 MB |

- It uses the normal upload sessions: a signed PUT, or the browser's own TUS client reused on the server. The existing verification still runs: size, SHA-256, magic bytes, decoding.
- Without a link it answers the Studio upload page.

**SSRF guards** (`lib/remote-fetch.ts`):
- https on port 443 only, no credentials in the URL;
- every DNS answer must be a public address, and the connection is pinned to the checked address;
- redirects are followed by hand (at most 5) and checked again;
- the byte cap is enforced while streaming, with a 90 s deadline;
- the type is sniffed from the bytes;
- HTML is refused with a "share the file itself" message.

**Smaller default toolset.** Journey tools leave their output schema out of tools/list (results stay validated server-side): 22 tools, 24.1 KB (~6.8k tokens).

**Function time.** `maxDuration` is 180 s on `/mcp` and `/api/v1`.

## Not done, and why
- Video import runs in the web function, capped at 100 MB, not as a worker `import_remote` stage. Larger tapes use the upload page.
- No new `candidate_photo` upload purpose (it would need a migration and a bucket path). Photos can be attached as supporting files or come from tapes.
- Slide page images (rasterizing the PDF in the worker) are not built. check_export shows the slide pictures instead.
- `generate_version` stays in the full toolset (not the default). Only `package_presentation` left MCP, in phase 0.

## Tests
- files/export 4/4;
- unit 784/784;
- probe: 171 tools, 170 reach a service, 1 answered by the handler;
- parity PASS;
- tsc and lint clean;
- live: a public PDF was fetched (pinned DNS, sniffed `application/pdf`), and an HTML page was refused.

## Deploys
Receipt `2026-12-06T09-37-18-394Z-1d287b1a`.
- **Production:** `dpl_2i7s2Sj1Ty8Eyk4VeVTxfGDPd2em` (pilot-op1tc2ykt); rollback pilot-ktwivafvv.
- **Staging:** pilot-9rwxweva9; rollback pilot-3g0zcd8ht.
- Smoke: download page 401 signed out (400 for a bad id or format), journey routes 401, `/mcp` 401, Claude Code atomic call OK.

## Disk
D: was down to 3.0 GB free during this phase, from activity outside this session. This session keeps one deploy snapshot (~10 MB) and the worktree node_modules (916 MB).
