/**
 * Handoff: the build brief an agent can implement from.
 *
 * One model call derives the page structure and the design tokens from the
 * chosen direction; the rest is composed deterministically from the project
 * state, so the brief never disagrees with what was produced. Three files are
 * written in the project folder: `BRIEF.md`, `tokens.json`, `assets.json`.
 *
 * @module @local/designer-copilot/handoff
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { parseJsonObject } from './planner.js'
import { handoffReady, projectDirOf } from './workflow.js'

function systemFor(type) {
  const app = type === 'app'
  const pdf = type === 'pdf'
  return 'You are the design lead handing a project to the implementation team. '
    + 'You receive a brief, the chosen visual direction, and a competitor research note. '
    + (app
      ? 'You produce the app screen structure and the design tokens. '
      : pdf
        ? 'You produce the document page structure and the design tokens. '
        : 'You produce the page structure and the design tokens. ')
    + 'Answer with exactly one JSON object and nothing else:\n'
    + '{"sections":[{"name":"<section or screen name>","layout":"<how it is composed>","notes":"<what matters>"}],'
    + '"assets":[{"id":"<asset id>","section":"<exact section name>"}],'
    + '"tokens":{"colors":{"background":"<value>","surface":"<value>","text":"<value>","accent":"<value>"},'
    + '"typography":{"family":"<stack>","scale":"<values>"},"spacing":"<values>","radius":"<values>"}}\n'
    + 'Rules:\n'
    + (app
      ? '- Three to eight screens, in the order the user meets them (onboarding, home, and the key flows).\n'
      : pdf
        ? '- Four to eight pages, in the order they appear; A4 portrait, 3 mm bleed, CMYK-ready values.\n'
        : '- Four to eight sections, in the order they appear on the page.\n')
    + '- "layout" describes the grid and composition, not the copy.\n'
    + '- Map every approved asset to exactly one section, using the exact section name.\n'
    + '- Tokens must be concrete, CSS-ready values derived from the direction.\n'
    + '- Never name a real brand, logo, or living person.'
}

/** A section name that appears in the asset purpose or destination, or null. */
function sectionOf(asset, sections) {
  const text = `${asset.purpose} ${asset.destination}`.toLowerCase()
  for (const section of sections) {
    if (section.name.length > 0 && text.includes(section.name.toLowerCase())) return section.name
  }
  return null
}

/** Compose the Markdown brief from the state and the derived structure. */
function briefOf({ project, direction, research, sections, tokens, assets }) {
  const app = project.type === 'app'
  const pdf = project.type === 'pdf'
  const lines = [
    `# ${project.title}`,
    '',
    '## Brief',
    project.brief,
    '',
    '## Chosen direction',
    direction === null || direction === undefined
      ? '(none recorded)'
      : `**${direction.title}** — ${direction.rationale}`,
    '',
    app ? '## Screen structure' : pdf ? '## Document structure' : '## Page structure',
  ]
  if (sections.length === 0) {
    lines.push('_The structure could not be derived; follow the chosen direction._')
  } else {
    for (const [index, section] of sections.entries()) {
      lines.push(`${index + 1}. **${section.name}** — ${section.layout}${section.notes.length > 0 ? ` (${section.notes})` : ''}`)
    }
  }
  lines.push('', '## Design tokens')
  lines.push(Object.keys(tokens).length === 0
    ? '_No tokens were derived; use the palette and typography of the chosen direction._'
    : '```json\n' + JSON.stringify(tokens, null, 2) + '\n```')
  lines.push('', '## Media assets')
  if (assets.length === 0) {
    lines.push('_No approved asset._')
  } else {
    lines.push('| Asset | Kind | Purpose | Section | Path |', '|---|---|---|---|---|')
    for (const asset of assets) {
      lines.push(`| ${asset.id} | ${asset.kind} | ${asset.purpose} | ${asset.section ?? '—'} | ${asset.path ?? '(missing)'} |`)
    }
  }
  lines.push('', '## Research notes', research.trim() || '_No research available._')
  lines.push(
    '',
    '## Build instructions',
    ...(app
      ? [
        '- Implement the screens and the navigation in the order above.',
        '- Use `tokens.json` for colours, typography, spacing, and radii; do not invent new values.',
        '- Use `assets.json` to place the media: every path is workspace-relative.',
        '- Keep the structure of the chosen direction; adapt the details to the project stack.',
        '- Report which screens are done and what remains.',
      ]
      : pdf
        ? [
          '- Implement the document page by page, in the order above.',
          '- A4 portrait with 3 mm bleed; use the CMYK-ready values in `tokens.json`; do not invent new ones.',
          '- Use `assets.json` to place the media: every path is workspace-relative.',
          '- Export a print-ready PDF and report which pages are done and what remains.',
        ]
        : [
          '- Implement the page section by section, in the order above.',
          '- Use `tokens.json` for colours, typography, spacing, and radii; do not invent new values.',
          '- Use `assets.json` to place the media: every path is workspace-relative.',
          '- Keep the structure of the chosen direction; adapt the details to the project stack.',
          '- Report which sections are done and what remains.',
        ]),
    '',
  )
  return lines.join('\n')
}

