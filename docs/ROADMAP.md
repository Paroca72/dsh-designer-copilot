# Roadmap

Stato delle decisioni e lavoro rimandato. La v1 è l'unica parte da completare
prima di aggiungere altre ricette.

## Decisioni prese

- **Architettura**: il plugin è il regista (stato, ricerca, piano media,
  handoff); l'agente di sessione è l'esecutore e parla con l'utente.
- **v1**: una sola ricetta, **sito/landing**, completa end-to-end.

## v1 — Workflow sito/landing (implementato)

Brief → ricerca competitor → 2–3 direzioni (mockup) → piano media →
produzione un asset alla volta con approvazione → handoff all'agente.

Artefatti in `.designer-copilot/design/<progetto>/`: `workflow.json`,
`research.md`, `directions/`, `BRIEF.md`, `tokens.json`, `assets.json`.

Verifica: `node test/host-smoke.mjs` (workflow end-to-end). Da provare dal vivo:
card in chat, tab Designer, ricerca reale, resa dei mockup.

## Ricette successive (backlog)

Aggiungibili come dati, senza riscrivere l'impianto.

- [ ] **App / mobile**: icone, onboarding, store asset; handoff per UI.
- [ ] **PDF / print**: impaginazione, risoluzione di stampa, handoff per il
      documento invece che per il codice.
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
