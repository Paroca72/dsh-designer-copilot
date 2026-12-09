/**
 * Media plan for one chosen direction.
 *
 * One model call reads the brief, the chosen direction, and the competitor
 * research, and lists the assets the deliverable needs: kind, purpose,
 * destination, and a draft prompt. The list is capped and validated here,
 * because the user reviews it before a single provider call is spent.
 *
 * @module @local/designer-copilot/mediaplan
 */
import { parseJsonObject } from './planner.js'

export const MAX_ASSETS = 8

const KINDS = ['image', 'video', 'speech']

function systemFor(type) {
  const app = type === 'app'
  const pdf = type === 'pdf'
  return 'You are the media planner of a design studio. '
    + 'You receive a design brief, the chosen visual direction, and a competitor research note. '
    + (app
      ? 'You list the media assets the mobile app needs so the design can be built: app icon, '
        + 'onboarding illustrations, store screenshots, empty states, and similar. '
      : pdf
        ? 'You list the media assets the print document needs: cover image, section illustrations, '
          + 'charts, and similar, at print resolution. '
        : 'You list the media assets the page needs so the design can be built. ')
    + 'Answer with exactly one JSON object and nothing else:\n'
    + '{"assets":[{"kind":"image|video|speech","purpose":"<what it is for>",'
    + '"destination":"<where and how it is used>","prompt":"<a draft generation prompt>"}]}\n'
    + 'Rules:\n'
    + '- At most 8 assets. Prefer fewer, well-chosen ones over a long list.\n'
    + (app
      ? '- "purpose" names the app screen or role (app icon, onboarding, home, empty state, store screenshot, ...).\n'
      : pdf
        ? '- "purpose" names the document page or role (cover, chapter opener, inline illustration, chart, ...).\n'
        : '- "purpose" names the page section or role (hero, section background, product shot, avatar, ambience, narration).\n')
    + '- "destination" says how it is displayed (full-bleed 16:9 hero, square card at 640px, 8-second muted loop, 20-second voice-over).\n'
    + '- For images, avoid asking the model to render text or logos.\n'
    + '- For video, say whether it is muted and how long it is.\n'
    + '- For speech, say the tone and the approximate length.\n'
    + '- Only plan what the deliverable actually needs; never invent content the brief does not support.'
}

/** One asset, normalized; unusable entries are dropped. */
function normalizeAsset(raw, index) {
  const kind = KINDS.includes(raw?.kind) ? raw.kind : 'image'
  const purpose = typeof raw?.purpose === 'string' ? raw.purpose.trim().slice(0, 200) : ''
  const prompt = typeof raw?.prompt === 'string' ? raw.prompt.trim().slice(0, 2000) : ''
  if (purpose.length === 0) return null
  return {
    id: `asset-${index + 1}`,
    kind,
    purpose,
    destination: typeof raw?.destination === 'string' ? raw.destination.trim().slice(0, 200) : '',
    prompt,
  }
}

/**
 * Plan the assets of one direction.
 * @param options - the model call, the brief, the direction, and the research.
 * @returns the validated list, at most `maxAssets` entries.
 */
export async function planMediaAssets({
  complete,
  brief,
  direction,
  research,
  maxAssets = MAX_ASSETS,
  type = 'website',
  signal,
}) {
  const parts = [
    'Design brief:',
    String(brief ?? '').trim().slice(0, 1200),
    '',
    `Project type: ${type === 'app' ? 'mobile app' : type === 'pdf' ? 'print document (PDF)' : 'website'}`,
    '',
    'Chosen direction:',
    direction === null || direction === undefined
      ? '(none)'
      : `${String(direction.title ?? '')}\n${String(direction.rationale ?? '')}\nDirection prompt: ${String(direction.prompt ?? '')}`,
    '',
    'Competitor research note:',
    String(research ?? '').trim().slice(0, 3000) || '(no research available)',
    '',
    `List at most ${maxAssets} assets.`,
  ]
  const answer = await complete({ system: systemFor(type), user: parts.join('\n'), maxTokens: 1800, signal })
  const parsed = parseJsonObject(answer?.text ?? '')
  const list = Array.isArray(parsed?.assets) ? parsed.assets : []
  const assets = []
  for (const entry of list) {
    if (assets.length >= maxAssets) break
    const asset = normalizeAsset(entry, assets.length)
    if (asset === null) continue
    assets.push(asset)
  }
  if (assets.length === 0) throw new Error('the model returned no usable asset')
  return assets
}