/**
 * Write the handoff artifacts of one project.
 * @param options - the workspace root, the project, and the sources to compose.
 * @returns the project-relative paths of the three files.
 */
export async function writeHandoff({
  root,
  projectId,
  project,
  research,
  direction,
  assets,
  complete,
  signal,
}) {
  if (!handoffReady(project)) {
    throw new Error('the handoff needs every planned asset approved')
  }
  let sections = []
  let tokens = {}
  const assigned = new Map()
  try {
    const answer = await complete({
      system: systemFor(project.type),
      user: [
        'Design brief:',
        project.brief,
        '',
        `Project type: ${project.type === 'app' ? 'mobile app' : project.type === 'pdf' ? 'print document (PDF)' : 'website'}`,
        '',
        'Chosen direction:',
        direction === null || direction === undefined
          ? '(none)'
          : `${direction.title}\n${direction.rationale}\nDirection prompt: ${direction.prompt}`,
        '',
        'Competitor research note:',
        String(research ?? '').trim().slice(0, 3000) || '(no research available)',
        '',
        'Approved assets:',
        assets.length === 0
          ? '(none)'
          : assets.map((asset) => `${asset.id} — ${asset.kind} — ${asset.purpose} — ${asset.destination}`).join('\n'),
      ].join('\n'),
      maxTokens: 1800,
      signal,
    })
    const parsed = parseJsonObject(answer?.text ?? '')
    if (Array.isArray(parsed?.sections)) {
      sections = parsed.sections
        .filter((entry) => typeof entry?.name === 'string' && entry.name.trim().length > 0)
        .slice(0, 8)
        .map((entry) => ({
          name: entry.name.trim().slice(0, 120),
          layout: typeof entry?.layout === 'string' ? entry.layout.trim().slice(0, 300) : '',
          notes: typeof entry?.notes === 'string' ? entry.notes.trim().slice(0, 300) : '',
        }))
    }
    if (parsed?.tokens !== null && typeof parsed?.tokens === 'object' && !Array.isArray(parsed?.tokens)) {
      tokens = parsed.tokens
    }
    if (Array.isArray(parsed?.assets)) {
      const names = new Map(sections.map((section) => [section.name.toLowerCase(), section.name]))
      for (const entry of parsed.assets) {
        const id = typeof entry?.id === 'string' ? entry.id : ''
        const name = typeof entry?.section === 'string' ? entry.section.trim() : ''
        const match = names.get(name.toLowerCase())
        if (id.length > 0 && match !== undefined) assigned.set(id, match)
      }
    }
  } catch {
    // A missing structure is not a failed handoff: the brief says so and the
    // direction still carries the layout intent.
  }
  const dir = projectDirOf(root, projectId)
  const placed = assets.map((asset) => ({
    ...asset,
    section: assigned.get(asset.id) ?? sectionOf(asset, sections),
  }))
  const manifest = {
    project: project.id,
    title: project.title,
    assets: placed.map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      purpose: asset.purpose,
      destination: asset.destination,
      path: asset.path,
      width: asset.width,
      height: asset.height,
      section: asset.section,
    })),
  }
  const brief = briefOf({ project, direction, research: String(research ?? ''), sections, tokens, assets: placed })
  await fs.writeFile(path.join(dir, 'BRIEF.md'), brief, 'utf8')
  await fs.writeFile(path.join(dir, 'tokens.json'), `${JSON.stringify(tokens, null, 2)}\n`, 'utf8')
  await fs.writeFile(path.join(dir, 'assets.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return {
    briefPath: 'BRIEF.md',
    tokensPath: 'tokens.json',
    assetsPath: 'assets.json',
    sections,
    tokens,
  }
}
