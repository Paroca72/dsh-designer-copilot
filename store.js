/**
 * Plugin-owned temporary media store.
 *
 * Generated media lives here only until it is approved (then copied into the
 * workspace gallery), discarded, or expired. DSH attachments are immutable and
 * expose no deletion, so the bytes that must disappear cannot be theirs.
 *
 * Layout:
 *   <appRoot>/tmp/<callId>/meta.json
 *   <appRoot>/tmp/<callId>/<index>.<extension>
 *
 * @module @local/designer-copilot/store
 */
import fs from 'node:fs/promises'
import path from 'node:path'

/** Staging directory inside the root, renamed into place once complete. */
const STAGING = '.staging'

/** Root of the temporary media store for one application data directory. */
export function tempRootOf(appRoot) {
  return path.join(appRoot, 'tmp')
}

/** Directory of one call; the call id never contains path separators. */
function callDirOf(root, callId) {
  const safe = String(callId ?? '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96)
  return path.join(root, safe.length > 0 ? safe : 'call')
}

/** The metadata of one call, or null when it was never stored or already purged. */
export async function readCall(root, callId) {
  try {
    const raw = await fs.readFile(path.join(callDirOf(root, callId), 'meta.json'), 'utf8')
    const meta = JSON.parse(raw)
    return meta !== null && typeof meta === 'object' && Array.isArray(meta.files) ? meta : null
  } catch {
    return null
  }
}

/**
 * Store one call atomically: the whole directory is staged and renamed, and
 * meta.json is written last, so a reader never sees a half-written call.
 * @returns the stored metadata, including the absolute path of every file.
 */
export async function writeCall(root, callId, meta, files) {
  await fs.mkdir(root, { recursive: true })
  const staged = path.join(root, STAGING, `${path.basename(callDirOf(root, callId))}-${process.pid}-${Date.now()}`)
  await fs.mkdir(staged, { recursive: true })
  try {
    const stored = []
    for (const [index, file] of files.entries()) {
      const name = `${index}.${file.extension}`
      await fs.writeFile(path.join(staged, name), file.data)
      stored.push({
        index,
        name,
        mediaType: file.mediaType,
        bytes: file.data.length,
        width: file.width ?? null,
        height: file.height ?? null,
        label: file.label ?? '',
        title: file.title ?? '',
        description: file.description ?? '',
      })
    }
    const record = {
      callId: String(callId),
      tool: meta.tool,
      sessionId: meta.sessionId ?? '',
      model: meta.model,
      transport: meta.transport ?? '',
      prompt: meta.prompt ?? '',
      brief: meta.brief ?? '',
      context: meta.context ?? '',
      plan: meta.plan ?? null,
      designerAsset: meta.designerAsset ?? null,
      voice: meta.voice ?? '',
      createdAt: Number.isFinite(meta.createdAt) ? meta.createdAt : Date.now(),
      files: stored,
    }
    await fs.writeFile(path.join(staged, 'meta.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8')
    const target = callDirOf(root, callId)
    await fs.rm(target, { recursive: true, force: true })
    await fs.rename(staged, target)
    return { ...record, files: record.files.map((entry) => ({ ...entry, path: path.join(target, entry.name) })) }
  } catch (error) {
    await fs.rm(staged, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}

/** One stored file of a call, or null when the call or the index is gone. */
export async function readCallFile(root, callId, index) {
  const meta = await readCall(root, callId)
  if (meta === null) return null
  const file = meta.files.find((entry) => entry.index === index)
  if (file === undefined) return null
  try {
    const data = await fs.readFile(path.join(callDirOf(root, callId), file.name))
    return { meta, file, data }
  } catch {
    return null
  }
}

/** Physically delete one call. Returns whether anything was removed. */
export async function removeCall(root, callId) {
  const target = callDirOf(root, callId)
  try {
    await fs.stat(target)
  } catch {
    return false
  }
  await fs.rm(target, { recursive: true, force: true })
  return true
}

/** Every stored call, with the age anchor used by the sweeps. */
async function callsOf(root, now) {
  let entries = []
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const calls = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const dir = path.join(root, entry.name)
    if (entry.name === STAGING) {
      calls.push({ dir, staging: true, createdAt: await mtimeOf(dir, now) })
      continue
    }
    const meta = await readCall(root, entry.name)
    const createdAt = meta !== null && Number.isFinite(meta.createdAt) ? meta.createdAt : await mtimeOf(dir, now)
    calls.push({ dir, staging: false, meta, createdAt })
  }
  return calls
}

async function mtimeOf(dir, now) {
  try {
    const stat = await fs.stat(dir)
    return stat.mtimeMs
  } catch {
    return now
  }
}

/** Every stored call of one temp store, newest first. */
export async function listCalls(root) {
  const calls = await callsOf(root, Date.now())
  return calls
    .filter((call) => !call.staging && call.meta !== null)
    .map((call) => call.meta)
    .sort((left, right) => Number(right.createdAt ?? 0) - Number(left.createdAt ?? 0))
}

/**
 * Delete calls older than the retention window, plus abandoned staged
 * directories. A non-positive window disables the TTL (events still purge).
 * @returns the number of removed call directories.
 */
export async function sweep(root, maxAgeMs, now = Date.now()) {
  const calls = await callsOf(root, now)
  let removed = 0
  for (const call of calls) {
    const limit = call.staging ? 60 * 60_000 : maxAgeMs
    if (!(limit > 0)) continue
    if (now - call.createdAt <= limit) continue
    try {
      await fs.rm(call.dir, { recursive: true, force: true })
      removed += 1
    } catch {
      // A directory another process already removed is not a failure.
    }
  }
  return removed
}

/** Delete every stored call of one session. Returns the number removed. */
export async function sweepSession(root, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return 0
  const calls = await callsOf(root, Date.now())
  let removed = 0
  for (const call of calls) {
    if (call.staging || call.meta?.sessionId !== sessionId) continue
    try {
      await fs.rm(call.dir, { recursive: true, force: true })
      removed += 1
    } catch {
      // Same rule as sweep.
    }
  }
  return removed
}
