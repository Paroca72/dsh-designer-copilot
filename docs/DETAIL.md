# Designer Copilot

Generate images, speech, and video from a text prompt, see them in the chat, and
save the ones you approve into a gallery inside the workspace.

## What it does

- Registers three media tools, available to every agent and subagent:
  `image_generate`, `speech_generate`, and `video_generate`. The result card
  belongs to the Session that called the tool, so the media always appears in
  the chat that asked for it.
- Runs a **design workflow** for a project: proposes the phases, researches the
  market, proposes three directions, derives and confirms the media plan, guides
  production, and writes the build brief for the agent.
- Each category has its own model, chosen from the provider's catalogue in the
  Designer Copilot window (Image · Video · Speech · Music — the Music category
  is configurable but has no generation tool yet).
- `video_generate` validates duration, resolution, aspect ratio, and first/last
  frame against what the model declares **before** submitting, runs the job
  (`POST /videos` then polling), and returns the finished clip.
- Shows the result in the asking chat with a waiting card, then the media
  itself: image preview, audio player, or video player.
- Every result carries **Approve** and **Discard**. Approval copies the whole
  call's media into the workspace library; Discard deletes the temporary copy.
  Approval stays human: nothing in the plugin saves without the button.
- Approved media is browsable: the **Media** button in the chat header (and the
  workspace menu entry) opens the shared library of that workspace, grouped by
  **Images**, **Audio**, and **Video**, where an item can be renamed,
  re-described, regenerated from an edited prompt, deleted with a confirmation,
  and its path copied.
- When a file is created, the configured LLM assigns its initial title and
  description; they travel with the file and land in the gallery sidecar, so
  the library starts with usable properties.
- Generated media is **temporary**: it lives in a plugin-owned store outside the
  workspace and is physically deleted when it is approved, discarded, when its
  Session goes away, or after `tempRetentionDays`. After that the card shows
  "media expired", or the gallery path when the item was saved.
- Each model gets an English usage guide, written once by the configured LLM
  from the provider documentation and the declared capabilities, and stored
  application-wide so every workspace reads the same file. The read-only tool
  `media_guide` returns it; the planner reads the same file. A missing guide is
  written on demand, and a category with no model reports the reason instead of
  guessing.
- **Prompt planning.** Before a generation, the plugin plans the request in one
  extra LLM pass (`planner.js`): it rewrites the brief into the prompt that
  exact model documents, following its guide, and chooses the output settings
  that fit where the media is going. The three generation tools take an optional
  `context` — the destination in one line, such as "hero image of a responsive
  marketing website, shown at 1200px wide" or "full-page illustration for an A4
  PDF". A website gets the lightest useful tier (1K, 720p), a PDF or a poster
  gets a high tier (2K/4K, 1080p), and the shape follows the destination. An
  explicit argument (`resolution`, `aspect_ratio`, `duration`, `voice`, …) and
  the configured `defaultResolution` / `defaultAspectRatio` still win over the
  plan. If no model answers, deterministic heuristics still pick the settings
  and the brief is sent unchanged; `promptPlanning: off` skips the LLM pass
  entirely.
- The planned prompt and the decision are stored with the item: the sidecar
  carries `prompt` (the prompt actually sent), `brief` (what the user asked),
  `context`, and `plan` (`source`, the model that planned, the reason, and the
  chosen settings). The properties window shows the prompt read-only.

## How the endpoint is chosen

`transport: auto` (the default) asks the provider catalog at
`<baseUrl>/images/models`. A model listed there is called through the dedicated
images endpoint; any other model is called as a chat model that returns images.
If the chosen protocol is refused, the plugin retries the other one once. Set
`transport` to `images` or `chat` to pin one protocol.

## Configuration

Settings → Plugins → Designer Copilot.

| Field | Meaning |
|---|---|
| `baseUrl` | OpenAI-compatible base URL, for example `https://openrouter.ai/api/v1` |
| `imageModel` | Image model slug (the legacy `model` key is still read when this is empty) |
| `videoModel`, `speechModel`, `musicModel` | Model slug per category; empty leaves the category unconfigured |
| `transport` | `auto`, `images`, or `chat` — image models only |
| `apiKeyEnv` | Environment variable holding the API key |
| `galleryDir` | Gallery directory, relative to the workspace |
| `defaultAspectRatio`, `defaultResolution` | Values used when a call omits them (they win over the plan) |
| `promptPlanning` | `auto` (default) rewrites the prompt and sizes the media for its destination; `off` sends the prompt unchanged |
| `requestTimeoutMs` | Per-request deadline |
| `tempRetentionDays` | Days an unapproved item stays on disk (default `7`; `0` disables the TTL) |

