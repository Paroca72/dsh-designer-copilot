# Piano di implementazione — Assistente designer v1 (sito/landing)

Data: 2026-12-07
Stato: implementato; verifica host completata (`host smoke: ok`), resa live da
provare dopo il reload del plugin.

## Obiettivo

Il plugin diventa un assistente di design: propone un workflow per un progetto,
conduce ricerca sui competitor, propone 3 direzioni visive, deriva e fa
confermare il piano media, guida la produzione un asset alla volta e consegna
all'agente un brief di sviluppo. v1: siti/landing.

## Architettura

- Il plugin è il regista: possiede stato, fasi, ricerca, piano media, handoff.
- L'agente di sessione esegue e parla con l'utente.
- Un tool `designer_workflow` con azioni: `propose`, `start`, `status`,
  `research`, `directions`, `choose_direction`, `plan_media`, `confirm_media`,
  `handoff`.
- Una sezione di prompt globale e breve dice all'agente quando proporre il
  workflow (progetti di design, non singoli asset).
- Stato e artefatti in `<workspace>/.designer-copilot/design/<progetto>/`.
- Card in chat per le decisioni; tab laterale `Designer` per lo stato.

## Stack

Node ESM, Cordis; client DSH con `h()`; test `node test/host-smoke.mjs`.

## Baseline e autorità

- `docs/DETAIL.md` — architettura media, store, route, libreria.
- `docs/ROADMAP.md` — decisioni e backlog.
- Design approvato in conversazione (fasi, card, handoff, 3 direzioni 1K,
  lista media derivata, brief stack-agnostico).
- Contratti verificati sul runtime: `ctx.web.search/fetch`, `ctx.systemPrompt.section`,
  `ctx.llm.stream`, `webServer.register`, `tool.call.toolview`.

## Confine di compatibilità

- I tool media esistenti restano invariati, salvo un parametro **opzionale**
  `designer_asset` (collegamento asset ↔ piano media).
- Le route esistenti non cambiano; le nuove stanno sotto
  `/designer-copilot/workflow/*`.
- La libreria media non cambia: le direzioni vivono nella cartella del progetto
  e non entrano in `.designer-copilot/gallery`.
- Nessun owner duplicato: `workflow.js` è l'unico owner dello stato del
  progetto; `index.js` resta l'owner di tool e route.

## TDD Route

- Mode: `off` (default del progetto; nessuna richiesta esplicita di strict).
- Decision: `skipped`.
- Authority: approvazione del design + convenzione del repo (smoke test).
- Test posture: asserzioni a livello di accettazione in `test/host-smoke.mjs`,
  più `node --check` sui file toccati.

## Change Necessity

La nuova capacità non è ottenibile con documentazione o configurazione: servono
un owner di stato persistente, un tool, una sezione di prompt, route e viste.
Il confine minimo è `workflow.js` + `designer_workflow` + le route/viste; i tool
media ricevono solo un collegamento opzionale.

## Ripple Signal Triage

- Nuova persistenza (`workflow.json`, `media-plan.json`): owner `workflow.js`,
  scrittura atomica, validazione degli id.
- Nuovo schema di tool e nuove route: additive; nessuna rottura dei consumer.
- Sezione di prompt globale: testo breve e con nome proprio, per non
  interferire con altre sezioni.
- `/designer-save` acquisisce un ramo (aggiornamento del piano media): va
  verificato che il comportamento esistente resti identico senza
  `designer_asset`.

## Task

### Task 1 — Owner dello stato (`workflow.js`)

- File: `workflow.js` (nuovo), `test/host-smoke.mjs`.
- Contenuto: `designRootOf(root)`, `createProject`, `readProject`,
  `listProjects`, `writeProject`, `advancePhase`, `setDirection`,
  `setMediaPlan`, `updateAsset`, `handoffReady`; id `[a-z0-9-]{1,64}`;
  scrittura atomica (staging + rename); fasi `research | directions | media |
  handoff | done | abandoned`.
- Verifica: crea/rilegge, id non valido rifiutato, path traversal rifiutato,
  `handoffReady` falso con asset mancanti e vero quando tutti sono `approved`.

### Task 2 — Ricerca competitor (`research.js`)

