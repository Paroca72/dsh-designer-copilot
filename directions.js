/**
 * Visual directions for one design brief.
 *
 * One model call turns the brief and the competitor research into three
 * distinct directions (structure first, not only colour). Each direction is
 * rendered once as a low-resolution mockup; the images stay in the project
 * folder, outside the media library, because they are proposals and not
 * deliverables. A website direction is a landscape page; an app direction is a
 * portrait screen.
 *
 * @module @local/designer-copilot/directions
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseJsonObject } from './planner.js'
import { projectDirOf } from './workflow.js'

function systemFor(type) {
  const app = type === 'app'
  const pdf = type === 'pdf'
  return 'You are the art director of a design studio. '
    + 'You receive a design brief and a competitor research note. '
    + (app
      ? 'You propose three distinct visual directions for a mobile app. '
      : pdf
        ? 'You propose three distinct visual directions for a print document (PDF). '
        : 'You propose three distinct visual directions for the page. ')
    + 'Answer with exactly one JSON object and nothing else:\n'
    + '{"directions":[{"title":"<at most five words>","rationale":"<one sentence>","prompt":"<the image prompt>"}]}\n'
    + 'Rules:\n'
    + (app
      ? '- Each "prompt" describes a mobile app UI mockup for an image model: one key screen '
        + '(onboarding, home, or a signature flow), navigation, layout, hierarchy, palette, '
        + 'typography feel, imagery style, and a portrait phone viewport. '
      : pdf
        ? '- Each "prompt" describes an A4 portrait print layout mockup for an image model: '
          + 'page grid, hierarchy, typography, imagery, margins, and page order. '
        : '- Each "prompt" describes a website landing page UI mockup for an image model: '
          + 'layout, hierarchy, section order, palette, typography feel, imagery style, and the viewport. ')
    + (pdf
      ? '- The mockup is a WIREFRAME proposal, not a printed page: no legible text anywhere. '
        + 'A spread is drawn as plain pages holding grey blocks and hairlines — no captions, '
        + 'page numbers, folio labels, running heads, prices, logos, or invented brand names. '
        + 'Every element that would carry a letter is a plain grey bar, and the product name '
        + 'never appears inside the image.\n'
      : '- The mockup is a WIREFRAME proposal, not a finished page: no legible text anywhere. '
        + 'Never put marketing copy, prices, plan names, captions, numbers, logos, or invented '
        + 'brand names in it. Every element that would carry a letter is a plain grey bar, and '
        + 'the product name never appears inside the image.\n')
    + '- Use only the colours and typography the brief supplies; when the brief gives none, describe a '
    + 'restrained neutral palette.\n'
    + '- The three directions must differ in structure, not only in colour.\n'
    + '- Never name a real brand, logo, or living person.\n'
    + '- Keep every direction faithful to the brief; the research note suggests patterns, not content to copy.'
}

const EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/** The directions proposed for one brief, normalized. */
export async function planDirections({ complete, brief, research, count = 3, type = 'website', signal }) {
  const parts = [
    'Design brief:',
    String(brief ?? '').trim().slice(0, 1200),
    '',
    `Project type: ${type === 'app' ? 'mobile app' : type === 'pdf' ? 'print document (PDF)' : 'website'}`,
    '',
    'Competitor research note:',
    String(research ?? '').trim().slice(0, 4000) || '(no research available)',
    '',
    `Propose exactly ${count} directions.`,
    'Remember: the mockups are wireframes. No legible copy, no captions, no page numbers, no prices, no plan names, no logos, and no product name spelled inside the images.',
  ]
  const answer = await complete({ system: systemFor(type), user: parts.join('\n'), maxTokens: 1400, signal })
  const parsed = parseJsonObject(answer?.text ?? '')
  const list = Array.isArray(parsed?.directions) ? parsed.directions : []
  const directions = []
  for (const entry of list.slice(0, count)) {
    const title = typeof entry?.title === 'string' ? entry.title.trim().slice(0, 120) : ''
    const prompt = typeof entry?.prompt === 'string' ? entry.prompt.trim().slice(0, 2000) : ''
    if (title.length === 0 || prompt.length === 0) continue
    directions.push({
      id: `direction-${directions.length + 1}`,
      title,
      rationale: typeof entry?.rationale === 'string' ? entry.rationale.trim().slice(0, 600) : '',
      prompt,
    })
  }
  if (directions.length === 0) throw new Error('the model returned no usable direction')
  return directions
}

/**
 * Render each direction once and store the mockups in the project folder.
 * @param options - the workspace root, the project, the directions, and the
 * image generator.
 * @returns the stored directions, with their project-relative image path.
 */
export async function writeDirections({ root, projectId, directions, generateImage, type = 'website', signal }) {
  const dir = path.join(projectDirOf(root, projectId), 'directions')
  await fs.mkdir(dir, { recursive: true })
  const stored = []
  for (const direction of directions) {
    const image = await generateImage({
      prompt: direction.prompt,
      aspectRatio: type === 'app' ? '9:16' : type === 'pdf' ? '3:4' : '16:9',
      resolution: '1K',
    }, signal)
    const extension = EXTENSIONS[image?.mediaType] ?? 'png'
    const file = `${direction.id}.${extension}`
    await fs.writeFile(path.join(dir, file), image.data)
    stored.push({
      ...direction,
      imagePath: `directions/${file}`,
      bytes: image.data.length,
    })
  }
  await fs.writeFile(path.join(dir, 'index.json'), `${JSON.stringify(stored, null, 2)}\n`, 'utf8')
  return stored
}