The API key is resolved through the harness credentials service, once per
generation: the plugin asks for the reference named by `apiKeyEnv` (default
`OPENROUTER_API_KEY`), which the profile already stores for the provider. The
process environment and `$DSH_HOME/.env` are only fallbacks, so a key added or
replaced in the provider settings is used by the next generation without a
restart. The key is never written into the plugin configuration.

For a keyless check, `test/mock-provider.mjs` serves the two endpoints the
plugin calls with a generated gradient: run it, point `baseUrl` at
`http://127.0.0.1:8799/api/v1`, set `imageModel` to `mock/gradient` and
`apiKeyEnv` to any variable that already exists (for example `PATH`).

## Where the bytes live

Temporary media (not yet approved) is owned by the plugin:

```
<DSH_HOME>/designer-copilot/tmp/<callId>/meta.json
<DSH_HOME>/designer-copilot/tmp/<callId>/<index>.<ext>
```

It never touches the workspace and it is not delegated to the harness
attachment store, which is immutable and exposes no deletion. Deletion happens:

| When | What is deleted |
|---|---|
| **Approve** | the whole call directory, right after the copy |
| **Discard** (`/designer-discard <callId>`) | the whole call directory |
| Session disposed | every call directory of that Session |
| Retention sweep (startup, then hourly) | calls older than `tempRetentionDays` |

## Where approved media goes

```
<workspace>/.designer-copilot/gallery/Images/<timestamp>-<slug>-<callId>.png
<workspace>/.designer-copilot/gallery/Images/<folder>/<subfolder>/<timestamp>-<slug>-<callId>.png
<workspace>/.designer-copilot/gallery/Audio/<timestamp>-<slug>-<callId>.mp3
<workspace>/.designer-copilot/gallery/Video/<folder>/<timestamp>-<slug>-<callId>.mp4
```

The library has exactly three top-level media folders — **Images**, **Audio**,
**Video** — and each one has its own tree of real subfolders, so a workspace can
find its media by kind and organize it by theme, client, or project. Files
approved under the old per-tool folders (`image`, `speech`, `video`) are moved
into them once, the first time the library is read or written; the migration is
idempotent. Newly approved media land in the root of their type folder.

Each file carries a `.json` sidecar with the title and description assigned at creation,
the prompt sent to the model, the original brief, the destination context, the
plan that chose the settings, the model that produced it, the protocol used,
media type, dimensions, byte size, and the approval time.
Add the directory to `.gitignore` if the gallery should stay out of version
control.

Discovery is recursive: media files are the source of truth, every directory
inside a type (empty folders included) is listed, and the sidecar next to a
media file supplies its properties. A media file moved by hand without its
sidecar still appears, and the unique orphan sidecar with the same file name in
the same type tree is re-associated with it (the next edit or move heals the
sidecar next to the media). A media file renamed by hand has no matching
sidecar: it stays visible with a title from its file name and empty properties.

Design project references keep up with the folders: an approved workflow asset
records the media `callId` next to its workspace-relative path. Folder renames
and media moves made from the panel rewrite matching paths in `workflow.json`, in
the project `assets.json`, and in `BRIEF.md` for every project; a handoff
resolves an asset whose stored path no longer exists by looking up the item with
the same `callId`. A handoff manifest that was already delivered is a snapshot:
after a manual reorganization run the handoff again to refresh its paths.

The library is resolved from the **workspace** a Session belongs to, not from
its working directory: a Session started inside a subdirectory still approves
into `<workspace>/.designer-copilot/gallery`, so every Session of the same
workspace sees one library.

## Media library

The **Media** button sits with the right-aligned Session utilities in the chat
header and opens the library as a page of DSH's **native right Sidebar** (one
tab, `ctx.sidebarRightTabs` + `ctx.sidebarRight`); the workspace menu entry, and
any runtime without that service, opens the same view in a dialog instead. The
page shows **All / Images / Audio / Video** tabs above a bordered card with a
minimum height that scrolls when it holds more items than fit. The **All** tab
shows each media type's folders as clickable folder tiles next to its media; a
type tab shows a breadcrumb, the **New folder / Rename folder / Delete folder**
toolbar (delete only accepts an empty folder), and the child folders (including
empty ones) as clickable folder tiles in the grid before the media directly
inside the current folder. Clicking a folder tile opens that folder (switching
to its type tab from All). Per media item the icon-only actions are:

