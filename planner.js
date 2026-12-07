/**
 * Media planning: the prompt the model receives and the settings that fit the
 * destination.
 *
 * One LLM pass rewrites the caller's brief into the form the target model
 * documents and picks output settings suited to where the media will be used
 * (a website, a PDF, a social feed) instead of always taking the largest tier.
 * The pass is best effort: when no model answers, deterministic heuristics
 * still choose the settings, and the brief itself is never rewritten by a
 * heuristic.
 *
 * @module @local/designer-copilot/planner
 */

/** First line of the planning system prompt; also the marker tests look for. */
const PLAN_MARKER = 'You are the media planner of Designer Copilot.'

const SYSTEM = `${PLAN_MARKER} `
  + 'You receive a destination, a brief, the target model, its declared capabilities, and its model guide. '
  + 'You answer with exactly one JSON object and nothing else.\n\n'
  + 'Answer shape:\n'
  + '{\n'
  + '  "prompt": "<the complete prompt for the target model>",\n'
  + '  "resolution": "<string or null>",\n'
  + '  "aspect_ratio": "<string or null>",\n'
  + '  "duration": <number or null>,\n'
  + '  "generate_audio": <boolean or null>,\n'
  + '  "voice": "<string or null>",\n'
  + '  "speed": <number or null>,\n'
  + '  "format": "<string or null>",\n'
  + '  "reason": "<one sentence, at most 140 characters>"\n'
  + '}\n\n'
  + 'Rules:\n'
  + '- Write "prompt" as the complete direction this exact model expects, following its model guide. '
  + 'If the guide is silent, use the conventions of the category.\n'
  + '- Keep every concrete detail of the brief and add only what the destination implies: composition, '
  + 'style, palette, framing, or pacing. Never contradict the brief.\n'
  + '- Size the output for the destination, not for the maximum: a website or an on-screen interface needs '
  + 'the smallest useful tier; print, PDF, and poster need a high tier.\n'
  + '- Only use values the declared capabilities allow. Use null for anything the model does not expose or '
  + 'that the caller fixed.\n'
  + '- Never mention the destination, the guide, the JSON, or these rules inside "prompt".'

const CATEGORY_RULES = {
  image: '- "resolution" is an image tier ("1K", "2K", "4K"); "aspect_ratio" is a ratio such as "16:9", '
    + '"9:16", or "1:1". Leave "duration", "generate_audio", "voice", "speed", and "format" null.',
  video: '- "duration" is seconds, "resolution" a video tier such as "720p" or "1080p", "aspect_ratio" '
    + 'a ratio; "generate_audio" is true only when sound helps the destination. Leave "voice", "speed", '
    + 'and "format" null.',
  speech: '- "prompt" must contain only the words to speak: punctuation may change for natural pacing, but '
    + 'never add stage directions, headings, or descriptions. "voice" must be one of the declared voices, '
    + '"speed" is the speaking rate, and "format" is the audio container. Leave "resolution", '
    + '"aspect_ratio", "duration", and "generate_audio" null.',
  music: '- "prompt" describes the piece: genre, instruments, tempo, mood, and structure. Leave '
    + '"resolution", "aspect_ratio", "duration", "generate_audio", "voice", "speed", and "format" null.',
}

/** Words that name a destination where output quality matters. */
const PRINT = /\b(pdf|print|stamp[ae]?|stampante|stampato|poster|locandin[ae]|brochure|flyer|volantin[oi]|magazine|rivista|libro|book|a4|a3|a5|billboard|cartellone|affissione|copertina|printable)\b/i
/** Words that name a destination where a light file matters. */
const WEB = /\b(web|website|sito|site|landing|hero|banner|pagina|page|html|css|ui|ux|app|dashboard|mockup|wireframe|social|instagram|facebook|linkedin|tiktok|thumbnail|avatar|icona|icon|favicon|sprite|email|newsletter|presentation|slide)\b/i
/** The subset of print work that needs the highest tier. */
const LARGE_PRINT = /\b(poster|locandin[ae]|billboard|cartellone|affissione|a3|4k|stampa)\b/i

const VERTICAL = /\b(vertical|portrait|ritratto|9:16|story|stories|reel|tiktok|phone|mobile|smartphone)\b/i
const HORIZONTAL = /\b(horizontal|orizzontale|landscape|wide|16:9|banner|hero|desktop|widescreen)\b/i
const SQUARE = /\b(square|quadrat[oa]|1:1|avatar|icona|icon|profilo|profile)\b/i

