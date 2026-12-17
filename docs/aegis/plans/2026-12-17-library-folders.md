# Library folders implementation plan

Date: 2026-12-17
Scope: approved design for real per-type folders in the Designer Copilot media library (Images, Audio, Video).
TDD Route: off — skipped; no explicit TDD request. Verification uses the existing host smoke test extended with folder cases plus syntax checks.

## Acceptance
- Media library discovers media files recursively inside `.designer-copilot/gallery/Images|Audio|Video`, including manual folders and empty folders.
- Sidecars travel with media; an orphan sidecar with the same filename in the type tree is re-associated. Manual renames degrade to a visible item without metadata.
- `GET /designer-copilot/library` returns `folder` on items and a list of `folders`.
- New loopback routes create, rename (empty or not) and delete (only empty) folders, and move media within a type. Invalid paths, collisions and cross-type moves are refused.
- Moving or renaming through the UI updates `workflow.json`, `assets.json`, and `BRIEF.md` paths.
- Workflow assets record `callId`; handoff re-resolves moved media by `callId` when the stored path is stale.
- Library UI offers per-type folder navigation, folder toolbar, folder dialogs and a move dialog; English and Italian strings.
- README and docs/DETAIL.md describe the folder layout.

## Tasks
1. Add `library.js` (scan, folder ops, move, sidecar lookup, MIME map) and include it in package.json files.
2. Wire index.js: recursive listing, folder/move routes, sidecar healing on update/regenerate/delete, category detection fix, reference rewrite, handoff path resolution, asset callId.
3. Update workflow.js normalizeAsset for optional `callId`.
4. Update client.js MediaLibraryView with folder navigation and actions, glyphs, CSS, EN/IT strings.
5. Extend test/host-smoke.mjs with recursive scan, folder CRUD, move, traversal, orphan sidecar, regenerate in subfolder, reference rewrite; run it.
6. Update README.md and docs/DETAIL.md; verify git diff.

## Owners
- `library.js` — filesystem library owner.
- `index.js` — routes and project reference glue.
- `workflow.js` — project asset schema.
- `client.js` — Media library UI.
- `handoff.js` — unchanged consumer of resolved asset paths.
