/**
 * Designer Copilot — host half.
 *
 * Registers the model-facing media tools (`image_generate`,
 * `speech_generate`, `video_generate`), the read-only `media_guide` tool, the
 * `/designer-save` and `/designer-discard` commands, and the provider/transport
 * resolution they share.
 *
 * Generated media is stored in a plugin-owned temporary store and deleted as
 * soon as it is approved, discarded, or older than the retention window; only
 * approved media reaches the permanent workspace gallery.
 *
 * @module @local/designer-copilot
 */
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { CATEGORIES, createMedia, guideRootOf, slugify } from './media.js'
import { planMedia, parseJsonObject } from './planner.js'
import { researchCompetitors } from './research.js'
import { searchWithBrowser } from './browsersearch.js'
import { planDirections, writeDirections } from './directions.js'
import { planMediaAssets } from './mediaplan.js'
import { writeHandoff } from './handoff.js'
import {
  abandonProject,
  advancePhase,
  confirmMediaPlan,
  createProject,
  handoffReady,
  isValidProjectId,
  listProjects,
  projectDirOf,
  readProject,
  setDirection,
  setDirections,
  setHandoff,
  setMediaPlan,
  setResearch,
  skipPhase,
  updateAsset,
} from './workflow.js'
import {
  readCall,
  readCallFile,
  removeCall,
  listCalls,
  sweep,
  sweepSession,
  tempRootOf,
  writeCall,
} from './store.js'
import {
  CASE_INSENSITIVE_FS,
  LIBRARY_FOLDERS,
  LibraryError,
  MIME_BY_EXTENSION,
  createFolder,
  deleteFolder,
  moveItem,
  renameFolder,
  scanLibrary,
  sidecarFor,
} from './library.js'

/** Stable Loader identity. */
export const name = 'designer-copilot'

/**
 * Resolve the schema helper. A bundle installed from a workspace is linked from
 * outside the profile, so a bare import does not always reach the copy the
 * running profile already has; the profile and installation anchors do.
 */
async function loadSchemaHelper() {
  try {
    const mod = await import('@deepseek-ai/schemastery')
    return mod.default ?? mod
  } catch {
    // Fall through to the anchors below.
  }
  const candidates = [
    process.env.DSH_PROFILE_DIR,
    process.env.DSH_INSTALL_DIR,
    process.cwd(),
    path.join(os.homedir(), '.dsh', 'profiles', String(process.env.DSH_PROFILE ?? 'desktop')),
    path.dirname(process.execPath),
  ]
  for (const anchor of candidates) {
    if (typeof anchor !== 'string' || anchor.length === 0) continue
    try {
      const req = createRequire(path.join(anchor, 'package.json'))
      const mod = req('@deepseek-ai/schemastery')
      return mod.default ?? mod
    } catch {
      // Try the next anchor.
    }
  }
  return null
}

const z = await loadSchemaHelper()

/** Services this plugin cannot work without. */
export const inject = ['tools', 'commands', 'workingDirectory']

const TRANSPORTS = ['auto', 'images', 'chat']
const PLANNING_MODES = ['auto', 'off']
const MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
const IMAGES_CACHE_MS = 10 * 60_000

/** Provider endpoint, model selection, and gallery placement. Invalid values fail plugin load. */
export const Config = z === null ? undefined : z.object({
  /** OpenAI-compatible base URL, for example `https://openrouter.ai/api/v1`. */
  baseUrl: z.string().default('https://openrouter.ai/api/v1'),
  /** Image model slug. */
  imageModel: z.string().default('google/gemini-2.5-flash-image'),
  /** Legacy image model key, still read when `imageModel` is empty. */
  model: z.string().default(''),
  /** Video model slug; empty leaves the category unconfigured. */
  videoModel: z.string().default('heygen/heygen-video-1'),
  /** Speech model slug; empty leaves the category unconfigured. */
  speechModel: z.string().default('elevenlabs/eleven-flash-v2.5'),
  /** Music model slug; empty leaves the category unconfigured. */
  musicModel: z.string().default(''),
  /** Write a model's usage guide on selection, in the application guide store. */
  guidesAuto: z.boolean().default(true),
  /** `auto` rewrites the prompt for the target model and sizes the media for its destination; `off` sends it unchanged. */
  promptPlanning: z.string().default('auto'),
  /** `auto` detects how the model is served; `images` or `chat` pin one protocol. */
  transport: z.string().default('auto'),
  /** Credential reference (an environment-variable name) resolved through the credentials service. */
  apiKeyEnv: z.string().default('OPENROUTER_API_KEY'),
  /** Gallery directory, relative to the Session working directory. */
  galleryDir: z.string().default('.designer-copilot/gallery'),
  /** Aspect ratio requested when a call omits one; empty leaves the provider default. */
  defaultAspectRatio: z.string().default(''),
  /** Resolution tier requested when a call omits one; empty leaves the provider default. */
  defaultResolution: z.string().default(''),
  /** Per-request deadline in milliseconds. */
  requestTimeoutMs: z.number().default(180000),
  /** Days an unapproved media item stays on disk; `0` keeps it until it is discarded or its session ends. */
  tempRetentionDays: z.number().default(7),
  /** Read competitor results through an installed headless Chrome or Edge when no search provider can run. */
  browserSearch: z.boolean().default(true),
  /** Browser executable for `browserSearch`; empty detects Chrome, then Edge. */
  browserPath: z.string().default(''),
})

/** Session identity behind one tool execution, used to scope the temp store. */
function sessionIdOf(exec) {
  return String(exec?.agent?.id ?? exec?.agent?.session?.id ?? '')
}

/** The Designer workflow asset one generation is linked to, or null. */
function designerAssetOf(args) {
  const value = args?.designer_asset
  if (value === null || value === undefined || typeof value !== 'object') return null
  const project = typeof value.project === 'string' ? value.project.trim() : ''
  const asset = typeof value.asset === 'string' ? value.asset.trim() : ''
  return project.length > 0 && asset.length > 0 ? { project, asset } : null
}

/** Strip trailing slashes from the configured provider URL. */
function trimSlashes(value) {
  return String(value ?? '').trim().replace(/\/+$/, '')
}

/** Wait for one polling interval, honouring cancellation. */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'))
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}

/** Gallery file extension: the stored name wins, then the media subtype. */
function extensionOf(ref) {
  const fromName = /\.([a-z0-9]+)$/i.exec(String(ref?.name ?? ''))
  if (fromName !== null) return fromName[1].toLowerCase()
  return extensionFor(ref?.mediaType)
}

/** File extension for one media type, with the familiar JPEG spelling. */
function extensionFor(mediaType) {
  const subtype = String(mediaType ?? '').split('/')[1]
  return subtype === 'jpeg' ? 'jpg' : (subtype ?? 'bin')
}

/**
 * Encoded width and height of an image, read from its own header. The host
 * attachment service used to normalize and report these; a plugin-owned file
 * is stored verbatim, so the gallery sidecar reads them here instead.
 * @returns `{ width, height }`, or null when the format is not readable.
 */
function imageDimensions(data, mediaType) {
  const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data)
  const kind = String(mediaType ?? '').split('/')[1]
  if (kind === 'png' && bytes.length >= 24) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
  }
  if (kind === 'gif' && bytes.length >= 10) {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
  }
  if (kind === 'webp' && bytes.length >= 30 && bytes.toString('ascii', 0, 4) === 'RIFF') {
    const chunk = bytes.toString('ascii', 12, 16)
    if (chunk === 'VP8X') {
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 }
    }
    if (chunk === 'VP8 ' && bytes.length >= 30) {
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff }
    }
    if (chunk === 'VP8L' && bytes.length >= 25) {
      const bits = bytes.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
  }
  if (kind === 'jpeg' || bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = bytes[offset + 1]
      const length = bytes.readUInt16BE(offset + 2)
      const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)
      if (isFrame) {
        return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) }
      }
      offset += 2 + Math.max(length, 2)
    }
  }
  return null
}

/** Folder of the tool that produces one media kind. */
const TOOL_CATEGORY = {
  image_generate: 'Images',
  speech_generate: 'Audio',
  video_generate: 'Video',
}

/** Folder used before the split into Images, Audio, and Video. */
const LEGACY_FOLDERS = { image: 'Images', speech: 'Audio', video: 'Video' }

/** Gallery folder for one media type. */
function folderOf(mediaType) {
  const kind = String(mediaType ?? '')
  if (kind.startsWith('audio/')) return 'Audio'
  if (kind.startsWith('video/')) return 'Video'
  return 'Images'
}

/** Folder of one tool call, falling back to its media type. */
function categoryOf(tool, mediaType) {
  return TOOL_CATEGORY[String(tool ?? '')] ?? folderOf(mediaType)
}

/**
 * Create the three media folders and move anything still living in the old
 * per-tool folders (`image`, `speech`, `video`) into them. Idempotent, and safe
 * to call before any library read or write.
 */
async function migrateLibrary(dir) {
  for (const folder of LIBRARY_FOLDERS) {
    await fs.mkdir(path.join(dir, folder), { recursive: true })
  }
  let entries = []
  try {
    entries = await fs.readdir(dir)
  } catch {
    return
  }
  for (const entry of entries) {
    const target = LEGACY_FOLDERS[entry]
    if (target === undefined) continue
    const source = path.join(dir, entry)
    const destination = path.join(dir, target)
    const samePath = CASE_INSENSITIVE_FS
      ? source.toLowerCase() === destination.toLowerCase()
      : source === destination
    if (samePath) {
      // A case-only rename: go through a staging name, then settle.
      if (entry !== target) {
        const staged = path.join(dir, `.migrate-${process.pid}-${Date.now()}`)
        try {
          await fs.rename(source, staged)
          await fs.rename(staged, destination)
        } catch {
          // A failed case rename leaves the folder readable under either name.
        }
      }
      continue
    }
    let files = []
    try {
      files = await fs.readdir(source)
    } catch {
      continue
    }
    for (const file of files) {
      try {
        await fs.rename(path.join(source, file), path.join(destination, file))
      } catch {
        // A file already present in the destination keeps its copy.
      }
    }
    try {
      await fs.rmdir(source)
    } catch {
      // Leave a folder that still holds something we could not move.
    }
  }
}

/** `2026-12-05T19:54:18Z` to `20261205-195418`, in the host's local time. */
function stamp(now) {
  const d = new Date(now)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-`
    + `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** Decode a data URL or bare base64 payload into bytes and a media type. */
function decodeImagePayload(payload, declaredMediaType) {
  if (typeof payload !== 'string' || payload.length === 0) {
    throw new Error('The provider returned an empty image payload.')
  }
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(payload)
  if (match === null) {
    return { data: Buffer.from(payload, 'base64'), mediaType: declaredMediaType ?? 'image/png' }
  }
  const mediaType = match[1] ?? declaredMediaType ?? 'image/png'
  const body = match[3]
  const data = match[2] === ';base64' ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'utf8')
  return { data, mediaType }
}

/** Read a provider error body without letting a malformed one mask the status. */
async function describeFailure(response) {
  let detail = ''
  try {
    const text = await response.text()
    try {
      const body = JSON.parse(text)
      const message = body?.error?.message ?? body?.message ?? body?.error
      detail = typeof message === 'string' ? message : text
    } catch {
      detail = text
    }
  } catch {
    detail = ''
  }
  const trimmed = detail.trim().slice(0, 400)
  return trimmed.length > 0 ? ` HTTP ${response.status}: ${trimmed}` : ` HTTP ${response.status}.`
}

/** Defaults used when the Loader row carries no config object. */
const DEFAULT_SETTINGS = {
  baseUrl: 'https://openrouter.ai/api/v1',
  imageModel: 'google/gemini-2.5-flash-image',
  model: '',
  videoModel: 'heygen/heygen-video-1',
  speechModel: 'elevenlabs/eleven-flash-v2.5',
  musicModel: '',
  guidesAuto: true,
  promptPlanning: 'auto',
  transport: 'auto',
  apiKeyEnv: 'OPENROUTER_API_KEY',
  galleryDir: '.designer-copilot/gallery',
  defaultAspectRatio: '',
  defaultResolution: '',
  requestTimeoutMs: 180000,
  tempRetentionDays: 7,
  browserSearch: true,
  browserPath: '',
}

/**
 * Register the generation tool and the approval command.
 * @param ctx - plugin context; every registration is disposed with it.
 * @param config - provider, model, and gallery configuration.
 */
