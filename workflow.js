/**
 * Designer workflow state.
 *
 * One owner for a design project on disk: the phase, the chosen direction, the
 * media plan and the handoff. Everything is plain JSON inside the workspace, so
 * a session can resume, the user can inspect it, and nothing depends on
 * process memory.
 *
 * Layout:
 *   <workspace>/.designer-copilot/design/<projectId>/workflow.json
 *
 * @module @local/designer-copilot/workflow
 */
import fs from 'node:fs/promises'
import path from 'node:path'

/** Phases in order; `abandoned` is a terminal state outside the sequence. */
export const PHASES = ['proposal', 'research', 'directions', 'media', 'handoff', 'done']

/** Asset kinds the production phase understands. */
export const ASSET_KINDS = ['image', 'video', 'speech']

/** Recipes the workflow understands. */
export const PROJECT_TYPES = ['website', 'app', 'pdf']

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
const ASSET_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
const ASSET_STATUSES = ['planned', 'produced', 'approved', 'failed']

/** Root of every design project of one workspace. */
export function designRootOf(root) {
  return path.join(root, '.designer-copilot', 'design')
}

/** Whether an id can name a project directory. */
export function isValidProjectId(id) {
  return typeof id === 'string' && ID_PATTERN.test(id)
}

/** Directory of one project; throws on an id that could escape the root. */
export function projectDirOf(root, id) {
  if (!isValidProjectId(id)) throw new Error(`invalid project id ${JSON.stringify(id)}`)
  return path.join(designRootOf(root), id)
}

/** A filesystem- and URL-safe id. */
export function slugId(value) {
  const slug = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return slug.length > 0 ? slug : 'project'
}

function nowIso() {
  return new Date().toISOString()
}

/** The phase list with exactly one active entry (or all done). */
function phasesFor(phase) {
  const current = PHASES.indexOf(phase)
  return PHASES.slice(0, -1).map((name, index) => ({
    id: name,
    status: index < current ? 'done' : (index === current ? 'active' : 'pending'),
  }))
}

/** One asset, normalized: unknown fields are dropped, not forwarded. */
function normalizeAsset(raw, index) {
  const kind = ASSET_KINDS.includes(raw?.kind) ? raw.kind : 'image'
  const id = typeof raw?.id === 'string' && ASSET_ID_PATTERN.test(raw.id) ? raw.id : `asset-${index + 1}`
  return {
    id,
    kind,
    purpose: String(raw?.purpose ?? '').slice(0, 200),
    destination: String(raw?.destination ?? '').slice(0, 200),
    prompt: String(raw?.prompt ?? '').slice(0, 4000),
    status: ASSET_STATUSES.includes(raw?.status) ? raw.status : 'planned',
    path: typeof raw?.path === 'string' && raw.path.length > 0 ? raw.path : null,
    width: Number.isFinite(raw?.width) ? raw.width : null,
    height: Number.isFinite(raw?.height) ? raw.height : null,
    // Identity of the approved media item, so a later handoff can find it
    // even after the user reorganized the library folders on disk.
    ...(typeof raw?.callId === 'string' && raw.callId.length > 0 ? { callId: raw.callId } : {}),
  }
}

/** One direction record, normalized. */
function normalizeDirection(raw, index) {
  const id = typeof raw?.id === 'string' && ASSET_ID_PATTERN.test(raw.id) ? raw.id : `direction-${index + 1}`
  return {
    id,
    title: String(raw?.title ?? `Direction ${index + 1}`).slice(0, 120),
    rationale: String(raw?.rationale ?? '').slice(0, 600),
    imagePath: typeof raw?.imagePath === 'string' ? raw.imagePath : '',
  }
}

/**
 * Create one project directory and its state file.
 * @returns the stored project.
 */
export async function createProject(root, input = {}) {
  const title = String(input.title ?? 'Design project').trim().slice(0, 120)
  const base = slugId(input.id ?? title)
  await fs.mkdir(designRootOf(root), { recursive: true })
  let id = base
  for (let attempt = 2; attempt < 100; attempt += 1) {
    try {
      await fs.access(projectDirOf(root, id))
      id = `${base}-${attempt}`
    } catch {
      break
    }
  }
  const dir = projectDirOf(root, id)
  await fs.mkdir(dir)
  const project = {
    version: 1,
    id,
    type: PROJECT_TYPES.includes(input.type) ? input.type : 'website',
    title,
    brief: String(input.brief ?? '').slice(0, 4000),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    phase: 'proposal',
    phases: phasesFor('proposal'),
    proposal: input.proposal ?? null,
    research: null,
    directions: [],
    chosenDirection: null,
    mediaPlan: { confirmedAt: null, assets: [] },
    handoff: null,
  }
  return writeProject(root, project)
}

/** One project's state, or null when it is missing or unreadable. */
export async function readProject(root, id) {
  let raw = null
  try {
    raw = JSON.parse(await fs.readFile(path.join(projectDirOf(root, id), 'workflow.json'), 'utf8'))
  } catch {
    return null
  }
  if (raw === null || typeof raw !== 'object' || raw.id !== id) return null
  return raw
}

