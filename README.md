# Designer Copilot

<p align="center">
  <img src="assets/icon-180.png" width="96" height="96" alt="Designer Copilot icon">
</p>

<p align="center">
  <b>A design assistant inside DeepSeek Harness.</b><br>
  Media tools that plan their own prompts, an approval library, and a guided website, app, and PDF workflow — from competitor research to a build brief.
</p>

<p align="center">
  <img src="assets/workflow.png" alt="Designer Copilot workflow: propose, research, directions, media plan, handoff">
</p>

## What it does

Designer Copilot gives the agent two things: hands and a method.

- **Hands** — `image_generate`, `speech_generate`, `video_generate`, and the read-only `media_guide`. Each generation is planned for its destination: a website gets a light tier, a PDF gets print resolution, a social clip gets the right shape and length. The prompt is rewritten for the target model following that model's own usage guide, and the decision is stored with the item.
- **A method** — a design workflow for a project: propose the plan, research the market, propose three wireframe directions, derive and review a media plan, produce one asset at a time, then hand the implementation a build brief. It lives in the chat as a card and in the right sidebar as a **Designer** tab.

Nothing is generated before the user accepts the workflow, and nothing is saved to the workspace library before the user approves the media.

## Features

### Media generation with a plan

- **Image, speech, and video tools**, available to every agent and subagent; the result appears in the Session that asked for it.
- **Destination-aware settings** — pass a one-line `context` ("hero image for a responsive website, shown at 1200px"; "full-page illustration for an A4 PDF") and the plugin chooses resolution, aspect ratio, duration, voice, or container. Explicit arguments and configured defaults still win.
- **Prompt planning** — one extra model pass rewrites the brief for the chosen model using its stored usage guide (the same guide the `media_guide` tool returns). If no model answers, deterministic heuristics still choose the settings and the brief is sent unchanged.
- **The temporary path is in the result** — every generated file comes back with its absolute path, so a session that needs the bytes (play the clip, embed the image) can use them before approval. The path disappears when the media is approved, discarded, or expires.
- **Per-model usage guides** — written once from the provider documentation and cached application-wide.
- **A media policy in the prompt** — the plugin announces that any request to create speech, images, or video goes through its tools (not SAPI, ffmpeg, or ad-hoc scripts), so generated media reaches the chat and the library instead of a temporary folder. The tool result carries the temporary path, so the file is usable before approval.

### Approval and the library

- Generated media is **temporary**: it lives in a plugin-owned store outside the workspace and is deleted when approved, discarded, when the Session ends, or after the retention window.
- **Approval stays human**: the card has Approve and Discard. Approval copies the media into `<workspace>/.designer-copilot/gallery/Images|Audio|Video` with a JSON sidecar (title, description, prompt, brief, destination, plan, dimensions, bytes). Inside each type folder the media can be organized in real subfolders, created and rearranged from the panel or by hand on disk.
- **Nothing gets lost behind PTC**: if a media tool was called from inside `run_code` and the card never mounted, the item still appears in the Media panel under **Waiting for approval** — with the same player, Approve, and Discard — and the **Media** button shows a count badge. The panel reads `GET /designer-copilot/pending` for the Session, so the file is visible however it was generated.
- **Bulk approval**: the waiting section has **Approve all** and **Discard all** for the whole Session, so a batch of ten images takes one click. Discard all asks for confirmation once.
- **Approval can be skipped on request**: when the user says approval is not needed ("produce 10 images, no need to approve", "salvale direttamente"), the agent passes `approval: "auto"` to the media tool and every file is saved straight into the workspace library, with the card still showing the result.
- The **Media** button in the chat header opens the workspace library in the native right sidebar: category tabs, a real folder browser per type where every folder appears as a clickable folder tile in the grid (create, rename, delete empty folders, move media between folders), a **Move** dialog that can also create a new destination folder on the fly inside the selected folder, properties, delete with confirmation, and **regenerate** from an edited prompt. The item's model and plan settings are reused, and the new bytes replace the old only after the provider answers.
- **Folders are real directories**: each of `Images`, `Audio`, and `Video` has its own tree, with media files and their `.json` sidecars travelling together. Folders created or moved in Explorer appear in the panel. If a media file is moved by hand without its sidecar, the orphan sidecar with the same file name in the same type is re-associated; renaming the media file by hand falls back to a title from its file name. Moves made in the panel keep the paths in `workflow.json`, `assets.json`, and `BRIEF.md` in step, and the handoff re-resolves moved assets by their call identity.
- **The preview opens the file** with the operating system's default application — the photo viewer for images, the media player for audio and video — through a validated loopback route, so the library never has to embed its own player.
- The title and description are assigned at creation by the configured model, so the library starts with usable properties.

