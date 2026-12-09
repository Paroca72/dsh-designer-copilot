# Roadmap

Stato delle decisioni e lavoro rimandato. La v1 è chiusa: le tre ricette sono
implementate e provate dal vivo, e il lavoro che resta è elencato in fondo.

## Decisioni prese

- **Architettura**: il plugin è il regista (stato, ricerca, piano media,
  handoff); l'agente di sessione è l'esecutore e parla con l'utente.
- **Ricette**: sito/landing, app e PDF, complete end-to-end e verificate dal
  vivo (la v1 iniziale prevedeva il solo sito/landing).

## v1 — Workflow sito/landing, app e PDF (implementato)

Brief → ricerca competitor → 2–3 direzioni (mockup) → piano media →
produzione un asset alla volta con approvazione → handoff all'agente.

Artefatti in `.designer-copilot/design/<progetto>/`: `workflow.json`,
`research.md`, `directions/`, `BRIEF.md`, `tokens.json`, `assets.json`.

Verifica: `node test/host-smoke.mjs` (workflow end-to-end). Prova dal vivo del
2026-12-09: proposta, tre direzioni, scelta, piano di 4 immagini, produzione con
`approval: "auto"`, handoff (`BRIEF.md`, `tokens.json`, `assets.json`) — ok.
Approvazione manuale: verificata dall'utente nell'interfaccia (i pulsanti
Approva e Scarta funzionano).
Ricerca: nessuna credenziale richiesta. Il fallback via browser headless
(`browsersearch.js`) è implementato e gira nel plugin, ma i motori rispondono
con challenge o risultati civetta a questa rete; con risultati pertinenti la
fase prosegue, altrimenti salta con il motivo e il workflow continua. Se il
harness ha già un provider di ricerca viene usato per primo; non è un requisito.

### Ricetta app (implementata)

`designer_workflow` con `type: "app"`: direzioni portrait 9:16, piano media per
icone/onboarding/store, handoff con `## Screen structure` e istruzioni per
schermate e navigazione. Test: `node test/host-smoke.mjs` (progetto app, aspect
9:16, brief per schermate).

### Ricetta PDF/print (implementata e provata dal vivo)

`designer_workflow` con `type: "pdf"`: direzioni A4 portrait 3:4, piano media
per copertina/illustrazioni, handoff con `## Document structure`, specifiche
A4/3 mm bleed/CMYK e istruzioni per esportare un PDF stampabile.

Prova dal vivo del 2026-12-09 (catalogo fotografico, 24 pagine): direzioni,
scelta, piano di 6 asset, approvazione, handoff e documento costruito dal
`BRIEF.md` — 24 pagine a 216 × 303 mm (A4 + 3 mm di abbondanza per lato),
immagini approvate dalla libreria. Nota onesta: il PDF è in RGB, la conversione
CMYK richiede un passo di prestampa esterno (non installato).

## Ricette successive (backlog)

Aggiungibili come dati, senza riscrivere l'impianto.

- [ ] **Brand identity**: logo, palette, tipografia, applicazioni.
- [ ] **Social campaign**: formati per piattaforma, serie di asset, copy.

## Funzionalità rimandate

- [ ] **Screenshot dei competitor**: oggi la ricerca è strutturale
      (HTML/testo). Il browser headless del fallback sa già renderizzare una
      pagina, quindi catturare un'immagine per fonte è ora a portata.
- [ ] **`music_generate`**: categoria già configurata, tool assente.
- [ ] **Seed**: salvarlo solo se un modello lo dichiara; serve alla
      riproducibilità, non alla rigenerazione con prompt diverso.
- [ ] **Approvazione per singolo file**: oggi l'approvazione è per call.
- [ ] **Ricerca visiva**: confronto affiancato dei mockup proposti.
- [ ] **Prova dal vivo della ricetta PDF**: app e sito sono state provate, la
      ricetta PDF solo nello smoke test.
- [ ] **Screenshot reali del pannello Media** per README e `screenshots.json`.