- **Edit** (pencil) opens a properties window with the title, the description,
  the **editable prompt** that produced the item, and the workspace-relative
  path, saved into the sidecar;
- **Move** (folder) opens a destination picker limited to folders of the same
  type, can create a new folder on the fly inside the selected destination
  (updating the picks in place), and moves the media file and its sidecar
  together on disk;
- **Regenerate** (in the same window) re-runs the generation with the edited
  prompt, reusing the item's stored model and plan settings so the new take
  keeps the destination (size, shape, duration, voice); the bytes are staged
  and replaced only after the provider answers, and the sidecar keeps the
  replaced prompt as `previousPrompt` and the new revision as `regeneratedAt`.
  Video regeneration waits for the job, so it can hold the request for minutes;
- **Delete** (trash) removes the media and its sidecar after an inline
  confirmation;
- **Copy path** (sheets) copies the workspace-relative path.

It is backed by the loopback routes `GET /designer-copilot/library` (items carry
their `folder` and the response carries the `folders` list),
`GET /designer-copilot/library/file`, `POST /designer-copilot/library/update`,
`POST /designer-copilot/library/regenerate`, `POST /designer-copilot/library/delete`,
`POST /designer-copilot/library/move` and
`POST /designer-copilot/library/folder/create|rename|delete`; the header entry passes only its
`session`, which the Host resolves to that Session's workspace, while every path
is validated against the workspace library root. Folder operations refuse invalid
names, traversal, unknown types, name collisions and non-empty folder deletion
(409); a move never overwrites an existing file or sidecar. `POST /designer-copilot/library/open`
opens one validated library file with the OS default application. `GET /designer-copilot/pending`
lists the unapproved calls of one Session (used by the Media panel section and
the header badge), and `/designer-copilot/media` serves their bytes until the
call is approved or discarded. `POST /designer-copilot/media/approve` and
`/discard` accept one `callId`, or act on every pending call of the Session when
it is omitted (the bulk buttons). The media tools accept `approval: "auto"`: when
the user asked to skip approval, the call is saved at once and the card renders
the saved file through `/designer-copilot/library/file`.

## Design assistant workflow

The plugin is also a design assistant: it proposes a workflow for a project,
runs the competitor research, proposes three visual directions, derives the
media plan, guides production, and hands the build brief to the session agent.
It owns the state; the agent runs the actions and talks to the user.

A short prompt section tells the agent when to use it: a request to design a
website, a mobile app, or a print PDF, not a single image, video, or audio
clip, starts with `designer_workflow` action `propose`. Single assets keep using
the media tools directly.

`type` is `website` (default), `app`, or `pdf`. An app project renders the three
directions as portrait 9:16 screens and the handoff writes a `## Screen
structure` brief with screen and navigation instructions; a website keeps
landscape 16:9 directions and a `## Page structure` brief; a PDF renders A4
portrait 3:4 pages and writes a `## Document structure` brief with A4/bleed/CMYK
print instructions.

```
designer_workflow
  propose → start → research → directions → choose_direction
        → plan_media → confirm_media → handoff        (abandon at any point)
```

`add_directions` lets the agent attach mockups it produced outside the plugin
(workspace-relative image paths are copied into `directions/`), so the choice
stays inside the workflow.

The card renders only for a **direct** `designer_workflow` call; the prompt
section tells the agent not to wrap it in `run_code`.

- **propose** creates the project from the brief and shows a card with the
  phases and the expected number of assets; nothing runs before the user
  accepts (card action or `start`).