### The design workflow (website, app, and PDF)

```
propose → research → directions → choose → media plan → confirm → production → handoff
```

- **Propose** — creates the project and shows a card with the phases and the expected number of assets. Nothing runs before the user accepts. Pass `type: "app"` for a mobile app (portrait screen directions, screen-structure brief) or `type: "pdf"` for a print document (A4 portrait pages, print-ready brief); the default is `type: "website"`.
- **Research** — searches the market, reads up to four competitor pages, extracts their structure (title, headings, navigation, calls to action), and writes `research.md` with the sources. Without a search provider or results, the phase is skipped with the real reason; see [Research without a search key](#research-without-a-search-key).
- **Directions** — three distinct directions, each rendered once at **1K** in the shape of the deliverable (**16:9** website, **9:16** app, **3:4** print) as a **wireframe**: no legible copy, captions, page numbers, prices, plan names, or logos — every element that would carry a letter is a plain grey bar. The user chooses one on the card.
- **Media plan** — at most **8** assets derived from the chosen direction, with kind, purpose, destination, and a draft prompt. The user reviews and confirms.
- **Production** — the media tools, one asset at a time. Passing `designer_asset: { project, asset }` links a generation to the plan: approving it marks the asset approved with its gallery path, and the last approval moves the project to handoff.
- **Handoff** — `BRIEF.md` (structure, sections, responsive notes, motion, accessibility, media map, research, build instructions), `tokens.json`, and `assets.json`. The plugin then instructs the agent to implement section by section.

Mockups produced outside the plugin can be attached with `designer_workflow` action `add_directions` (workspace-relative image paths are copied into the project), so the choice stays inside the workflow.

**Artifacts** live in the workspace:

```
<workspace>/.designer-copilot/design/<project>/
  workflow.json     state: phase, proposal, directions, media plan, handoff
  research.md       competitor research with sources
  directions/       wireframe proposals (never in the media library)
  BRIEF.md          the build brief
  tokens.json       colours, typography, spacing, radii
  assets.json       asset -> section map with workspace paths
```

The card and the **Designer** tab read the same state through loopback routes; direction images are served from the project folder.

### Verified live

Three full runs on the reference setup, one per recipe:

| Recipe | Project | Outcome |
|---|---|---|
| Website | editorial landing page for a roastery | 4 assets produced, `BRIEF.md` with sections, tokens and asset map |
| App | coffee subscription app | 3 assets, 6 screens, screen-structure brief |
| PDF | 24-page A4 photo catalogue | 6 assets approved, handoff, and the document itself |

The PDF run went all the way into the deliverable: 24 pages at **216 × 303 mm** (A4 plus 3 mm of bleed per side), images read from the approved gallery through `assets.json`. Two limits worth stating: the exported file is RGB, because CMYK conversion is a prepress step the plugin does not perform, and the plate cells stay placeholders — the works are the client's content, not design. The competitor research was skipped in these runs for the reason described above; the workflow does not depend on it.

## Install

Requires a DeepSeek Harness build with plugin support (a `dsh.bundle` manifest is declared). This release supports DSH **0.4.0-rc.2** as well as the earlier 0.2.2-rc.1–0.3 line declared in `engines.dsh`.

```sh
dsh plugin --profile <your-profile> add github:Paroca72/dsh-designer-copilot
```

The plugin is plain JavaScript with no build step. On Desktop, install through **Settings → Plugins** once the plugin is listed in the market, or add the GitHub source from the plugin manager.

## Requirements

- **A media provider** — OpenRouter is the reference provider; any OpenAI-compatible endpoint works for images and speech, with the differences listed under [Providers and compatibility](#providers-and-compatibility). The key is read from the environment variable named by `apiKeyEnv` (default `OPENROUTER_API_KEY`).
- **A default model** — the configured session model is used for usage guides, title and description, prompt planning, and research synthesis.
- **A web search provider** (optional) — if the harness has one, the research phase uses it. Without one the phase drives the installed browser, and skips with the reason when that finds nothing.

### Research without a search key

The research phase uses DSH's web service. Its two operations differ: `web_fetch` reads any URL you know and needs no credential, while `web_search` runs through a search provider that does. When no search provider can run, the phase drives the **browser already installed on the machine** — Chrome, then Edge — in headless mode, renders the results page, and decodes the engine's redirect links back to their target URLs. No window appears, no extra dependency is installed, and the flag `browserSearch: false` turns it off.

Discovery is only half of it: the pages the browser names are then read through the harness's own fetch, and a result is kept only when it shares a topic word with the query. Search engines answer automated clients with decoy pages — unrelated results and challenge screens — so an unverified hit is dropped rather than handed to the model as a competitor. A phase that finds nothing is skipped with the reason, which is the honest outcome.

In practice this depends on the network you are on. Chrome headless returns real competitor results from DuckDuckGo and Bing when the engines still trust the client; after a few requests they answer with a challenge page or with unrelated results, and the guard then rejects everything. When that happens the research phase is skipped with the reason, and the workflow continues to the directions. No credential is required at any point: if the harness happens to have a search provider it is used first, and that is the only setup in which the phase is expected to run reliably.

## Configuration

Settings → Plugins → Designer Copilot. The model dialog under the workspace menu lets you pick a model per category from the provider catalogue.

| Field | Meaning |
|---|---|
| `baseUrl` | OpenAI-compatible base URL, for example `https://openrouter.ai/api/v1` |
| `imageModel`, `videoModel`, `speechModel`, `musicModel` | Model slug per category; empty leaves the category unconfigured |
| `transport` | `auto`, `images`, or `chat` for image models |
| `apiKeyEnv` | Environment variable holding the API key |
| `galleryDir` | Gallery directory, relative to the workspace |
| `defaultAspectRatio`, `defaultResolution` | Values used when a call omits them |
| `promptPlanning` | `auto` plans the prompt and sizes the media; `off` sends it unchanged |
| `guidesAuto` | Write a model's usage guide on selection |
| `requestTimeoutMs`, `tempRetentionDays` | Deadline per request, lifetime of unapproved media |
| `browserSearch`, `browserPath` | Read competitor results through the installed headless browser when no search provider can run; `browserPath` picks the executable |

## Providers and compatibility

OpenRouter is the reference provider, and the one this plugin has actually been tested against. The media calls are plain HTTP, so other OpenAI-compatible aggregators can work — with the differences below.

| Capability | What the plugin calls | OpenRouter | Another OpenAI-compatible aggregator |
|---|---|---|---|
| Images | `POST /images` (base64) or `POST /chat/completions` with image output | yes | likely, with the caveats below |
| Speech | `POST /audio/speech` | yes | only if the gateway exposes TTS |
| Video | `POST /videos`, then polling the returned `polling_url` | yes | rarely — this is OpenRouter's video-jobs contract |
| Model catalogue | `/images/models`, `/videos/models`, `/audio/speech/models` | yes | not standard: the picker is empty, type the model slug |
| Model guides | openrouter.ai documentation | accurate | may be generic or describe the wrong API |
| Prompt planning, titles, research | the session model (`ctx.llm`) | independent | independent |

Details that matter on another gateway:

- **Auth is `Authorization: Bearer <key>` only.** Gateways that expect `x-api-key` or a query parameter are not supported.
- **Image settings are OpenRouter extensions.** `resolution` and `aspect_ratio` are sent to `/images`; a strict gateway may reject or ignore them. There is no `size` mapping yet.
- **`transport: auto`** probes `/images/models`; without that catalogue it assumes the chat protocol and retries the images protocol once on failure.
- **Video needs the submit-and-poll contract**: `POST /videos` returning a `polling_url`, then a status object with `unsigned_urls`. Without it, `video_generate` fails with the provider's error.
- **The model guides are generated from openrouter.ai documentation**, so on another provider they may describe the wrong API. The tools still send the prompt to the configured endpoint; read the guide as a hint, not as the provider's manual.
- **Planning, titles, and research synthesis use the session model**, not the media provider, so they keep working with any media backend.

Configuration for another gateway:

```
baseUrl: https://your-gateway.example/v1
apiKeyEnv: YOUR_GATEWAY_KEY
imageModel: <the image model slug your gateway uses>
transport: auto            # or images / chat
```

## Help test another provider

The plugin has only been tested against OpenRouter: images and speech on other aggregators are unverified, and the video endpoint most likely does not exist there. If you can try it with another provider — Together, Fireworks, Groq, a self-hosted gateway, a local OpenAI-compatible server — please report what happened. Both outcomes are useful.

Open an issue listing the provider and base URL (never an API key), the model slugs you configured, which tools worked, and the exact error text:

<https://github.com/Paroca72/dsh-designer-copilot/issues/new?title=Provider%20compatibility&body=Provider%3A%0ABase%20URL%3A%0AModel%20slugs%3A%0AWorked%3A%0AFailed%20with%3A%0A>

## Examples

```
Generate a hero image for the landing page, dark navy and cream, room for a headline.
```
```
Narrate this 20-second product intro in Italian, calm and clear.
```
```
We want to redesign the public website. Propose a design workflow, start from the public pages.
```
```
We are building a coffee subscription app. Propose a design workflow with type "app".
```
```
We need a print lookbook for the roastery. Propose a design workflow with type "pdf".
```
```
/project website — the workflow card appears; accept it, then run research, choose a direction,
confirm the media plan, and approve each asset as it is produced.
```

## Data and privacy

- The API key is resolved by reference through the harness credentials service; the plugin never stores it.
- Temporary media lives in `<DSH_HOME>/designer-copilot/tmp` and is deleted on approval, discard, Session disposal, or TTL expiry.
- The workspace library and design projects are plain files inside the workspace, readable and editable by the user.
- Competitor research sends the research query to the configured web provider; when the headless-browser fallback is used, the query goes to DuckDuckGo (then Bing) from the machine's own IP, and the competitor pages are read through the harness web provider. Nothing is kept outside the workspace except the model guides in `<DSH_HOME>/designer-copilot/guides`.

## Limitations

What the plugin does not do today, as opposed to what is merely planned:

- **Two recipes are missing** — brand identity and social campaigns. The workflow covers websites/landing pages, mobile apps, and print PDFs.
- **Competitor research is structural, not visual** — the headless browser is used for discovery only, so no screenshots of competitor pages are captured or compared.
- **Approval is per call, not per file** — a call that returns several files is approved as a unit; the batch buttons cover a whole Session instead.
- **The Music category is configurable but has no generation tool**, so a music model slug does nothing yet.
- **No seed is stored** — the plugin never sends one and the provider does not return it, so a generation cannot be reproduced bit for bit.
- **Only OpenRouter is verified end to end.** Another OpenAI-compatible gateway may work for images and speech; treat the rest as untested (see [Help test another provider](#help-test-another-provider)).
- **The research phase usually skips** without a search provider, for the network reasons described above. It is optional by design: the workflow continues to the directions.
- **The exported PDF is RGB.** CMYK conversion is a prepress step the plugin does not perform, so a print shop still has to convert the file.

Planned work and the reasoning behind it live in [docs/ROADMAP.md](docs/ROADMAP.md).

## Development

```sh
node --check index.js client.js media.js planner.js store.js workflow.js research.js browsersearch.js directions.js mediaplan.js handoff.js
node test/host-smoke.mjs
```

The smoke test stubs the Cordis context, the provider, and the model, and checks the tool contracts, the temporary store, approval and regeneration, the workflow end to end, and the loopback routes.

## License

MIT — see [LICENSE](LICENSE).