/** One trimmed string, or empty. */
function textOf(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** A finite positive number, or null. */
function numberOf(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

/** The destination named by the context and the brief, if any. */
function destinationOf(text) {
  if (PRINT.test(text)) return 'print'
  if (WEB.test(text)) return 'web'
  return null
}

/** An aspect ratio written literally in the text, normalized, or null. */
function ratioIn(text) {
  const match = /(\d{1,2})\s*[:x/]\s*(\d{1,2})/.exec(text)
  if (match === null) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return null
  if (width < 1 || height < 1 || width > 32 || height > 32) return null
  return `${width}:${height}`
}

/** The orientation the text implies, or null. */
function orientationOf(text) {
  if (VERTICAL.test(text)) return '9:16'
  if (HORIZONTAL.test(text)) return '16:9'
  if (SQUARE.test(text)) return '1:1'
  return null
}

/** The declared resolutions, normalized and ranked by height. */
function resolutionsOf(capabilities) {
  const declared = Array.isArray(capabilities?.resolutions) ? capabilities.resolutions : []
  return declared
    .filter((value) => typeof value === 'string' && value.length > 0)
    .map((value) => ({ value, rank: Number(/(\d{3,4})/.exec(value)?.[1] ?? 0) }))
    .filter((entry) => entry.rank > 0)
}

/** The smallest declared resolution, or null. */
function smallestResolution(capabilities) {
  const entries = resolutionsOf(capabilities)
  if (entries.length === 0) return null
  return entries.reduce((best, entry) => (entry.rank < best.rank ? entry : best)).value
}

/** The largest declared resolution, or null. */
function largestResolution(capabilities) {
  const entries = resolutionsOf(capabilities)
  if (entries.length === 0) return null
  return entries.reduce((best, entry) => (entry.rank > best.rank ? entry : best)).value
}

/** One of the declared aspect ratios matching an orientation, or null. */
function declaredRatio(capabilities, orientation) {
  const declared = Array.isArray(capabilities?.aspectRatios) ? capabilities.aspectRatios : []
  if (declared.length === 0) return null
  if (orientation === null) return null
  const exact = declared.find((value) => value === orientation)
  if (exact !== undefined) return exact
  const [wantedWidth, wantedHeight] = orientation.split(':').map(Number)
  const wanted = wantedWidth / wantedHeight
  let best = null
  for (const value of declared) {
    const match = /^(\d{1,2}):(\d{1,2})$/.exec(String(value))
    if (match === null) continue
    const distance = Math.abs(Number(match[1]) / Number(match[2]) - wanted)
    if (best === null || distance < best.distance) best = { value, distance }
  }
  return best !== null && best.distance < 0.25 ? best.value : null
}

/**
 * The deterministic plan: settings only, with the brief passed through
 * unchanged. Used on its own when planning is off, and as the fallback when no
 * model answers.
 * @returns {{ prompt: string, settings: object, reason: string, source: string, by: string|null }}
 */
function heuristicPlan({ category, capabilities, brief, context, fixed = {} }) {
  const destination = destinationOf(`${context}\n${brief}`)
  const settings = {}
  let reason = 'No destination was given: provider defaults, brief unchanged.'

  if (category === 'image') {
    if (textOf(fixed.resolution).length > 0) settings.resolution = textOf(fixed.resolution)
    else if (destination === 'print') settings.resolution = LARGE_PRINT.test(`${context}\n${brief}`) ? '4K' : '2K'
    else if (destination === 'web') settings.resolution = '1K'
    const ratio = textOf(fixed.aspectRatio) || ratioIn(`${context}\n${brief}`) || orientationOf(`${context}\n${brief}`)
    if (ratio !== null) settings.aspectRatio = ratio
    if (destination === 'print') {
      reason = `Print destination: ${settings.resolution ?? 'the provider default'} keeps the asset crisp at page size.`
    } else if (destination === 'web') {
      reason = 'Web destination: a light tier keeps the page fast; the provider upscales only if asked.'
    }
  } else if (category === 'video') {
    const ratio = textOf(fixed.aspectRatio)
      || ratioIn(`${context}\n${brief}`)
      || declaredRatio(capabilities, orientationOf(`${context}\n${brief}`))
      || orientationOf(`${context}\n${brief}`)
    if (ratio !== null) settings.aspectRatio = ratio
    const declaredDuration = Number.isFinite(fixed.duration) ? fixed.duration : null
    if (declaredDuration !== null) settings.duration = declaredDuration
    const resolution = textOf(fixed.resolution)
      || (destination === 'print' ? largestResolution(capabilities) : destination === 'web' ? smallestResolution(capabilities) : null)
    if (resolution !== null) settings.resolution = resolution
    if (destination !== null) {
      reason = `${destination === 'print' ? 'Print' : 'Web'} destination: ${settings.resolution ?? 'the provider default'}`
        + ` at ${settings.aspectRatio ?? 'the provider shape'}.`
    }
  } else if (category === 'speech') {
    const voices = Array.isArray(capabilities?.voices) ? capabilities.voices : []
    const voice = textOf(fixed.voice) || (voices.length > 0 ? voices[0] : null)
    if (voice !== null) settings.voice = voice
    settings.speed = Number.isFinite(fixed.speed) ? fixed.speed : 1
    settings.format = textOf(fixed.format) || 'mp3'
    reason = 'Declared voice and provider defaults; the text is sent as written.'
  }

  return {
    prompt: brief,
    settings,
    reason,
    source: 'heuristic',
    by: null,
  }
}

/** Extract the first JSON object from an answer, tolerating fences and prose. */
export function parseJsonObject(text) {
  const body = String(text ?? '')
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(body)
  const candidate = fenced !== null ? fenced[1] : body
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const value = JSON.parse(candidate.slice(start, end + 1))
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

/** Keep a planned value only when the model declares it, when a list exists. */
function declaredOrNull(values, candidate) {
  if (candidate === null) return null
  if (!Array.isArray(values) || values.length === 0) return candidate
  return values.includes(candidate) ? candidate : null
}

/**
 * Turn one answer into a usable plan: unknown values are dropped rather than
 * sent to the provider, and the caller's explicit values always win.
 */
function sanitizePlan({ category, capabilities, answer, brief, fixed = {} }) {
  const settings = {}
  let prompt = textOf(answer.prompt)
  if (prompt.length === 0) prompt = brief

  if (category === 'image') {
    const tier = textOf(answer.resolution)
    if (/^(1|2|4)\s*k$/i.test(tier)) settings.resolution = tier.toUpperCase().replace(/\s+/g, '')
    const ratio = textOf(answer.aspect_ratio)
    if (/^\d{1,2}:\d{1,2}$/.test(ratio)) {
      const declared = Array.isArray(capabilities?.aspectRatios) && capabilities.aspectRatios.length > 0
        ? capabilities.aspectRatios
        : null
      const chosen = declaredOrNull(declared, ratio)
      if (chosen !== null) settings.aspectRatio = chosen
    }
  } else if (category === 'video') {
    const duration = numberOf(answer.duration)
    if (duration !== null) settings.duration = duration
    const resolution = textOf(answer.resolution)
    const declaredResolutions = Array.isArray(capabilities?.resolutions) && capabilities.resolutions.length > 0
      ? capabilities.resolutions
      : null
    const chosenResolution = declaredOrNull(declaredResolutions, resolution.length > 0 ? resolution : null)
    if (chosenResolution !== null) settings.resolution = chosenResolution
    const ratio = textOf(answer.aspect_ratio)
    if (/^\d{1,2}:\d{1,2}$/.test(ratio)) {
      const declared = Array.isArray(capabilities?.aspectRatios) && capabilities.aspectRatios.length > 0
        ? capabilities.aspectRatios
        : null
      const chosen = declaredOrNull(declared, ratio)
      if (chosen !== null) settings.aspectRatio = chosen
    }
    if (typeof answer.generate_audio === 'boolean') settings.generateAudio = answer.generate_audio
  } else if (category === 'speech') {
    const voices = Array.isArray(capabilities?.voices) ? capabilities.voices : []
    const voice = textOf(answer.voice)
    if (voice.length > 0) {
      const chosen = declaredOrNull(voices, voice)
      if (chosen !== null) settings.voice = chosen
    }
    const speed = numberOf(answer.speed)
    if (speed !== null) settings.speed = Math.min(4, Math.max(0.25, speed))
    const formats = Array.isArray(capabilities?.formats) ? capabilities.formats : []
    const format = textOf(answer.format).toLowerCase()
    if (formats.length > 0) {
      if (formats.includes(format)) settings.format = format
    } else if (['mp3', 'wav', 'pcm', 'opus'].includes(format)) {
      settings.format = format
    }
    // A script must not lose content: a much shorter rewrite is not trusted.
    if (brief.length > 2500 && prompt.length < brief.length * 0.8) prompt = brief
  }

  for (const key of ['resolution', 'aspectRatio']) {
    if (textOf(fixed[key]).length > 0) settings[key] = textOf(fixed[key])
  }
  if (Number.isFinite(fixed.duration)) settings.duration = fixed.duration
  if (typeof fixed.generateAudio === 'boolean') settings.generateAudio = fixed.generateAudio
  if (textOf(fixed.voice).length > 0) settings.voice = textOf(fixed.voice)
  if (Number.isFinite(fixed.speed)) settings.speed = fixed.speed
  if (textOf(fixed.format).length > 0) settings.format = textOf(fixed.format)

  const reason = textOf(answer.reason).slice(0, 200)
  return {
    prompt: prompt.slice(0, category === 'speech' ? 20_000 : 4000),
    settings,
    reason: reason.length > 0 ? reason : 'Chosen for the destination by the media planner.',
    source: 'model',
  }
}

/** Compose the planning request for one generation. */
function planRequest({ category, model, capabilities, guide, brief, context, fixed }) {
  const declared = {
    resolutions: capabilities?.resolutions ?? null,
    aspectRatios: capabilities?.aspectRatios ?? null,
    durations: capabilities?.durations ?? null,
    frameImages: capabilities?.frameImages ?? null,
    parameters: capabilities?.capabilities ?? null,
    voices: capabilities?.voices ?? null,
    formats: capabilities?.formats ?? null,
    speed: capabilities?.speed ?? null,
  }
  const fixedText = Object.entries(fixed)
    .filter(([, value]) => value !== null && value !== undefined && String(value).trim().length > 0)
    .map(([key, value]) => `${key}=${String(value)}`)
  const parts = [
    `Category: ${category}`,
    `Target model: ${model}`,
    '',
    'Destination (where the media will be used):',
    context.length > 0 ? context : '(not supplied: infer it from the brief)',
    '',
    'Brief (what the user asked for):',
    brief,
    '',
    `Fixed by the caller: ${fixedText.length > 0 ? fixedText.join(', ') : '(none)'}`,
    '',
    'Declared capabilities:',
    '```json',
    JSON.stringify(declared, null, 2),
    '```',
    '',
    'Model guide:',
    typeof guide === 'string' && guide.length > 0
      ? guide.slice(0, 7000)
      : 'The guide is not available yet: rely on the conventions of the category.',
  ]
  return parts.join('\n')
}

/** Bound one planning call without losing the caller's cancellation. */
function planSignal(signal, timeoutMs = 25_000) {
  try {
    return signal === undefined || signal === null
      ? AbortSignal.timeout(timeoutMs)
      : AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
  } catch {
    return signal
  }
}

/**
 * Plan one generation: the prompt and the settings.
 *
 * Never throws: a failed or unusable planning call degrades to the
 * deterministic plan, and the caller still generates.
 *
 * @param options - the media service, the generation, and its destination.
 * @returns {{ prompt: string, settings: object, reason: string, source: string, by: string|null }}
 */
export async function planMedia({
  media,
  category,
  model,
  capabilities,
  guide,
  brief,
  context = '',
  fixed = {},
  signal,
}) {
  const fallback = heuristicPlan({ category, capabilities, brief, context, fixed })
  if (typeof media?.complete !== 'function') return fallback
  try {
    const answer = await media.complete({
      system: `${SYSTEM}\n${CATEGORY_RULES[category] ?? ''}`,
      user: planRequest({ category, model, capabilities, guide, brief, context, fixed }),
      maxTokens: category === 'speech' ? 4000 : 1600,
      signal: planSignal(signal),
    })
    const parsed = parseJsonObject(answer.text)
    if (parsed === null) return fallback
    const planned = sanitizePlan({ category, capabilities, answer: parsed, brief, fixed })
    return { ...planned, by: answer.by ?? null }
  } catch {
    return fallback
  }
}
