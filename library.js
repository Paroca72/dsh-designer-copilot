/**
 * Permanent workspace media library: recursive discovery and folder operations.
 *
 * Layout:
 *   <galleryDir>/<Images|Audio|Video>/<subfolders>/<file>.<ext>
 *   <galleryDir>/<Images|Audio|Video>/<subfolders>/<file>.<ext>.json
 *
 * Media files are the source of truth; the sidecar next to a media file holds
 * its properties. Objects may be reorganized by hand on disk, so scanning is
 * recursive and an orphan sidecar with the same file name in the same type
 * tree is re-associated with its media file.
 *
 * @module @local/designer-copilot/library
 */
import fs from 'node:fs/promises'
import path from 'node:path'

/** The three media folders of a library, in the order the panel shows them. */
export const LIBRARY_FOLDERS = ['Images', 'Audio', 'Video']

/** Media container by file extension, shared by the gallery and the byte route. */
export const MIME_BY_EXTENSION = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  pcm: 'audio/L16',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
}

/** Folders differ only by case on Windows and macOS. */
export const CASE_INSENSITIVE_FS = process.platform === 'win32' || process.platform === 'darwin'

/** A user-facing library error with the HTTP status the route should answer. */
export class LibraryError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.name = 'LibraryError'
    this.status = status
  }
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

function toPosix(value) {
  return value.split(path.sep).join('/')
}

function extensionOfFile(name) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** Whether a directory entry name looks like a gallery media file. */
export function isMediaFileName(name) {
  return !String(name).endsWith('.json') && Object.prototype.hasOwnProperty.call(MIME_BY_EXTENSION, extensionOfFile(name))
}

