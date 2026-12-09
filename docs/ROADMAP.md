# Roadmap

Stato delle decisioni e lavoro rimandato. La v1 è l'unica parte da completare
prima di aggiungere altre ricette.

## Decisioni prese

- **Architettura**: il plugin è il regista (stato, ricerca, piano media,
  handoff); l'agente di sessione è l'esecutore e parla con l'utente.
- **v1**: una sola ricetta, **sito/landing**, completa end-to-end.

## v1 — Workflow sito/landing, app e PDF (implementato)

Brief → ricerca competitor → 2–3 direzioni (mockup) → piano media →
produzione un asset alla volta con approvazione → handoff all'agente.

Artefatti in `.designer-copilot/design/<progetto>/`: `workflow.json`,
`research.md`, `directions/`, `BRIEF.md`, `tokens.json`, `assets.json`.

Verifica: `node test/host-smoke.mjs` (workflow end-to-end). Prova dal vivo del
2026-12-09: proposta, tre direzioni, scelta, piano di 4 immagini, produzione con
`approval: "auto"`, handoff (`BRIEF.md`, `tokens.json`, `assets.json`) — ok.
Approvazione manuale: la route è verificata dal vivo (HTTP 200, file in
libreria, temporaneo rimosso); resta da cliccare i pulsanti nell'interfaccia.
Ricerca: saltata con `WEB_PROVIDER_CREDENTIAL_MISSING`; serve una credenziale
per `deepseek-search-api` (o un provider di ricerca configurato in DSH).

### Ricetta app (implementata)

`designer_workflow` con `type: "app"`: direzioni portrait 9:16, piano media per
icone/onboarding/store, handoff con `## Screen structure` e istruzioni per
schermate e navigazione. Test: `node test/host-smoke.mjs` (progetto app, aspect
9:16, brief per schermate).

### Ricetta PDF/print (implementata)

`designer_workflow` con `type: "pdf"`: direzioni A4 portrait 3:4, piano media
per copertina/illustrazioni, handoff con `## Document structure`, specifiche
A4/3 mm bleed/CMYK e istruzioni per esportare un PDF stampabile.

## Ricette successive (backlog)

Aggiungibili come dati, senza riscrivere l'impianto.

- [ ] **Brand identity**: logo, palette, tipografia, applicazioni.
- [ ] **Social campaign**: formati per piattaforma, serie di asset, copy.

## Funzionalità rimandate

- [ ] **Screenshot dei competitor**: oggi la ricerca è strutturale
      (HTML/testo); il visivo richiede un browser pilotato.
- [ ] **`music_generate`**: categoria già configurata, tool assente.
- [ ] **Seed**: salvarlo solo se un modello lo dichiara; serve alla
      riproducibilità, non alla rigenerazione con prompt diverso.
- [ ] **Approvazione per singolo file**: oggi l'approvazione è per call.
- [ ] **Ricerca visiva**: confronto affiancato dei mockup proposti.
