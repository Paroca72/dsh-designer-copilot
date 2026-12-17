/**
 * Designer Copilot — client half.
 *
 * Registers one chat card per media tool — `image_generate`,
 * `speech_generate`, `video_generate` — with the waiting state, the generated
 * media, and the approval buttons that hand it to the workspace gallery
 * through the `/designer-save` command.
 */
window.__ModuleLoader__.load({
  id: '@local/designer-copilot',
  factory(require) {
    const React = require('react')
    const h = React.createElement

  const { useCallback, useEffect, useMemo, useRef, useState } = React

  /**
   * A portal target keeps the dialog out of the header's clipping container.
   * The host module table may not expose `react-dom`; without it the dialog
   * still renders, positioned fixed at its call site.
   */
  const createPortal = (() => {
    try {
      const dom = require('react-dom')
      if (dom !== null && dom !== undefined && typeof dom.createPortal === 'function') return dom.createPortal
    } catch {
      // Not exposed here: fall through to the in-place render.
    }
    return null
  })()

    const CSS = `
.dc-card { display: flex; flex-direction: column; gap: 10px; box-sizing: border-box;
  width: 100%; max-width: 460px; padding: 12px; border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dc-head { display: flex; align-items: center; gap: 8px; font-size: 12px;
  color: var(--dsw-alias-label-secondary); }
.dc-title { font-weight: 600; color: var(--dsw-alias-label-primary); }
.dc-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-brand-primary);
  animation: dc-pulse 1.4s ease-in-out infinite; }
.dc-skel { width: 100%; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1);
  background: linear-gradient(100deg, var(--dsw-alias-bg-layer-2) 30%,
    var(--dsw-alias-bg-base) 50%, var(--dsw-alias-bg-layer-2) 70%);
  background-size: 200% 100%; animation: dc-shimmer 1.6s ease-in-out infinite; }
.dc-bar { height: 3px; border-radius: 2px; overflow: hidden; background: var(--dsw-alias-bg-layer-2); }
.dc-bar > i { display: block; height: 100%; width: 35%; border-radius: 2px;
  background: var(--dsw-alias-brand-primary); animation: dc-slide 1.5s ease-in-out infinite; }
.dc-img { display: block; max-width: 100%; height: auto; border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-l1); }
.dc-audio { width: 100%; height: 34px; }
.dc-video { width: 100%; height: auto; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l1); }
.dc-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dc-btn { font: inherit; font-size: 12px; line-height: 1; padding: 8px 12px; border-radius: 8px;
  cursor: pointer; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dc-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary); }
.dc-btn[data-primary="true"] { background: var(--dsw-alias-brand-primary);
  border-color: var(--dsw-alias-brand-primary); color: #ffffff; }
.dc-btn:disabled { opacity: 0.55; cursor: default; }
.dc-note { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dc-ok { font-size: 12px; color: var(--dsw-alias-state-success-primary); }
.dc-error { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.dc-code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px;
  background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 6px; padding: 2px 6px; color: var(--dsw-alias-label-primary); }
.dc-form { display: flex; flex-direction: column; gap: 10px; box-sizing: border-box;
  width: 100%; max-width: 520px; padding: 14px; border-radius: 12px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); }
.dc-form-head { display: flex; flex-direction: column; gap: 2px; }
.dc-field { display: flex; flex-direction: column; gap: 4px; }
.dc-field-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dc-input { font: inherit; font-size: 13px; box-sizing: border-box; width: 100%;
  padding: 7px 9px; border-radius: 8px; color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); }
.dc-input:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dc-scrim { position: fixed; inset: 0; z-index: 80; pointer-events: auto;
  background: color-mix(in srgb, #000000 38%, transparent); }
.dc-dialog { position: fixed; z-index: 81; top: 50%; left: 50%; transform: translate(-50%, -50%);
  display: flex; flex-direction: column; box-sizing: border-box;
  width: 480px; max-width: calc(100vw - 40px); max-height: min(640px, calc(100vh - 40px));
  pointer-events: auto; border: 1px solid var(--dsw-alias-border-l2); border-radius: 14px;
  background-color: var(--dsw-alias-bg-base);
  background-image: linear-gradient(var(--dsw-alias-bg-overlay), var(--dsw-alias-bg-overlay));
  color: var(--dsw-alias-label-primary); font-size: 13px;
  box-shadow: 0 24px 64px color-mix(in srgb, #000000 32%, transparent); }
.dc-dialog:focus { outline: none; }
.dc-dialog-head { display: flex; align-items: flex-start; gap: 12px; padding: 16px 18px 10px; }
.dc-dialog-titles { flex: 1; min-width: 0; }
.dc-dialog-title { font-size: 15px; font-weight: 600; }
.dc-dialog-sub { margin-top: 3px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dc-dialog-body { flex: 1; min-height: 0; overflow-y: auto; padding: 0 18px 10px;
  display: flex; flex-direction: column; gap: 10px; }
.dc-dialog-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px;
  padding: 12px 18px; border-top: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1); border-radius: 0 0 13px 13px; }
.dc-dialog-wide { width: 780px; }
.dc-lib-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
.dc-lib-tile { display: flex; flex-direction: column; gap: 6px; padding: 8px; border-radius: 10px;
  border: 1px solid #dcdcdc; background: whitesmoke; color: #1f1f1f; }
.dc-lib-tile .dc-lib-name { color: #1f1f1f; }
.dc-lib-tile .dc-lib-desc { color: #555555; }
.dc-lib-tile .dc-note { color: #555555; }
.dc-lib-tile .dc-icon-btn { background: #ffffff; border-color: #d0d0d0; color: #444444; }
.dc-lib-tile .dc-icon-btn:hover:not(:disabled) { color: #1f1f1f;
  border-color: var(--dsw-alias-brand-primary); }
.dc-lib-tile .dc-icon-btn.dc-icon-danger:hover:not(:disabled) { color: #b42318;
  border-color: #b42318; }
.dc-lib-thumb { width: 100%; height: 104px; border-radius: 7px; background: var(--dsw-alias-bg-layer-2);
  object-fit: cover; display: flex; align-items: center; justify-content: center;
  font-size: 26px; color: var(--dsw-alias-label-secondary); }
.dc-lib-open { padding: 0; border: 0; cursor: pointer; overflow: hidden; }
.dc-lib-open:hover { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dc-lib-open:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dc-lib-thumb-img { width: 100%; height: 100%; object-fit: cover; display: block; }
.dc-lib-play { display: grid; place-items: center; width: 100%; height: 100%; font-size: 28px; }
.dc-lib-name { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-lib-desc { font-size: 11px; color: var(--dsw-alias-label-secondary);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.dc-lib-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.dc-icon-btn { display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; padding: 0; border-radius: 7px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.dc-icon-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-label-primary); }
.dc-icon-danger:hover:not(:disabled) { border-color: var(--dsw-alias-state-error-primary);
  color: var(--dsw-alias-state-error-primary); }
.dc-lib-editor { display: flex; flex-direction: column; gap: 6px; }
.dc-lib-editor textarea { font: inherit; font-size: 12px; box-sizing: border-box; width: 100%;
  min-height: 54px; resize: vertical; padding: 6px 8px; border-radius: 8px;
  color: var(--dsw-alias-label-primary); border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base); }
.dc-lib-prompt { resize: vertical; min-height: 64px; max-height: 160px; }
.dc-pending { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 10px;
  border: 1px dashed var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); }
.dc-pending-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dc-pending-head-actions { display: flex; align-items: center; gap: 6px; }
.dc-pending-confirm { display: flex; align-items: center; gap: 8px; padding: 6px 0;
  font-size: 12px; color: var(--dsw-alias-label-secondary); }
.dc-pending-title { font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
  text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.dc-pending-list { display: flex; flex-direction: column; gap: 8px; }
.dc-pending-item { display: flex; gap: 10px; align-items: center; padding: 6px;
  border-radius: 8px; background: whitesmoke; }
.dc-pending-media { flex: 0 0 auto; }
.dc-pending-thumb { width: 64px; height: 64px; object-fit: cover; border-radius: 6px; display: block; }
.dc-pending-audio { width: 220px; height: 32px; }
.dc-pending-video { width: 180px; height: 100px; border-radius: 6px; }
.dc-pending-meta { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.dc-pending-title2 { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dc-pending-actions { display: flex; gap: 6px; }
.dc-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px;
  padding: 0 4px; border-radius: 999px; background: var(--dsw-alias-state-error-primary); color: white;
  font-size: 10px; line-height: 1; }
.dc-card-media { width: 100%; border-radius: 8px; display: block; }
audio.dc-card-media { height: 36px; }
video.dc-card-media { max-height: 360px; }
.dc-wf { display: flex; flex-direction: column; gap: 10px; }
.dc-wf-card { max-height: 460px; overflow-y: auto; }
.dc-wf-head { display: flex; align-items: center; gap: 8px; justify-content: space-between; }
.dc-wf-phase { font-size: 11px; padding: 2px 8px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); }
.dc-wf-steps { display: flex; gap: 8px; flex-wrap: wrap; font-size: 11px;
  color: var(--dsw-alias-label-secondary); }
.dc-wf-step[data-status="active"] { color: var(--dsw-alias-label-primary); font-weight: 600; }
.dc-wf-step[data-status="done"] { color: var(--dsw-alias-brand-primary); }
.dc-wf-step[data-status="skipped"] { text-decoration: line-through; opacity: 0.6; }
.dc-wf-block { display: flex; flex-direction: column; gap: 8px; }
.dc-wf-assets { display: flex; flex-direction: column; gap: 6px; }
.dc-wf-asset { display: flex; gap: 8px; align-items: baseline; font-size: 12px;
  padding: 4px 6px; border-radius: 6px; background: whitesmoke; }
.dc-wf-kind { font-size: 10px; text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--dsw-alias-label-secondary); min-width: 44px; }
.dc-wf-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.dc-header-btn { display: inline-flex; align-items: center; gap: 6px;
  font-size: 12px; padding: 4px 10px; white-space: nowrap; }
.dc-lib-section { display: flex; flex-direction: column; gap: 8px; }
.dc-lib-section-title { font-size: 11px; font-weight: 600; letter-spacing: 0.04em;
  text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.dc-tabs { display: flex; gap: 4px; flex-wrap: wrap; padding-bottom: 6px;
  border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dc-tab { font: inherit; font-size: 12px; line-height: 1; padding: 6px 10px; border-radius: 7px;
  cursor: pointer; border: 1px solid transparent; background: transparent;
  color: var(--dsw-alias-label-secondary); }
.dc-tab:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.dc-tab[data-active="true"] { color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l1); }
.dc-lib-card { box-sizing: border-box; min-height: 440px; max-height: 70vh; overflow-y: auto;
  padding: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px;
  background: var(--dsw-alias-bg-base);
  display: flex; flex-direction: column; gap: 14px; }
.dc-lib-page { display: flex; flex-direction: column; gap: 12px; min-height: 0; }
.dc-lib-pane { box-sizing: border-box; display: flex; height: 100%; padding: 12px; overflow: hidden; }
.dc-lib-pane > .dc-lib-page { flex: 1; min-height: 0; }
.dc-lib-pane .dc-lib-card { flex: 1; max-height: none; }
.dc-lib-browser { display: flex; flex-direction: column; gap: 10px; }
.dc-folder-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.dc-crumbs { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 12px; }
.dc-crumb { font: inherit; font-size: 12px; line-height: 1; padding: 5px 8px; border-radius: 6px;
  cursor: pointer; border: 1px solid transparent; background: transparent;
  color: var(--dsw-alias-label-secondary); }
.dc-crumb:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.dc-crumb[data-active="true"] { color: var(--dsw-alias-label-primary); font-weight: 600;
  background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l1); }
.dc-crumb-sep { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.dc-folder-toolbar { display: flex; gap: 6px; flex-wrap: wrap; }
.dc-folder-children { display: flex; flex-wrap: wrap; gap: 6px; }
.dc-folder-btn { display: inline-flex; align-items: center; gap: 6px; font: inherit; font-size: 12px;
  padding: 6px 9px; border-radius: 8px; cursor: pointer; color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.dc-folder-btn:hover { border-color: var(--dsw-alias-brand-primary); }
.dc-lib-tile.dc-folder-tile { align-items: center; justify-content: center; text-align: center; gap: 8px;
  min-height: 148px; cursor: pointer; font: inherit; }
.dc-lib-tile.dc-folder-tile:hover { border-color: var(--dsw-alias-brand-primary); }
.dc-lib-tile.dc-folder-tile:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dc-folder-icon { display: flex; color: #555555; }
.dc-lib-tile.dc-folder-tile:hover .dc-folder-icon { color: var(--dsw-alias-brand-primary); }
.dc-folder-name { font-size: 12px; font-weight: 600; color: #1f1f1f; max-width: 100%;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-lib-tile .dc-folder-path { font-size: 10px; color: #666666; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.dc-move-new-row { display: flex; align-items: center; gap: 6px; }
.dc-move-new-row .dc-input { flex: 1; min-width: 0; }
.dc-scrim-edit { z-index: 90; }
.dc-dialog-edit { z-index: 91; width: 440px; }
@keyframes dc-shimmer { from { background-position: 180% 0; } to { background-position: -80% 0; } }
@keyframes dc-slide { from { transform: translateX(-100%); } to { transform: translateX(320%); } }
@keyframes dc-pulse { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .dc-skel, .dc-bar > i, .dc-dot { animation: none; }
}
`

    const DICT = {
      en: {
        generating: 'Generating image',
        waiting: 'The model is drawing. This can take 30 to 90 seconds.',
        elapsed: 'elapsed',
        result: 'Image generated',
        count: 'images',
        approve: 'Approve',
        discard: 'Discard',
        saving: 'Saving…',
        saved: 'Approved',
        discarded: 'Discarded. It will not be saved.',
        failed: 'Action failed',
        pending: 'Waiting for your approval. Until then it lives only in this chat.',
        manual: 'Approve with the command',
        loadFailed: 'Preview unavailable',
        expired: 'Media expired',
        expiredNote: 'The temporary file is no longer on disk and was not saved to the gallery.',
        savedPaths: 'Saved in library',
        errorTitle: 'Image generation failed',
        preparation: 'Preparing request',
        speechGenerating: 'Generating speech',
        speechWaiting: 'The model is speaking. This usually takes a few seconds.',
        speechResult: 'Speech generated',
        speechError: 'Speech generation failed',
        videoGenerating: 'Generating video',
        videoWaiting: 'The job runs on the provider. Usually one to three minutes; you can keep working.',
        videoResult: 'Video generated',
        videoError: 'Video generation failed',
        settingsTitle: 'Designer Copilot',
        settingsHint: 'Provider, one model per media type, and where approved media is saved.',
        settingsSave: 'Save',
        settingsSaving: 'Saving…',
        settingsReset: 'Reload',
        settingsLoading: 'Loading configuration…',
        mediaLoading: 'Loading the generated media…',
        settingsRetry: 'Retry',
        settingsSaved: 'Saved. The plugin restarts with the new values.',
        settingsRejected: 'The Host refused the change.',
        modelsAvailable: 'models in the catalogue',
        modelsUnknown: 'no catalogue for this category',
        modelLabel: 'Model',
        modelNone: 'Not configured',
        guideReady: 'Guide ready',
        guideMissing: 'Guide missing',
        guideGenerating: 'Writing the guide…',
        guideFailed: 'Guide failed',
        guideUnknown: 'Guide status unknown',
        guideGenerate: 'Write guide',
        menuModel: 'Designer Copilot',
        menuLibrary: 'Media library',
        libraryTitle: 'Media library',
        librarySubtitle: 'Approved media of this workspace, organized in real folders inside Images, Audio, and Video.',
        libraryAll: 'All',
        libraryEmpty: 'No approved media yet: approve a generation in the chat.',
        libraryLoading: 'Reading the library…',
        libraryName: 'Title',
        libraryProperties: 'Properties',
        libraryPath: 'Path',
        mediaButton: 'Media',
        libraryDescription: 'Description',
        libraryPrompt: 'Prompt',
        libraryPromptPlaceholder: 'Describe what to generate…',
        libraryPromptRequired: 'Write a prompt before regenerating.',
        libraryRegenerate: 'Regenerate',
        libraryRegenerating: 'Regenerating…',
        libraryRegeneratingNote: 'This can take a few minutes for video.',
        libraryPending: 'Waiting for approval',
        libraryRegenerated: 'Regenerated from the edited prompt.',
        designerButton: 'Designer',
        designerEmpty: 'No design project yet. Ask the assistant to propose a workflow.',
        designerAccept: 'Accept workflow',
        designerAbandon: 'Abandon',
        designerAbandoned: 'This project was abandoned.',
        designerChoose: 'Choose',
        designerConfirm: 'Confirm plan',
        designerPlanDraft: 'Draft media plan: confirm it before production.',
        designerProducing: 'Production',
        designerDone: 'Build brief ready',
        designerExpected: 'Expected assets',
        designerResearchPending: 'Research pending: the assistant runs it.',
        designerResearchDone: 'Research saved.',
        designerStartResearch: 'Run research',
        designerStartDirections: 'Propose directions',
        designerStartPlan: 'Plan media',
        designerWriteHandoff: 'Write build brief',
        designerReadyToHandoff: 'Every asset is approved: write the build brief.',
        designerOpenPanel: 'Open panel',
        designerWorking: 'Working…',
        designerPhase_proposal: 'Proposal',
        designerPhase_research: 'Research',
        designerPhase_directions: 'Directions',
        designerPhase_media: 'Media',
        designerPhase_handoff: 'Handoff',
        designerPhase_done: 'Done',
        designerPhase_abandoned: 'Abandoned',
        libraryEdit: 'Edit',
        libraryOpen: 'Open',
        libraryApproveAll: 'Approve all',
        libraryDiscardAll: 'Discard all',
        libraryDiscardAllConfirm: 'Discard every pending item?',
        librarySave: 'Save',
        libraryCancel: 'Cancel',
        libraryDelete: 'Delete',
        libraryDeleteConfirm: 'Delete this media and its properties from the workspace?',
        libraryCopied: 'Path copied',
        libraryCopy: 'Copy path',
        libraryNoWorkspace: 'This entry needs a workspace.',
        libraryFolderNew: 'New folder',
        libraryOpenFolder: 'Open folder',
        libraryFolderRename: 'Rename folder',
        libraryFolderDelete: 'Delete folder',
        libraryFolderName: 'Folder name',
        libraryFolderDeleteConfirm: 'Delete this empty folder?',
        libraryFolderEmpty: 'No media in this folder.',
        libraryFolderRoot: 'No folder',
        libraryFolderMove: 'Move',
        libraryFolderBreadcrumb: 'Folder path',
        libraryMoveTitle: 'Move media',
        libraryMoveDestination: 'Destination folder',
        libraryMoveConfirm: 'Move',
        libraryMoveNewFolder: 'New folder',
        libraryMoveNewFolderPlaceholder: 'Folder name',
        libraryMoveCreate: 'Create folder',
        libraryMoveNewInside: 'Created inside',
        categoryImage: 'Image',
        categoryVideo: 'Video',
        categorySpeech: 'Speech',
        categoryMusic: 'Music',
        dialogTitle: 'Media generation model',
        dialogSubtitle: 'Choose the model this workspace uses for each media type.',
        dialogModel: 'Model',
        dialogCustom: 'Other model…',
        dialogCustomLabel: 'Model slug',
        dialogHint: 'The list is your provider\'s catalogue for this category. A model that is not listed can still be typed here. Saving restarts the plugin.',
        dialogSave: 'Save',
        dialogCancel: 'Cancel',
        dialogEmpty: 'Enter a model slug.',
        dialogMissing: 'the settings entry is not exposed',
      },
      it: {
        generating: 'Generazione immagine',
        waiting: 'Il modello sta disegnando. Può richiedere da 30 a 90 secondi.',
        elapsed: 'trascorsi',
        result: 'Immagine generata',
        count: 'immagini',
        approve: 'Approva',
        discard: 'Scarta',
        saving: 'Salvataggio…',
        saved: 'Approvato',
        discarded: 'Scartato. Non sarà salvato.',
        failed: 'Operazione fallita',
        pending: 'In attesa della tua approvazione. Fino ad allora esiste solo in questa chat.',
        manual: 'Approva con il comando',
        loadFailed: 'Anteprima non disponibile',
        expired: 'Media scaduto',
        expiredNote: 'Il file temporaneo non è più su disco e non è stato salvato in gallery.',
        savedPaths: 'Salvato in libreria',
        errorTitle: 'Generazione immagine fallita',
        preparation: 'Preparazione richiesta',
        speechGenerating: 'Generazione voce',
        speechWaiting: 'Il modello sta parlando. Di solito pochi secondi.',
        speechResult: 'Voce generata',
        speechError: 'Generazione voce fallita',
        videoGenerating: 'Generazione video',
        videoWaiting: 'Il job gira dal provider. Di solito uno-tre minuti; puoi continuare a lavorare.',
        videoResult: 'Video generato',
        videoError: 'Generazione video fallita',
        settingsTitle: 'Designer Copilot',
        settingsHint: 'Provider, un modello per tipo di media e dove finiscono i media approvati.',
        settingsSave: 'Salva',
        settingsSaving: 'Salvataggio…',
        settingsReset: 'Ricarica',
        settingsLoading: 'Carico la configurazione…',
        mediaLoading: 'Carico il media generato…',
        settingsRetry: 'Riprova',
        settingsSaved: 'Salvato. Il plugin si riavvia con i nuovi valori.',
        settingsRejected: 'L\'Host ha rifiutato la modifica.',
        modelsAvailable: 'modelli nel catalogo',
        modelsUnknown: 'nessun catalogo per questa categoria',
        modelLabel: 'Modello',
        modelNone: 'Non configurato',
        guideReady: 'Guida pronta',
        guideMissing: 'Guida mancante',
        guideGenerating: 'Scrivo la guida…',
        guideFailed: 'Guida non riuscita',
        guideUnknown: 'Stato guida sconosciuto',
        guideGenerate: 'Scrivi la guida',
        menuModel: 'Designer Copilot',
        menuLibrary: 'Libreria media',
        libraryTitle: 'Libreria media',
        librarySubtitle: 'I media approvati di questo workspace, organizzati in cartelle reali dentro Images, Audio e Video.',
        libraryAll: 'Tutti',
        libraryEmpty: 'Ancora nessun media approvato: approva una generazione in chat.',
        libraryLoading: 'Leggo la libreria…',
        libraryName: 'Titolo',
        libraryProperties: 'Proprietà',
        libraryPath: 'Percorso',
        mediaButton: 'Media',
        libraryDescription: 'Descrizione',
        libraryPrompt: 'Prompt',
        libraryPromptPlaceholder: 'Descrivi cosa generare…',
        libraryPromptRequired: 'Scrivi un prompt prima di rigenerare.',
        libraryRegenerate: 'Rigenera',
        libraryRegenerating: 'Rigenerazione…',
        libraryRegeneratingNote: 'Può richiedere qualche minuto per un video.',
        libraryPending: 'In attesa di approvazione',
        libraryRegenerated: 'Rigenerato dal prompt modificato.',
        designerButton: 'Designer',
        designerEmpty: 'Nessun progetto di design. Chiedi all\'assistente di proporre un workflow.',
        designerAccept: 'Accetta workflow',
        designerAbandon: 'Abbandona',
        designerAbandoned: 'Questo progetto è stato abbandonato.',
        designerChoose: 'Scegli',
        designerConfirm: 'Conferma piano',
        designerPlanDraft: 'Piano media in bozza: confermalo prima della produzione.',
        designerProducing: 'Produzione',
        designerDone: 'Brief di sviluppo pronto',
        designerExpected: 'Asset previsti',
        designerResearchPending: 'Ricerca in attesa: la esegue l\'assistente.',
        designerResearchDone: 'Ricerca salvata.',
        designerStartResearch: 'Avvia ricerca',
        designerStartDirections: 'Proponi direzioni',
        designerStartPlan: 'Pianifica i media',
        designerWriteHandoff: 'Scrivi brief',
        designerReadyToHandoff: 'Tutti gli asset sono approvati: scrivi il brief.',
        designerOpenPanel: 'Apri pannello',
        designerWorking: 'In corso…',
        designerPhase_proposal: 'Proposta',
        designerPhase_research: 'Ricerca',
        designerPhase_directions: 'Direzioni',
        designerPhase_media: 'Media',
        designerPhase_handoff: 'Consegna',
        designerPhase_done: 'Fatto',
        designerPhase_abandoned: 'Abbandonato',
        libraryEdit: 'Modifica',
        libraryOpen: 'Apri',
        libraryApproveAll: 'Approva tutti',
        libraryDiscardAll: 'Scarta tutti',
        libraryDiscardAllConfirm: 'Scartare tutti gli elementi in attesa?',
        librarySave: 'Salva',
        libraryCancel: 'Annulla',
        libraryDelete: 'Elimina',
        libraryDeleteConfirm: 'Eliminare questo media e le sue proprietà dal workspace?',
        libraryCopied: 'Percorso copiato',
        libraryCopy: 'Copia percorso',
        libraryNoWorkspace: 'Questa voce richiede un workspace.',
        libraryFolderNew: 'Nuova cartella',
        libraryOpenFolder: 'Apri cartella',
        libraryFolderRename: 'Rinomina cartella',
        libraryFolderDelete: 'Elimina cartella',
        libraryFolderName: 'Nome cartella',
        libraryFolderDeleteConfirm: 'Eliminare questa cartella vuota?',
        libraryFolderEmpty: 'Nessun media in questa cartella.',
        libraryFolderRoot: 'Senza cartella',
        libraryFolderMove: 'Sposta',
        libraryFolderBreadcrumb: 'Percorso cartella',
        libraryMoveTitle: 'Sposta media',
        libraryMoveDestination: 'Cartella di destinazione',
        libraryMoveConfirm: 'Sposta',
        libraryMoveNewFolder: 'Nuova cartella',
        libraryMoveNewFolderPlaceholder: 'Nome cartella',
        libraryMoveCreate: 'Crea cartella',
        libraryMoveNewInside: 'Creata dentro',
        categoryImage: 'Immagine',
        categoryVideo: 'Video',
        categorySpeech: 'Voce',
        categoryMusic: 'Musica',
        dialogTitle: 'Modello di generazione media',
        dialogSubtitle: 'Scegli il modello che questo workspace usa per ogni tipo di media.',
        dialogModel: 'Modello',
        dialogCustom: 'Altro modello…',
        dialogCustomLabel: 'Slug del modello',
        dialogHint: 'L\'elenco è il catalogo del tuo provider per questa categoria. Un modello non in elenco si può comunque scrivere qui. Salvando, il plugin si riavvia.',
        dialogSave: 'Salva',
        dialogCancel: 'Annulla',
        dialogEmpty: 'Scrivi lo slug di un modello.',
        dialogMissing: 'la voce di configurazione non è esposta',
      },
    }

    /** Resolve visible copy through the Client locale service, with a local fallback. */
    function makeTranslate(ctx) {
      const fallback = (key) => DICT.en[key] ?? key
      try {
        const locale = ctx.locale
        if (locale && typeof locale.register === 'function' && typeof locale.bind === 'function') {
          locale.register('designerCopilot', 'en', DICT.en)
          locale.register('designerCopilot', 'it', DICT.it)
          const bound = locale.bind('designerCopilot')
          if (typeof bound === 'function') {
            return (key) => {
              try {
                const value = bound(key)
                return typeof value === 'string' && value.length > 0 ? value : fallback(key)
              } catch {
                return fallback(key)
              }
            }
          }
        }
      } catch {
        // A page without the locale service still renders English.
      }
      return fallback
    }

    /** Concatenated recorded text blocks, for a failure explanation. */
    function textOf(block) {
      const parts = []
      const seen = new Set()
      const visit = (node, depth) => {
        if (node === null || typeof node !== 'object' || depth > 8 || seen.has(node)) return
        seen.add(node)
        if (Array.isArray(node)) {
          for (const item of node) visit(item, depth + 1)
          return
        }
        if (node.type === 'text' && typeof node.text === 'string') {
          parts.push(node.text)
          return
        }
        for (const key of Object.keys(node)) visit(node[key], depth + 1)
      }
      visit(block, 0)
      return parts.join('\n').trim()
    }

    function failureOf(block) {
      if (!block || typeof block !== 'object') return null
      if (block.isError === true) return textOf(block) || 'Error'
      if (block.error !== undefined && block.error !== null) {
        const reason = typeof block.error === 'string' ? block.error : block.error?.message ?? block.error?.reason
        return typeof reason === 'string' ? reason : 'Error'
      }
      if (block.result && block.result.isError === true) return textOf(block) || 'Error'
      return null
    }

    /**
     * Approve or discard one temporary call through the loopback route.
     * The Client command bridge is optional and stale after a plugin reload,
     * so the buttons must not depend on it.
     */
    async function mediaAction(sessionId, callId, kind) {
      const response = await fetch(`/designer-copilot/media/${kind}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          session: sessionId,
          ...(callId === null || callId === undefined || callId === '' ? {} : { callId }),
        }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) {
        throw new Error(String(body?.error ?? body?.text ?? `HTTP ${response.status}`))
      }
      return body
    }

    /** Wall clock shown while the model draws. */
    function useElapsed(active) {
      const [started] = useState(() => Date.now())
      const [now, setNow] = useState(() => Date.now())
      useEffect(() => {
        if (!active) return undefined
        const id = setInterval(() => setNow(Date.now()), 500)
        return () => clearInterval(id)
      }, [active])
      return Math.max(0, Math.round((now - started) / 1000))
    }

    function ImageCard(props) {
      const { phase, block, sessionId, callId } = props
      const t = props.translate
      const settled = phase === 'result'
      const seconds = useElapsed(!settled)
      const media = useResultMedia(sessionId, callId, settled)
      const images = useMemo(() => (settled ? media.files : []), [settled, media.files])
      const failure = settled ? failureOf(block) : null
      const [status, setStatus] = useState('idle')
      const [message, setMessage] = useState('')

      const approve = useCallback(async () => {
        if (status === 'saving' || status === 'saved') return
        setStatus('saving')
        setMessage('')
        try {
          const outcome = await mediaAction(sessionId, callId, 'approve')
          const text = typeof outcome?.text === 'string' ? outcome.text : ''
          if (outcome?.kind === 'error') {
            setStatus('failed')
            setMessage(text || t('failed'))
            return
          }
          setStatus('saved')
          setMessage(text)
        } catch (error) {
          const text = String(error && error.message ? error.message : error)
          if (/unavailable/i.test(text)) {
            setStatus('manual')
            setMessage(`designer-save ${callId}`)
            return
          }
          setStatus('failed')
          setMessage(text)
        }
      }, [callId, sessionId, status, t])

      const discard = useCallback(() => {
        setStatus('discarded')
        setMessage('')
        // Delete the temporary bytes now; a missing bridge keeps the UI state
        // and the sweep will still reclaim the file at its retention limit.
        void mediaAction(sessionId, callId, 'discard').catch(() => {})
      }, [callId, sessionId])

      if (!settled) {
        const ratio = 16 / 9
        const height = Math.round(420 / ratio)
        return h('div', { className: 'dc-card', 'data-dc-phase': phase, 'data-dc-call': callId },
          h('div', { className: 'dc-head' },
            h('span', { className: 'dc-dot' }),
            h('span', { className: 'dc-title' }, t(phase === 'preparing' ? 'preparation' : 'generating')),
            h('span', null, `${seconds}s ${t('elapsed')}`)),
          h('div', { className: 'dc-skel', style: { height: `${height}px` } }),
          h('div', { className: 'dc-bar' }, h('i')),
          h('div', { className: 'dc-note' }, t('waiting')))
      }

      if (failure !== null) {
        return h('div', { className: 'dc-card', 'data-dc-phase': 'error', 'data-dc-call': callId },
          h('div', { className: 'dc-head' }, h('span', { className: 'dc-title' }, t('errorTitle'))),
          h('div', { className: 'dc-error' }, failure))
      }

      if (media.kind === 'expired') {
        return h(ExpiredNote, { media, callId, sessionId, translate: t })
      }

      if (images.length === 0) {
        return h('div', { className: 'dc-card', 'data-dc-phase': 'result', 'data-dc-call': callId },
          h('div', { className: 'dc-head' }, h('span', { className: 'dc-title' }, t('result'))),
          h('div', { className: media.kind === 'loading' ? 'dc-note' : 'dc-error' },
            media.kind === 'loading' ? t('mediaLoading') : media.error),
          h('div', { className: 'dc-note' }, callId))
      }

      return h('div', { className: 'dc-card', 'data-dc-phase': 'result', 'data-dc-call': callId },
        h('div', { className: 'dc-head' },
          h('span', { className: 'dc-title' }, t('result')),
          h('span', null, `${images.length} ${t('count')}`)),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
          images.map((file, index) => h(Preview, {
            key: file.index,
            file,
            callId,
            translate: t,
            alt: `image ${index + 1}`,
          }))),
        h('div', { className: 'dc-actions' },
          h('button', {
            type: 'button',
            className: 'dc-btn',
            'data-primary': true,
            disabled: status === 'saving' || status === 'saved',
            onClick: approve,
          }, status === 'saving' ? t('saving') : (status === 'saved' ? t('saved') : t('approve'))),
          h('button', {
            type: 'button',
            className: 'dc-btn',
            disabled: status === 'discarded' || status === 'saved',
            onClick: discard,
          }, t('discard'))),
        status === 'saved' && h('div', { className: 'dc-ok' }, message.length > 0 ? message : t('saved')),
        status === 'manual' && h('div', { className: 'dc-note' },
          `${t('manual')}: `, h('code', { className: 'dc-code' }, message)),
        status === 'discarded' && h('div', { className: 'dc-note' }, t('discarded')),
        status === 'failed' && h('div', { className: 'dc-error' }, `${t('failed')}: ${message}`),
        status === 'idle' && h('div', { className: 'dc-note' }, t('pending')),
        status === 'saving' && h('div', { className: 'dc-note' }, t('saving')))
    }

    /** The settings namespace this bundle's row occupies in the profile. */
    const PLUGIN_ENTRY = 'include:designer-copilot'

    /** Resolve one generated Remote namespace from a plugin context. */
    function hostRemote(ctx, name) {
      const remote = ctx.remote
      const namespace = remote && remote[name]
      if (!namespace) throw new Error(`the ${name} Remote is unavailable in this page`)
      return namespace
    }

    /** The descriptor list, whether the answer is a bare array or wraps one. */
    function entriesOf(view) {
      if (Array.isArray(view)) return view
      for (const key of ['entries', 'namespaces', 'settings', 'items', 'descriptors']) {
        if (Array.isArray(view?.[key])) return view[key]
      }
      return []
    }

    /** Unwrap a generated Remote envelope, turning a refusal into a thrown reason. */
    function unwrap(response) {
      if (response !== null && typeof response === 'object' && 'ok' in response) {
        if (response.ok !== true) {
          const error = response.error
          const detail = error ? `${error.code ?? 'error'}${error.message ? `: ${error.message}` : ''}` : 'refused'
          throw new Error(detail)
        }
        return response.value
      }
      return response
    }

    /** Curated image models; the field also accepts any slug the provider serves. */
    const MODEL_CHOICES = [
      'google/gemini-2.5-flash-image',
      'openai/gpt-image-2',
      'bytedance-seed/seedream-4.5',
      'black-forest-labs/flux.2-pro',
      'recraft/recraft-v3',
    ]

    /** Media categories, in the order the picker shows them. */
    const CATEGORY_OPTIONS = [
      { key: 'image', setting: 'imageModel', labelKey: 'categoryImage' },
      { key: 'video', setting: 'videoModel', labelKey: 'categoryVideo' },
      { key: 'speech', setting: 'speechModel', labelKey: 'categorySpeech' },
      { key: 'music', setting: 'musicModel', labelKey: 'categoryMusic' },
    ]

    /** Settings key holding the model of one category. */
    function settingKeyOf(category) {
      const found = CATEGORY_OPTIONS.find((entry) => entry.key === category)
      return found === undefined ? 'imageModel' : found.setting
    }

    /** One audio clip card: player, approval, and the saved path. */
    function AudioCard(props) {
      const { phase, block, callId, sessionId, translate: t } = props
      const host = props.hostContext
      const settled = phase === 'result'
      const seconds = useElapsed(!settled)
      const media = useResultMedia(sessionId, callId, settled)
      const file = useMemo(() => (settled ? (media.files[0] ?? null) : null), [settled, media.files])
      const failure = settled ? failureOf(block) : null
      const [status, setStatus] = useState('idle')
      const [message, setMessage] = useState('')
      const src = useMemo(() => (file === null ? null : mediaUrl(callId, file.index)), [callId, file])

      const discard = useCallback(() => {
        setStatus('discarded')
        setMessage('')
        void mediaAction(sessionId, callId, 'discard').catch(() => {})
      }, [callId, sessionId])

      const approve = useCallback(async () => {
        if (status === 'saving' || status === 'saved') return
        setStatus('saving')
        setMessage('')
        try {
          const outcome = await mediaAction(sessionId, callId, 'approve')
          const text = typeof outcome?.text === 'string' ? outcome.text : ''
          if (outcome?.kind === 'error') {
            setStatus('failed')
            setMessage(text || t('failed'))
            return
          }
          setStatus('saved')
          setMessage(text)
        } catch (error) {
          const text = String(error && error.message ? error.message : error)
          if (/unavailable/i.test(text)) {
            setStatus('manual')
            setMessage(`designer-save ${callId}`)
            return
          }
          setStatus('failed')
          setMessage(text)
        }
      }, [callId, sessionId, status, t])

      if (!settled) {
        return h('div', { className: 'dc-card', 'data-dc-phase': phase, 'data-dc-call': callId },
          h('div', { className: 'dc-head' },
            h('span', { className: 'dc-dot' }),
            h('span', { className: 'dc-title' }, t('speechGenerating')),
            h('span', null, `${seconds}s ${t('elapsed')}`)),
          h('div', { className: 'dc-bar' }, h('i')),
          h('div', { className: 'dc-note' }, t('speechWaiting')))
      }
      if (failure !== null) {
        return h('div', { className: 'dc-card', 'data-dc-phase': 'error', 'data-dc-call': callId },
          h('div', { className: 'dc-head' }, h('span', { className: 'dc-title' }, t('speechError'))),
          h('div', { className: 'dc-error' }, failure))
      }
      if (media.kind === 'expired') {
        return h(ExpiredNote, { media, callId, sessionId, translate: t })
      }
      if (file === null) {
        return h('div', { className: 'dc-card', 'data-dc-phase': 'result', 'data-dc-call': callId },
          h('div', { className: media.kind === 'loading' ? 'dc-note' : 'dc-error' },
            media.kind === 'loading' ? t('mediaLoading') : media.error),
          h('div', { className: 'dc-note' }, callId))
      }

      return h('div', { className: 'dc-card', 'data-dc-phase': 'result', 'data-dc-call': callId },
        h('div', { className: 'dc-head' },
          h('span', { className: 'dc-title' }, t('speechResult')),
          h('span', null, file.name)),
        h('audio', { className: 'dc-audio', controls: true, preload: 'metadata', src }),
        h('div', { className: 'dc-actions' },
          h('button', {
            type: 'button',
            className: 'dc-btn',
            'data-primary': true,
            disabled: status === 'saving' || status === 'saved',
            onClick: approve,
          }, status === 'saving' ? t('saving') : (status === 'saved' ? t('saved') : t('approve'))),
          h('button', {
            type: 'button',
            className: 'dc-btn',
            disabled: status === 'discarded' || status === 'saved',
            onClick: discard,
          }, t('discard'))),
        status === 'saved' && h('div', { className: 'dc-ok' }, message.length > 0 ? message : t('saved')),
        status === 'manual' && h('div', { className: 'dc-note' },
          `${t('manual')}: `, h('code', { className: 'dc-code' }, message)),
        status === 'discarded' && h('div', { className: 'dc-note' }, t('discarded')),
        status === 'failed' && h('div', { className: 'dc-error' }, `${t('failed')}: ${message}`),
        status === 'idle' && h('div', { className: 'dc-note' }, t('pending')))
    }

    /** Keys the workspace menu actions name for their glyphs. */
    const MENU_ICON = 'designer-copilot'
    const LIBRARY_ICON = 'designer-copilot-library'

    /** Identity of the native right Sidebar page that hosts the library. */
    const MEDIA_TAB_ID = '@local/designer-copilot/media'
    const MEDIA_TAB_KIND = 'designer-copilot-media'
    const DESIGNER_TAB_ID = '@local/designer-copilot/designer'
    const DESIGNER_TAB_KIND = 'designer-copilot-designer'

    /**
     * Document-level request to open one of the plugin's dialogs. A window
     * event survives a client-module re-instantiation, so a button mounted
     * from an older bundle generation still reaches the live overlay.
     */
    const DIALOG_EVENT = 'designer-copilot:dialog'

    /**
     * Ask for a dialog on both channels: the module-local store (same bundle
     * generation) and a window event (a surface mounted from an older client
     * generation, which cannot see this module's store).
     */
    function requestDialog(detail) {
      const payload = detail !== null && typeof detail === 'object' ? detail : { kind: 'model' }
      setDialog(payload)
      try {
        window.dispatchEvent(new CustomEvent(DIALOG_EVENT, { detail: payload }))
      } catch {
        // The module-local store above is the fallback.
      }
    }

    /** The open model dialog, shared by the workspace menu and the overlay component. */
    let openedDialog = null
    const dialogListeners = new Set()

    function setDialog(next) {
      openedDialog = next
      for (const listener of dialogListeners) listener()
    }

    function useDialog() {
      const [, bump] = useState(0)
      useEffect(() => {
        const listener = () => bump((value) => value + 1)
        dialogListeners.add(listener)
        return () => { dialogListeners.delete(listener) }
      }, [])
      return openedDialog
    }

    /** The menu entry's glyph, selected by the action's icon key. */
    function MenuGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true },
        h('rect', {
          x: 1.5, y: 2.5, width: 13, height: 11, rx: 2.5,
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.3,
        }),
        h('circle', { cx: 5.6, cy: 6.4, r: 1.2, fill: 'currentColor' }),
        h('path', {
          d: 'M3 12l3.4-3.4 2.2 2.2 1.6-1.4L14 12',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.3,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
    }

    /** The media library glyph: a four-tile grid. */
    function LibraryGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true },
        [[2, 2], [9, 2], [2, 9], [9, 9]].map(([x, y]) => h('rect', {
          key: `${x}-${y}`,
          x, y, width: 5, height: 5, rx: 1.2,
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.3,
        })))
    }

    /** Header action: opens the media library of the Session's workspace. */
    function MediaHeaderButton(props) {
      const t = props.translate
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
      const [pending, setPending] = useState(0)
      useEffect(() => {
        if (sessionId.length === 0) return undefined
        let live = true
        const load = async () => {
          try {
            const response = await fetch(`/designer-copilot/pending?session=${encodeURIComponent(sessionId)}`, {
              headers: { accept: 'application/json' },
            })
            if (!response.ok) return
            const body = await response.json()
            if (live && Array.isArray(body?.items)) setPending(body.items.length)
          } catch {
            // The badge is best effort.
          }
        }
        void load()
        const timer = setInterval(() => { void load() }, 8000)
        return () => { live = false; clearInterval(timer) }
      }, [sessionId])
      return h('button', {
        type: 'button',
        className: 'dc-btn dc-header-btn',
        title: t('mediaButton'),
        onClick: () => { if (typeof props.onOpen === 'function') props.onOpen() },
      }, h(MenuGlyph), h('span', null, t('mediaButton')),
      pending > 0 && h('span', { key: 'badge', className: 'dc-badge', 'aria-label': t('libraryPending') }, String(pending)))
    }

    /** Pencil: edit the properties of one library item. */
    function EditGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true },
        h('path', {
          d: 'M3 11.6V13h1.4l7-7-1.4-1.4-7 7zM12.7 4.3a.9.9 0 0 0 0-1.3l-.7-.7a.9.9 0 0 0-1.3 0l-.7.7 2 2 .7-.7z',
          fill: 'currentColor',
        }))
    }

    /** Trash can: delete one library item. */
    function DeleteGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true },
        h('path', {
          d: 'M6 2h4l.5 1H13v1H3V3h2.5L6 2zM4 5h8l-.5 9H4.5L4 5zm2 1.5v6h1v-6H6zm2 0v6h1v-6H8z',
          fill: 'currentColor',
        }))
    }

    /** Overlapping sheets: copy the workspace-relative path. */
    function CopyGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': true },
        h('rect', { x: 2, y: 2, width: 8, height: 10, rx: 1.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M6 6h6.5a1.5 1.5 0 0 1 1.5 1.5V13a1 1 0 0 1-1 1H8', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }))
    }

    /** Folder: library folder navigation and moving one item. */
    function FolderGlyph(props) {
      const size = Number.isFinite(props?.size) ? props.size : 14
      return h('svg', { viewBox: '0 0 16 16', width: size, height: size, 'aria-hidden': true },
        h('path', {
          d: 'M1.5 3.5h4.2l1.3 1.5h7.5v7.5h-13z',
          fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round',
        }))
    }

    /** The model dialog: category tabs, the provider catalogue, and a free field. */
    function ModelDialog(props) {
      const { onClose, translate: t } = props
      const [model, setModel] = useState('')
      const [category, setCategory] = useState('image')
      const [custom, setCustom] = useState(false)
      const [catalogue, setCatalogue] = useState(() => MODEL_CHOICES.map((id) => ({ id, name: id, streaming: false })))
      const [status, setStatus] = useState({ kind: 'loading', message: '' })
      const dialog = useRef(null)

      useEffect(() => {
        let live = true
        void (async () => {
          setStatus({ kind: 'loading', message: '' })
          let note = ''
          let configured = ''
          let models = null
          try {
            const response = await fetch(`/designer-copilot/models?category=${encodeURIComponent(category)}`, {
              headers: { accept: 'application/json' },
            })
            if (response.ok) {
              const body = await response.json()
              if (body !== null && Array.isArray(body.models) && body.models.length > 0) models = body.models
              if (body !== null && typeof body.current === 'string' && body.current.length > 0) configured = body.current
              if (body !== null && typeof body.error === 'string' && body.error.length > 0) note = body.error
            }
          } catch (error) {
            note = String(error && error.message ? error.message : error)
          }
          if (!live) return
          const list = models !== null ? models : MODEL_CHOICES.map((id) => ({ id, name: id, streaming: false }))
          if (models !== null) setCatalogue(models)
          setModel(configured)
          setCustom(configured.length > 0 && !list.some((entry) => entry.id === configured))
          setStatus(note.length > 0 ? { kind: 'warn', message: note } : { kind: 'ready', message: '' })
        })()
        return () => { live = false }
      }, [category, t])

      useEffect(() => {
        const node = dialog.current
        if (node !== null) node.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }
        document.addEventListener('keydown', onKeyDown)
        return () => { document.removeEventListener('keydown', onKeyDown) }
      }, [onClose])

      const save = useCallback(async () => {
        const chosen = String(model ?? '').trim()
        if (chosen.length === 0) {
          setStatus({ kind: 'error', message: t('dialogEmpty') })
          return
        }
        setStatus({ kind: 'saving', message: '' })
        try {
          const response = await fetch('/designer-copilot/config', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ key: settingKeyOf(category), value: chosen }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok) throw new Error(String(body?.error ?? `HTTP ${response.status}`))
          onClose()
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [category, model, onClose, t])

      return h('div', null,
        h('div', { key: 'scrim', className: 'dc-scrim', onClick: onClose }),
        h('div', {
          key: 'dialog',
          className: 'dc-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('dialogTitle'),
          tabIndex: -1,
          ref: dialog,
        },
        h('div', { key: 'head', className: 'dc-dialog-head' },
          h('div', { key: 'titles', className: 'dc-dialog-titles' },
            h('div', { key: 'title', className: 'dc-dialog-title' }, t('dialogTitle')),
            h('div', { key: 'sub', className: 'dc-dialog-sub' }, t('dialogSubtitle')))),
        h('div', { key: 'body', className: 'dc-dialog-body' },
          h('div', { key: 'categories', className: 'dc-actions' },
            CATEGORY_OPTIONS.map((option) => h('button', {
              key: option.key,
              type: 'button',
              className: 'dc-btn',
              'data-primary': option.key === category,
              onClick: () => {
                setCategory(option.key)
                setCustom(false)
              },
            }, t(option.labelKey)))),
          h('label', { key: 'model', className: 'dc-field' },
            h('span', { className: 'dc-field-label' }, t('dialogModel')),
            h('select', {
              className: 'dc-input',
              value: custom ? '__custom__' : model,
              disabled: status.kind === 'loading' || status.kind === 'saving',
              onChange: (event) => {
                const next = event.target.value
                if (next === '__custom__') {
                  setCustom(true)
                  return
                }
                setCustom(false)
                setModel(next)
              },
            },
            catalogue.map((entry) => h('option', { key: entry.id, value: entry.id }, `${entry.name} — ${entry.id}`)),
            h('option', { key: '__custom__', value: '__custom__' }, t('dialogCustom')))),
          custom && h('label', { key: 'custom', className: 'dc-field' },
            h('span', { className: 'dc-field-label' }, t('dialogCustomLabel')),
            h('input', {
              className: 'dc-input',
              type: 'text',
              value: model,
              placeholder: MODEL_CHOICES[0],
              disabled: status.kind === 'loading' || status.kind === 'saving',
              onChange: (event) => setModel(event.target.value),
            })),
          h('div', { key: 'hint', className: 'dc-note' }, t('dialogHint')),
          status.kind === 'warn' && h('div', { key: 'warn', className: 'dc-note' }, status.message),
          status.kind === 'loading' && h('div', { key: 'loading', className: 'dc-note' }, t('settingsLoading')),
          status.kind === 'error' && h('div', { key: 'error', className: 'dc-error' }, status.message),
          status.kind === 'saving' && h('div', { key: 'saving', className: 'dc-note' }, t('settingsSaving'))),
        h('div', { key: 'foot', className: 'dc-dialog-foot' },
          h('button', { type: 'button', className: 'dc-btn', onClick: onClose }, t('dialogCancel')),
          h('button', {
            type: 'button',
            className: 'dc-btn',
            'data-primary': true,
            disabled: status.kind === 'saving' || status.kind === 'loading',
            onClick: () => { void save() },
          }, status.kind === 'saving' ? t('settingsSaving') : t('dialogSave')))))
    }

    /** Provider fields shared by every category. */
    const PROVIDER_FIELDS = [
      { key: 'baseUrl', label: 'Base URL', type: 'text', placeholder: 'https://openrouter.ai/api/v1' },
      { key: 'apiKeyEnv', label: 'API key reference', type: 'text', placeholder: 'OPENROUTER_API_KEY' },
      { key: 'transport', label: 'Transport', type: 'select', options: ['auto', 'images', 'chat'] },
      { key: 'galleryDir', label: 'Gallery folder', type: 'text', placeholder: '.designer-copilot/gallery' },
      { key: 'defaultAspectRatio', label: 'Default aspect ratio', type: 'text', placeholder: '16:9' },
      { key: 'defaultResolution', label: 'Default resolution', type: 'text', placeholder: '2K' },
      { key: 'requestTimeoutMs', label: 'Timeout (ms)', type: 'number' },
      { key: 'tempRetentionDays', label: 'Temporary media (days)', type: 'number' },
    ]

    /**
     * Configuration page: one card per media category, so each category keeps
     * its own model, plus the provider card they share. A category card also
     * reports whether that model's guide exists and can request it.
     */
    function ConfigPanel(props) {
      const t = props.translate
      const host = props.hostContext
      const form = props.form
      const [draft, setDraft] = useState(null)
      const [catalogues, setCatalogues] = useState({})
      const [guides, setGuides] = useState({})
      const [customModels, setCustomModels] = useState({})
      const [revision, setRevision] = useState(undefined)
      const [namespace, setNamespace] = useState(PLUGIN_ENTRY)
      const [status, setStatus] = useState({ kind: 'loading', message: '' })

      const applySnapshot = useCallback((value, nextRevision, nextNamespace) => {
        const section = value !== null && typeof value === 'object' ? value : {}
        setDraft({ ...section })
        setRevision(nextRevision)
        if (nextNamespace !== undefined) setNamespace(nextNamespace)
        setStatus({ kind: 'ready', message: '' })
      }, [])

      useEffect(() => {
        if (form === undefined) return
        applySnapshot(form.state ? form.state.value : undefined, form.state ? form.state.revision : undefined)
      }, [form, form === undefined ? undefined : form.state, applySnapshot])

      useEffect(() => {
        let live = true
        void (async () => {
          for (const option of CATEGORY_OPTIONS) {
            try {
              const response = await fetch(`/designer-copilot/models?category=${option.key}`, {
                headers: { accept: 'application/json' },
              })
              if (!response.ok) continue
              const body = await response.json()
              if (!live) return
              if (Array.isArray(body.models)) {
                setCatalogues((current) => ({ ...current, [option.key]: body.models }))
              }
            } catch {
              // A category without a catalogue keeps its free-text field.
            }
          }
        })()
        return () => { live = false }
      }, [])

      const load = useCallback(async () => {
        if (form !== undefined) return
        setStatus({ kind: 'loading', message: '' })
        try {
          const view = unwrap(await hostRemote(host, 'settings').describe())
          const entries = entriesOf(view)
          const mine = entries.find((entry) => entry && (entry.ns === PLUGIN_ENTRY || entry.id === PLUGIN_ENTRY))
            ?? entries.find((entry) => typeof entry?.ns === 'string' && entry.ns.endsWith('designer-copilot'))
            ?? null
          if (mine === null) {
            setStatus({ kind: 'error', message: `the settings entry ${PLUGIN_ENTRY} is not exposed` })
            return
          }
          applySnapshot(mine.value, mine.revision, mine.ns ?? PLUGIN_ENTRY)
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [applySnapshot, form, host])

      useEffect(() => { void load() }, [load])

      // Guide status per category, read from the application store.
      const refreshGuides = useCallback(async (section) => {
        if (section === null) return
        for (const option of CATEGORY_OPTIONS) {
          const model = String(section[option.setting] ?? '').trim()
          if (model.length === 0) continue
          try {
            const response = await fetch(
              `/designer-copilot/guide?category=${option.key}&model=${encodeURIComponent(model)}`,
              { headers: { accept: 'application/json' } },
            )
            if (!response.ok) continue
            const body = await response.json()
            setGuides((current) => ({ ...current, [option.key]: { status: body.status, model } }))
          } catch {
            // The status line stays unknown.
          }
        }
      }, [])

      useEffect(() => { void refreshGuides(draft) }, [draft, refreshGuides])

      const setField = useCallback((key, value) => {
        setDraft((current) => (current === null ? current : { ...current, [key]: value }))
      }, [])

      const save = useCallback(async () => {
        if (draft === null) return
        setStatus({ kind: 'saving', message: '' })
        const patch = {}
        for (const field of PROVIDER_FIELDS) {
          const raw = draft[field.key]
          if (field.type === 'number') {
            const text = String(raw ?? '').trim()
            if (text.length === 0) {
              setStatus({ kind: 'error', message: `${field.label} is required` })
              return
            }
            const parsed = Number(text)
            if (!Number.isFinite(parsed)) {
              setStatus({ kind: 'error', message: `${field.label} must be a number` })
              return
            }
            patch[field.key] = parsed
            continue
          }
          patch[field.key] = String(raw ?? '')
        }
        for (const option of CATEGORY_OPTIONS) {
          patch[option.setting] = String(draft[option.setting] ?? '').trim()
        }
        try {
          if (form !== undefined) {
            const ops = Object.keys(patch).map((key) => ({ op: 'set', path: [key], value: patch[key] }))
            const accepted = await form.mutate(ops, form.state ? form.state.revision : revision)
            setStatus(accepted
              ? { kind: 'saved', message: t('settingsSaved') }
              : { kind: 'error', message: t('settingsRejected') })
            return
          }
          unwrap(await hostRemote(host, 'settings').update(namespace, patch, revision))
          setStatus({ kind: 'saved', message: t('settingsSaved') })
          await load()
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [draft, form, host, load, namespace, revision, t])

      const requestGuide = useCallback(async (category) => {
        const section = draft
        if (section === null) return
        const option = CATEGORY_OPTIONS.find((entry) => entry.key === category)
        const model = String(section[option.setting] ?? '').trim()
        if (model.length === 0) return
        setGuides((current) => ({ ...current, [category]: { status: 'generating', model } }))
        try {
          const response = await fetch(
            `/designer-copilot/guide?category=${category}&model=${encodeURIComponent(model)}&generate=1`,
            { headers: { accept: 'application/json' } },
          )
          const body = await response.json()
          setGuides((current) => ({
            ...current,
            [category]: { status: body.status === 'ready' ? 'ready' : 'failed', model, reason: body.reason },
          }))
        } catch {
          setGuides((current) => ({ ...current, [category]: { status: 'failed', model } }))
        }
      }, [draft])

      if (props.view === 'summary') return h('span', { className: 'dc-note' }, t('settingsHint'))
      if (status.kind === 'loading') {
        return h('div', { className: 'dc-form' }, h('div', { className: 'dc-note' }, t('settingsLoading')))
      }
      if (status.kind === 'error' && draft === null) {
        return h('div', { className: 'dc-form' },
          h('div', { className: 'dc-error' }, status.message),
          h('button', { type: 'button', className: 'dc-btn', onClick: () => { void load() } }, t('settingsRetry')))
      }

      const cardOf = (option) => {
        const models = catalogues[option.key] ?? []
        const selected = String(draft?.[option.setting] ?? '')
        const known = models.some((entry) => entry.id === selected)
        const custom = customModels[option.key] === true
        const guide = guides[option.key]
        return h('div', { className: 'dc-form', key: option.key },
          h('div', { className: 'dc-form-head' },
            h('span', { className: 'dc-title' }, t(option.labelKey)),
            h('span', { className: 'dc-note' }, models.length > 0
              ? `${models.length} ${t('modelsAvailable')}`
              : t('modelsUnknown'))),
          h('label', { className: 'dc-field' },
            h('span', { className: 'dc-field-label' }, t('modelLabel')),
            h('select', {
              className: 'dc-input',
              value: known ? selected : (custom || selected.length > 0 ? '__custom__' : ''),
              disabled: status.kind === 'saving',
              onChange: (event) => {
                const next = event.target.value
                setCustomModels((current) => ({ ...current, [option.key]: next === '__custom__' }))
                if (next !== '__custom__') setField(option.setting, next)
              },
            },
            selected.length === 0 && h('option', { key: 'none', value: '' }, t('modelNone')),
            models.map((entry) => h('option', { key: entry.id, value: entry.id }, `${entry.name} — ${entry.id}`)),
            h('option', { key: '__custom__', value: '__custom__' }, t('dialogCustom')))),
          (custom || (selected.length > 0 && !known)) && h('input', {
            className: 'dc-input',
            type: 'text',
            value: selected,
            placeholder: 'provider/model',
            disabled: status.kind === 'saving',
            onChange: (event) => setField(option.setting, event.target.value),
          }),
          h('div', { className: 'dc-actions' },
            h('span', { className: 'dc-note' }, guide === undefined
              ? t('guideUnknown')
              : guide.status === 'ready'
                ? t('guideReady')
                : guide.status === 'generating'
                  ? t('guideGenerating')
                  : guide.status === 'failed'
                    ? `${t('guideFailed')}${guide.reason ? `: ${guide.reason}` : ''}`
                    : t('guideMissing')),
            h('button', {
              type: 'button',
              className: 'dc-btn',
              disabled: selected.length === 0 || (guide !== undefined && guide.status === 'generating') || status.kind === 'saving',
              onClick: () => { void requestGuide(option.key) },
            }, t('guideGenerate'))))
      }

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
        h('div', { className: 'dc-form' },
          h('div', { className: 'dc-form-head' },
            h('span', { className: 'dc-title' }, t('settingsTitle')),
            h('span', { className: 'dc-note' }, t('settingsHint'))),
          PROVIDER_FIELDS.map((field) => h('label', { className: 'dc-field', key: field.key },
            h('span', { className: 'dc-field-label' }, field.label),
            field.type === 'select'
              ? h('select', {
                className: 'dc-input',
                value: String(draft?.[field.key] ?? ''),
                onChange: (event) => setField(field.key, event.target.value),
              }, field.options.map((value) => h('option', { key: value, value }, value)))
              : h('input', {
                className: 'dc-input',
                type: field.type === 'number' ? 'number' : 'text',
                placeholder: field.placeholder ?? '',
                value: String(draft?.[field.key] ?? ''),
                onChange: (event) => setField(field.key, event.target.value),
              })))),
        ...CATEGORY_OPTIONS.map(cardOf),
        h('div', { className: 'dc-actions' },
          h('button', {
            type: 'button',
            className: 'dc-btn',
            'data-primary': true,
            disabled: status.kind === 'saving',
            onClick: () => { void save() },
          }, status.kind === 'saving' ? t('settingsSaving') : t('settingsSave')),
          h('button', {
            type: 'button',
            className: 'dc-btn',
            disabled: status.kind === 'saving',
            onClick: () => { void load() },
          }, t('settingsReset'))),
        status.kind === 'saved' && h('div', { className: 'dc-ok' }, status.message),
        status.kind === 'error' && h('div', { className: 'dc-error' }, status.message))
    }

    /**
     * The approved media library of one workspace: the permanent side of the
     * plugin. The same view renders inside the dialog fallback and inside the
     * native right Sidebar page.
     */
    /**
     * The design workflow: phases, directions, media plan, and handoff. The
     * chat card and the sidebar page share it, so both read the same Host state
     * and act through the same routes.
     */
    function WorkflowView(props) {
      const t = props.translate
      const session = typeof props.sessionId === 'string' ? props.sessionId : ''
      const workspace = typeof props.workspaceId === 'string' ? props.workspaceId : ''
      const compact = props.compact === true
      const onOpenPanel = props.onOpenPanel
      const [data, setData] = useState(null)
      const [busy, setBusy] = useState('')
      const [error, setError] = useState('')
      const scopeQuery = workspace.length > 0
        ? `workspace=${encodeURIComponent(workspace)}`
        : (session.length > 0 ? `session=${encodeURIComponent(session)}` : '')

      const load = useCallback(async () => {
        if (scopeQuery.length === 0) {
          setError(t('libraryNoWorkspace'))
          return
        }
        try {
          const response = await fetch(`/designer-copilot/workflow/status?${scopeQuery}`, {
            headers: { accept: 'application/json' },
          })
          const body = await response.json().catch(() => null)
          if (!response.ok) throw new Error(String(body?.error ?? `HTTP ${response.status}`))
          setData(body)
          setError('')
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        }
      }, [scopeQuery, t])

      useEffect(() => { void load() }, [load])

      const act = useCallback(async (path, body) => {
        if (busy.length > 0) return
        setBusy(path)
        setError('')
        try {
          const response = await fetch(`/designer-copilot/workflow/${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ workspace, session, ...body }),
          })
          const answer = await response.json().catch(() => null)
          if (!response.ok) throw new Error(String(answer?.error ?? `HTTP ${response.status}`))
          await load()
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        } finally {
          setBusy('')
        }
      }, [busy, load, session, workspace])

      const project = data === null ? null : data.project
      if (data === null) {
        return h('div', { className: compact ? 'dc-wf dc-wf-card' : 'dc-wf' },
          h('div', { className: 'dc-note' }, error.length > 0 ? error : t('libraryLoading')))
      }
      if (project === null || project === undefined) {
        return h('div', { className: compact ? 'dc-wf dc-wf-card' : 'dc-wf' },
          h('div', { className: 'dc-note' }, error.length > 0 ? error : t('designerEmpty')))
      }
      const phase = String(project.phase ?? '')
      const directions = Array.isArray(project.directions) ? project.directions : []
      const assets = Array.isArray(project.mediaPlan?.assets) ? project.mediaPlan.assets : []
      const approved = assets.filter((asset) => asset.status === 'approved').length
      const confirmed = typeof project.mediaPlan?.confirmedAt === 'string'
      const phases = Array.isArray(project.phases) ? project.phases : []
      const directionSrc = (direction) => `/designer-copilot/workflow/file?${scopeQuery}`
        + `&project=${encodeURIComponent(project.id)}`
        + `&path=${encodeURIComponent(direction.imagePath)}`
      return h('div', { className: compact ? 'dc-wf dc-wf-card' : 'dc-wf' },
        h('div', { key: 'head', className: 'dc-wf-head' },
          h('span', { className: 'dc-title' }, project.title),
          h('span', { className: 'dc-wf-phase' }, t(`designerPhase_${phase}`))),
        h('div', { key: 'steps', className: 'dc-wf-steps' },
          phases.map((step) => h('span', {
            key: step.id,
            className: 'dc-wf-step',
            'data-status': step.status,
          }, t(`designerPhase_${step.id}`)))),
        error.length > 0 && h('div', { key: 'error', className: 'dc-error' }, error),
        busy.length > 0 && h('div', { key: 'busy', className: 'dc-note' }, t('designerWorking')),
        phase === 'proposal' && h('div', { key: 'proposal', className: 'dc-wf-block' },
          h('div', { className: 'dc-note' }, project.proposal?.summary ?? project.brief),
          h('div', { className: 'dc-note' },
            `${t('designerExpected')}: ${project.proposal?.expectedAssets ?? '—'}`),
          h('div', { className: 'dc-wf-actions' },
            h('button', {
              type: 'button',
              className: 'dc-btn',
              'data-primary': true,
              disabled: busy.length > 0,
              onClick: () => { void act('accept', { project: project.id }) },
            }, t('designerAccept')),
            h('button', {
              type: 'button',
              className: 'dc-btn',
              disabled: busy.length > 0,
              onClick: () => { void act('abandon', { project: project.id }) },
            }, t('designerAbandon')))),
        phase === 'research' && h('div', { key: 'research', className: 'dc-wf-block' },
          h('div', { className: 'dc-note' }, project.research === null
            ? t('designerResearchPending')
            : t('designerResearchDone')),
          project.research === null
            ? h('div', { className: 'dc-wf-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy.length > 0,
                onClick: () => { void act('research', { project: project.id }) },
              }, t('designerStartResearch')))
            : (directions.length === 0 && h('div', { className: 'dc-wf-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy.length > 0,
                onClick: () => { void act('directions', { project: project.id }) },
              }, t('designerStartDirections'))))),
        phase === 'directions' && h('div', { key: 'directions', className: 'dc-wf-block' },
          directions.length === 0
            ? h('div', { className: 'dc-wf-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy.length > 0,
                onClick: () => { void act('directions', { project: project.id }) },
              }, t('designerStartDirections')))
            : h('div', { className: 'dc-lib-grid' }, directions.map((direction) => h('div', {
              key: direction.id,
              className: 'dc-lib-tile',
            },
            h('img', {
              className: 'dc-lib-thumb',
              src: directionSrc(direction),
              alt: direction.title,
              loading: 'lazy',
            }),
            h('div', { className: 'dc-lib-name' }, direction.title),
            direction.rationale.length > 0 && h('div', { className: 'dc-lib-desc' }, direction.rationale),
            h('div', { className: 'dc-lib-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy.length > 0,
                onClick: () => { void act('choose', { project: project.id, direction: direction.id }) },
              }, t('designerChoose'))))))),
        phase === 'media' && h('div', { key: 'media', className: 'dc-wf-block' },
          assets.length === 0
            ? h('div', { className: 'dc-wf-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy.length > 0,
                onClick: () => { void act('plan', { project: project.id }) },
              }, t('designerStartPlan')))
            : h('div', { className: 'dc-note' }, confirmed
              ? `${t('designerProducing')}: ${approved}/${assets.length}`
              : t('designerPlanDraft')),
          assets.length > 0 && h('div', { className: 'dc-wf-assets' }, assets.map((asset) => h('div', {
            key: asset.id,
            className: 'dc-wf-asset',
          },
          h('span', { className: 'dc-wf-kind' }, asset.kind),
          h('span', null, asset.purpose),
          h('code', null, asset.status)))),
          assets.length > 0 && !confirmed && h('div', { className: 'dc-wf-actions' },
            h('button', {
              type: 'button',
              className: 'dc-btn',
              'data-primary': true,
              disabled: busy.length > 0,
              onClick: () => { void act('confirm', { project: project.id }) },
            }, t('designerConfirm')))),
        (phase === 'handoff' || phase === 'done') && h('div', { key: 'handoff', className: 'dc-wf-block' },
          h('div', { className: 'dc-note' }, project.handoff === null
            ? t('designerReadyToHandoff')
            : t('designerDone')),
          project.handoff === null
            ? h('div', { className: 'dc-wf-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy.length > 0,
                onClick: () => { void act('handoff', { project: project.id }) },
              }, t('designerWriteHandoff')))
            : h('div', { className: 'dc-wf-assets' },
              ['briefPath', 'tokensPath', 'assetsPath'].map((key) => h('code', {
                key,
                className: 'dc-wf-asset',
              }, project.handoff[key]))),
          compact && typeof onOpenPanel === 'function' && h('div', { className: 'dc-wf-actions' },
            h('button', { type: 'button', className: 'dc-btn', onClick: onOpenPanel }, t('designerOpenPanel')))),
        phase === 'abandoned' && h('div', { key: 'abandoned', className: 'dc-note' }, t('designerAbandoned')))
    }

    /** The workflow as a native right Sidebar page. */
    function WorkflowPane(props) {
      const sessionId = typeof props.sessionId === 'string' && props.sessionId.length > 0
        ? props.sessionId
        : (typeof props.tab?.sessionId === 'string'
          ? props.tab.sessionId
          : (typeof props.scope?.sessionId === 'string' ? props.scope.sessionId : ''))
      return h('div', { className: 'dc-lib-pane' },
        h(WorkflowView, { sessionId, translate: props.translate }))
    }

    function MediaLibraryView(props) {
      const { workspaceId, sessionId, onRequestClose, translate: t } = props
      const workspace = typeof workspaceId === 'string' ? workspaceId : ''
      const session = typeof sessionId === 'string' ? sessionId : ''
      const [items, setItems] = useState(null)
      const [folders, setFolders] = useState([])
      const [tab, setTab] = useState('all')
      const [folder, setFolder] = useState('')
      const [folderDialog, setFolderDialog] = useState(null)
      const [folderDeleting, setFolderDeleting] = useState(null)
      const [moving, setMoving] = useState(null)
      const [moveTarget, setMoveTarget] = useState('')
      const [newFolderName, setNewFolderName] = useState('')
      const [editing, setEditing] = useState(null)
      const [deleting, setDeleting] = useState(null)
      const [notice, setNotice] = useState('')
      const [status, setStatus] = useState({ kind: 'loading', message: '' })
      // A chat header entry knows only its Session; a workspace menu entry
      // knows only the workspace. The Host resolves either to one library.
      const scopeQuery = workspace.length > 0
        ? `workspace=${encodeURIComponent(workspace)}`
        : (session.length > 0 ? `session=${encodeURIComponent(session)}` : '')

      const load = useCallback(async () => {
        if (scopeQuery.length === 0) {
          setItems([])
          setFolders([])
          setStatus({ kind: 'error', message: t('libraryNoWorkspace') })
          return
        }
        setStatus({ kind: 'loading', message: '' })
        let lastError = ''
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            const response = await fetch(`/designer-copilot/library?${scopeQuery}`, {
              headers: { accept: 'application/json' },
            })
            const body = await response.json().catch(() => null)
            if (!response.ok) throw new Error(String(body?.error ?? `HTTP ${response.status}`))
            setItems(Array.isArray(body?.items) ? body.items : [])
            setFolders(Array.isArray(body?.folders) ? body.folders : [])
            setStatus({ kind: 'ready', message: '' })
            return
          } catch (error) {
            lastError = String(error && error.message ? error.message : error)
            // A restored tab can mount before the Session's agent is live:
            // retry briefly before declaring the library broken.
            if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 700))
          }
        }
        setItems([])
        setFolders([])
        setStatus({ kind: 'error', message: lastError })
      }, [scopeQuery, t])

      useEffect(() => { void load() }, [load])

      const [pending, setPending] = useState([])
      const [confirmDiscardAll, setConfirmDiscardAll] = useState(false)
      const loadPending = useCallback(async () => {
        if (session.length === 0) {
          setPending([])
          return
        }
        try {
          const response = await fetch(`/designer-copilot/pending?session=${encodeURIComponent(session)}`, {
            headers: { accept: 'application/json' },
          })
          if (!response.ok) return
          const body = await response.json()
          setPending(Array.isArray(body?.items) ? body.items : [])
        } catch {
          // The pending list is best effort; the library still renders.
        }
      }, [session])

      useEffect(() => { void loadPending() }, [loadPending])

      const pendingAction = useCallback(async (callId, kind) => {
        setStatus({ kind: 'saving', message: '' })
        try {
          await mediaAction(session, callId, kind)
          setStatus({ kind: 'ready', message: '' })
          await load()
          await loadPending()
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [load, loadPending, session])

      const pendingAll = useCallback(async (kind) => {
        setStatus({ kind: 'saving', message: '' })
        try {
          await mediaAction(session, null, kind)
          setStatus({ kind: 'ready', message: '' })
          await load()
          await loadPending()
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
          await loadPending()
        }
      }, [load, loadPending, session])

      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return
          // A regeneration is already spending a provider call: keep the window.
          if (status.kind === 'regenerating') return
          if (folderDialog !== null) {
            event.stopPropagation()
            if (status.kind !== 'saving') setFolderDialog(null)
            return
          }
          if (folderDeleting !== null) {
            event.stopPropagation()
            if (status.kind !== 'saving') setFolderDeleting(null)
            return
          }
          if (moving !== null) {
            event.stopPropagation()
            if (status.kind !== 'saving') setMoving(null)
            return
          }
          if (editing !== null) {
            event.stopPropagation()
            setEditing(null)
            return
          }
          if (deleting !== null) {
            event.stopPropagation()
            setDeleting(null)
            return
          }
          if (typeof onRequestClose === 'function') {
            event.stopPropagation()
            onRequestClose()
          }
        }
        document.addEventListener('keydown', onKeyDown)
        return () => { document.removeEventListener('keydown', onKeyDown) }
      }, [deleting, editing, folderDeleting, folderDialog, moving, onRequestClose, status.kind])

      const filteredItems = useMemo(() => {
        const list = items ?? []
        if (tab === 'all') return list
        return list.filter((item) => item.category === tab && String(item.folder ?? '') === folder)
      }, [items, tab, folder])

      const counts = useMemo(() => {
        const result = { all: (items ?? []).length }
        for (const item of items ?? []) {
          const key = typeof item.category === 'string' && item.category.length > 0 ? item.category : 'Images'
          result[key] = (result[key] ?? 0) + 1
        }
        return result
      }, [items])

      // The All tab is rendered per category below; a type tab uses filteredItems.

      const foldersByCategory = useMemo(() => {
        const result = { Images: [], Audio: [], Video: [] }
        for (const entry of folders) {
          if (entry === null || entry === undefined) continue
          if (!Array.isArray(result[entry.category]) || typeof entry.path !== 'string') continue
          result[entry.category].push(entry.path)
        }
        for (const list of Object.values(result)) list.sort((left, right) => left.localeCompare(right))
        return result
      }, [folders])

      const allSections = useMemo(() => {
        if (tab !== 'all') return []
        return ['Images', 'Audio', 'Video'].map((category) => ({
          category,
          folders: foldersByCategory[category] ?? [],
          items: (items ?? []).filter((item) => (typeof item.category === 'string' && item.category.length > 0 ? item.category : 'Images') === category),
        })).filter((section) => section.folders.length > 0 || section.items.length > 0)
      }, [foldersByCategory, items, tab])

      const allFolders = tab === 'all' ? [] : (foldersByCategory[tab] ?? [])

      const childFolders = useMemo(() => {
        if (tab === 'all') return []
        const prefix = folder.length === 0 ? '' : `${folder}/`
        const children = new Map()
        for (const entryPath of allFolders) {
          if (!entryPath.startsWith(prefix)) continue
          const rest = entryPath.slice(prefix.length)
          if (rest.length === 0) continue
          const segment = rest.split('/')[0]
          if (segment.length === 0 || children.has(segment)) continue
          children.set(segment, prefix + segment)
        }
        return [...children.entries()]
          .sort((left, right) => left[0].localeCompare(right[0]))
          .map(([name, path]) => ({ name, path }))
      }, [allFolders, folder, tab])

      const crumbs = useMemo(() => {
        const list = [{ label: tab.length > 0 ? tab : t('libraryAll'), path: '' }]
        if (tab === 'all') return list
        let accumulated = ''
        for (const part of folder.split('/')) {
          if (part.length === 0) continue
          accumulated = accumulated.length === 0 ? part : `${accumulated}/${part}`
          list.push({ label: part, path: accumulated })
        }
        return list
      }, [folder, tab, t])

      const clearError = useCallback(() => {
        setStatus((current) => (current.kind === 'error' ? { kind: 'ready', message: '' } : current))
      }, [])

      const navigate = useCallback((nextFolder) => {
        setFolder(nextFolder)
        clearError()
      }, [clearError])

      /** Jump from a folder card to that folder inside its media type tab. */
      const openFolder = useCallback((category, folderPath) => {
        setTab(category)
        setFolder(folderPath)
        clearError()
      }, [clearError])

      const selectTab = useCallback((nextTab) => {
        setTab(nextTab)
        setFolder('')
        clearError()
      }, [clearError])

      /** Shared POST for folder and move actions, then refresh the library. */
      const libraryAction = useCallback(async (url, payload, onDone) => {
        setStatus({ kind: 'saving', message: '' })
        try {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ workspace, session, ...payload }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || body?.ok === false) throw new Error(String(body?.error ?? `HTTP ${response.status}`))
          if (typeof onDone === 'function') onDone(body)
          setStatus({ kind: 'ready', message: '' })
          await load()
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [load, session, workspace])

      const openMove = useCallback((item) => {
        setMoveTarget(String(item.folder ?? ''))
        setNewFolderName('')
        setMoving(item)
        clearError()
      }, [clearError])

      /** Create a folder inside the selected destination and select it for the move. */
      const createFolderInMove = useCallback(async () => {
        if (moving === null || newFolderName.trim().length === 0) return
        const name = newFolderName.trim()
        await libraryAction('/designer-copilot/library/folder/create', {
          category: moving.category,
          parent: moveTarget,
          name,
        }, (body) => {
          const created = body?.folder?.path
          if (typeof created === 'string') setMoveTarget(created)
          setNewFolderName('')
        })
      }, [libraryAction, moving, moveTarget, newFolderName])

      const submitFolderDialog = useCallback(async () => {
        if (folderDialog === null || folderDialog.name.trim().length === 0) return
        const name = folderDialog.name.trim()
        if (folderDialog.mode === 'create') {
          await libraryAction('/designer-copilot/library/folder/create', { category: tab, parent: folder, name }, () => {
            setFolderDialog(null)
          })
        } else {
          await libraryAction('/designer-copilot/library/folder/rename', { category: tab, path: folder, name }, (body) => {
            setFolderDialog(null)
            const next = body?.folder?.path
            if (typeof next === 'string') setFolder(next)
          })
        }
      }, [folder, folderDialog, libraryAction, tab])

      const confirmDeleteFolder = useCallback(async () => {
        if (folderDeleting === null) return
        const target = folderDeleting.path
        await libraryAction('/designer-copilot/library/folder/delete', { category: tab, path: target }, () => {
          setFolderDeleting(null)
          setFolder(target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : '')
        })
      }, [folderDeleting, libraryAction, tab])

      const confirmMove = useCallback(async () => {
        if (moving === null) return
        await libraryAction('/designer-copilot/library/move', {
          category: moving.category,
          path: moving.path,
          folder: moveTarget,
        }, () => {
          setMoving(null)
        })
      }, [libraryAction, moveTarget, moving])

      const saveEdit = useCallback(async () => {
        if (editing === null) return
        setStatus({ kind: 'saving', message: '' })
        try {
          const response = await fetch('/designer-copilot/library/update', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              workspace,
              session,
              path: editing.path,
              name: editing.name,
              description: editing.description,
              prompt: editing.prompt,
            }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok) throw new Error(String(body?.error ?? `HTTP ${response.status}`))
          setItems((current) => (current ?? []).map((item) => (item.path === editing.path
            ? {
              ...item,
              name: String(body?.name ?? editing.name),
              description: String(body?.description ?? editing.description),
              prompt: String(body?.prompt ?? editing.prompt ?? ''),
            }
            : item)))
          setEditing(null)
          setStatus({ kind: 'ready', message: '' })
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [editing, session, workspace])

      /**
       * Regenerate the item from the edited prompt. The Host reuses the stored
       * model and plan settings, replaces the bytes in place, and answers with
       * the new revision used to bust the thumbnail cache.
       */
      const regenerate = useCallback(async () => {
        if (editing === null) return
        const prompt = String(editing.prompt ?? '').trim()
        if (prompt.length === 0) {
          setStatus({ kind: 'error', message: t('libraryPromptRequired') })
          return
        }
        setStatus({ kind: 'regenerating', message: t('libraryRegenerating') })
        try {
          // Persist the edited properties first, so a failed generation still
          // leaves the library with the text the user wrote.
          await fetch('/designer-copilot/library/update', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              workspace,
              session,
              path: editing.path,
              name: editing.name,
              description: editing.description,
              prompt,
            }),
          })
          const response = await fetch('/designer-copilot/library/regenerate', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ workspace, session, path: editing.path, prompt }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok) throw new Error(String(body?.error ?? `HTTP ${response.status}`))
          setItems((current) => (current ?? []).map((item) => (item.path === editing.path
            ? {
              ...item,
              name: editing.name,
              description: editing.description,
              prompt,
              bytes: Number.isFinite(body?.bytes) ? body.bytes : item.bytes,
              width: Number.isFinite(body?.width) ? body.width : item.width,
              height: Number.isFinite(body?.height) ? body.height : item.height,
              rev: String(body?.rev ?? Date.now()),
            }
            : item)))
          setEditing(null)
          setStatus({ kind: 'ready', message: '' })
          setNotice(t('libraryRegenerated'))
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [editing, session, workspace, t])

      const confirmDelete = useCallback(async () => {
        if (deleting === null) return
        setStatus({ kind: 'saving', message: '' })
        try {
          const response = await fetch('/designer-copilot/library/delete', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ workspace, session, path: deleting }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok) throw new Error(String(body?.error ?? `HTTP ${response.status}`))
          setItems((current) => (current ?? []).filter((item) => item.path !== deleting))
          setDeleting(null)
          setStatus({ kind: 'ready', message: '' })
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }, [deleting, session, workspace])

      const copyPath = useCallback(async (value) => {
        try {
          await navigator.clipboard.writeText(value)
          setNotice(t('libraryCopied'))
        } catch {
          setNotice(value)
        }
      }, [t])

      const mediaSrc = (item) => `/designer-copilot/library/file?${scopeQuery}`
        + `&path=${encodeURIComponent(item.path)}`
        + (item.rev ? `&v=${encodeURIComponent(item.rev)}` : '')

      const openLibraryItem = async (item) => {
        const scope = workspace.length > 0 ? { workspace } : { session }
        if (scope.workspace === undefined && scope.session === undefined) return
        try {
          const response = await fetch('/designer-copilot/library/open', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({ ...scope, path: item.path }),
          })
          const body = await response.json().catch(() => null)
          if (!response.ok || body?.ok !== true) {
            throw new Error(String(body?.error ?? `HTTP ${response.status}`))
          }
        } catch (error) {
          setStatus({ kind: 'error', message: String(error && error.message ? error.message : error) })
        }
      }

      const tileOf = (item) => {
        if (deleting === item.path) {
          return h('div', { key: item.path, className: 'dc-lib-tile' },
            h('div', { className: 'dc-lib-name' }, item.name),
            h('div', { className: 'dc-note' }, t('libraryDeleteConfirm')),
            h('div', { className: 'dc-lib-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: status.kind === 'saving',
                onClick: () => { void confirmDelete() },
              }, t('libraryDelete')),
              h('button', { type: 'button', className: 'dc-btn', onClick: () => setDeleting(null) }, t('libraryCancel'))))
        }
        const isImage = String(item.mediaType ?? '').startsWith('image/')
        const isVideo = String(item.mediaType ?? '').startsWith('video/')
        const thumb = h('button', {
          type: 'button',
          className: 'dc-lib-thumb dc-lib-open',
          title: t('libraryOpen'),
          'aria-label': `${t('libraryOpen')}: ${item.name}`,
          onClick: () => { void openLibraryItem(item) },
        }, isImage
          ? h('img', { className: 'dc-lib-thumb-img', src: mediaSrc(item), alt: item.name, loading: 'lazy' })
          : h('span', { className: 'dc-lib-play', 'aria-hidden': true }, isVideo ? '🎬' : '🎵'))
        return h('div', { key: item.path, className: 'dc-lib-tile' },
          thumb,
          h('div', { className: 'dc-lib-name', title: item.name }, item.name),
          item.description.length > 0 && h('div', { className: 'dc-lib-desc' }, item.description),
          tab === 'all' && String(item.folder ?? '').length > 0
            && h('div', { className: 'dc-folder-path', title: item.folder }, item.folder),
          h('div', { className: 'dc-lib-actions' },
            h('button', {
              type: 'button',
              className: 'dc-icon-btn',
              title: t('libraryEdit'),
              'aria-label': t('libraryEdit'),
              onClick: () => setEditing({ path: item.path, name: item.name, description: item.description, prompt: item.prompt ?? '' }),
            }, h(EditGlyph)),
            h('button', {
              type: 'button',
              className: 'dc-icon-btn',
              title: t('libraryFolderMove'),
              'aria-label': `${t('libraryFolderMove')}: ${item.name}`,
              onClick: () => openMove(item),
            }, h(FolderGlyph)),
            h('button', {
              type: 'button',
              className: 'dc-icon-btn dc-icon-danger',
              title: t('libraryDelete'),
              'aria-label': t('libraryDelete'),
              onClick: () => setDeleting(item.path),
            }, h(DeleteGlyph)),
            h('button', {
              type: 'button',
              className: 'dc-icon-btn',
              title: t('libraryCopy'),
              'aria-label': t('libraryCopy'),
              onClick: () => { void copyPath(item.path) },
            }, h(CopyGlyph))))
      }

      /** One folder shown as a clickable tile in the grid, next to the media. */
      const folderTileOf = (category, folderPath, label) => {
        const leaf = folderPath.split('/').pop() ?? folderPath
        const text = label ?? leaf
        return h('button', {
          key: `folder:${category}:${folderPath}`,
          type: 'button',
          className: 'dc-lib-tile dc-folder-tile',
          title: `${t('libraryOpenFolder')}: ${folderPath}`,
          'aria-label': `${t('libraryOpenFolder')}: ${folderPath}`,
          onClick: () => openFolder(category, folderPath),
        },
          h('span', { key: 'icon', className: 'dc-folder-icon' }, h(FolderGlyph, { size: 34 })),
          h('span', { key: 'name', className: 'dc-folder-name', title: folderPath }, text))
      }

      const busy = status.kind === 'saving' || status.kind === 'regenerating'

      const pendingTile = (item) => {
        const file = Array.isArray(item.files) && item.files.length > 0 ? item.files[0] : null
        if (file === null) return null
        const src = mediaUrl(item.callId, file.index)
        const kind = String(file.mediaType ?? '')
        return h('div', { key: item.callId, className: 'dc-pending-item' },
          h('div', { className: 'dc-pending-media' },
            kind.startsWith('image/') ? h('img', { className: 'dc-pending-thumb', src, alt: file.name })
              : kind.startsWith('audio/') ? h('audio', { className: 'dc-pending-audio', controls: true, src })
                : h('video', { className: 'dc-pending-video', controls: true, src })),
          h('div', { className: 'dc-pending-meta' },
            h('span', { className: 'dc-pending-title2' },
              `${String(item.tool ?? '').replace('_generate', '')} · ${String(item.model ?? '')}`),
            h('div', { className: 'dc-pending-actions' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy,
                onClick: () => { void pendingAction(item.callId, 'approve') },
              }, t('approve')),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy,
                onClick: () => { void pendingAction(item.callId, 'discard') },
              }, t('discard')))))
      }
      const pendingTiles = pending.map(pendingTile).filter(Boolean)

      return h('div', { className: 'dc-lib-page' },
        pendingTiles.length > 0 && h('div', { key: 'pending', className: 'dc-pending' },
          h('div', { className: 'dc-pending-head' },
            h('span', { className: 'dc-pending-title' }, t('libraryPending')),
            h('div', { className: 'dc-pending-head-actions' },
              h('span', { className: 'dc-note' }, String(pendingTiles.length)),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy,
                onClick: () => { void pendingAll('approve') },
              }, t('libraryApproveAll')),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy,
                onClick: () => setConfirmDiscardAll(true),
              }, t('libraryDiscardAll')))),
          confirmDiscardAll && h('div', { className: 'dc-pending-confirm' },
            h('span', null, t('libraryDiscardAllConfirm')),
            h('button', {
              type: 'button',
              className: 'dc-btn',
              'data-primary': true,
              disabled: busy,
              onClick: () => { setConfirmDiscardAll(false); void pendingAll('discard') },
            }, t('libraryDelete')),
            h('button', {
              type: 'button',
              className: 'dc-btn',
              disabled: busy,
              onClick: () => setConfirmDiscardAll(false),
            }, t('libraryCancel'))),
          h('div', { className: 'dc-pending-list' }, pendingTiles)),
        h('div', { key: 'tabs', className: 'dc-tabs', role: 'tablist' },
          [['all', t('libraryAll')], ['Images', 'Images'], ['Audio', 'Audio'], ['Video', 'Video']]
            .map(([key, label]) => h('button', {
              key,
              type: 'button',
              role: 'tab',
              'aria-selected': tab === key,
              className: 'dc-tab',
              'data-active': tab === key,
              onClick: () => selectTab(key),
            }, `${label} (${counts[key] ?? 0})`))),
        tab !== 'all' && h('div', { key: 'folders', className: 'dc-lib-browser' },
          h('div', { key: 'head', className: 'dc-folder-head' },
            h('div', { key: 'crumbs', className: 'dc-crumbs', role: 'navigation', 'aria-label': t('libraryFolderBreadcrumb') },
              crumbs.flatMap((crumb, index) => [
                index > 0 && h('span', { key: `sep-${index}`, className: 'dc-crumb-sep', 'aria-hidden': true }, '/'),
                h('button', {
                  key: `crumb-${crumb.path}`,
                  type: 'button',
                  className: 'dc-crumb',
                  'data-active': index === crumbs.length - 1,
                  'aria-current': index === crumbs.length - 1 ? 'page' : undefined,
                  onClick: () => navigate(crumb.path),
                }, crumb.label),
              ])),
            h('div', { key: 'toolbar', className: 'dc-folder-toolbar' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy,
                onClick: () => { clearError(); setFolderDialog({ mode: 'create', name: '' }) },
              }, t('libraryFolderNew')),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy || folder.length === 0,
                onClick: () => { clearError(); setFolderDialog({ mode: 'rename', name: folder.split('/').pop() ?? '' }) },
              }, t('libraryFolderRename')),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy || folder.length === 0,
                onClick: () => { clearError(); setFolderDeleting({ path: folder, name: folder.split('/').pop() ?? '' }) },
              }, t('libraryFolderDelete')))),
          childFolders.length > 0 && h('div', { key: 'children', className: 'dc-folder-children' },
            childFolders.map((child) => h('button', {
              key: child.path,
              type: 'button',
              className: 'dc-folder-btn',
              title: child.name,
              onClick: () => navigate(child.path),
            }, h(FolderGlyph), h('span', null, child.name))))),
        h('div', { key: 'card', className: 'dc-lib-card' },
          status.kind === 'loading' && h('div', { key: 'loading', className: 'dc-note' }, t('libraryLoading')),
          status.kind === 'error' && h('div', { key: 'error', className: 'dc-error' }, status.message),
          items !== null && status.kind !== 'loading' && (items.length === 0
            ? h('div', { key: 'empty', className: 'dc-note' }, t('libraryEmpty'))
            : (tab !== 'all' && filteredItems.length === 0 && childFolders.length === 0
              && h('div', { key: 'empty-folder', className: 'dc-note' }, t('libraryFolderEmpty')))),
          tab === 'all'
            ? allSections.map((section) => h('div', { key: section.category, className: 'dc-lib-section' },
                h('div', { className: 'dc-lib-section-title' }, `${section.category} (${section.items.length})`),
                h('div', { className: 'dc-lib-grid' },
                  section.folders.map((entry) => folderTileOf(section.category, entry, entry)),
                  section.items.map(tileOf))))
            : (items !== null && h('div', { key: `section-${tab}`, className: 'dc-lib-section' },
                h('div', { className: 'dc-lib-section-title' }, `${tab} (${filteredItems.length})`),
                h('div', { className: 'dc-lib-grid' },
                  childFolders.map((child) => folderTileOf(tab, child.path, child.name)),
                  filteredItems.map(tileOf))))),
        notice.length > 0 && h('div', { key: 'notice', className: 'dc-ok' }, notice),
        status.kind === 'saving' && h('div', { key: 'saving', className: 'dc-note' }, t('settingsSaving')),
        status.kind === 'regenerating' && h('div', { key: 'regenerating', className: 'dc-note' },
          `${t('libraryRegenerating')} ${t('libraryRegeneratingNote')}`),
        // Folder and move dialogs: same window layer as the properties dialog.
        folderDialog !== null && h('div', { key: 'folder-dialog-layer' },
          h('div', { key: 'scrim-folder-dialog', className: 'dc-scrim dc-scrim-edit', onClick: () => { if (!busy) setFolderDialog(null) } }),
          h('div', {
            key: 'folder-dialog',
            className: 'dc-dialog dc-dialog-edit',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t(folderDialog.mode === 'create' ? 'libraryFolderNew' : 'libraryFolderRename'),
            tabIndex: -1,
          },
            h('div', { key: 'head', className: 'dc-dialog-head' },
              h('div', { key: 'titles', className: 'dc-dialog-titles' },
                h('div', { key: 'title', className: 'dc-dialog-title' }, t(folderDialog.mode === 'create' ? 'libraryFolderNew' : 'libraryFolderRename')),
                h('div', { key: 'sub', className: 'dc-dialog-sub' }, `${tab}/${folder.length > 0 ? `${folder}/` : ''}`))),
            h('div', { key: 'body', className: 'dc-dialog-body' },
              h('label', { key: 'name', className: 'dc-field' },
                h('span', { key: 'label', className: 'dc-field-label' }, t('libraryFolderName')),
                h('input', {
                  className: 'dc-input',
                  value: folderDialog.name,
                  autoFocus: true,
                  disabled: busy,
                  onChange: (event) => setFolderDialog({ ...folderDialog, name: event.target.value }),
                  onKeyDown: (event) => {
                    if (event.key !== 'Enter') return
                    event.preventDefault()
                    if (!busy && folderDialog.name.trim().length > 0) void submitFolderDialog()
                  },
                })),
              status.kind === 'error' && h('div', { key: 'dialog-error', className: 'dc-error' }, status.message)),
            h('div', { key: 'foot', className: 'dc-dialog-foot' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy,
                onClick: () => setFolderDialog(null),
              }, t('libraryCancel')),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy || folderDialog.name.trim().length === 0,
                onClick: () => { void submitFolderDialog() },
              }, t('librarySave'))))),
        folderDeleting !== null && h('div', { key: 'folder-delete-layer' },
          h('div', { key: 'scrim-folder-delete', className: 'dc-scrim dc-scrim-edit', onClick: () => { if (!busy) setFolderDeleting(null) } }),
          h('div', {
            key: 'folder-delete-dialog',
            className: 'dc-dialog dc-dialog-edit',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('libraryFolderDelete'),
            tabIndex: -1,
          },
            h('div', { key: 'head', className: 'dc-dialog-head' },
              h('div', { key: 'titles', className: 'dc-dialog-titles' },
                h('div', { key: 'title', className: 'dc-dialog-title' }, t('libraryFolderDelete')),
                h('div', { key: 'sub', className: 'dc-dialog-sub' }, folderDeleting.name))),
            h('div', { key: 'body', className: 'dc-dialog-body' },
              h('div', { key: 'confirm', className: 'dc-note' }, t('libraryFolderDeleteConfirm')),
              status.kind === 'error' && h('div', { key: 'dialog-error', className: 'dc-error' }, status.message)),
            h('div', { key: 'foot', className: 'dc-dialog-foot' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy,
                onClick: () => setFolderDeleting(null),
              }, t('libraryCancel')),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy,
                onClick: () => { void confirmDeleteFolder() },
              }, t('libraryDelete'))))),
        moving !== null && h('div', { key: 'move-layer' },
          h('div', { key: 'scrim-move', className: 'dc-scrim dc-scrim-edit', onClick: () => { if (!busy) setMoving(null) } }),
          h('div', {
            key: 'move-dialog',
            className: 'dc-dialog dc-dialog-edit',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('libraryMoveTitle'),
            tabIndex: -1,
          },
            h('div', { key: 'head', className: 'dc-dialog-head' },
              h('div', { key: 'titles', className: 'dc-dialog-titles' },
                h('div', { key: 'title', className: 'dc-dialog-title' }, t('libraryMoveTitle')),
                h('div', { key: 'sub', className: 'dc-dialog-sub' }, moving.name))),
            h('div', { key: 'body', className: 'dc-dialog-body' },
              h('label', { key: 'destination', className: 'dc-field' },
                h('span', { key: 'label', className: 'dc-field-label' }, t('libraryMoveDestination')),
                h('select', {
                  className: 'dc-input',
                  value: moveTarget,
                  disabled: busy,
                  onChange: (event) => setMoveTarget(event.target.value),
                },
                  h('option', { key: 'root', value: '' }, `${moving.category} (${t('libraryFolderRoot')})`),
                  (foldersByCategory[moving.category] ?? []).map((entry) => h('option', { key: entry, value: entry }, entry)))),
              h('div', { key: 'new-folder', className: 'dc-field' },
                h('span', { key: 'label', className: 'dc-field-label' }, t('libraryMoveNewFolder')),
                h('div', { key: 'row', className: 'dc-move-new-row' },
                  h('input', {
                    className: 'dc-input',
                    value: newFolderName,
                    placeholder: t('libraryMoveNewFolderPlaceholder'),
                    disabled: busy,
                    onChange: (event) => setNewFolderName(event.target.value),
                    onKeyDown: (event) => {
                      if (event.key !== 'Enter') return
                      event.preventDefault()
                      if (!busy && newFolderName.trim().length > 0) void createFolderInMove()
                    },
                  }),
                  h('button', {
                    type: 'button',
                    className: 'dc-btn',
                    disabled: busy || newFolderName.trim().length === 0,
                    onClick: () => { void createFolderInMove() },
                  }, t('libraryMoveCreate'))),
                h('div', { key: 'hint', className: 'dc-note' },
                  `${t('libraryMoveNewInside')}: ${moveTarget.length > 0 ? moveTarget : `${moving.category} (${t('libraryFolderRoot')})`}`)),
              status.kind === 'error' && h('div', { key: 'dialog-error', className: 'dc-error' }, status.message)),
            h('div', { key: 'foot', className: 'dc-dialog-foot' },
              h('button', {
                type: 'button',
                className: 'dc-btn',
                disabled: busy,
                onClick: () => setMoving(null),
              }, t('libraryCancel')),
              h('button', {
                type: 'button',
                className: 'dc-btn',
                'data-primary': true,
                disabled: busy || moveTarget === String(moving.folder ?? ''),
                onClick: () => { void confirmMove() },
              }, t('libraryMoveConfirm'))))),
        // Properties live in their own window, above the library.
        editing !== null && h('div', { key: 'edit-layer' },
          h('div', { key: 'scrim-edit', className: 'dc-scrim dc-scrim-edit', onClick: () => { if (!busy) setEditing(null) } }),
          h('div', {
            key: 'edit-dialog',
            className: 'dc-dialog dc-dialog-edit',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('libraryProperties'),
            tabIndex: -1,
          },
          h('div', { key: 'head', className: 'dc-dialog-head' },
            h('div', { key: 'titles', className: 'dc-dialog-titles' },
              h('div', { key: 'title', className: 'dc-dialog-title' }, t('libraryProperties')))),
          h('div', { key: 'body', className: 'dc-dialog-body' },
            h('label', { className: 'dc-field' },
              h('span', { className: 'dc-field-label' }, t('libraryName')),
              h('input', {
                className: 'dc-input',
                value: editing.name,
                autoFocus: true,
                disabled: busy,
                onChange: (event) => setEditing({ ...editing, name: event.target.value }),
              })),
            h('label', { className: 'dc-field' },
              h('span', { className: 'dc-field-label' }, t('libraryDescription')),
              h('div', { className: 'dc-lib-editor' },
                h('textarea', {
                  value: editing.description,
                  disabled: busy,
                  onChange: (event) => setEditing({ ...editing, description: event.target.value }),
                }))),
            h('div', { key: 'prompt', className: 'dc-field' },
              h('span', { className: 'dc-field-label' }, t('libraryPrompt')),
              h('div', { className: 'dc-lib-editor' },
                h('textarea', {
                  className: 'dc-lib-prompt',
                  value: String(editing.prompt ?? ''),
                  placeholder: t('libraryPromptPlaceholder'),
                  disabled: busy,
                  onChange: (event) => setEditing({ ...editing, prompt: event.target.value }),
                }))),
            h('div', { key: 'path', className: 'dc-field' },
              h('span', { className: 'dc-field-label' }, t('libraryPath')),
              h('code', { className: 'dc-code' }, editing.path))),
          h('div', { key: 'foot', className: 'dc-dialog-foot' },
            h('button', {
              type: 'button',
              className: 'dc-btn',
              disabled: busy,
              onClick: () => setEditing(null),
            }, t('libraryCancel')),
            h('button', {
              type: 'button',
              className: 'dc-btn',
              disabled: busy || String(editing.prompt ?? '').trim().length === 0,
              onClick: () => { void regenerate() },
            }, status.kind === 'regenerating' ? t('libraryRegenerating') : t('libraryRegenerate')),
            h('button', {
              type: 'button',
              className: 'dc-btn',
              'data-primary': true,
              disabled: busy || editing.name.trim().length === 0,
              onClick: () => { void saveEdit() },
            }, t('librarySave'))))))
    }

    /** The library as a frame-wide dialog: the fallback when the right Sidebar is unavailable. */
    function LibraryPanel(props) {
      const { onClose, translate: t } = props
      const dialog = useRef(null)

      useEffect(() => {
        const node = dialog.current
        if (node !== null) node.focus()
      }, [])

      return h('div', null,
        h('div', { key: 'scrim', className: 'dc-scrim', onClick: onClose }),
        h('div', {
          key: 'dialog',
          className: 'dc-dialog dc-dialog-wide',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('libraryTitle'),
          tabIndex: -1,
          ref: dialog,
        },
        h('div', { key: 'head', className: 'dc-dialog-head' },
          h('div', { key: 'titles', className: 'dc-dialog-titles' },
            h('div', { key: 'title', className: 'dc-dialog-title' }, t('libraryTitle')),
            h('div', { key: 'sub', className: 'dc-dialog-sub' }, t('librarySubtitle'))),
          h('button', { type: 'button', className: 'dc-btn', onClick: onClose }, t('libraryCancel'))),
        h('div', { key: 'body', className: 'dc-dialog-body' },
          h(MediaLibraryView, { ...props, onRequestClose: onClose }))))
    }

    /** The library as a native right Sidebar page. */
    function MediaPane(props) {
      const sessionId = typeof props.sessionId === 'string' && props.sessionId.length > 0
        ? props.sessionId
        : (typeof props.tab?.sessionId === 'string'
          ? props.tab.sessionId
          : (typeof props.scope?.sessionId === 'string' ? props.scope.sessionId : ''))
      return h('div', { className: 'dc-lib-pane' },
        h(MediaLibraryView, { sessionId, translate: props.translate, hostContext: props.hostContext }))
    }

    /** Byte URL for one temporary media file, served by the Host. */
    function mediaUrl(callId, index) {
      return `/designer-copilot/media?call=${encodeURIComponent(callId)}&i=${index}`
    }

    /**
     * One settled call's media, as the Host reports it from the temporary
     * store. `expired` also carries the gallery paths when the call was saved
     * before its temporary copy was deleted.
     */
    function useResultMedia(sessionId, callId, enabled) {
      const [state, setState] = useState({ kind: 'idle', files: [], approved: [], error: '' })
      useEffect(() => {
        if (!enabled) return undefined
        let live = true
        setState({ kind: 'loading', files: [], approved: [], error: '' })
        void (async () => {
          try {
            const response = await fetch(
              `/designer-copilot/result?session=${encodeURIComponent(sessionId)}&callId=${encodeURIComponent(callId)}`,
              { headers: { accept: 'application/json' } },
            )
            const body = await response.json().catch(() => null)
            if (!live) return
            if (response.status === 410 || body?.expired === true) {
              setState({
                kind: 'expired',
                files: [],
                approved: Array.isArray(body?.approved) ? body.approved : [],
                error: '',
              })
              return
            }
            if (Array.isArray(body?.files)) {
              setState({ kind: 'ready', files: body.files, approved: [], error: '' })
            } else {
              setState({ kind: 'error', files: [], approved: [], error: String(body?.error ?? 'no media') })
            }
          } catch (error) {
            if (live) {
              setState({
                kind: 'error',
                files: [],
                approved: [],
                error: String(error && error.message ? error.message : error),
              })
            }
          }
        })()
        return () => { live = false }
      }, [callId, enabled, sessionId])
      return state
    }

    /** One image from the Host byte route. */
    function Preview({ file, callId, alt, translate }) {
      const [broken, setBroken] = useState(false)
      const box = useMemo(() => {
        const width = Number(file.width) || 0
        const height = Number(file.height) || 0
        if (width <= 0 || height <= 0) return null
        const scale = Math.min(1, 420 / width, 420 / height)
        return { width: Math.round(width * scale), height: Math.round(height * scale) }
      }, [file.width, file.height])
      if (broken) return h('div', { className: 'dc-error' }, translate('loadFailed'))
      return h('img', {
        className: 'dc-img',
        src: mediaUrl(callId, file.index),
        alt,
        ...(box === null ? {} : { width: box.width, height: box.height }),
        onError: () => setBroken(true),
      })
    }

    /** The "temporary media is gone" surface shared by every card. */
    function ExpiredNote({ media, callId, sessionId, translate: t }) {
      const fileUrl = (relative) => `/designer-copilot/library/file?session=${encodeURIComponent(sessionId ?? '')}&path=${encodeURIComponent(relative)}`
      const mediaOf = (relative) => {
        const lower = relative.toLowerCase()
        const src = fileUrl(relative)
        if (/\.(png|jpe?g|webp|gif|avif)$/.test(lower)) {
          return h('img', { key: relative, className: 'dc-card-media', src, alt: relative })
        }
        if (/\.(mp4|webm|mov)$/.test(lower)) {
          return h('video', { key: relative, className: 'dc-card-media', controls: true, src })
        }
        if (/\.(mp3|wav|ogg|opus|m4a)$/.test(lower)) {
          return h('audio', { key: relative, className: 'dc-card-media', controls: true, src })
        }
        return null
      }
      return h('div', { className: 'dc-card', 'data-dc-phase': 'expired', 'data-dc-call': callId },
        h('div', { className: 'dc-head' },
          h('span', { className: 'dc-title' }, media.approved.length > 0 ? t('saved') : t('expired'))),
        media.approved.length > 0
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('div', { className: 'dc-ok' }, `${t('savedPaths')}: ${media.approved.join(', ')}`),
              media.approved.map(mediaOf))
          : h('div', { className: 'dc-note' }, t('expiredNote')),
        h('div', { className: 'dc-note' }, callId))
    }

    /** One video clip card: player, approval, and the saved path. */
    function VideoCard(props) {
      const { phase, block, callId, sessionId, translate: t } = props
      const host = props.hostContext
      const settled = phase === 'result'
      const seconds = useElapsed(!settled)
      const media = useResultMedia(sessionId, callId, settled)
      const file = useMemo(() => (settled ? (media.files[0] ?? null) : null), [settled, media.files])
      const failure = settled ? failureOf(block) : null
      const [status, setStatus] = useState('idle')
      const [message, setMessage] = useState('')
      const src = useMemo(() => (file === null ? null : mediaUrl(callId, file.index)), [callId, file])

      const discard = useCallback(() => {
        setStatus('discarded')
        setMessage('')
        void mediaAction(sessionId, callId, 'discard').catch(() => {})
      }, [callId, sessionId])

      const approve = useCallback(async () => {
        if (status === 'saving' || status === 'saved') return
        setStatus('saving')
        setMessage('')
        try {
          const outcome = await mediaAction(sessionId, callId, 'approve')
          const text = typeof outcome?.text === 'string' ? outcome.text : ''
          if (outcome?.kind === 'error') {
            setStatus('failed')
            setMessage(text || t('failed'))
            return
          }
          setStatus('saved')
          setMessage(text)
        } catch (error) {
          const text = String(error && error.message ? error.message : error)
          if (/unavailable/i.test(text)) {
            setStatus('manual')
            setMessage(`designer-save ${callId}`)
            return
          }
          setStatus('failed')
          setMessage(text)
        }
      }, [callId, sessionId, status, t])

      if (!settled) {
        return h('div', { className: 'dc-card', 'data-dc-phase': phase, 'data-dc-call': callId },
          h('div', { className: 'dc-head' },
            h('span', { className: 'dc-dot' }),
            h('span', { className: 'dc-title' }, t('videoGenerating')),
            h('span', null, `${seconds}s ${t('elapsed')}`)),
          h('div', { className: 'dc-skel', style: { height: '180px' } }),
          h('div', { className: 'dc-bar' }, h('i')),
          h('div', { className: 'dc-note' }, t('videoWaiting')))
      }
      if (failure !== null) {
        return h('div', { className: 'dc-card', 'data-dc-phase': 'error', 'data-dc-call': callId },
          h('div', { className: 'dc-head' }, h('span', { className: 'dc-title' }, t('videoError'))),
          h('div', { className: 'dc-error' }, failure))
      }
      if (media.kind === 'expired') {
        return h(ExpiredNote, { media, callId, sessionId, translate: t })
      }
      if (file === null) {
        return h('div', { className: 'dc-card', 'data-dc-phase': 'result', 'data-dc-call': callId },
          h('div', { className: media.kind === 'loading' ? 'dc-note' : 'dc-error' },
            media.kind === 'loading' ? t('mediaLoading') : media.error),
          h('div', { className: 'dc-note' }, callId))
      }

      return h('div', { className: 'dc-card', 'data-dc-phase': 'result', 'data-dc-call': callId },
        h('div', { className: 'dc-head' },
          h('span', { className: 'dc-title' }, t('videoResult')),
          h('span', null, file.name)),
        h('video', { className: 'dc-video', controls: true, preload: 'metadata', src }),
        h('div', { className: 'dc-actions' },
          h('button', {
            type: 'button',
            className: 'dc-btn',
            'data-primary': true,
            disabled: status === 'saving' || status === 'saved',
            onClick: approve,
          }, status === 'saving' ? t('saving') : (status === 'saved' ? t('saved') : t('approve'))),
          h('button', {
            type: 'button',
            className: 'dc-btn',
            disabled: status === 'discarded' || status === 'saved',
            onClick: discard,
          }, t('discard'))),
        status === 'saved' && h('div', { className: 'dc-ok' }, message.length > 0 ? message : t('saved')),
        status === 'manual' && h('div', { className: 'dc-note' },
          `${t('manual')}: `, h('code', { className: 'dc-code' }, message)),
        status === 'discarded' && h('div', { className: 'dc-note' }, t('discarded')),
        status === 'failed' && h('div', { className: 'dc-error' }, `${t('failed')}: ${message}`),
        status === 'idle' && h('div', { className: 'dc-note' }, t('pending')))
    }

    /** Frame-wide host that renders the open dialog: model picker or library. */
    function DialogHost(props) {
      const open = useDialog()

      useEffect(() => {
        const onOpen = (event) => {
          const detail = event && event.detail
          if (detail !== null && typeof detail === 'object') setDialog(detail)
        }
        window.addEventListener(DIALOG_EVENT, onOpen)
        return () => { window.removeEventListener(DIALOG_EVENT, onOpen) }
      }, [])

      if (open === null) return null
      if (open.kind === 'library') {
        return h(LibraryPanel, {
          workspaceId: open.workspaceId,
          sessionId: open.sessionId,
          onClose: () => setDialog(null),
          translate: props.translate,
          hostContext: props.hostContext,
        })
      }
      return h(ModelDialog, {
        onClose: () => setDialog(null),
        translate: props.translate,
        hostContext: props.hostContext,
      })
    }

    return {
      // A restricted client Context refuses undeclared service properties, so
      // both Remote namespaces this half calls are declared here.
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'remote.settings'],
      apply(ctx) {
        ctx.effect(() => {
          const existing = document.getElementById('designer-copilot-styles')
          if (existing !== null) return () => {}
          const style = document.createElement('style')
          style.id = 'designer-copilot-styles'
          style.textContent = CSS
          document.head.appendChild(style)
          return () => { style.remove() }
        })
        const translate = makeTranslate(ctx)
        function Card(props) {
          return h(ImageCard, { ...props, translate, hostContext: ctx })
        }
        function Speech(props) {
          return h(AudioCard, { ...props, translate, hostContext: ctx })
        }
        function Video(props) {
          return h(VideoCard, { ...props, translate, hostContext: ctx })
        }
        function Form(props) {
          return h(ConfigPanel, { ...props, translate, hostContext: ctx })
        }
        function Overlay(props) {
          return h(DialogHost, { ...props, translate, hostContext: ctx })
        }
        function Workflow(props) {
          return h(WorkflowView, {
            sessionId: props.sessionId,
            translate,
            compact: true,
            onOpenPanel: () => {
              if (openDesignerPage !== null) openDesignerPage()
            },
          })
        }
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'designer_workflow',
        }, Workflow))
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'image_generate',
        }, Card))
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'speech_generate',
        }, Speech))
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: 'video_generate',
        }, Video))
        // The Media button sits in the right-aligned Session utilities, scoped
        // to the Session whose workspace library it opens. It opens the native
        // right Sidebar page when that service is present, and the dialog
        // otherwise.
        let openMediaPage = null
        let openDesignerPage = null
        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'designer-copilot.media',
          order: 30,
        }, (props) => h(MediaHeaderButton, {
          ...props,
          translate,
          onOpen: () => {
            if (openMediaPage !== null) openMediaPage()
            else requestDialog({ kind: 'library', sessionId: props.sessionId })
          },
        })))
        // DSH's native right Sidebar: register the page type and its body, so
        // the column opens on our library instead of a floating window.
        ctx.inject(['sidebarRightTabs', 'sidebarRight', 'layout'], (scoped) => {
          const tabs = scoped.get('sidebarRightTabs')
          const navigation = scoped.get('sidebarRight')
          const layout = scoped.get('layout')
          if (tabs === undefined || navigation === undefined || typeof tabs.register !== 'function') return
          const disposers = []
          try {
            disposers.push(tabs.register({
              id: MEDIA_TAB_ID,
              kind: MEDIA_TAB_KIND,
              title: () => translate('mediaButton'),
              keepMounted: true,
            }))
          } catch {
            // An older right Sidebar without this registration shape keeps the dialog.
            return
          }
          disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
            name: 'sidebar.right.pane.tab',
            key: MEDIA_TAB_ID,
          }, (props) => h(MediaPane, { ...props, translate, hostContext: ctx }))))
          openMediaPage = () => {
            // Opening a tab does not open the column: a closed right Sidebar
            // would swallow the click. Open it first, then switch the tab.
            if (layout !== undefined && layout !== null && typeof layout.openRightbar === 'function') {
              layout.openRightbar(true, false)
            }
            if (typeof navigation.openTab === 'function') navigation.openTab(MEDIA_TAB_KIND)
          }
          try {
            disposers.push(tabs.register({
              id: DESIGNER_TAB_ID,
              kind: DESIGNER_TAB_KIND,
              title: () => translate('designerButton'),
              keepMounted: true,
            }))
            disposers.push(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: DESIGNER_TAB_ID,
            }, (props) => h(WorkflowPane, { ...props, translate }))))
            openDesignerPage = () => {
              if (layout !== undefined && layout !== null && typeof layout.openRightbar === 'function') {
                layout.openRightbar(true, false)
              }
              if (typeof navigation.openTab === 'function') navigation.openTab(DESIGNER_TAB_KIND)
            }
          } catch {
            openDesignerPage = null
          }
          scoped.effect(() => () => {
            openMediaPage = null
            openDesignerPage = null
            for (const dispose of disposers) if (typeof dispose === 'function') dispose()
          })
        })
        // The Plugins page renders a bundle's own configuration only when the
        // bundle registers it: the bundle page, plus the two row ids the row
        // page may carry, so whichever the page opens finds the form.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: '@local/designer-copilot',
        }, Form))
        for (const key of [`@local/designer-copilot#${PLUGIN_ENTRY}`, '@local/designer-copilot#designer-copilot']) {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config',
            key,
          }, Form))
        }
        // A workspace-row entry naming `Designer Copilot`, its glyph, and the
        // frame-wide dialog it opens.
        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: MENU_ICON,
        }, MenuGlyph))
        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: LIBRARY_ICON,
        }, LibraryGlyph))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'designer-copilot-model',
          order: 35,
        }, Overlay))
        // The menu service publishes after a cold start, so the entry is
        // registered from a waiting injection rather than read once.
        ctx.inject(['contextMenus'], (scoped) => {
          const menus = scoped.get('contextMenus')
          if (menus === undefined || typeof menus.register !== 'function') return
          const dispose = menus.register({
            id: 'designer-copilot.model',
            target: 'workspace',
            order: 121,
            resolve: (target) => [
              {
                id: 'designer-copilot.model',
                label: translate('menuModel'),
                icon: { key: MENU_ICON },
                run: () => requestDialog({ kind: 'model' }),
              },
              {
                id: 'designer-copilot.library',
                label: translate('menuLibrary'),
                icon: { key: LIBRARY_ICON },
                run: () => requestDialog({
                  kind: 'library',
                  workspaceId: target === undefined || target === null ? undefined : target.workspaceId,
                }),
              },
            ],
          })
          if (typeof dispose === 'function') scoped.effect(() => dispose, 'designer-copilot: model menu entry')
        })
      },
    }
  },
})