- **research** searches the market through `ctx.web`, reads up to four
  competitor pages, extracts their structure (title, headings, navigation, call
  to action) and writes `research.md` with the sources. Without a web provider,
  without results, or when the pages cannot be read, the phase is marked
  `skipped` with the real reason (for example `WEB_PROVIDER_UNAVAILABLE`) and
  the flow continues. When `search` reports that no provider can run
  (`WEB_PROVIDER_CREDENTIAL_MISSING`, `WEB_PROVIDER_UNAVAILABLE`,
  `WEB_PROVIDER_CONFIGURED_MISSING`/`_UNAVAILABLE`, `WEB_PROVIDER_AMBIGUOUS`),
  discovery falls back to the installed browser: `browsersearch.js` runs Chrome
  or Edge with `--headless=new --dump-dom` on a DuckDuckGo results page, then on
  a Bing one, decodes the engine redirect links (`uddg`, Bing's base64 `u=a1`)
  back to their target URLs, and keeps only entries that share a topic word with
  the query. The pages are still read through `web.fetch`, so no source is
  invented; the browser only names URLs. `browserSearch: false` disables the
  fallback, and `browserPath` pins the executable. Engines answer automated
  clients with challenge pages and decoy results, so a rejected set means the
  phase skips instead of reporting a false competitor.
- **directions** asks the model for three distinct directions (structure first,
  not only colour) and renders each once at **1K, 16:9** in `directions/`.
  The mockups are wireframes: the prompt forbids readable copy, prices, plan
  names, logos, and the product name inside the image. Proposals do not enter
  the media library.
- **choose_direction** records the user's choice and moves to the media phase.
- **plan_media** derives at most **8** assets from the chosen direction, with
  kind, purpose, destination, and a draft prompt. The draft is stored; the user
  confirms it on the card.
- **Production** uses the existing media tools one asset at a time. Each media
  tool accepts an optional `designer_asset: { project, asset }`; approving that
  item in the chat marks the asset approved with its gallery path, and the last
  approval moves the project to `handoff`.
- **handoff** writes `BRIEF.md` (structure, sections, responsive notes, motion,
  accessibility, media map, research notes, build instructions), `tokens.json`,
  and `assets.json`, then tells the agent to implement section by section. It
  refuses while an asset is not approved.

Artifacts live in the workspace, one folder per project:

```
<workspace>/.designer-copilot/design/<project>/workflow.json
<workspace>/.designer-copilot/design/<project>/research.md
<workspace>/.designer-copilot/design/<project>/directions/<id>.png
<workspace>/.designer-copilot/design/<project>/BRIEF.md
<workspace>/.designer-copilot/design/<project>/tokens.json
<workspace>/.designer-copilot/design/<project>/assets.json
```

The card and the **Designer** tab of the right Sidebar read the same state
through `GET /designer-copilot/workflow/status`, show direction images through
`GET /designer-copilot/workflow/file`, and act through
`POST /designer-copilot/workflow/accept|choose|confirm|abandon`. Every path is
resolved against the project directory.

## Limitations

- The design workflow covers **websites/landing pages**, **mobile apps**, and
  **print PDFs**; brand and social recipes are in the roadmap.
- Competitor research is structural (HTML: headings, navigation, calls to
  action), not visual: the headless browser only discovers URLs, so no
  screenshot of a competitor page is captured.
- Research takes about a minute when it finds pages; the three directions need
  one image generation each; both run inside a single tool call.
- The tool and the sidebar act on the **most recent active** project of a
  workspace; older projects stay readable on disk.
- A generated asset advances the plan only when the generation carried
  `designer_asset` and the user approved it.
- Approval is per call: all media produced by one call are approved together
  (a single image in the common case).
- A generation costs up to two extra LLM calls: one plans the prompt and sizes
  the media, one assigns the title and description; both happen even when the
  media is discarded afterwards. `promptPlanning: off` removes the first.
- Planning is best effort: a failed planning call falls back to deterministic
  settings and leaves the brief unchanged, so a generation never fails because
  the planner did.
- The tool result is text only: because the media no longer passes through the
  harness attachment store, the model does not receive image blocks of its own
  output. The user sees the media in the chat card, and approved copies are on
  disk in the gallery.
- Approving the same call twice keeps one file: the second approval finds the
  gallery sidecar and reports the existing path.
- The approval row is a logged command, so the saved path is visible in the
  transcript; after the temporary copy is deleted the card reports the item as
  saved, and an unapproved item as expired.
- No streaming partial previews yet: the waiting card shows phase and elapsed
  time, not a percentage.
- Regeneration reuses the stored model and settings and does **not** re-run the
  planner: the edited prompt is sent verbatim, which is the point of editing it.
  The title and description stay as they are unless edited in the same window.
- Video regeneration holds the browser request open for the length of the job
  (up to 12 minutes); image and speech regeneration finish in seconds.
- A media file renamed by hand loses its sidecar association (its metadata is
  not inferred); move or rename it from the panel to keep properties and project
  references in step. An `assets.json` already generated by a handoff is a
  snapshot and is refreshed only by running the handoff again.
- No seed is recorded: the plugin never sends one and the provider does not
  return the seed it used, so an item cannot be reproduced bit-for-bit from its
  sidecar; regenerating with the same prompt is the supported path.
- The Music category has a model setting and a guide, but no `music_generate`
  tool yet.
- The API key is never stored in the plugin configuration; it is resolved by
  reference through the harness credentials service.