/** Validate one folder name typed by the user (not a path). */
export function validateFolderName(value) {
  if (typeof value !== 'string') throw new LibraryError('folder name is required')
  const name = value.trim()
  if (name.length === 0) throw new LibraryError('folder name is required')
  if (name.length > 80) throw new LibraryError('folder name is too long')
  if (name === '.' || name === '..') throw new LibraryError('invalid folder name')
  if (/[\\/<>:"|?*]/.test(name)) throw new LibraryError('the folder name contains characters that are not allowed')
  if (/[\u0000-\u001f\u007f]/.test(name)) throw new LibraryError('invalid folder name')
  if (/[. ]$/.test(name)) throw new LibraryError('the folder name cannot end with a dot or a space')
  if (WINDOWS_RESERVED.test(name.split('.')[0])) throw new LibraryError('that folder name is reserved by the system')
  return name
}

/** Split a library folder path (relative, forward slashes) into safe segments. */
function folderSegments(folder) {
  if (folder === null || folder === undefined) return []
  if (typeof folder !== 'string') throw new LibraryError('invalid folder path')
  const raw = folder.trim()
  if (raw.length === 0) return []
  if (/[\\<>:"|?*]/.test(raw) || /[\u0000-\u001f\u007f]/.test(raw)) throw new LibraryError('invalid folder path')
  const segments = raw.split('/')
  for (const segment of segments) {
    if (segment.length === 0 || segment === '.' || segment === '..') throw new LibraryError('invalid folder path')
  }
  return segments
}

function categoryDirOf(dir, category) {
  if (!LIBRARY_FOLDERS.includes(category)) throw new LibraryError('unknown media category')
  return path.join(path.resolve(dir), category)
}

async function statOrNull(target) {
  try {
    return await fs.lstat(target)
  } catch {
    return null
  }
}

async function isFile(target) {
  const stat = await statOrNull(target)
  return stat !== null && stat.isFile()
}

function within(base, target) {
  return target === base || target.startsWith(base + path.sep)
}

/** Refuse a real path outside the real category directory (symlinks included). */
async function assertRealInside(categoryDir, target) {
  const base = await fs.realpath(categoryDir)
  const real = await fs.realpath(target)
  if (!within(base, real)) throw new LibraryError('path outside the library')
}

/** Resolve one folder inside a category, which must exist as a directory. */
async function resolveFolder(categoryDir, folder) {
  const segments = folderSegments(folder)
  const abs = path.resolve(categoryDir, ...segments)
  if (!within(categoryDir, abs)) throw new LibraryError('bad folder path')
  const stat = await statOrNull(abs)
  if (stat === null || !stat.isDirectory()) throw new LibraryError('folder not found', 404)
  await assertRealInside(categoryDir, abs)
  return { abs, rel: segments.join('/') }
}

function keyOf(folder, name) {
  const value = `${folder}/${name}`
  return CASE_INSENSITIVE_FS ? value.toLowerCase() : value
}

function sameName(left, right) {
  return CASE_INSENSITIVE_FS ? left.toLowerCase() === right.toLowerCase() : left === right
}

async function readSidecar(abs) {
  try {
    const parsed = JSON.parse(await fs.readFile(abs, 'utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Collect folders, media files and sidecars of one category tree. */
async function collectCategory(categoryDir) {
  const folders = []
  const media = []
  const sidecars = []
  const walk = async (current, relative) => {
    let entries = []
    try {
      entries = await fs.readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        const child = relative.length === 0 ? entry.name : `${relative}/${entry.name}`
        folders.push(child)
        await walk(path.join(current, entry.name), child)
      } else if (entry.isFile()) {
        if (entry.name.endsWith('.json')) {
          sidecars.push({ abs: path.join(current, entry.name), folder: relative, name: entry.name.slice(0, -'.json'.length) })
        } else if (isMediaFileName(entry.name)) {
          media.push({ abs: path.join(current, entry.name), folder: relative, name: entry.name })
        }
      }
    }
  }
  await walk(categoryDir, '')
  return { folders, media, sidecars }
}

/**
 * Every approved item and every folder of one library.
 * Items are ordered newest first; folders include empty ones.
 */
export async function scanLibrary(root, dir) {
  const rootAbs = path.resolve(root)
  const dirAbs = path.resolve(dir)
  const items = []
  const folders = []
  for (const category of LIBRARY_FOLDERS) {
    const categoryDir = path.join(dirAbs, category)
    const collected = await collectCategory(categoryDir)
    const sidecarByKey = new Map()
    for (const sidecar of collected.sidecars) sidecarByKey.set(keyOf(sidecar.folder, sidecar.name), sidecar.abs)
    const mediaKeys = new Set(collected.media.map((entry) => keyOf(entry.folder, entry.name)))
    for (const folder of collected.folders) folders.push({ category, path: folder })
    for (const entry of collected.media) {
      let sidecarPath = sidecarByKey.get(keyOf(entry.folder, entry.name))
      let sidecar = sidecarPath === undefined ? null : await readSidecar(sidecarPath)
      if (sidecar === null) {
        const orphans = collected.sidecars.filter((candidate) => sameName(candidate.name, entry.name)
          && !mediaKeys.has(keyOf(candidate.folder, candidate.name)))
        if (orphans.length === 1) {
          sidecarPath = orphans[0].abs
          sidecar = await readSidecar(sidecarPath)
        }
      }
      if (sidecar === null) sidecarPath = undefined
      let bytes = Number.isFinite(sidecar?.bytes) ? sidecar.bytes : null
      if (bytes === null) {
        const stat = await statOrNull(entry.abs)
        bytes = stat !== null && stat.isFile() ? stat.size : 0
      }
      const extension = extensionOfFile(entry.name)
      const fallbackName = entry.name.replace(/\.[^.]+$/, '') || entry.name
      items.push({
        path: toPosix(path.relative(rootAbs, entry.abs)),
        file: entry.name,
        category,
        folder: entry.folder,
        name: typeof sidecar?.name === 'string' ? sidecar.name : fallbackName,
        description: typeof sidecar?.description === 'string' ? sidecar.description : '',
        prompt: typeof sidecar?.prompt === 'string' ? sidecar.prompt : '',
        brief: typeof sidecar?.brief === 'string' ? sidecar.brief : '',
        context: typeof sidecar?.context === 'string' ? sidecar.context : '',
        plan: sidecar?.plan !== null && typeof sidecar?.plan === 'object' ? sidecar.plan : null,
        mediaType: typeof sidecar?.mediaType === 'string'
          ? sidecar.mediaType
          : (MIME_BY_EXTENSION[extension] ?? ''),
        bytes,
        width: Number.isFinite(sidecar?.width) ? sidecar.width : null,
        height: Number.isFinite(sidecar?.height) ? sidecar.height : null,
        createdAt: typeof sidecar?.createdAt === 'string' ? sidecar.createdAt : null,
        rev: typeof sidecar?.regeneratedAt === 'string' && sidecar.regeneratedAt.length > 0
          ? sidecar.regeneratedAt
          : (typeof sidecar?.createdAt === 'string' ? sidecar.createdAt : ''),
        callId: typeof sidecar?.callId === 'string' ? sidecar.callId : '',
        ...(sidecarPath === undefined ? {} : { sidecar: toPosix(path.relative(rootAbs, sidecarPath)) }),
      })
    }
  }
  items.sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')))
  folders.sort((left, right) => LIBRARY_FOLDERS.indexOf(left.category) - LIBRARY_FOLDERS.indexOf(right.category)
    || left.path.localeCompare(right.path))
  return { items, folders }
}

/**
 * The sidecar that belongs to one media file: the adjacent one when present,
 * otherwise the unique orphan sidecar with the same file name in the type tree.
 */
export async function sidecarFor(mediaAbs, categoryDir) {
  const adjacent = `${mediaAbs}.json`
  if (await isFile(adjacent)) return adjacent
  const categoryRoot = path.resolve(categoryDir)
  const collected = await collectCategory(categoryRoot)
  const mediaKeys = new Set(collected.media.map((entry) => keyOf(entry.folder, entry.name)))
  const folder = toPosix(path.relative(categoryRoot, path.dirname(mediaAbs)))
  const name = path.basename(mediaAbs)
  const candidates = collected.sidecars.filter((sidecar) => sameName(sidecar.name, name)
    && !mediaKeys.has(keyOf(sidecar.folder, sidecar.name)))
  return candidates.length === 1 ? candidates[0].abs : null
}

/** Create one folder under a category (parent must exist). */
export async function createFolder(dir, category, parent, name) {
  const categoryDir = categoryDirOf(dir, category)
  await fs.mkdir(categoryDir, { recursive: true })
  const parentFolder = await resolveFolder(categoryDir, parent ?? '')
  const segment = validateFolderName(name)
  const entries = await fs.readdir(parentFolder.abs, { withFileTypes: true })
  const clash = entries.find((entry) => sameName(entry.name, segment))
  if (clash !== undefined) throw new LibraryError('a folder or file with that name already exists', 409)
  await fs.mkdir(path.join(parentFolder.abs, segment))
  const relative = parentFolder.rel.length === 0 ? segment : `${parentFolder.rel}/${segment}`
  return { category, path: relative }
}

/** Rename one folder inside a category, keeping its contents. */
export async function renameFolder(dir, category, folderPath, name) {
  const categoryDir = categoryDirOf(dir, category)
  const segments = folderSegments(folderPath)
  if (segments.length === 0) throw new LibraryError('the category folder cannot be renamed')
  const old = await resolveFolder(categoryDir, segments.join('/'))
  const segment = validateFolderName(name)
  const parentAbs = path.dirname(old.abs)
  const oldName = path.basename(old.abs)
  const newAbs = path.join(parentAbs, segment)
  if (sameName(oldName, segment) && oldName === segment) {
    return { category, from: old.rel, path: old.rel, moved: false }
  }
  const entries = await fs.readdir(parentAbs, { withFileTypes: true })
  const clash = entries.find((entry) => sameName(entry.name, segment))
  if (clash !== undefined && !(sameName(clash.name, oldName) && sameName(clash.name, segment))) {
    throw new LibraryError('a folder or file with that name already exists', 409)
  }
  if (clash !== undefined && sameName(oldName, segment) && oldName === segment) {
    return { category, from: old.rel, path: old.rel, moved: false }
  }
  await fs.rename(old.abs, newAbs)
  const parentRel = toPosix(path.relative(categoryDir, parentAbs))
  const relative = parentRel.length === 0 || parentRel === '.' ? segment : `${parentRel}/${segment}`
  return { category, from: old.rel, path: relative, moved: true }
}

/** Delete one empty folder inside a category; categories and non-empty folders are refused. */
export async function deleteFolder(dir, category, folderPath) {
  const categoryDir = categoryDirOf(dir, category)
  const segments = folderSegments(folderPath)
  if (segments.length === 0) throw new LibraryError('the category folder cannot be deleted')
  const target = await resolveFolder(categoryDir, segments.join('/'))
  const entries = await fs.readdir(target.abs)
  if (entries.length > 0) throw new LibraryError('the folder is not empty; move or delete its contents first', 409)
  await fs.rmdir(target.abs)
  return { category, path: target.rel }
}

/** Move one media file (and its sidecar) into another folder of the same category. */
export async function moveItem(root, dir, { category, path: itemPath, folder }) {
  const rootAbs = path.resolve(root)
  const categoryDir = categoryDirOf(dir, category)
  const source = path.resolve(rootAbs, String(itemPath ?? ''))
  if (!within(categoryDir, source) || source === categoryDir || !isMediaFileName(path.basename(source))) {
    throw new LibraryError('bad path')
  }
  const sourceParent = path.dirname(source)
  const parentStat = await statOrNull(sourceParent)
  if (parentStat === null || !parentStat.isDirectory()) throw new LibraryError('not found', 404)
  await assertRealInside(categoryDir, sourceParent)
  const stat = await statOrNull(source)
  if (stat === null || !stat.isFile()) throw new LibraryError('not found', 404)
  const targetFolder = await resolveFolder(categoryDir, folder ?? '')
  const destination = path.join(targetFolder.abs, path.basename(source))
  const same = CASE_INSENSITIVE_FS
    ? source.toLowerCase() === destination.toLowerCase()
    : source === destination
  if (same) {
    return { from: toPosix(path.relative(rootAbs, source)), to: toPosix(path.relative(rootAbs, source)), moved: false }
  }
  if (await statOrNull(destination) !== null || await statOrNull(`${destination}.json`) !== null) {
    throw new LibraryError('a file with that name already exists in the destination folder', 409)
  }
  const sidecar = await sidecarFor(source, categoryDir)
  if (sidecar !== null && await statOrNull(path.join(targetFolder.abs, path.basename(sidecar))) !== null) {
    throw new LibraryError('the destination already has that sidecar', 409)
  }
  await fs.rename(source, destination)
  let sidecarMoved = false
  if (sidecar !== null) {
    try {
      await fs.rename(sidecar, `${destination}.json`)
      sidecarMoved = true
    } catch (error) {
      await fs.rename(destination, source).catch(() => {})
      throw error
    }
  }
  return {
    from: toPosix(path.relative(rootAbs, source)),
    to: toPosix(path.relative(rootAbs, destination)),
    moved: true,
    sidecarMoved,
  }
}