/** Write one project atomically; the file is staged and renamed. */
export async function writeProject(root, project) {
  const dir = projectDirOf(root, project.id)
  await fs.mkdir(dir, { recursive: true })
  const next = { ...project, updatedAt: nowIso() }
  const staged = path.join(dir, `.workflow-${process.pid}-${Date.now()}.json`)
  await fs.writeFile(staged, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  await fs.rename(staged, path.join(dir, 'workflow.json'))
  return next
}

/** Read, change, write one project. The mutator may throw to abort. */
export async function updateProject(root, id, mutate) {
  const project = await readProject(root, id)
  if (project === null) throw new Error(`project ${id} not found`)
  const next = mutate({ ...project }) ?? project
  return writeProject(root, next)
}

/** Move the project to another phase, keeping the phase list in sync. */
export async function advancePhase(root, id, phase) {
  if (!PHASES.includes(phase)) throw new Error(`unknown phase ${JSON.stringify(phase)}`)
  return updateProject(root, id, (project) => ({ ...project, phase, phases: phasesFor(phase) }))
}

/**
 * Mark the current phase skipped (a missing web provider, for instance) and
 * move to the next pending one.
 */
export async function skipPhase(root, id, reason) {
  return updateProject(root, id, (project) => {
    const note = String(reason ?? '').slice(0, 300)
    const phases = project.phases.map((entry) => (entry.id === project.phase
      ? { ...entry, status: 'skipped', note }
      : entry))
    const next = phases.findIndex((entry) => entry.status === 'pending')
    if (next === -1) return { ...project, phase: 'done', phases }
    phases[next] = { ...phases[next], status: 'active' }
    return { ...project, phase: phases[next].id, phases }
  })
}

/** Mark one project abandoned; its files stay in the workspace for reference. */
export async function abandonProject(root, id) {
  return updateProject(root, id, (project) => ({ ...project, phase: 'abandoned' }))
}

/** Record the competitor research of one project. */
export async function setResearch(root, id, research) {
  return updateProject(root, id, (project) => ({ ...project, research }))
}

/** Record the three directions of one project. */
export async function setDirections(root, id, directions) {
  const normalized = (Array.isArray(directions) ? directions : [])
    .slice(0, 8)
    .map(normalizeDirection)
  return updateProject(root, id, (project) => ({ ...project, directions: normalized }))
}

/** Record which direction the user chose. */
export async function setDirection(root, id, directionId) {
  return updateProject(root, id, (project) => {
    if (!project.directions.some((entry) => entry.id === directionId)) {
      throw new Error(`unknown direction ${JSON.stringify(directionId)}`)
    }
    return { ...project, chosenDirection: directionId }
  })
}

/** Record the media plan; a draft keeps `confirmedAt` empty until confirmed. */
export async function setMediaPlan(root, id, assets, confirmed = true) {
  const normalized = (Array.isArray(assets) ? assets : []).slice(0, 12).map(normalizeAsset)
  const seen = new Set()
  for (const asset of normalized) {
    if (seen.has(asset.id)) throw new Error(`duplicate asset id ${JSON.stringify(asset.id)}`)
    seen.add(asset.id)
  }
  return updateProject(root, id, (project) => ({
    ...project,
    mediaPlan: { confirmedAt: confirmed ? nowIso() : null, assets: normalized },
  }))
}

/** Confirm the stored draft, optionally replacing it with the reviewed list. */
export async function confirmMediaPlan(root, id, assets) {
  const project = await readProject(root, id)
  if (project === null) throw new Error(`project ${id} not found`)
  const list = Array.isArray(assets) && assets.length > 0 ? assets : project.mediaPlan.assets
  if (list.length === 0) throw new Error('the media plan is empty')
  return setMediaPlan(root, id, list, true)
}

/** Update one planned asset: produced, approved, failed, with its path. */
export async function updateAsset(root, id, assetId, patch = {}) {
  return updateProject(root, id, (project) => {
    let found = false
    const assets = project.mediaPlan.assets.map((asset) => {
      if (asset.id !== assetId) return asset
      found = true
      return normalizeAsset({ ...asset, ...patch }, 0)
    })
    if (!found) throw new Error(`unknown asset ${JSON.stringify(assetId)}`)
    return { ...project, mediaPlan: { ...project.mediaPlan, assets } }
  })
}

/** Record the handoff artifacts of one project. */
export async function setHandoff(root, id, handoff) {
  return updateProject(root, id, (project) => ({ ...project, handoff }))
}

/** Whether every planned asset is approved, so the handoff can be written. */
export function handoffReady(project) {
  const assets = project?.mediaPlan?.assets ?? []
  return assets.length > 0 && assets.every((asset) => asset.status === 'approved')
}

/** Every project of one workspace, newest first. */
export async function listProjects(root) {
  let entries = []
  try {
    entries = await fs.readdir(designRootOf(root), { withFileTypes: true })
  } catch {
    return []
  }
  const projects = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidProjectId(entry.name)) continue
    const project = await readProject(root, entry.name)
    if (project !== null) projects.push(project)
  }
  return projects.sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)))
}