- File: `research.js` (nuovo).
- Contenuto: 2 query via `ctx.web.search`, fino a 4 pagine via `fetch`,
  estrazione titolo/heading/nav/CTA (regex, senza DOM), sintesi LLM in Markdown
  con fonti. Ritorna `{ ok, markdown, sources }` oppure `{ ok: false, reason }`.
- Verifica: stub web → Markdown con ≥3 fonti; web assente → `ok: false`.

### Task 3 — Direzioni (`directions.js`)

- File: `directions.js` (nuovo).
- Contenuto: `planDirections` (una passata LLM → 3 specifiche con titolo,
  razionale, prompt) e `writeDirections` (3 immagini 1K in `directions/` +
  `index.json`), riusando il generatore immagini dell'host via callback.
- Verifica: 3 file scritti, metadati coerenti, prompt distinti.

### Task 4 — Piano media (`mediaplan.js`)

- File: `mediaplan.js` (nuovo).
- Contenuto: `planMediaAssets` (LLM → ≤8 asset con `kind`, `purpose`,
  `destination`, `prompt`), validazione e id unici.
- Verifica: cap rispettato, campi invalidi scartati.

### Task 5 — Handoff (`handoff.js`)

- File: `handoff.js` (nuovo).
- Contenuto: `composeHandoff` → `BRIEF.md` (struttura, sezioni, responsive,
  copy, motion, accessibilità), `tokens.json`, `assets.json` (asset → sezione,
  path, dimensioni). Rifiuta se `handoffReady` è falso.
- Verifica: tre file scritti, path corretti, rifiuto con asset mancanti.

### Task 6 — Tool e prompt (`index.js`)

- File: `index.js`.
- Contenuto: `designer_workflow` con le 9 azioni, `timeoutMs: 240000`;
  sezione `systemPrompt` (nome proprio, order 850) con la regola "progetti, non
  singoli asset"; helper che risolve workspace e progetto dal `Session`.
- Verifica: end-to-end con stub LLM/web: propose → start → research →
  directions → choose → plan → confirm → handoff.

### Task 7 — Collegamento asset ↔ piano (`index.js`)

- File: `index.js`.
- Contenuto: parametro opzionale `designer_asset` sui tre tool media, salvato
  nel meta temporaneo; `/designer-save` aggiorna il piano (stato `approved`,
  path, dimensioni).
- Verifica: generazione con `designer_asset` → dopo il salvataggio l'asset
  risulta approvato nel workflow; senza il parametro il comportamento è
  identico a oggi.

### Task 8 — Route per card e stato (`index.js`)

- File: `index.js`.
- Contenuto: `GET /designer-copilot/workflow/status?session=`,
  `POST /designer-copilot/workflow/accept|choose|confirm`.
- Verifica: status dopo `start`; accept crea il progetto; choose e confirm
  aggiornano lo stato; path/scope validati.

### Task 9 — Client (`client.js`)

- File: `client.js`.
- Contenuto: toolview `designer_workflow` con tre card (proposta, direzioni,
  piano media) e pulsanti; tab sidebar `Designer` con stato del progetto;
  i18n en/it; CSS coerente.
- Verifica: `node --check`; nessun residuo; resa visiva non verificabile qui.

### Task 10 — Documentazione (`docs/DETAIL.md`, `docs/ROADMAP.md`)

- Contenuto: sezione workflow, route, artefatti, limiti; roadmap aggiornata.
- Verifica: documenti coerenti con il codice.

## Verifica finale

- `node --check index.js client.js workflow.js research.js directions.js mediaplan.js handoff.js`
- `node test/host-smoke.mjs` → `host smoke: ok`
- Prova manuale: richiesta di un layout → card → ricerca → direzioni → piano →
  un asset prodotto e approvato → handoff → l'agente riceve il brief.

## Rischi

- La sezione di prompt è globale: va tenuta breve e specifica.
- La ricerca dipende dal provider web; senza, la fase è `skipped`.
- Costo: 1 chiamata per la proposta, 1 per le direzioni + 3 immagini, 1 per il
  piano media, 2 per l'handoff.
- La generazione delle direzioni avviene in un solo tool call (~1 minuto).
- Il client cresce: verificare il bundle dopo le modifiche.

## Ritiro

Nessun owner duplicato, nessun fallback permanente. Se il workflow non viene
usato, gli artefatti restano nel workspace e non toccano la libreria media.