export function apply(ctx, config) {
  const settings = { ...DEFAULT_SETTINGS, ...(config !== null && typeof config === 'object' ? config : {}) }
  const baseUrl = trimSlashes(settings.baseUrl) || DEFAULT_SETTINGS.baseUrl
  /** The image model; the legacy `model` key still answers when `imageModel` is empty. */
  const model = String(settings.imageModel ?? '').trim() || String(settings.model ?? '').trim()
  const transportMode = String(settings.transport ?? 'auto').trim()
  const planningMode = String(settings.promptPlanning ?? 'auto').trim() || 'auto'
  const galleryDir = String(settings.galleryDir ?? '').trim() || DEFAULT_SETTINGS.galleryDir
  const requestTimeoutMs = Number(settings.requestTimeoutMs)
  const retentionDays = Number(settings.tempRetentionDays)
  if (!TRANSPORTS.includes(transportMode)) {
    throw new Error(`designer-copilot: transport must be one of ${TRANSPORTS.join(', ')}, got ${JSON.stringify(settings.transport)}`)
  }
  if (!PLANNING_MODES.includes(planningMode)) {
    throw new Error(`designer-copilot: promptPlanning must be one of ${PLANNING_MODES.join(', ')}, got ${JSON.stringify(settings.promptPlanning)}`)
  }
  if (model.length === 0) throw new Error('designer-copilot: imageModel must name an image model')
  if (!Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 1000) {
    throw new Error('designer-copilot: requestTimeoutMs must be an integer of at least 1000')
  }
  if (!Number.isSafeInteger(retentionDays) || retentionDays < 0) {
    throw new Error('designer-copilot: tempRetentionDays must be a non-negative integer')
  }
  /** Temporary media of unapproved generations; only the gallery is permanent. */
  const appRoot = guideRootOf(process.env)
  const tempRoot = tempRootOf(appRoot)
  const retentionMs = retentionDays * 86_400_000

  /** Per-(baseUrl, model) transport decision, cached for ten minutes. */
  const transportCache = new Map()

  /**
   * Resolve the API key for this operation. The credentials service owns the
   * reference and answers from the profile store first, then from ambient
   * sources such as the process environment; it is re-read every call, so a
   * changed credential reaches the next generation without a restart.
   */
  const apiKey = async () => {
    const ref = String(settings.apiKeyEnv ?? '').trim() || DEFAULT_SETTINGS.apiKeyEnv
    const service = ctx.get('credentials')
    if (service !== undefined && typeof service.resolve === 'function') {
      const resolved = await service.resolve(ref)
      if (typeof resolved?.value === 'string' && resolved.value.trim().length > 0) return resolved.value.trim()
    }
    const ambient = process.env[ref]
    if (typeof ambient === 'string' && ambient.trim().length > 0) return ambient.trim()
    throw new Error(
      `Image generation needs an API key: no credential is configured for ${ref}.`
      + ` Set it in the provider settings, or add ${ref}=... to $DSH_HOME/.env and restart.`,
    )
  }

  const authHeaders = async () => ({ authorization: `Bearer ${await apiKey()}` })

  /** Combine the call signal with the configured deadline. */
  const deadline = (signal) => {
    try {
      return AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)])
    } catch {
      return signal
    }
  }

  /** Combine the call signal with an explicit budget, for the long phases. */
  const bounded = (signal, ms) => {
    try {
      return AbortSignal.any([signal, AbortSignal.timeout(ms)])
    } catch {
      return signal
    }
  }

  /** Ask the provider catalog whether this model is served by the images API. */
  const probeTransport = async (modelName, signal) => {
    const cacheKey = `${baseUrl}|${modelName}`
    const cached = transportCache.get(cacheKey)
    if (cached !== undefined && Date.now() - cached.at < IMAGES_CACHE_MS) return cached.transport
    let transport = 'chat'
    try {
      const response = await fetch(`${baseUrl}/images/models`, { headers: await authHeaders(), signal })
      if (response.ok) {
        const body = await response.json()
        const ids = Array.isArray(body?.data) ? body.data.map((entry) => entry?.id) : []
        if (ids.includes(modelName)) transport = 'images'
      }
    } catch {
      // An unreachable catalog is not evidence either way; `chat` plus the
      // fallback below covers the image-only case.
    }
    transportCache.set(cacheKey, { transport, at: Date.now() })
    return transport
  }

  /** The model currently configured for one category. */
  const currentModelOf = (category) => {
    const key = CATEGORIES[category]?.settingKey
    if (key === undefined) return ''
    const value = String(settings[key] ?? '').trim()
    return value.length > 0 ? value : ''
  }

  /** Catalogue, declared capabilities, and the application-level guide store. */
  const media = createMedia({
    baseUrl,
    apiKey,
    guideRoot: appRoot,
    fetchImpl: (url, init) => fetch(url, init),
    llmOf: () => ctx.get('llm') ?? null,
    selectionOf: () => {
      const defaults = ctx.get('agentDefaultModel')
      if (defaults === undefined || typeof defaults.currentSelection !== 'function') return null
      const selection = defaults.currentSelection()
      return selection !== null && typeof selection?.provider === 'string' && typeof selection?.model === 'string'
        ? { provider: selection.provider, model: selection.model }
        : null
    },
    now: () => Date.now(),
  })

  /**
   * Plan one generation: the prompt the model receives and the settings that
   * fit where the media is going. Best effort by design — an unavailable model
   * or an unusable answer degrades to deterministic settings, and the
   * generation still runs.
   */
  const planFor = async ({ category, model: target, capabilities, brief, context, fixed, signal }) => {
    if (planningMode === 'off') {
      const settings = {}
      for (const key of ['resolution', 'aspectRatio', 'voice', 'format']) {
        const value = typeof fixed?.[key] === 'string' ? fixed[key].trim() : ''
        if (value.length > 0) settings[key] = value
      }
      if (Number.isFinite(fixed?.duration)) settings.duration = fixed.duration
      if (Number.isFinite(fixed?.speed)) settings.speed = fixed.speed
      if (typeof fixed?.generateAudio === 'boolean') settings.generateAudio = fixed.generateAudio
      return { prompt: brief, settings, reason: 'Prompt planning is off.', source: 'off', by: null }
    }
    const guide = target.length > 0 ? (await media.readGuide(category, target))?.markdown ?? null : null
    return planMedia({
      media,
      category,
      model: target,
      capabilities,
      guide,
      brief,
      context,
      fixed,
      signal,
    })
  }

  /** The prompt-and-settings record stored with one item. */
  const planRecordOf = (plan) => ({
    source: plan.source,
    by: plan.by,
    reason: plan.reason,
    settings: plan.settings,
  })

  /** `POST /images`: the dedicated image API (Seedream and family). */
  const requestImages = async (args, signal) => {
    const body = { model: args.model, prompt: args.prompt, n: args.count, response_format: 'b64_json' }
    if (args.aspectRatio) body.aspect_ratio = args.aspectRatio
    if (args.resolution) body.resolution = args.resolution
    const response = await fetch(`${baseUrl}/images`, {
      method: 'POST',
      headers: { ...(await authHeaders()), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw new Error(`Image request failed.${await describeFailure(response)}`)
    const payload = await response.json()
    const rows = Array.isArray(payload?.data) ? payload.data : []
    const images = []
    for (const row of rows) {
      if (typeof row?.b64_json === 'string' && row.b64_json.length > 0) {
        images.push(decodeImagePayload(row.b64_json, row.media_type))
      } else if (typeof row?.url === 'string') {
        const download = await fetch(row.url, { signal })
        if (!download.ok) throw new Error(`Could not download the generated image (HTTP ${download.status}).`)
        const buffer = Buffer.from(await download.arrayBuffer())
        images.push({ data: buffer, mediaType: row.media_type ?? download.headers.get('content-type') ?? 'image/png' })
      }
    }
    return { images, costUsd: payload?.usage?.cost ?? null }
  }

  /** `POST /chat/completions` with image output: models called as LLMs. */
  const requestChat = async (args, signal) => {
    const body = {
      model: args.model,
      messages: [{ role: 'user', content: [{ type: 'text', text: args.prompt }] }],
      modalities: ['image', 'text'],
    }
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { ...(await authHeaders()), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw new Error(`Image request failed.${await describeFailure(response)}`)
    const payload = await response.json()
    const message = payload?.choices?.[0]?.message ?? {}
    const images = []
    const sources = Array.isArray(message.images) ? message.images : []
    for (const source of sources) {
      const url = source?.image_url?.url ?? source?.url
      if (typeof url === 'string' && url.length > 0) images.push(decodeImagePayload(url, null))
    }
    if (images.length === 0 && Array.isArray(message.content)) {
      for (const part of message.content) {
        const url = part?.image_url?.url
        if (part?.type === 'image_url' && typeof url === 'string') images.push(decodeImagePayload(url, null))
      }
    }
    if (images.length === 0) {
      const text = typeof message.content === 'string' ? message.content.slice(0, 300) : ''
      throw new Error(
        'The model answered without an image.'
        + (text.length > 0 ? ` It said: ${text}` : '')
        + ' Check that the model emits images and that the transport is right.',
      )
    }
    return { images, costUsd: payload?.usage?.cost ?? null }
  }

  /** Try the detected transport, then the other one once on a compatibility rejection. */
  const generate = async (args, signal) => {
    const target = typeof args.model === 'string' && args.model.length > 0 ? args.model : model
    const request = { ...args, model: target }
    const primary = transportMode === 'auto' ? await probeTransport(target, signal) : transportMode
    const run = (transport) => (transport === 'images' ? requestImages(request, signal) : requestChat(request, signal))
    try {
      return { ...(await run(primary)), transport: primary }
    } catch (error) {
      if (transportMode !== 'auto' || signal.aborted) throw error
      const other = primary === 'images' ? 'chat' : 'images'
      try {
        return { ...(await run(other)), transport: other }
      } catch {
        throw error
      }
    }
  }

  /**
   * One speech request: the bytes and the media type the provider answered.
   * Shared by the tool and by the library's regenerate action.
   */
  const speak = async ({ model: speechModel, text, voice, format = 'mp3', speed }, signal) => {
    const body = { model: speechModel, input: text, response_format: format, voice }
    if (Number.isFinite(speed)) body.speed = speed
    const response = await fetch(`${baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { ...(await authHeaders()), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
    if (!response.ok) throw new Error(`Speech request failed.${await describeFailure(response)}`)
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length === 0) throw new Error('The provider returned empty audio.')
    const mediaType = (response.headers.get('content-type') ?? MIME_BY_EXTENSION[format] ?? 'audio/mpeg').split(';')[0]
    return { bytes, mediaType }
  }

  /**
   * One video job: submit, poll, download. Shared by the tool and by the
   * library's regenerate action, which has no tool deadline to lean on.
   */
  const renderVideo = async ({ model: videoModel, prompt, duration, resolution, aspectRatio, generateAudio, frames = [] }, signal) => {
    const body = { model: videoModel, prompt }
    if (Number.isFinite(duration)) body.duration = duration
    if (typeof resolution === 'string' && resolution.length > 0) body.resolution = resolution
    if (typeof aspectRatio === 'string' && aspectRatio.length > 0) body.aspect_ratio = aspectRatio
    if (typeof generateAudio === 'boolean') body.generate_audio = generateAudio
    if (frames.length > 0) body.frame_images = frames
    const submit = await fetch(`${baseUrl}/videos`, {
      method: 'POST',
      headers: { ...(await authHeaders()), 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal,
    })
    if (!submit.ok) throw new Error(`Video request failed.${await describeFailure(submit)}`)
    let job = await submit.json()
    const pollUrl = typeof job?.polling_url === 'string' ? job.polling_url : ''
    if (pollUrl.length === 0) throw new Error('The provider answered without a polling URL.')
    const giveUpAt = Date.now() + 12 * 60_000
    while (job.status !== 'completed') {
      if (job.status === 'failed' || job.status === 'cancelled' || job.status === 'expired') {
        throw new Error(`Video generation ${job.status}${typeof job.error === 'string' ? `: ${job.error}` : '.'}`)
      }
      if (Date.now() > giveUpAt) throw new Error('Video generation did not finish within 12 minutes.')
      await sleep(10_000, signal)
      const poll = await fetch(pollUrl, {
        headers: await authHeaders(),
        redirect: 'error',
        signal,
      })
      if (!poll.ok) throw new Error(`Video status request failed.${await describeFailure(poll)}`)
      job = await poll.json()
    }
    const link = Array.isArray(job.unsigned_urls) && job.unsigned_urls.length > 0
      ? job.unsigned_urls[0]
      : (Array.isArray(job.urls) && job.urls.length > 0 ? job.urls[0] : '')
    if (typeof link !== 'string' || link.length === 0) throw new Error('The finished job carries no video URL.')
    const download = await fetch(link, {
      headers: link === job.unsigned_urls?.[0] ? await authHeaders() : {},
      signal,
    })
    if (!download.ok) throw new Error(`Could not download the clip (HTTP ${download.status}).`)
    const bytes = new Uint8Array(await download.arrayBuffer())
    if (bytes.length === 0) throw new Error('The provider returned an empty clip.')
    return { bytes, job, body }
  }

  /** One small file, or empty when it does not exist yet. */
  const readFileOrEmpty = async (file) => {
    try {
      return await fs.readFile(file, 'utf8')
    } catch {
      return ''
    }
  }

  /** Research the market of one project and record it; a failure skips the phase. */
  const runResearch = async (root, project, signal, topic = '') => {
    const result = await researchCompetitors({
      web: ctx.get('web') ?? null,
      complete: media.complete,
      brief: project.brief,
      topic,
      signal,
      browserSearch: settings.browserSearch === false
        ? null
        : (query, abort) => searchWithBrowser({ query, browserPath: settings.browserPath, signal: abort }),
    })
    if (!result.ok) {
      await skipPhase(root, project.id, result.reason)
      return result
    }
    await fs.writeFile(path.join(projectDirOf(root, project.id), 'research.md'), result.markdown, 'utf8')
    await setResearch(root, project.id, {
      sources: result.sources,
      summaryPath: 'research.md',
      at: new Date().toISOString(),
    })
    await advancePhase(root, project.id, 'directions')
    return result
  }

  /** Plan and render the three directions of one project. */
  const runDirections = async (root, project, signal) => {
    const research = await readFileOrEmpty(path.join(projectDirOf(root, project.id), 'research.md'))
    const specs = await planDirections({
      complete: media.complete,
      brief: project.brief,
      research,
      count: 3,
      type: project.type,
      signal,
    })
    const stored = await writeDirections({
      root,
      projectId: project.id,
      directions: specs,
      type: project.type,
      generateImage: async ({ prompt, aspectRatio, resolution }, imageSignal) => {
        const generated = await generate({ model, prompt, count: 1, aspectRatio, resolution }, imageSignal)
        const image = generated.images[0]
        if (image === undefined) throw new Error('The provider returned no image for a direction.')
        return { data: image.data, mediaType: image.mediaType }
      },
      signal,
    })
    await setDirections(root, project.id, stored)
    return stored
  }

  /** Derive and store the draft media plan of one project. */
  const runMediaPlan = async (root, project, signal) => {
    const direction = project.directions.find((entry) => entry.id === project.chosenDirection) ?? null
    if (direction === null) throw new Error('choose a direction before planning the media')
    const research = await readFileOrEmpty(path.join(projectDirOf(root, project.id), 'research.md'))
    const assets = await planMediaAssets({
      complete: media.complete,
      brief: project.brief,
      direction,
      research,
      type: project.type,
      signal,
    })
    await setMediaPlan(root, project.id, assets, false)
    return assets
  }

  /** Write the build brief of one project. */
  const runHandoff = async (root, project, signal) => {
    if (!handoffReady(project)) {
      const missing = project.mediaPlan.assets.filter((asset) => asset.status !== 'approved')
      throw new Error(`the handoff needs every asset approved; missing: ${missing.map((asset) => asset.id).join(', ')}`)
    }
    const direction = project.directions.find((entry) => entry.id === project.chosenDirection) ?? null
    const research = await readFileOrEmpty(path.join(projectDirOf(root, project.id), 'research.md'))
    // A media file may have been reorganized on disk after approval: keep the
    // stored path when it still exists, otherwise find the item by callId.
    const scanned = await scanLibrary(root, path.join(root, galleryDir))
    const rootAbs = path.resolve(root)
    const assets = []
    for (const asset of project.mediaPlan.assets) {
      let current = asset.path
      let exists = false
      if (typeof asset.path === 'string' && asset.path.length > 0) {
        const target = path.resolve(rootAbs, asset.path)
        if (target.startsWith(rootAbs + path.sep)) {
          try { exists = (await fs.stat(target)).isFile() } catch { exists = false }
        }
      }
      if (!exists && typeof asset.callId === 'string' && asset.callId.length > 0) {
        const matches = scanned.items.filter((item) => item.callId === asset.callId)
        const hit = matches.find((item) => item.path === asset.path) ?? matches[0]
        if (hit !== undefined) current = hit.path
      }
      if (current !== asset.path) await updateAsset(root, project.id, asset.id, { path: current })
      assets.push({ ...asset, path: current })
    }
    const result = await writeHandoff({
      root,
      projectId: project.id,
      project,
      research,
      direction,
      assets,
      complete: media.complete,
      signal,
    })
    await setHandoff(root, project.id, {
      briefPath: result.briefPath,
      tokensPath: result.tokensPath,
      assetsPath: result.assetsPath,
      at: new Date().toISOString(),
    })
    await advancePhase(root, project.id, 'done')
    return result
  }

  /**
   * Main directory of a Workspace, on DSH 0.4 and on earlier releases.
   *
   * DSH 0.4 removed `Workspace.path`: a Workspace now owns a saved
   * environment and names it with `defaultEnvironmentId`. Its first directory
   * is still the shared project root the media library belongs to. Earlier
   * releases keep that directory directly on the Workspace.
   */
  const workspaceDirectoryOf = (registry, workspace) => {
    const environments = registry?.environments
    const id = workspace?.defaultEnvironmentId
    if (typeof environments?.mainDirectory === 'function' && typeof id === 'string' && id.length > 0) {
      try {
        const directory = environments.mainDirectory(id)
        if (typeof directory === 'string' && directory.length > 0) return directory
      } catch {
        // Fall through to the directory stored by an earlier DSH release.
      }
    }
    return typeof workspace?.path === 'string' ? workspace.path : ''
  }

  /**
   * The workspace a Session belongs to, so the media library is shared by
   * every Session of that workspace even when a Session's directory is a
   * subdirectory of it. Falls back to the Session directory when the
   * directory is not registered as a workspace.
   */
  const workspaceRootOf = async (session, cwd) => {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined) return cwd
    try {
      if (typeof registry.resolveByPath === 'function') {
        const exact = await registry.resolveByPath(cwd)
        const directory = workspaceDirectoryOf(registry, exact)
        if (directory.length > 0) return directory
      }
      const list = typeof registry.list === 'function' ? registry.list() : []
      const normalized = path.resolve(cwd)
      let best = null
      for (const workspace of Array.isArray(list) ? list : []) {
        const directory = workspaceDirectoryOf(registry, workspace)
        if (directory.length === 0) continue
        const root = path.resolve(directory)
        if (normalized === root || normalized.startsWith(root + path.sep)) {
          if (best === null || root.length > best.length) best = root
        }
      }
      return best ?? cwd
    } catch {
      return cwd
    }
  }

  /** The workspace root and the media library directory inside it. */
  const libraryOf = async (agent, signal) => {
    const cwd = await ctx.workingDirectory.ensure(agent, signal)
    const root = await workspaceRootOf(agent.session, cwd)
    const dir = path.join(root, galleryDir)
    await migrateLibrary(dir)
    return { root, dir }
  }

  /** The registered workspace an id names, or undefined. */
  const workspaceById = (workspaceId) => {
    const registry = ctx.get('workspaceRegistry')
    if (registry === undefined || typeof registry.get !== 'function') return undefined
    if (typeof workspaceId !== 'string' || workspaceId.length === 0) return undefined
    try {
      return registry.get(workspaceId)
    } catch {
      return undefined
    }
  }

  /** One library file from a workspace-relative path, or null when it escapes the library. */
  const libraryPathOf = (root, dir, relative) => {
    const target = path.resolve(root, String(relative ?? ''))
    if (!target.startsWith(dir + path.sep)) return null
    return target
  }

  /** Every approved item of one library, newest first. */
  const libraryItemsOf = async (root, dir) => {
    const { items } = await scanLibrary(root, dir)
    return items
  }

  /** The media category (Images, Audio, Video) of one validated library path. */
  const libraryCategoryOf = (dir, target) => {
    const relative = path.relative(path.resolve(dir), path.resolve(target))
    if (relative.startsWith('..') || path.isAbsolute(relative)) return ''
    const first = relative.split(path.sep)[0]
    return LIBRARY_FOLDERS.includes(first) ? first : ''
  }

  /** Workspace-relative path with forward slashes. */
  const workspaceRelative = (root, target) => path.relative(root, target).split(path.sep).join('/')

  /** Replace one library path prefix inside a project-generated string. */
  const replaceAssetPath = (value, oldPrefix, newPrefix) => {
    if (typeof value !== 'string') return value
    if (value === oldPrefix) return newPrefix
    if (value.startsWith(oldPrefix + '/')) return newPrefix + value.slice(oldPrefix.length)
    return value
  }

  /**
   * Keep the paths recorded by design projects in step with a library move or
   * rename done from the panel: workflow.json, assets.json, and BRIEF.md.
   */
  const rewriteProjectReferences = async (root, oldPrefix, newPrefix) => {
    if (oldPrefix.length === 0 || oldPrefix === newPrefix) return
    let projects = []
    try {
      projects = await listProjects(root)
    } catch {
      return
    }
    const escaped = oldPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`${escaped}(?=/|\\s|\\||$|[)\"'>])`, 'g')
    for (const project of projects) {
      let changed = false
      for (const asset of project.mediaPlan?.assets ?? []) {
        const next = replaceAssetPath(asset.path, oldPrefix, newPrefix)
        if (next === asset.path) continue
        await updateAsset(root, project.id, asset.id, { path: next })
        changed = true
      }
      if (!changed) continue
      const projectDir = projectDirOf(root, project.id)
      try {
        const manifestPath = path.join(projectDir, 'assets.json')
        const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
        if (Array.isArray(manifest?.assets)) {
          let dirty = false
          manifest.assets = manifest.assets.map((asset) => {
            const next = replaceAssetPath(asset?.path, oldPrefix, newPrefix)
            if (next === asset?.path) return asset
            dirty = true
            return { ...asset, path: next }
          })
          if (dirty) await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
        }
      } catch {
        // No handoff manifest yet: nothing to update.
      }
      try {
        const briefPath = path.join(projectDir, 'BRIEF.md')
        const brief = await fs.readFile(briefPath, 'utf8')
        const next = brief.replace(pattern, newPrefix)
        if (next !== brief) await fs.writeFile(briefPath, next, 'utf8')
      } catch {
        // No build brief yet: nothing to update.
      }
    }
  }

  /**
   * Every gallery item already approved for one call, as workspace-relative
   * paths. The sidecar is the durable record: the temporary copy is deleted on
   * approval, so a second approval has to find the item in the gallery.
   */
  const approvedPathsOf = async (dir, root, callId) => {
    const found = []
    const items = await libraryItemsOf(root, dir)
    for (const item of items) {
      if (item.callId === callId) found.push(item.path)
    }
    return found.sort()
  }

  /** The model-facing image tool, available to every agent. */
  const imageTool = () => ({
    name: 'image_generate',
    description: 'Generate images from a text prompt and show them in the chat. '
      + 'Use this tool for every image generation request; do not write image files with scripts. '
      + 'The user approves each image before it is saved into the workspace gallery; '
      + 'an unapproved image is discarded and never reaches the gallery. '
      + 'Use it for mockups, UI concepts, illustrations, and assets. '
      + 'The plugin refines the prompt for the configured model, following its guide, and chooses the settings; '
      + 'write `prompt` as the user\'s intent, as a complete art direction: subject, composition, style, palette, and purpose. '
      + 'Pass `context` so the plugin can size the image for where it will be used; call media_guide '
      + 'when you want to read the configured model\'s own prompting rules. '
      + 'Call this tool directly, not inside run_code, so the approval card renders; the result includes '
      + 'the temporary path of each file until it is approved or discarded. '
      + 'Set approval: "auto" only when the user explicitly says approval is not needed.',
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description: 'The visual request, as one self-contained art direction.',
      },
      context: {
        type: 'string',
        description: 'Where the image will be used, in one line: the destination and its constraints '
          + '(for example "hero image of a responsive marketing website, shown at 1200px wide" or '
          + '"full-page illustration for an A4 PDF"). The plugin uses it to choose resolution and shape '
          + 'and to refine the prompt.',
      },
      aspect_ratio: {
        type: 'string',
        description: 'Requested aspect ratio such as 1:1, 16:9, 9:16, 4:3, 3:4. Omit to let the plugin choose it for the destination.',
      },
      resolution: {
        type: 'string',
        description: 'Requested resolution tier such as 1K, 2K, 4K. Omit to let the plugin choose it for the destination.',
      },
      count: {
        type: 'integer',
        description: 'How many images to generate in one call, 1 to 4. Defaults to 1.',
      },
      model: {
        type: 'string',
        description: 'Override the configured image model for this call only.',
      },
      approval: {
        type: 'string',
        enum: ['required', 'auto'],
        description: 'Set "auto" only when the user explicitly says approval is not needed '
          + '("no need to approve", "save them directly"): the media goes straight into the workspace library.',
      },
      designer_asset: {
        type: 'object',
        description: 'Link this image to a planned asset of the Designer workflow: {project, asset}. '
          + 'The asset is marked approved when the user approves the image.',
        properties: {
          project: { type: 'string' },
          asset: { type: 'string' },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['callId', 'transport', 'model', 'prompt', 'planSource', 'files'],
        properties: {
          callId: { type: 'string' },
          transport: { type: 'string' },
          model: { type: 'string' },
          prompt: { type: 'string' },
          planSource: { type: 'string' },
          approved: { type: 'boolean' },
          libraryPaths: { type: 'array', items: { type: 'string' } },
          approvalError: { type: 'string' },
          planReason: { type: 'string' },
          resolution: { type: 'string' },
          aspectRatio: { type: 'string' },
          files: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['index', 'name', 'mediaType', 'bytes', 'path'],
              properties: {
                index: { type: 'integer' },
                path: { type: 'string' },
                name: { type: 'string' },
                mediaType: { type: 'string' },
                bytes: { type: 'integer' },
                width: { type: 'integer' },
                height: { type: 'integer' },
              },
            },
          },
          costUsd: { type: 'number' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Generated ${value.files.length} image${value.files.length === 1 ? '' : 's'}`
          + ` with ${value.model} (${value.transport})`
          + `${value.resolution ? ` at ${value.resolution}` : ''}${value.aspectRatio ? ` ${value.aspectRatio}` : ''}.`
          + ' Awaiting user approval in the chat; approved images are saved in the workspace gallery.'
          + ' Unapproved media is temporary and expires.'
          + `${typeof value.files[0]?.path === 'string' ? ` Temporary file: ${value.files[0].path}.` : ''}`
          + (value.approved === true ? ` Saved directly to the library: ${(value.libraryPaths ?? []).join(', ')}.` : '')
          + (typeof value.approvalError === 'string' ? ` Auto-approval failed: ${value.approvalError}` : ''),
      }],
    },
    async execute(args, exec) {
      const brief = typeof args?.prompt === 'string' ? args.prompt.trim() : ''
      if (brief.length === 0) throw new Error('image_generate needs a non-empty prompt.')
      if (exec.agent === undefined) throw new Error('image_generate requires a Session.')
      const requested = Number.isSafeInteger(args?.count) && args.count > 0 ? Math.min(args.count, 4) : 1
      const context = typeof args?.context === 'string' ? args.context.trim().slice(0, 600) : ''
      const designerAsset = designerAssetOf(args)
      const explicitAspect = typeof args?.aspect_ratio === 'string' ? args.aspect_ratio.trim() : ''
      const explicitResolution = typeof args?.resolution === 'string' ? args.resolution.trim() : ''
      const modelOverride = typeof args?.model === 'string' ? args.model.trim() : ''
      if (modelOverride.length > 0 && modelOverride !== model) {
        throw new Error('Per-call model overrides are not supported yet; change the plugin config instead.')
      }
      const signal = deadline(exec.signal)
      // The prompt the model receives and the size of the image are chosen for
      // the destination; explicit arguments and configured defaults still win.
      const capabilities = await media.capabilitiesOf('image', model, signal)
      const plan = await planFor({
        category: 'image',
        model,
        capabilities,
        brief,
        context,
        fixed: {
          resolution: explicitResolution || String(settings.defaultResolution ?? '').trim(),
          aspectRatio: explicitAspect || String(settings.defaultAspectRatio ?? '').trim(),
        },
        signal: exec.signal,
      })
      const request = {
        prompt: plan.prompt,
        count: requested,
        aspectRatio: plan.settings.aspectRatio ?? '',
        resolution: plan.settings.resolution ?? '',
      }
      const { images, costUsd, transport } = await generate(request, signal)
      if (images.length === 0) throw new Error('The provider returned no images.')
      // The agent names and describes each asset when the file is created, so
      // the library starts with usable properties instead of a filename.
      const files = await Promise.all(images.map(async (image) => {
        if (!MEDIA_TYPES.has(image.mediaType)) {
          throw new Error(`Unsupported image format ${image.mediaType}; the gallery accepts PNG, JPEG, WebP, and GIF.`)
        }
        const dimensions = imageDimensions(image.data, image.mediaType)
        const properties = await media.describeMedia(plan.prompt, image.mediaType, AbortSignal.timeout(20_000))
        return {
          data: image.data,
          extension: extensionFor(image.mediaType),
          mediaType: image.mediaType,
          label: `${slugify(brief)}.${extensionFor(image.mediaType)}`,
          title: properties.name,
          description: properties.description,
          ...(dimensions === null ? {} : { width: dimensions.width, height: dimensions.height }),
        }
      }))
      const callId = String(exec.callId)
      const stored = await writeCall(tempRoot, callId, {
        tool: 'image_generate',
        sessionId: sessionIdOf(exec),
        model,
        transport,
        prompt: plan.prompt,
        brief,
        context,
        plan: planRecordOf(plan),
        designerAsset,
        createdAt: Date.now(),
      }, files)
      const auto = await autoSaveIfAsked(args, callId, exec)
      return {
        callId,
        transport,
        model,
        prompt: plan.prompt,
        planSource: plan.source,
        planReason: plan.reason,
        ...(typeof plan.settings.resolution === 'string' ? { resolution: plan.settings.resolution } : {}),
        ...(typeof plan.settings.aspectRatio === 'string' ? { aspectRatio: plan.settings.aspectRatio } : {}),
        files: stored.files.map((file) => ({
          index: file.index,
          name: file.label || file.name,
          mediaType: file.mediaType,
          bytes: file.bytes,
          path: file.path,
          ...(file.width === null ? {} : { width: file.width }),
          ...(file.height === null ? {} : { height: file.height }),
        })),
        ...(typeof costUsd === 'number' ? { costUsd } : {}),
        ...(auto?.kind === 'success' ? { approved: true, libraryPaths: auto.paths ?? [] } : {}),
        ...(auto !== null && auto.kind !== 'success' ? { approvalError: auto.text } : {}),
      }
    },
  })

  /** The model-facing speech tool, available to every agent. */
  const speechTool = () => ({
    name: 'speech_generate',
    description: 'Synthesize speech from text and show the audio in the chat. '
      + 'Use this tool for every speech or audio generation request; do not synthesize audio with local tools or scripts. '
      + 'The user approves each clip before it is saved; an unapproved clip is discarded. '
      + 'Use it for narration, voice-over, and spoken previews. '
      + 'The plugin may adjust the text for natural speech and choose voice, pace, and container from `context`; '
      + 'write `text` as the words the user wants spoken. '
      + 'Pass `context` so the plugin can pick the voice, pace, and container for where the clip will be used; '
      + 'call media_guide when you want to read the configured model\'s own rules. '
      + 'Call this tool directly, not inside run_code, so the approval card renders; the result includes '
      + 'the temporary path of the file until it is approved or discarded. '
      + 'Set approval: "auto" only when the user explicitly says approval is not needed.',
    parameters: {
      text: {
        type: 'string',
        required: true,
        description: 'The words to speak, as the user wants them said.',
      },
      context: {
        type: 'string',
        description: 'Where the clip will be used, in one line: the destination and its constraints '
          + '(for example "narration of a product video, calm and clear" or "phone greeting, short and warm"). '
          + 'The plugin uses it to choose voice, pace, and format, and to refine the text for speech.',
      },
      voice: {
        type: 'string',
        description: 'A voice the model declares, for example george or sarah. Omit to let the plugin choose one of the declared voices.',
      },
      speed: {
        type: 'number',
        description: 'Speaking rate, usually 0.25 to 4. Omit for the provider value.',
      },
      format: {
        type: 'string',
        description: 'Audio container: mp3, wav, pcm, opus. Defaults to mp3.',
      },
      approval: {
        type: 'string',
        enum: ['required', 'auto'],
        description: 'Set "auto" only when the user explicitly says approval is not needed '
          + '("no need to approve", "save them directly"): the media goes straight into the workspace library.',
      },
      designer_asset: {
        type: 'object',
        description: 'Link this clip to a planned asset of the Designer workflow: {project, asset}.',
        properties: {
          project: { type: 'string' },
          asset: { type: 'string' },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['callId', 'model', 'voice', 'mediaType', 'name', 'bytes', 'prompt', 'planSource', 'path'],
        properties: {
          callId: { type: 'string' },
          model: { type: 'string' },
          voice: { type: 'string' },
          mediaType: { type: 'string' },
          name: { type: 'string' },
          bytes: { type: 'integer' },
          path: { type: 'string' },
          prompt: { type: 'string' },
          planSource: { type: 'string' },
          approved: { type: 'boolean' },
          libraryPaths: { type: 'array', items: { type: 'string' } },
          approvalError: { type: 'string' },
          planReason: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Generated ${value.mediaType} speech with ${value.model}. Awaiting user approval in the chat; `
          + 'unapproved audio is temporary and expires.'
          + `${typeof value.path === 'string' ? ` Temporary file: ${value.path}.` : ''}`
          + (value.approved === true ? ` Saved directly to the library: ${(value.libraryPaths ?? []).join(', ')}.` : '')
          + (typeof value.approvalError === 'string' ? ` Auto-approval failed: ${value.approvalError}` : ''),
      }],
    },
    async execute(args, exec) {
      const brief = typeof args?.text === 'string' ? args.text.trim() : ''
      if (brief.length === 0) throw new Error('speech_generate needs non-empty text.')
      if (exec.agent === undefined) throw new Error('speech_generate requires a Session.')
      const speechModel = currentModelOf('speech')
      if (speechModel.length === 0) {
        throw new Error('No speech model is configured: choose one in the Designer Copilot settings.')
      }
      const context = typeof args?.context === 'string' ? args.context.trim().slice(0, 600) : ''
      const designerAsset = designerAssetOf(args)
      const explicitVoice = typeof args?.voice === 'string' ? args.voice.trim() : ''
      const explicitFormat = typeof args?.format === 'string' ? args.format.trim() : ''
      const explicitSpeed = Number.isFinite(args?.speed) ? args.speed : undefined
      const declared = await media.capabilitiesOf('speech', speechModel, deadline(exec.signal))
      const voices = Array.isArray(declared?.voices) ? declared.voices : []
      // The planner may adjust the script for speech and choose voice, pace,
      // and container; an explicit argument always wins.
      const plan = await planFor({
        category: 'speech',
        model: speechModel,
        capabilities: declared,
        brief,
        context,
        fixed: { voice: explicitVoice, speed: explicitSpeed, format: explicitFormat },
        signal: exec.signal,
      })
      const spoken = plan.prompt
      const format = plan.settings.format || 'mp3'
      let voice = plan.settings.voice || ''
      if (voice.length === 0) {
        if (voices.length === 0) {
          throw new Error(
            `${speechModel} requires an explicit voice and declares none in the catalogue; `
            + 'pick a speech model that lists voices.',
          )
        }
        voice = voices[0]
      } else if (voices.length > 0 && !voices.includes(voice)) {
        throw new Error(
          `${speechModel} does not declare the voice "${voice}". Declared voices: ${voices.slice(0, 12).join(', ')}`
          + `${voices.length > 12 ? `, and ${voices.length - 12} more` : ''}.`,
        )
      }
      const speed = plan.settings.speed
      // A planned pace is only sent when the model declares the control; an
      // explicit argument is always the caller's decision.
      const speedDeclared = declared?.speed !== null && declared?.speed !== undefined
      const sendSpeed = Number.isFinite(speed) && (speedDeclared || explicitSpeed !== undefined) ? speed : undefined
      const { bytes, mediaType } = await speak({
        model: speechModel,
        text: spoken,
        voice,
        format,
        speed: sendSpeed,
      }, deadline(exec.signal))
      const name = `speech-${slugify(brief).slice(0, 32) || 'clip'}.${format}`
      const callId = String(exec.callId)
      const properties = await media.describeMedia(spoken, mediaType, AbortSignal.timeout(20_000))
      const stored = await writeCall(tempRoot, callId, {
        tool: 'speech_generate',
        sessionId: sessionIdOf(exec),
        model: speechModel,
        transport: '/audio/speech',
        prompt: spoken,
        brief,
        context,
        plan: planRecordOf(plan),
        designerAsset,
        voice: voice.length > 0 ? voice : 'default',
        createdAt: Date.now(),
      }, [{
        data: bytes,
        extension: format,
        mediaType,
        label: name,
        title: properties.name,
        description: properties.description,
      }])
      const file = stored.files[0]
      const auto = await autoSaveIfAsked(args, callId, exec)
      return {
        callId,
        model: speechModel,
        voice: stored.voice,
        mediaType,
        name: file.label || file.name,
        bytes: file.bytes,
        path: file.path,
        prompt: spoken,
        planSource: plan.source,
        planReason: plan.reason,
        ...(auto?.kind === 'success' ? { approved: true, libraryPaths: auto.paths ?? [] } : {}),
        ...(auto !== null && auto.kind !== 'success' ? { approvalError: auto.text } : {}),
      }
    },
  })

  /** The model-facing video tool, available to every agent. */
  const videoTool = () => ({
    name: 'video_generate',
    description: 'Generate a video from a prompt and show it in the chat. This is a long job: usually one to three minutes. '
      + 'Use this tool for every video generation request; do not render clips with scripts. '
      + 'The user approves each clip before it is saved; an unapproved clip is discarded. '
      + 'Write the prompt as a complete shot: subject, action, camera movement, lighting, and style. '
      + 'The plugin refines it for the configured model, following its guide, and chooses duration, resolution, '
      + 'shape, and audio from `context`. '
      + 'Pass `context` so the plugin can size the clip for where it will be used; call media_guide when you '
      + 'want to read the configured model\'s own rules (supported durations, resolutions, aspect ratios, audio, frames). '
      + 'Call this tool directly, not inside run_code, so the approval card renders; the result includes '
      + 'the temporary path of the clip until it is approved or discarded. '
      + 'Set approval: "auto" only when the user explicitly says approval is not needed.',
    timeoutMs: 900000,
    parameters: {
      prompt: {
        type: 'string',
        required: true,
        description: 'The shot, written as one complete direction.',
      },
      context: {
        type: 'string',
        description: 'Where the clip will be used, in one line: the destination and its constraints '
          + '(for example "background loop for a product landing page, muted" or "vertical story for social"). '
          + 'The plugin uses it to choose duration, resolution, shape, and audio, and to refine the prompt.',
      },
      duration: {
        type: 'number',
        description: 'Clip length in seconds. Must be one the model declares; omitted uses its shortest.',
      },
      resolution: {
        type: 'string',
        description: 'Output resolution such as 720p or 1080p. Must be one the model declares.',
      },
      aspect_ratio: {
        type: 'string',
        description: 'Output shape such as 16:9 or 9:16. Must be one the model declares.',
      },
      generate_audio: {
        type: 'boolean',
        description: 'Whether the clip should carry generated audio, when the model can.',
      },
      first_frame_url: {
        type: 'string',
        description: 'An image URL anchoring the first frame, when the model accepts one.',
      },
      last_frame_url: {
        type: 'string',
        description: 'An image URL anchoring the last frame, when the model accepts one.',
      },
      approval: {
        type: 'string',
        enum: ['required', 'auto'],
        description: 'Set "auto" only when the user explicitly says approval is not needed '
          + '("no need to approve", "save them directly"): the media goes straight into the workspace library.',
      },
      designer_asset: {
        type: 'object',
        description: 'Link this clip to a planned asset of the Designer workflow: {project, asset}.',
        properties: {
          project: { type: 'string' },
          asset: { type: 'string' },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['callId', 'model', 'jobId', 'mediaType', 'name', 'bytes', 'seconds', 'prompt', 'planSource', 'path'],
        properties: {
          callId: { type: 'string' },
          model: { type: 'string' },
          jobId: { type: 'string' },
          mediaType: { type: 'string' },
          name: { type: 'string' },
          bytes: { type: 'integer' },
          path: { type: 'string' },
          seconds: { type: 'number' },
          prompt: { type: 'string' },
          planSource: { type: 'string' },
          approved: { type: 'boolean' },
          libraryPaths: { type: 'array', items: { type: 'string' } },
          approvalError: { type: 'string' },
          planReason: { type: 'string' },
          duration: { type: 'number' },
          resolution: { type: 'string' },
          aspectRatio: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: `Generated a ${value.mediaType} clip with ${value.model} in ${Math.round(value.seconds)}s. `
          + 'Awaiting user approval in the chat; unapproved video is temporary and expires.'
          + `${typeof value.path === 'string' ? ` Temporary file: ${value.path}.` : ''}`
          + (value.approved === true ? ` Saved directly to the library: ${(value.libraryPaths ?? []).join(', ')}.` : '')
          + (typeof value.approvalError === 'string' ? ` Auto-approval failed: ${value.approvalError}` : ''),
      }],
    },
    async execute(args, exec) {
      const brief = typeof args?.prompt === 'string' ? args.prompt.trim() : ''
      if (brief.length === 0) throw new Error('video_generate needs a non-empty prompt.')
      const videoModel = currentModelOf('video')
      if (videoModel.length === 0) {
        throw new Error('No video model is configured: choose one in the Designer Copilot settings.')
      }
      const context = typeof args?.context === 'string' ? args.context.trim().slice(0, 600) : ''
      const designerAsset = designerAssetOf(args)
      const explicitDuration = Number.isFinite(args?.duration) ? args.duration : undefined
      const explicitResolution = typeof args?.resolution === 'string' ? args.resolution.trim() : ''
      const explicitAspect = typeof args?.aspect_ratio === 'string' ? args.aspect_ratio.trim() : ''
      const explicitAudio = typeof args?.generate_audio === 'boolean' ? args.generate_audio : undefined
      const caps = await media.capabilitiesOf('video', videoModel, exec.signal)
      // Explicit values are validated before planning, so an impossible call
      // never spends a planning request.
      if (explicitDuration !== undefined && Array.isArray(caps?.durations) && !caps.durations.includes(explicitDuration)) {
        throw new Error(`${videoModel} does not support ${explicitDuration}s. Supported: ${caps.durations.join(', ')}.`)
      }
      if (explicitResolution.length > 0 && Array.isArray(caps?.resolutions) && !caps.resolutions.includes(explicitResolution)) {
        throw new Error(`${videoModel} does not support ${explicitResolution}. Supported: ${caps.resolutions.join(', ')}.`)
      }
      if (explicitAspect.length > 0 && Array.isArray(caps?.aspectRatios) && !caps.aspectRatios.includes(explicitAspect)) {
        throw new Error(`${videoModel} does not support ${explicitAspect}. Supported: ${caps.aspectRatios.join(', ')}.`)
      }
      const plan = await planFor({
        category: 'video',
        model: videoModel,
        capabilities: caps,
        brief,
        context,
        fixed: {
          duration: explicitDuration,
          resolution: explicitResolution,
          aspectRatio: explicitAspect,
          generateAudio: explicitAudio,
        },
        signal: exec.signal,
      })
      const duration = Number.isFinite(plan.settings.duration)
        ? plan.settings.duration
        : (Array.isArray(caps?.durations) && caps.durations.length > 0 ? Math.min(...caps.durations) : undefined)
      const frames = []
      for (const [field, frameType] of [['first_frame_url', 'first_frame'], ['last_frame_url', 'last_frame']]) {
        const url = typeof args?.[field] === 'string' ? args[field].trim() : ''
        if (url.length === 0) continue
        const framesSupported = Array.isArray(caps?.frameImages) ? caps.frameImages : []
        if (!framesSupported.includes(frameType)) {
          throw new Error(`${videoModel} does not accept a ${frameType.replace('_', ' ')}.`)
        }
        frames.push({ type: 'image_url', image_url: { url }, frame_type: frameType })
      }
      const startedAt = Date.now()
      const rendered = await renderVideo({
        model: videoModel,
        prompt: plan.prompt,
        duration,
        resolution: plan.settings.resolution,
        aspectRatio: plan.settings.aspectRatio,
        generateAudio: plan.settings.generateAudio,
        frames,
      }, exec.signal)
      const bytes = rendered.bytes
      const job = rendered.job
      const name = `video-${slugify(brief).slice(0, 32) || 'clip'}.mp4`
      const callId = String(exec.callId)
      const properties = await media.describeMedia(plan.prompt, 'video/mp4', AbortSignal.timeout(20_000))
      const stored = await writeCall(tempRoot, callId, {
        tool: 'video_generate',
        sessionId: sessionIdOf(exec),
        model: videoModel,
        transport: '/videos',
        prompt: plan.prompt,
        brief,
        context,
        plan: planRecordOf(plan),
        designerAsset,
        createdAt: Date.now(),
      }, [{
        data: bytes,
        extension: 'mp4',
        mediaType: 'video/mp4',
        label: name,
        title: properties.name,
        description: properties.description,
      }])
      const file = stored.files[0]
      const auto = await autoSaveIfAsked(args, callId, exec)
      return {
        callId,
        model: videoModel,
        jobId: String(job.id ?? ''),
        mediaType: 'video/mp4',
        name: file.label || file.name,
        bytes: file.bytes,
        path: file.path,
        seconds: (Date.now() - startedAt) / 1000,
        prompt: plan.prompt,
        planSource: plan.source,
        planReason: plan.reason,
        ...(typeof duration === 'number' ? { duration } : {}),
        ...(typeof plan.settings.resolution === 'string' ? { resolution: plan.settings.resolution } : {}),
        ...(typeof plan.settings.aspectRatio === 'string' ? { aspectRatio: plan.settings.aspectRatio } : {}),
        ...(auto?.kind === 'success' ? { approved: true, libraryPaths: auto.paths ?? [] } : {}),
        ...(auto !== null && auto.kind !== 'success' ? { approvalError: auto.text } : {}),
      }
    },
  })

  /**
   * The read-only guide tool. The usage guide of the configured model is what
   * the agent must follow when it writes a prompt, so it is exposed as a tool
   * rather than pasted into every tool description.
   */
  const guideTool = () => ({
    name: 'media_guide',
    description: 'Read the usage guide of the media model currently configured for a category '
      + '(image, video, speech, or music). '
      + 'The generation tools apply this guide themselves when they plan a prompt; read it when you '
      + 'want to know the model\'s rules before writing the brief, or to explain them to the user. '
      + 'Omit the category to read the guides of every configured category.',
    parameters: {
      category: {
        type: 'string',
        description: 'Media category: image, video, speech, or music. Omit for every configured category.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['guides', 'missing'],
        properties: {
          guides: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['category', 'model', 'markdown'],
              properties: {
                category: { type: 'string' },
                model: { type: 'string' },
                markdown: { type: 'string' },
              },
            },
          },
          missing: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['category', 'reason'],
              properties: {
                category: { type: 'string' },
                reason: { type: 'string' },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const blocks = value.guides.map((guide) => ({
          type: 'text',
          text: `# Usage guide — ${guide.category}: ${guide.model}\n\n${guide.markdown}`,
        }))
        for (const entry of value.missing) {
          blocks.push({
            type: 'text',
            text: `Guide unavailable for ${entry.category}: ${entry.reason}`,
          })
        }
        return blocks
      },
    },
    async execute(args, exec) {
      const requested = typeof args?.category === 'string' ? args.category.trim() : ''
      if (requested.length > 0 && CATEGORIES[requested] === undefined) {
        throw new Error(`Unknown media category "${requested}"; use image, video, speech, or music.`)
      }
      const categories = requested.length > 0 ? [requested] : Object.keys(CATEGORIES)
      const guides = []
      const missing = []
      for (const category of categories) {
        const model = currentModelOf(category)
        if (model.length === 0) {
          if (requested.length > 0) {
            missing.push({
              category,
              reason: `no ${category} model is configured; choose one in the Designer Copilot settings`,
            })
          }
          continue
        }
        const cached = await media.readGuide(category, model)
        if (cached !== null) {
          guides.push({ category, model, markdown: cached.markdown })
          continue
        }
        // The guide is written the first time a model is selected; if it is
        // missing, write it now rather than sending the agent in blind.
        const result = await media.ensureGuide(category, model, deadline(exec.signal))
        if (result.ok) guides.push({ category, model, markdown: result.guide.markdown })
        else missing.push({ category, reason: result.reason })
      }
      if (guides.length === 0 && missing.length === 0) {
        throw new Error('No media model is configured; choose one in the Designer Copilot settings first.')
      }
      return { guides, missing }
    },
  })

  /**
   * The designer assistant: proposes a project workflow, runs the competitor
   * research and the visual directions, plans the media, and writes the
   * handoff. The plugin owns the state; the session agent runs the actions and
   * talks to the user.
   */
  const workflowTool = () => {
    const ACTIONS = ['propose', 'start', 'status', 'research', 'directions', 'choose_direction', 'add_directions', 'plan_media', 'confirm_media', 'handoff', 'abandon']
    const proposalSystemOf = (type) => 'You are the lead of a design studio. '
      + `You receive a brief for ${type === 'app' ? 'a mobile app' : type === 'pdf' ? 'a print document (PDF)' : 'a website'}. `
      + 'You answer with exactly one JSON object and nothing else: '
      + '{"title":"<at most five words>","summary":"<two sentences: the phases and what the user will get>",'
      + '"expectedAssets":<integer 0-8>,"notes":"<one sentence of advice>"} '
      + 'The workflow is fixed: competitor research, three visual directions, a media plan reviewed by the user, '
      + 'production with approval, then a build brief for the implementation.'

    /** The workspace root of the calling Session. */
    const workspaceRootFor = async (exec) => {
      if (exec.agent === undefined) throw new Error('designer_workflow requires a Session.')
      const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      return workspaceRootOf(exec.agent.session, cwd)
    }

    /** One project by id, or the most recent active one. */
    const projectOf = async (root, projectId) => {
      if (typeof projectId === 'string' && projectId.length > 0) {
        if (!isValidProjectId(projectId)) throw new Error(`invalid project id ${JSON.stringify(projectId)}`)
        const project = await readProject(root, projectId)
        if (project === null) throw new Error(`project ${projectId} not found`)
        return project
      }
      const projects = await listProjects(root)
      const active = projects.find((entry) => entry.phase !== 'abandoned' && entry.phase !== 'done')
      const project = active ?? projects[0]
      if (project === undefined) {
        throw new Error('no design project exists yet; call designer_workflow with action "propose" first')
      }
      return project
    }

    /** The proposal, with a deterministic fallback when no model answers. */
    const propose = async (brief, type, signal) => {
      const fallback = {
        title: brief.split(/\s+/).filter((word) => word.length > 0).slice(0, 5).join(' ') || 'New design project',
        summary: 'Competitor research, three visual directions, a reviewed media plan, production, and a build brief.',
        expectedAssets: 4,
        notes: '',
      }
      try {
        const answer = await media.complete({
          system: proposalSystemOf(type),
          user: `Project type: ${type === 'app' ? 'mobile app' : type === 'pdf' ? 'print document (PDF)' : 'website'}\n\n${brief}`,
          maxTokens: 400,
          signal,
        })
        const parsed = parseJsonObject(answer.text)
        if (parsed === null) return fallback
        return {
          title: typeof parsed.title === 'string' && parsed.title.trim().length > 0
            ? parsed.title.trim().slice(0, 120)
            : fallback.title,
          summary: typeof parsed.summary === 'string' && parsed.summary.trim().length > 0
            ? parsed.summary.trim().slice(0, 400)
            : fallback.summary,
          expectedAssets: Number.isSafeInteger(parsed.expectedAssets) && parsed.expectedAssets >= 0
            ? Math.min(parsed.expectedAssets, 8)
            : fallback.expectedAssets,
          notes: typeof parsed.notes === 'string' ? parsed.notes.trim().slice(0, 300) : '',
        }
      } catch {
        return fallback
      }
    }

    /** What the agent should do next, given the phase. */
    const nextStepOf = (project) => {
      if (project.phase === 'proposal') return 'The workflow is proposed: ask the user to accept it, then call start.'
      if (project.phase === 'research') return 'Run the competitor research with action "research".'
      if (project.phase === 'directions') return 'Propose the three directions with action "directions", then let the user choose one.'
      if (project.phase === 'media') {
        if (project.mediaPlan.confirmedAt === null) return 'Draft the media plan with action "plan_media", then let the user confirm it.'
        const done = project.mediaPlan.assets.filter((asset) => asset.status === 'approved').length
        return `Produce the planned assets one at a time (${done}/${project.mediaPlan.assets.length} approved), passing designer_asset.`
      }
      if (project.phase === 'handoff') return 'Every asset is approved: write the handoff with action "handoff".'
      if (project.phase === 'done') return 'The build brief is ready: read BRIEF.md and implement it section by section.'
      return 'This project is abandoned.'
    }

    return {
      name: 'designer_workflow',
      description: 'Run the Designer Copilot design workflow for a project. '
        + 'Use it when the user asks to design a website, a mobile app, or a print document/PDF (not a single image, video, or audio clip): '
        + 'propose the workflow first, start it only after the user accepts, then run one action per phase. '
        + 'Pass type "app" for a mobile app (portrait screens) or "pdf" for a print document (A4 pages). '
        + 'Actions: propose (brief), start, status, research, directions, choose_direction (direction), '
        + 'add_directions (mockups), plan_media, confirm_media (optional assets), handoff, abandon. '
        + 'Call it directly, as its own tool call, not inside run_code: the chat card renders only for a direct call. '
        + 'The workflow covers competitor research, three visual directions, a reviewed media plan, production one asset at a time, '
        + 'and a build brief (BRIEF.md, tokens.json, assets.json) that instructs the session agent how to implement the design. '
        + 'Pass designer_asset {project, asset} to the media tools while producing the plan.',
      timeoutMs: 300000,
      parameters: {
        action: {
          type: 'string',
          required: true,
          enum: ACTIONS,
          description: 'The workflow step to run.',
        },
        project: {
          type: 'string',
          description: 'Project id; omit to use the most recent active project.',
        },
        brief: {
          type: 'string',
          description: 'The design brief, for action "propose".',
        },
        type: {
          type: 'string',
          enum: ['website', 'app', 'pdf'],
          description: 'The recipe, for action "propose": website (default), app, or pdf (print document). '
            + 'An app renders portrait screen directions and an app handoff; a pdf renders A4 portrait pages and a document handoff.',
        },
        topic: {
          type: 'string',
          description: 'Search topic for the competitor research; omit to use the brief.',
        },
        direction: {
          type: 'string',
          description: 'Direction id chosen by the user, for action "choose_direction".',
        },
        mockups: {
          type: 'array',
          description: 'Mockups produced outside the plugin, for action "add_directions": '
            + 'each { title, rationale, source } with a workspace-relative image path.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              rationale: { type: 'string' },
              source: { type: 'string' },
            },
          },
        },
        assets: {
          type: 'array',
          description: 'The reviewed media plan, for action "confirm_media" (omit to confirm the stored draft).',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              kind: { type: 'string' },
              purpose: { type: 'string' },
              destination: { type: 'string' },
              prompt: { type: 'string' },
            },
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          required: ['action', 'ok'],
          properties: {
            action: { type: 'string' },
            ok: { type: 'boolean' },
            project: { type: 'string' },
            phase: { type: 'string' },
            title: { type: 'string' },
            summary: { type: 'string' },
            expectedAssets: { type: 'integer' },
            direction: { type: 'string' },
            sources: { type: 'array', items: { type: 'string' } },
            directions: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: true,
                properties: {
                  id: { type: 'string' },
                  title: { type: 'string' },
                  rationale: { type: 'string' },
                  imagePath: { type: 'string' },
                },
              },
            },
            assets: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: true,
                properties: {
                  id: { type: 'string' },
                  kind: { type: 'string' },
                  purpose: { type: 'string' },
                  destination: { type: 'string' },
                  prompt: { type: 'string' },
                  status: { type: 'string' },
                },
              },
            },
            handoff: {
              type: 'object',
              additionalProperties: false,
              properties: {
                briefPath: { type: 'string' },
                tokensPath: { type: 'string' },
                assetsPath: { type: 'string' },
              },
            },
            message: { type: 'string' },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: typeof value?.message === 'string' && value.message.length > 0
            ? value.message
            : `designer_workflow: ${value?.action ?? 'done'}`,
        }],
      },
      async execute(args, exec) {
        const action = typeof args?.action === 'string' ? args.action.trim() : ''
        if (!ACTIONS.includes(action)) {
          throw new Error(`unknown action ${JSON.stringify(action)}; use ${ACTIONS.join(', ')}`)
        }
        const root = await workspaceRootFor(exec)
        if (action === 'propose') {
          const brief = typeof args?.brief === 'string' ? args.brief.trim() : ''
          if (brief.length === 0) throw new Error('designer_workflow propose needs a non-empty brief')
          const type = args?.type === 'app' ? 'app' : args?.type === 'pdf' ? 'pdf' : 'website'
          const plan = await propose(brief, type, deadline(exec.signal))
          const project = await createProject(root, { type, title: plan.title, brief, proposal: plan })
          return {
            action,
            ok: true,
            project: project.id,
            phase: project.phase,
            title: project.title,
            summary: plan.summary,
            expectedAssets: plan.expectedAssets,
            message: `Proposed "${project.title}" (${project.id}): ${plan.summary} Ask the user to accept the workflow; call start only after acceptance.`,
          }
        }
        const project = await projectOf(root, args?.project)
        if (action === 'start') {
          if (project.phase !== 'proposal') {
            return {
              action,
              ok: true,
              project: project.id,
              phase: project.phase,
              message: `Already started (${project.phase}). ${nextStepOf(project)}`,
            }
          }
          const started = await advancePhase(root, project.id, 'research')
          return {
            action,
            ok: true,
            project: started.id,
            phase: started.phase,
            message: 'Workflow started. Run the competitor research with action "research".',
          }
        }
        if (action === 'status') {
          return {
            action,
            ok: true,
            project: project.id,
            phase: project.phase,
            title: project.title,
            ...(project.chosenDirection === null ? {} : { direction: project.chosenDirection }),
            ...(project.mediaPlan.assets.length === 0 ? {} : { assets: project.mediaPlan.assets }),
            ...(project.handoff === null ? {} : { handoff: project.handoff }),
            message: `${project.title}: phase ${project.phase}. ${nextStepOf(project)}`,
          }
        }
        if (action === 'research') {
          if (project.phase !== 'research') throw new Error(`research runs in the research phase, not ${project.phase}`)
          const result = await runResearch(
            root,
            project,
            bounded(exec.signal, 180_000),
            typeof args?.topic === 'string' ? args.topic.trim() : '',
          )
          const after = await readProject(root, project.id)
          if (!result.ok) {
            return {
              action,
              ok: false,
              project: project.id,
              phase: after?.phase ?? 'directions',
              message: `Research skipped: ${result.reason}. Continue with the directions.`,
            }
          }
          return {
            action,
            ok: true,
            project: project.id,
            phase: after?.phase ?? 'directions',
            sources: result.sources,
            message: `Research saved (${result.sources.length} sources). Now propose the directions.`,
          }
        }
        if (action === 'directions') {
          if (project.phase !== 'directions') throw new Error(`directions run in the directions phase, not ${project.phase}`)
          const stored = await runDirections(root, project, bounded(exec.signal, 240_000))
          return {
            action,
            ok: true,
            project: project.id,
            phase: project.phase,
            directions: stored.map((entry) => ({
              id: entry.id,
              title: entry.title,
              rationale: entry.rationale,
              imagePath: entry.imagePath,
            })),
            message: 'Three directions are ready. Ask the user to choose one with choose_direction.',
          }
        }
        if (action === 'add_directions') {
          if (project.phase !== 'directions') throw new Error(`add_directions runs in the directions phase, not ${project.phase}`)
          const entries = Array.isArray(args?.mockups) ? args.mockups : []
          if (entries.length === 0) throw new Error('add_directions needs at least one mockup')
          const dir = path.join(projectDirOf(root, project.id), 'directions')
          await fs.mkdir(dir, { recursive: true })
          const added = []
          for (const entry of entries.slice(0, 8)) {
            const source = typeof entry?.source === 'string' ? entry.source.trim() : ''
            if (source.length === 0) throw new Error('every mockup needs a source path')
            const absolute = path.resolve(root, source)
            if (!absolute.startsWith(path.resolve(root) + path.sep)) {
              throw new Error(`mockup source must be inside the workspace: ${source}`)
            }
            const extension = path.extname(absolute).slice(1).toLowerCase()
            if (!['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extension)) {
              throw new Error(`mockup source must be an image: ${source}`)
            }
            const data = await fs.readFile(absolute)
            if (data.length > 12 * 1024 * 1024) throw new Error(`mockup is too large: ${source}`)
            const id = `agent-${project.directions.length + added.length + 1}`
            const file = `${id}.${extension === 'jpeg' ? 'jpg' : extension}`
            await fs.writeFile(path.join(dir, file), data)
            const title = typeof entry?.title === 'string' ? entry.title.trim() : ''
            added.push({
              id,
              title: title.length > 0 ? title.slice(0, 120) : `Agent mockup ${added.length + 1}`,
              rationale: typeof entry?.rationale === 'string' ? entry.rationale.trim().slice(0, 600) : '',
              imagePath: `directions/${file}`,
            })
          }
          const stored = await setDirections(root, project.id, [...project.directions, ...added])
          return {
            action,
            ok: true,
            project: project.id,
            phase: project.phase,
            directions: stored.directions.map((entry) => ({
              id: entry.id,
              title: entry.title,
              rationale: entry.rationale,
              imagePath: entry.imagePath,
            })),
            message: 'The mockups were added as directions. Ask the user to choose one with choose_direction.',
          }
        }
        if (action === 'choose_direction') {
          const direction = typeof args?.direction === 'string' ? args.direction.trim() : ''
          if (direction.length === 0) throw new Error('choose_direction needs a direction id')
          await setDirection(root, project.id, direction)
          const advanced = project.phase === 'directions' ? await advancePhase(root, project.id, 'media') : project
          return {
            action,
            ok: true,
            project: project.id,
            phase: advanced.phase,
            direction,
            message: `Direction ${direction} chosen. Now plan the media with action "plan_media".`,
          }
        }
        if (action === 'plan_media') {
          const assets = await runMediaPlan(root, project, deadline(exec.signal))
          return {
            action,
            ok: true,
            project: project.id,
            phase: project.phase,
            assets,
            message: 'Draft media plan ready. Ask the user to review it, then call confirm_media.',
          }
        }
        if (action === 'confirm_media') {
          const reviewed = Array.isArray(args?.assets) ? args.assets : undefined
          const confirmed = await confirmMediaPlan(root, project.id, reviewed)
          return {
            action,
            ok: true,
            project: project.id,
            phase: project.phase,
            assets: confirmed.mediaPlan.assets,
            message: 'Media plan confirmed. Produce the assets one at a time, passing designer_asset {project, asset} '
              + 'to image_generate, video_generate, or speech_generate.',
          }
        }
        if (action === 'handoff') {
          const result = await runHandoff(root, project, deadline(exec.signal))
          const done = await readProject(root, project.id)
          return {
            action,
            ok: true,
            project: project.id,
            phase: done?.phase ?? 'done',
            handoff: {
              briefPath: result.briefPath,
              tokensPath: result.tokensPath,
              assetsPath: result.assetsPath,
            },
            message: `Handoff written: ${result.briefPath}, ${result.tokensPath}, ${result.assetsPath}. `
              + 'Read BRIEF.md and implement it section by section.',
          }
        }
        // action === 'abandon'
        const abandoned = await abandonProject(root, project.id)
        return {
          action,
          ok: true,
          project: abandoned.id,
          phase: 'abandoned',
          message: 'Project abandoned; its files remain in the workspace.',
        }
      },
    }
  }

  // Media tools are global: whoever handles the request — the session's own
  // agent or a subagent — the result and its approval card appear in the chat
  // that asked for it, because the card is owned by the calling session.
  ctx.effect(() => {
    const disposers = [
      ctx.tools.register(imageTool()),
      ctx.tools.register(speechTool()),
      ctx.tools.register(videoTool()),
      ctx.tools.register(guideTool()),
      ctx.tools.register(workflowTool()),
    ]
    return () => { for (const dispose of disposers) if (typeof dispose === 'function') dispose() }
  })

  // The plugin cannot see the conversation, so it announces itself in the
  // prompt: a project-level design request goes through the workflow, a single
  // asset stays on the media tools.
  const WORKFLOW_PLAYBOOK = 'Designer Copilot is installed. '
    + 'When the user asks to design a website, a mobile app, or a print document/PDF '
    + '(not a single image, video, or audio clip), call designer_workflow with action "propose" before generating any media. '
    + 'Pass type "app" for a mobile app or "pdf" for a print document. '
    + 'Call designer_workflow directly, as its own tool call, not inside run_code: the chat card renders only for a direct call. '
    + 'It proposes a workflow with phases; call "start" only after the user accepts. '
    + 'A request for a single asset continues with image_generate, speech_generate, or video_generate directly.'
  // A local SAPI/ffmpeg file is not a plugin call: nothing appears in the chat
  // and nothing reaches the library, so the rule has to be in the prompt too.
  const MEDIA_POLICY = 'Media policy: when the user asks to create, record, synthesize, or generate speech, '
    + 'voice-over, narration, TTS, an image, or a video — including audio generated only as input for a transcriber '
    + 'or a test — use speech_generate, image_generate, or video_generate. '
    + 'Do not synthesize media with local tools or scripts (Windows SAPI/System.Speech, ffmpeg, sox) and do not '
    + 'write media files yourself. Call the tool directly as its own tool call, not inside run_code, so the approval '
    + 'card renders. The result includes the temporary path: the file is usable immediately (play it, transcribe it, '
    + 'embed it); approval only decides whether it stays in the workspace library. '
    + 'If the user explicitly says approval is not needed (for example "no need to approve", "save them directly", '
    + '"non c\'è bisogno di approvazione"), pass approval: "auto" on every media call: the file goes straight into '
    + 'the workspace library. '
    + 'Fall back to a local method only if the user explicitly asks for an offline/local file or another provider, '
    + 'or if the tool reports that no model is configured; say that you did.'
  ctx.inject(['systemPrompt'], (scoped) => {
    const prompt = scoped.get('systemPrompt')
    if (prompt === undefined || prompt === null || typeof prompt.section !== 'function') return
    scoped.effect(() => prompt.section({
      name: 'designer-copilot-workflow',
      order: 850,
      text: WORKFLOW_PLAYBOOK,
    }))
    scoped.effect(() => prompt.section({
      name: 'designer-copilot-media',
      order: 851,
      text: MEDIA_POLICY,
    }))
  })

  const saveCommand = async (invocation) => {
      const raw = invocation.rawInput.trim()
      const callId = raw.split(/\s+/)[0] ?? ''
      if (callId.length === 0) {
        return { kind: 'error', text: 'Usage: /designer-save <callId> [name]' }
      }
      const name = raw.slice(callId.length).trim()
      if (invocation.agent === undefined) {
        return { kind: 'error', text: 'Saving needs a Session.' }
      }
      const { root, dir } = await libraryOf(invocation.agent, invocation.signal)
      // The temporary copy is deleted on approval, so an already approved call
      // is reported from its gallery sidecar instead of failing.
      const already = await approvedPathsOf(dir, root, callId)
      if (already.length > 0) {
        await removeCall(tempRoot, callId)
        return { kind: 'success', text: `Already saved: ${already.join(', ')}` }
      }
      const meta = await readCall(tempRoot, callId)
      if (meta === null) {
        return {
          kind: 'error',
          text: `No generated media is available for call ${callId}: it was never created, or it expired.`,
        }
      }
      const createdAt = Date.now()
      const base = `${stamp(createdAt)}-${slugify(name.length > 0 ? name : (meta.prompt.length > 0 ? meta.prompt : callId))}`
      // One gallery folder per media kind, so a workspace can find its media
      // by kind instead of guessing from the extension.
      const category = categoryOf(meta.tool, meta.files[0]?.mediaType)
      const targetDir = path.join(dir, category)
      await fs.mkdir(targetDir, { recursive: true })
      const callSuffix = slugify(callId).slice(0, 24)
      const written = []
      let linked = null
      for (const file of meta.files) {
        const stored = await readCallFile(tempRoot, callId, file.index)
        if (stored === null) continue
        const suffix = meta.files.length === 1 ? '' : `-${file.index + 1}`
        const extension = extensionOf({ mediaType: file.mediaType, name: file.label })
        const target = path.join(targetDir, `${base}-${callSuffix}${suffix}.${extension}`)
        await fs.writeFile(target, stored.data)
        // The properties were assigned when the file was created; older
        // temporary files (written before that) get them here instead.
        const storedTitle = String(file.title ?? '').trim()
        const properties = storedTitle.length > 0
          ? { name: storedTitle, description: String(file.description ?? '') }
          : await media.describeMedia(meta.prompt, file.mediaType, AbortSignal.timeout(20_000))
        await fs.writeFile(
          `${target}.json`,
          `${JSON.stringify({
            callId,
            prompt: meta.prompt,
            brief: meta.brief ?? '',
            context: meta.context ?? '',
            plan: meta.plan ?? null,
            model: meta.model,
            transport: meta.transport,
            mediaType: file.mediaType,
            createdAt: new Date(createdAt).toISOString(),
            bytes: stored.data.length,
            ...(file.width === null ? {} : { width: file.width }),
            ...(file.height === null ? {} : { height: file.height }),
            name: properties.name,
            description: properties.description,
          }, null, 2)}\n`,
          'utf8',
        )
        const relative = path.relative(root, target).split(path.sep).join('/')
        if (linked === null) {
          linked = { path: relative, width: file.width ?? null, height: file.height ?? null }
        }
        written.push(relative)
      }
      if (written.length === 0) {
        await removeCall(tempRoot, callId)
        return {
          kind: 'error',
          text: `The temporary media for call ${callId} is gone; it may have expired.`,
        }
      }
      // A workflow asset is marked approved by the same gesture that saves the
      // media. A broken link never fails the approval: the file is already in
      // the gallery.
      if (meta.designerAsset !== null && typeof meta.designerAsset === 'object') {
        try {
          const projectId = String(meta.designerAsset.project ?? '')
          const assetId = String(meta.designerAsset.asset ?? '')
          if (isValidProjectId(projectId) && assetId.length > 0) {
            const project = await readProject(root, projectId)
            if (project !== null) {
              await updateAsset(root, projectId, assetId, {
                status: 'approved',
                path: linked.path,
                callId,
                ...(linked.width === null ? {} : { width: linked.width }),
                ...(linked.height === null ? {} : { height: linked.height }),
              })
              const after = await readProject(root, projectId)
              if (after !== null && handoffReady(after)) await advancePhase(root, projectId, 'handoff')
            }
          }
        } catch {
          // The media is saved; the workflow link is best effort.
        }
      }
      // Approval makes the item permanent: the temporary bytes go away now.
      await removeCall(tempRoot, callId)
      return {
        kind: 'success',
        text: `Saved ${written.length === 1 ? 'file' : `${written.length} files`} to ${written.join(', ')}`,
        paths: written,
      }
  }
  /** When the caller passed approval: "auto", save straight into the library. */
  const autoSaveIfAsked = async (args, callId, exec) => {
    if (args?.approval !== 'auto') return null
    if (exec.agent === undefined || exec.agent === null) {
      return { kind: 'error', text: 'No Session: the media stays pending.' }
    }
    try {
      return await saveCommand({ rawInput: callId, agent: exec.agent, signal: exec.signal })
    } catch (error) {
      return { kind: 'error', text: String(error && error.message ? error.message : error) }
    }
  }
  ctx.effect(() => ctx.commands.register({
    name: 'designer-save',
    description: 'Approve a generated media item (image, audio, or video) into the workspace gallery.',
    input: { hint: '<callId> [name]' },
    handler: saveCommand,
  }))

  const discardCommand = async (invocation) => {
      const callId = invocation.rawInput.trim().split(/\s+/)[0] ?? ''
      if (callId.length === 0) {
        return { kind: 'error', text: 'Usage: /designer-discard <callId>' }
      }
      const removed = await removeCall(tempRoot, callId)
      return removed
        ? { kind: 'success', text: `Discarded: the temporary media of ${callId} was deleted.` }
        : { kind: 'error', text: `No temporary media found for call ${callId}.` }
  }
  ctx.effect(() => ctx.commands.register({
    name: 'designer-discard',
    description: 'Delete the temporary media of a generated call that was not saved.',
    input: { hint: '<callId>' },
    handler: discardCommand,
  }))

  /**
   * Resolve the agent a browser request speaks for. The header utility can be
   * rendered without a Session identity, so an unknown id falls back to the
   * most recently created live agent instead of failing the whole surface.
   */
  const resolveAgent = (sessionId) => {
    const agents = ctx.get('agents')
    if (agents === undefined) return undefined
    if (typeof sessionId === 'string' && sessionId.length > 0 && typeof agents.get === 'function') {
      const found = agents.get(sessionId)
      if (found !== undefined && found !== null) return found
    }
    if (typeof agents.list === 'function') {
      const list = agents.list()
      if (Array.isArray(list) && list.length > 0) return list[list.length - 1]
    }
    return undefined
  }
  // Browser-facing reads. The page cannot call the provider or the docs
  // itself, so the Host answers its catalogue, the stored guide, and a
  // generated-on-demand guide. Routes are loopback only and never return the
  // API key.
  // The web server may publish after this plugin starts, so the routes are
  // registered from a waiting injection rather than read once.
  ctx.inject(['webServer'], (scoped) => {
    const server = scoped.get('webServer')
    if (server === undefined || typeof server.register !== 'function') return
    const reply = (body, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    })
    const disposers = []
    // The web server's resource routes answer GET and HEAD only: any other
    // method is refused with 405 before matching. Every plugin route is
    // registered as a handler instead, so POST bodies reach the resource.
    const handleResource = (resource) => async (req, res) => {
      try {
        const chunks = []
        for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        const body = Buffer.concat(chunks)
        const method = String(req.method ?? 'GET').toUpperCase()
        const origin = `http://${req.headers.host ?? '127.0.0.1'}`
        const url = new URL(String(req.url ?? '/'), origin)
        const headers = new Headers()
        for (const [key, value] of Object.entries(req.headers)) {
          if (Array.isArray(value)) {
            for (const item of value) headers.append(key, String(item))
          } else if (value !== undefined) {
            headers.set(key, String(value))
          }
        }
        const request = new Request(url, {
          method,
          headers,
          ...(method === 'GET' || method === 'HEAD' || body.length === 0 ? {} : { body }),
        })
        const response = await resource(request)
        res.statusCode = response.status
        response.headers.forEach((value, key) => { res.setHeader(key, value) })
        if (method === 'HEAD') {
          res.end()
          return
        }
        res.end(Buffer.from(await response.arrayBuffer()))
      } catch (error) {
        res.statusCode = 500
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ error: String(error && error.message ? error.message : error) }))
      }
    }
    const add = (path, resource) => {
      try {
        disposers.push(server.register({ kind: 'exact', path, handler: handleResource(resource) }))
      } catch {
        // Another route already claims this path: the surface degrades, the
        // plugin keeps working.
      }
    }
    add('/designer-copilot/models', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const category = url.searchParams.get('category') ?? 'image'
      if (CATEGORIES[category] === undefined) return reply({ error: `unknown category ${category}` })
      const current = currentModelOf(category)
      try {
        const models = await media.catalogueOf(category, AbortSignal.timeout(15_000))
        return reply({ category, models, current, transport: transportMode })
      } catch (error) {
        return reply({
          category,
          models: [],
          current,
          transport: transportMode,
          error: String(error && error.message ? error.message : error),
        })
      }
    })
    add('/designer-copilot/guide', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const category = url.searchParams.get('category') ?? 'image'
      const model = url.searchParams.get('model') ?? ''
      if (CATEGORIES[category] === undefined) return reply({ error: `unknown category ${category}` })
      if (model.length === 0) return reply({ error: 'model is required' })
      const cached = await media.readGuide(category, model)
      if (cached !== null) {
        return reply({ status: 'ready', category, model, markdown: cached.markdown, meta: cached.meta })
      }
      if (url.searchParams.get('generate') !== '1') return reply({ status: 'missing', category, model })
      const result = await media.ensureGuide(category, model, AbortSignal.timeout(120_000))
      return result.ok
        ? reply({ status: 'ready', category, model, markdown: result.guide.markdown, meta: result.guide.meta })
        : reply({ status: 'failed', category, model, reason: result.reason })
    })
    add('/designer-copilot/result', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const sessionId = url.searchParams.get('session') ?? ''
      const callId = url.searchParams.get('callId') ?? ''
      if (callId.length === 0) return reply({ error: 'callId is required' }, 400)
      const meta = await readCall(tempRoot, callId)
      if (meta !== null) {
        return reply({
          callId,
          tool: meta.tool,
          model: meta.model,
          prompt: meta.prompt,
          brief: meta.brief ?? '',
          context: meta.context ?? '',
          plan: meta.plan ?? null,
          createdAt: meta.createdAt,
          files: meta.files.map((file) => ({
            index: file.index,
            name: file.label || file.name,
            mediaType: file.mediaType,
            bytes: file.bytes,
            width: file.width,
            height: file.height,
          })),
        })
      }
      // The temporary copy is gone: report the approval, if any, instead of a
      // bare expiry. The card uses this to distinguish "saved" from "expired".
      const agent = resolveAgent(sessionId)
      let approved = []
      if (agent !== undefined && agent !== null) {
        try {
          const cwd = ctx.workingDirectory.get(agent.session)
          const root = await workspaceRootOf(agent.session, cwd)
          const dir = path.join(root, galleryDir)
          await migrateLibrary(dir)
          approved = await approvedPathsOf(dir, root, callId)
        } catch {
          approved = []
        }
      }
      return reply({ callId, expired: true, approved }, 410)
    })
    // Byte route for one temporary media file of a call.
    add('/designer-copilot/media', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const callId = url.searchParams.get('call') ?? ''
      const index = Number(url.searchParams.get('i') ?? '0')
      if (callId.length === 0 || !Number.isSafeInteger(index) || index < 0) {
        return new Response('bad request', { status: 400 })
      }
      const stored = await readCallFile(tempRoot, callId, index)
      if (stored === null) {
        return new Response('media expired', {
          status: 410,
          headers: { 'cache-control': 'no-store' },
        })
      }
      return new Response(stored.data, {
        headers: {
          'content-type': stored.file.mediaType || 'application/octet-stream',
          'content-length': String(stored.data.length),
          'cache-control': 'no-store',
        },
      })
    })

    // Media produced by any invocation — including a call nested in run_code —
    // stays pending until it is approved. The Media panel and the header badge
    // read this list for one Session.
    add('/designer-copilot/pending', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const sessionId = url.searchParams.get('session') ?? ''
      if (sessionId.length === 0) return reply({ error: 'session is required' }, 400)
      const calls = await listCalls(tempRoot)
      return reply({
        items: calls
          .filter((meta) => meta.sessionId === sessionId)
          .map((meta) => ({
            callId: meta.callId,
            tool: meta.tool,
            model: meta.model,
            createdAt: meta.createdAt,
            prompt: meta.prompt,
            files: (meta.files ?? []).map((file) => ({
              index: file.index,
              name: file.name,
              mediaType: file.mediaType,
              bytes: file.bytes,
              width: file.width,
              height: file.height,
            })),
          })),
      })
    })

    // The approved media library of one workspace: the shared, permanent view
    // of everything the user approved, readable and editable from the panel.
    const libraryFor = async (scope) => {
      const registry = ctx.get('workspaceRegistry')
      let workspace = workspaceById(scope?.workspaceId)
      let root = ''
      if (workspace !== undefined) {
        root = workspaceDirectoryOf(registry, workspace)
      } else if (typeof scope?.sessionId === 'string' && scope.sessionId.length > 0) {
        // The chat header knows only its Session: resolve the workspace from it.
        const agent = resolveAgent(scope.sessionId)
        if (agent === undefined || agent === null) return null
        try {
          const cwd = ctx.workingDirectory.get(agent.session)
          root = await workspaceRootOf(agent.session, cwd)
          if (registry !== undefined && typeof registry.resolveByPath === 'function') {
            workspace = await registry.resolveByPath(root)
          }
        } catch {
          return null
        }
      }
      if (root.length === 0) return null
      const dir = path.join(root, galleryDir)
      await migrateLibrary(dir)
      return { workspace, root, dir }
    }
    const readJsonBody = async (request) => {
      const text = await request.text()
      if (text.length > 64_000) throw new Error('request body too large')
      const body = JSON.parse(text)
      if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('invalid body')
      return body
    }
    // The model dialog writes through the plugin's own config entry: a bundle
    // installed from a workspace is not a settings namespace, so the settings
    // service has no entry to update.
    add('/designer-copilot/config', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const key = typeof body?.key === 'string' ? body.key.trim() : ''
      if (!['imageModel', 'videoModel', 'speechModel', 'musicModel'].includes(key)) {
        return reply({ error: 'unknown config key' }, 400)
      }
      const value = typeof body?.value === 'string' ? body.value.trim().slice(0, 200) : ''
      if (value.length === 0) return reply({ error: 'value is required' }, 400)
      const editor = ctx.get('configEditor')
      if (editor === undefined || editor === null || typeof editor.edit !== 'function') {
        return reply({ error: 'the config editor is unavailable' }, 503)
      }
      const entries = typeof editor.entries === 'function' ? editor.entries() : []
      const entry = entries.find((candidate) => candidate?.id === 'include:designer-copilot')
        ?? entries.find((candidate) => String(candidate?.id ?? '').includes('designer-copilot'))
      if (entry === undefined || entry === null) {
        return reply({ error: 'the plugin config entry is not available' }, 409)
      }
      // The edit reconciles the plugin, which disposes this route: answer first,
      // then persist, so the browser always sees the confirmation.
      setTimeout(() => {
        Promise.resolve(editor.edit(entry, (current) => ({ ...current, [key]: value }))).catch(() => {})
      }, 50)
      return reply({ ok: true, key, value })
    })

    // Approve and Discard act through loopback routes, not the Client command
    // bridge: the bridge is optional at runtime and stale after a plugin reload,
    // so the same gesture has to work from the Media panel and the cards.
    add('/designer-copilot/media/approve', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const sessionId = typeof body?.session === 'string' ? body.session : ''
      const callId = typeof body?.callId === 'string' ? body.callId.trim() : ''
      if (sessionId.length === 0) return reply({ error: 'session is required' }, 400)
      const agent = resolveAgent(sessionId)
      if (agent === undefined || agent === null) return reply({ error: 'unknown session' }, 404)
      if (callId.length > 0) {
        const result = await saveCommand({
          rawInput: callId,
          agent,
          signal: AbortSignal.timeout(120_000),
        })
        return reply({ ok: result.kind === 'success', ...result }, result.kind === 'success' ? 200 : 409)
      }
      // No callId: approve every pending item of this Session in one gesture.
      const calls = (await listCalls(tempRoot)).filter((meta) => meta.sessionId === sessionId)
      const failed = []
      let approved = 0
      for (const meta of calls) {
        const result = await saveCommand({
          rawInput: meta.callId,
          agent,
          signal: AbortSignal.timeout(120_000),
        })
        if (result.kind === 'success') approved += 1
        else failed.push({ callId: meta.callId, error: result.text })
      }
      if (failed.length > 0) {
        return reply({
          ok: false,
          approved,
          failed,
          error: `Approved ${approved}, ${failed.length} failed.`,
        }, 409)
      }
      return reply({
        ok: true,
        approved,
        failed: [],
        text: approved === 0 ? 'No pending media.' : `Approved ${approved}.`,
      })
    })
    add('/designer-copilot/media/discard', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const sessionId = typeof body?.session === 'string' ? body.session : ''
      const callId = typeof body?.callId === 'string' ? body.callId.trim() : ''
      if (sessionId.length === 0) return reply({ error: 'session is required' }, 400)
      if (callId.length > 0) {
        const result = await discardCommand({ rawInput: callId })
        return reply({ ok: result.kind === 'success', ...result }, result.kind === 'success' ? 200 : 404)
      }
      // No callId: discard every pending item of this Session.
      const calls = (await listCalls(tempRoot)).filter((meta) => meta.sessionId === sessionId)
      let discarded = 0
      for (const meta of calls) {
        if (await removeCall(tempRoot, meta.callId)) discarded += 1
      }
      return reply({ ok: true, discarded, text: discarded === 0 ? 'No pending media.' : `Discarded ${discarded}.` })
    })
    add('/designer-copilot/library', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const library = await libraryFor({
        workspaceId: url.searchParams.get('workspace') ?? '',
        sessionId: url.searchParams.get('session') ?? '',
      })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const { items, folders } = await scanLibrary(library.root, library.dir)
      return reply({
        workspace: library.workspace?.id ?? '',
        title: String(library.workspace?.title ?? ''),
        items,
        folders,
      })
    })
    // Folder management and media moves act on the real directories inside
    // one media category. The library module validates every path; errors
    // carry the HTTP status the panel displays.
    const libraryFolderAction = async (request, action) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await libraryFor({ workspaceId: body.workspace, sessionId: body.session })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const category = String(body.category ?? '')
      try {
        if (action === 'create') {
          const folder = await createFolder(library.dir, category, body.parent ?? '', body.name)
          return reply({ ok: true, folder })
        }
        if (action === 'rename') {
          const result = await renameFolder(library.dir, category, body.path, body.name)
          if (result.moved) {
            const oldPrefix = workspaceRelative(library.root, path.join(library.dir, category, result.from))
            const newPrefix = workspaceRelative(library.root, path.join(library.dir, category, result.path))
            await rewriteProjectReferences(library.root, oldPrefix, newPrefix)
          }
          return reply({ ok: true, from: result.from, moved: result.moved, folder: { category, path: result.path } })
        }
        const result = await deleteFolder(library.dir, category, body.path)
        return reply({ ok: true, folder: result })
      } catch (error) {
        if (error instanceof LibraryError) return reply({ error: error.message }, error.status)
        return reply({ error: String(error && error.message ? error.message : error) }, 500)
      }
    }
    add('/designer-copilot/library/folder/create', (request) => libraryFolderAction(request, 'create'))
    add('/designer-copilot/library/folder/rename', (request) => libraryFolderAction(request, 'rename'))
    add('/designer-copilot/library/folder/delete', (request) => libraryFolderAction(request, 'delete'))
    add('/designer-copilot/library/move', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await libraryFor({ workspaceId: body.workspace, sessionId: body.session })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      try {
        const result = await moveItem(library.root, library.dir, {
          category: String(body.category ?? ''),
          path: body.path,
          folder: body.folder ?? '',
        })
        if (result.moved) await rewriteProjectReferences(library.root, result.from, result.to)
        return reply({ ok: true, from: result.from, path: result.to, moved: result.moved })
      } catch (error) {
        if (error instanceof LibraryError) return reply({ error: error.message }, error.status)
        return reply({ error: String(error && error.message ? error.message : error) }, 500)
      }
    })
    add('/designer-copilot/library/file', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const library = await libraryFor({
        workspaceId: url.searchParams.get('workspace') ?? '',
        sessionId: url.searchParams.get('session') ?? '',
      })
      if (library === null) return new Response('unknown workspace', { status: 404 })
      const relative = url.searchParams.get('path') ?? ''
      const target = libraryPathOf(library.root, library.dir, relative)
      if (target === null || target.endsWith('.json')) {
        return new Response('bad path', { status: 400 })
      }
      let data = null
      try {
        data = await fs.readFile(target)
      } catch {
        return new Response('not found', { status: 404 })
      }
      // The sidecar is authoritative for the media type: a regenerated image
      // may come back in another format than the file extension suggests.
      let declaredType = ''
      try {
        const sidecar = JSON.parse(await fs.readFile(`${target}.json`, 'utf8'))
        if (typeof sidecar?.mediaType === 'string') declaredType = sidecar.mediaType
      } catch {
        // No sidecar: fall back to the extension.
      }
      const extension = String(target).split('.').pop()?.toLowerCase() ?? ''
      return new Response(data, {
        headers: {
          'content-type': declaredType.length > 0 ? declaredType : (MIME_BY_EXTENSION[extension] ?? 'application/octet-stream'),
          'content-length': String(data.length),
          'cache-control': 'no-store',
        },
      })
    })
    // Open one library item with the operating system's default application:
    // the photo viewer for images, the media player for audio and video. The
    // path is validated against the workspace library, so nothing outside it
    // can be opened.
    add('/designer-copilot/library/open', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await libraryFor({ workspaceId: body.workspace, sessionId: body.session })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      if (typeof body?.path !== 'string' || body.path.length === 0) {
        return reply({ error: 'path is required' }, 400)
      }
      const target = libraryPathOf(library.root, library.dir, body.path)
      if (target === null || target.endsWith('.json')) return reply({ error: 'bad path' }, 400)
      try {
        const stat = await fs.stat(target)
        if (!stat.isFile()) return reply({ error: 'not a file' }, 400)
      } catch {
        return reply({ error: 'not found' }, 404)
      }
      const [command, args] = process.platform === 'win32'
        ? ['explorer.exe', [target]]
        : process.platform === 'darwin'
          ? ['open', [target]]
          : ['xdg-open', [target]]
      try {
        const child = spawn(command, args, { detached: true, stdio: 'ignore' })
        child.on('error', () => {})
        child.unref()
      } catch (error) {
        return reply({
          error: `could not open the file: ${String(error && error.message ? error.message : error)}`,
        }, 500)
      }
      return reply({ ok: true })
    })
    add('/designer-copilot/library/update', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await libraryFor({ workspaceId: body.workspace, sessionId: body.session })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const target = libraryPathOf(library.root, library.dir, body.path)
      if (target === null || target.endsWith('.json')) return reply({ error: 'bad path' }, 400)
      const category = libraryCategoryOf(library.dir, target)
      if (category === '') return reply({ error: 'bad path' }, 400)
      const sidecarPath = await sidecarFor(target, path.join(library.dir, category))
      let sidecar = null
      try {
        sidecar = JSON.parse(await fs.readFile(sidecarPath ?? `${target}.json`, 'utf8'))
      } catch {
        return reply({ error: 'not found' }, 404)
      }
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : String(sidecar?.name ?? '')
      if (name.length === 0) return reply({ error: 'name is required' }, 400)
      const description = typeof body.description === 'string'
        ? body.description.trim().slice(0, 400)
        : String(sidecar?.description ?? '')
      const prompt = typeof body.prompt === 'string'
        ? body.prompt.trim().slice(0, 8000)
        : String(sidecar?.prompt ?? '')
      const updated = { ...sidecar, name, description, prompt }
      await fs.writeFile(`${target}.json`, `${JSON.stringify(updated, null, 2)}\n`, 'utf8')
      if (sidecarPath !== null && path.resolve(sidecarPath) !== path.resolve(`${target}.json`)) {
        await fs.rm(sidecarPath, { force: true }).catch(() => {})
      }
      return reply({ ok: true, path: String(body.path), name, description, prompt })
    })
    // Regenerate one approved item from an edited prompt. The stored model and
    // plan settings are reused, so the new take keeps the same destination; the
    // bytes are replaced only after the provider answered.
    add('/designer-copilot/library/regenerate', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await libraryFor({ workspaceId: body.workspace, sessionId: body.session })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const target = libraryPathOf(library.root, library.dir, body.path)
      if (target === null || target.endsWith('.json')) return reply({ error: 'bad path' }, 400)
      const topCategory = libraryCategoryOf(library.dir, target)
      if (topCategory === '') return reply({ error: 'bad path' }, 400)
      const sidecarPath = await sidecarFor(target, path.join(library.dir, topCategory))
      let sidecar = null
      try {
        sidecar = JSON.parse(await fs.readFile(sidecarPath ?? `${target}.json`, 'utf8'))
      } catch {
        return reply({ error: 'not found' }, 404)
      }
      const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 8000) : ''
      if (prompt.length === 0) return reply({ error: 'prompt is required' }, 400)
      const mediaType = String(sidecar?.mediaType ?? '')
      const folder = topCategory
      const category = mediaType.startsWith('video/') || folder === 'Video'
        ? 'video'
        : (mediaType.startsWith('audio/') || folder === 'Audio' ? 'speech' : 'image')
      const storedModel = typeof sidecar?.model === 'string' ? sidecar.model.trim() : ''
      const targetModel = storedModel.length > 0 ? storedModel : currentModelOf(category)
      if (targetModel.length === 0) return reply({ error: `no ${category} model is configured` }, 409)
      const settings = sidecar?.plan !== null && typeof sidecar?.plan === 'object'
        && sidecar.plan.settings !== null && typeof sidecar.plan.settings === 'object'
        ? sidecar.plan.settings
        : {}
      const aspectRatio = typeof settings.aspectRatio === 'string' ? settings.aspectRatio : ''
      const resolution = typeof settings.resolution === 'string' ? settings.resolution : ''
      let staged = null
      try {
        let data = null
        let producedType = mediaType
        if (category === 'image') {
          const generated = await generate({
            model: targetModel,
            prompt,
            count: 1,
            aspectRatio,
            resolution,
          }, AbortSignal.timeout(requestTimeoutMs))
          const image = generated.images[0]
          if (image === undefined) throw new Error('The provider returned no images.')
          if (!MEDIA_TYPES.has(image.mediaType)) {
            throw new Error(`Unsupported image format ${image.mediaType}; the gallery accepts PNG, JPEG, WebP, and GIF.`)
          }
          data = image.data
          producedType = image.mediaType
        } else if (category === 'speech') {
          const format = path.extname(target).slice(1).toLowerCase() || 'mp3'
          let voice = typeof sidecar?.voice === 'string' && sidecar.voice !== 'default' ? sidecar.voice : ''
          if (voice.length === 0 && typeof settings.voice === 'string') voice = settings.voice
          if (voice.length === 0) {
            const declared = await media.capabilitiesOf('speech', targetModel, AbortSignal.timeout(15_000))
            voice = Array.isArray(declared?.voices) && declared.voices.length > 0 ? declared.voices[0] : ''
          }
          if (voice.length === 0) throw new Error('No voice is recorded for this clip and the model declares none.')
          const spoken = await speak({
            model: targetModel,
            text: prompt,
            voice,
            format,
          }, AbortSignal.timeout(requestTimeoutMs))
          data = spoken.bytes
          producedType = spoken.mediaType
        } else {
          const rendered = await renderVideo({
            model: targetModel,
            prompt,
            duration: Number.isFinite(settings.duration) ? settings.duration : undefined,
            resolution,
            aspectRatio,
            generateAudio: typeof settings.generateAudio === 'boolean' ? settings.generateAudio : undefined,
          }, AbortSignal.timeout(12 * 60_000))
          data = rendered.bytes
          producedType = 'video/mp4'
        }
        // Stage then rename: a failed generation never destroys the approved
        // file, because the new bytes only land once the provider answered.
        staged = `${target}.regen-${process.pid}-${Date.now()}`
        await fs.writeFile(staged, data)
        await fs.rename(staged, target)
        staged = null
        const dimensions = category === 'image' ? imageDimensions(data, producedType) : null
        const regeneratedAt = new Date().toISOString()
        const updated = {
          ...sidecar,
          prompt,
          mediaType: producedType || sidecar?.mediaType,
          bytes: data.length,
          ...(dimensions === null ? {} : { width: dimensions.width, height: dimensions.height }),
          regeneratedAt,
          ...(typeof sidecar?.prompt === 'string' && sidecar.prompt.length > 0 && sidecar.prompt !== prompt
            ? { previousPrompt: sidecar.prompt }
            : {}),
        }
        await fs.writeFile(`${target}.json`, `${JSON.stringify(updated, null, 2)}\n`, 'utf8')
        if (sidecarPath !== null && path.resolve(sidecarPath) !== path.resolve(`${target}.json`)) {
          await fs.rm(sidecarPath, { force: true }).catch(() => {})
        }
        return reply({
          ok: true,
          path: String(body.path),
          prompt,
          bytes: data.length,
          rev: regeneratedAt,
          ...(dimensions === null ? {} : { width: dimensions.width, height: dimensions.height }),
        })
      } catch (error) {
        if (staged !== null) await fs.rm(staged, { force: true }).catch(() => {})
        return reply({ error: String(error && error.message ? error.message : error) }, 502)
      }
    })
    add('/designer-copilot/library/delete', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await libraryFor({ workspaceId: body.workspace, sessionId: body.session })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const target = libraryPathOf(library.root, library.dir, body.path)
      if (target === null || target.endsWith('.json')) return reply({ error: 'bad path' }, 400)
      const category = libraryCategoryOf(library.dir, target)
      if (category === '') return reply({ error: 'bad path' }, 400)
      try {
        const sidecarPath = await sidecarFor(target, path.join(library.dir, category))
        await fs.rm(target, { force: true })
        await fs.rm(sidecarPath ?? `${target}.json`, { force: true })
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 500)
      }
      return reply({ ok: true, path: String(body.path) })
    })
    // Designer workflow reads and card actions. The browser cannot call the
    // workflow tool, so the card and the sidebar use these routes; every path
    // is resolved against the project directory.
    const projectSummaryOf = (project) => ({
      id: project.id,
      title: project.title,
      phase: project.phase,
      updatedAt: project.updatedAt,
    })
    const workflowLibraryOf = (body) => libraryFor({
      workspaceId: body?.workspace,
      sessionId: body?.session,
    })
    add('/designer-copilot/workflow/status', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const library = await libraryFor({
        workspaceId: url.searchParams.get('workspace') ?? '',
        sessionId: url.searchParams.get('session') ?? '',
      })
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const requested = url.searchParams.get('project') ?? ''
      const projects = await listProjects(library.root)
      let project = null
      if (requested.length > 0) {
        if (!isValidProjectId(requested)) return reply({ error: 'bad project' }, 400)
        project = await readProject(library.root, requested)
      } else {
        project = projects.find((entry) => entry.phase !== 'abandoned' && entry.phase !== 'done')
          ?? projects[0]
          ?? null
      }
      return reply({
        project,
        projects: projects.map(projectSummaryOf),
      })
    })
    add('/designer-copilot/workflow/file', async (request) => {
      const url = new URL(request.url, 'http://127.0.0.1')
      const library = await libraryFor({
        workspaceId: url.searchParams.get('workspace') ?? '',
        sessionId: url.searchParams.get('session') ?? '',
      })
      if (library === null) return new Response('unknown workspace', { status: 404 })
      const projectId = url.searchParams.get('project') ?? ''
      const relative = url.searchParams.get('path') ?? ''
      if (!isValidProjectId(projectId)) return new Response('bad project', { status: 400 })
      if (!relative.startsWith('directions/') || relative.includes('..')) {
        return new Response('bad path', { status: 400 })
      }
      const dir = projectDirOf(library.root, projectId)
      const target = path.resolve(dir, relative)
      if (!target.startsWith(dir + path.sep)) return new Response('bad path', { status: 400 })
      let data = null
      try {
        data = await fs.readFile(target)
      } catch {
        return new Response('not found', { status: 404 })
      }
      const extension = String(target).split('.').pop()?.toLowerCase() ?? ''
      return new Response(data, {
        headers: {
          'content-type': MIME_BY_EXTENSION[extension] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        },
      })
    })
    add('/designer-copilot/workflow/accept', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await workflowLibraryOf(body)
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const projectId = String(body.project ?? '')
      if (!isValidProjectId(projectId)) return reply({ error: 'bad project' }, 400)
      const project = await readProject(library.root, projectId)
      if (project === null) return reply({ error: 'project not found' }, 404)
      if (project.phase === 'proposal') await advancePhase(library.root, projectId, 'research')
      return reply({ ok: true, project: projectId, phase: project.phase === 'proposal' ? 'research' : project.phase })
    })
    add('/designer-copilot/workflow/choose', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await workflowLibraryOf(body)
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const projectId = String(body.project ?? '')
      const direction = String(body.direction ?? '')
      if (!isValidProjectId(projectId)) return reply({ error: 'bad project' }, 400)
      try {
        await setDirection(library.root, projectId, direction)
        const project = await readProject(library.root, projectId)
        if (project !== null && project.phase === 'directions') await advancePhase(library.root, projectId, 'media')
        const after = await readProject(library.root, projectId)
        return reply({ ok: true, direction, phase: after?.phase ?? 'media' })
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
    })
    add('/designer-copilot/workflow/confirm', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await workflowLibraryOf(body)
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const projectId = String(body.project ?? '')
      if (!isValidProjectId(projectId)) return reply({ error: 'bad project' }, 400)
      try {
        const confirmed = await confirmMediaPlan(
          library.root,
          projectId,
          Array.isArray(body.assets) ? body.assets : undefined,
        )
        return reply({
          ok: true,
          assets: confirmed.mediaPlan.assets,
          confirmedAt: confirmed.mediaPlan.confirmedAt,
        })
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
    })
    add('/designer-copilot/workflow/abandon', async (request) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await workflowLibraryOf(body)
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const projectId = String(body.project ?? '')
      if (!isValidProjectId(projectId)) return reply({ error: 'bad project' }, 400)
      await abandonProject(library.root, projectId)
      return reply({ ok: true, project: projectId, phase: 'abandoned' })
    })
    // The card runs the long phases itself: research, the three directions, the
    // draft media plan, and the handoff. Each route reuses the same helper as
    // the workflow tool.
    const workflowActionOf = async (request, run) => {
      if (request.method !== 'POST') return new Response('method not allowed', { status: 405 })
      let body = null
      try {
        body = await readJsonBody(request)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 400)
      }
      const library = await workflowLibraryOf(body)
      if (library === null) return reply({ error: 'unknown workspace' }, 404)
      const projectId = String(body.project ?? '')
      if (!isValidProjectId(projectId)) return reply({ error: 'bad project' }, 400)
      const project = await readProject(library.root, projectId)
      if (project === null) return reply({ error: 'project not found' }, 404)
      try {
        return await run(library.root, project)
      } catch (error) {
        return reply({ error: String(error && error.message ? error.message : error) }, 500)
      }
    }
    add('/designer-copilot/workflow/research', (request) => workflowActionOf(request, async (root, project) => {
      const result = await runResearch(root, project, AbortSignal.timeout(150_000))
      const after = await readProject(root, project.id)
      return reply({
        ok: result.ok,
        phase: after?.phase ?? 'research',
        ...(result.ok ? { sources: result.sources } : { reason: result.reason }),
      })
    }))
    add('/designer-copilot/workflow/directions', (request) => workflowActionOf(request, async (root, project) => {
      const stored = await runDirections(root, project, AbortSignal.timeout(240_000))
      return reply({
        ok: true,
        phase: 'directions',
        directions: stored.map((entry) => ({
          id: entry.id,
          title: entry.title,
          rationale: entry.rationale,
          imagePath: entry.imagePath,
        })),
      })
    }))
    add('/designer-copilot/workflow/plan', (request) => workflowActionOf(request, async (root, project) => {
      const assets = await runMediaPlan(root, project, AbortSignal.timeout(120_000))
      return reply({ ok: true, assets })
    }))
    add('/designer-copilot/workflow/handoff', (request) => workflowActionOf(request, async (root, project) => {
      const result = await runHandoff(root, project, AbortSignal.timeout(180_000))
      return reply({
        ok: true,
        phase: 'done',
        handoff: {
          briefPath: result.briefPath,
          tokensPath: result.tokensPath,
          assetsPath: result.assetsPath,
        },
      })
    }))
    scoped.effect(() => () => {
      for (const dispose of disposers) if (typeof dispose === 'function') dispose()
    }, 'designer-copilot: browser routes')
  })

  // Temporary media is deleted on approval, on discard, when its session goes
  // away, and — as a safety net — once it is older than the retention window.
  const sweepNow = () => sweep(tempRoot, retentionMs).catch(() => 0)
  void sweepNow()
  ctx.effect(() => {
    const timer = setInterval(() => { void sweepNow() }, 60 * 60_000)
    timer.unref?.()
    return () => clearInterval(timer)
  })
  if (typeof ctx.on === 'function') {
    ctx.on('session/disposed', (session) => {
      const sessionId = String(session?.id ?? '')
      if (sessionId.length > 0) void sweepSession(tempRoot, sessionId).catch(() => 0)
    })
  }

  // Selecting a model starts its guide: the store is application-wide, so a
  // model already documented costs nothing here. Failures stay silent — the
  // guide endpoint reports the reason when the user asks for it.
  if (settings.guidesAuto === true) {
    for (const category of Object.keys(CATEGORIES)) {
      const selected = currentModelOf(category)
      if (selected.length === 0) continue
      void media.ensureGuide(category, selected, AbortSignal.timeout(180_000))
    }
  }
}
