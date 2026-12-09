/**
 * Competitor research for one design brief.
 *
 * The plugin runs the search itself: it looks for pages in the same market,
 * reads their structure (title, headings, navigation, calls to action) and asks
 * the configured model for a compact research note. Discovery is the harness's
 * search when a provider can run, and an installed headless browser otherwise;
 * a result that does not share a topic word with the query is dropped. Nothing
 * here invents a source: every URL in the note comes from one of those two, and
 * a missing web provider is a skipped phase, not a failure.
 *
 * @module @local/designer-copilot/research
 */

import { matchesQuery } from './browsersearch.js'

const SYSTEM = 'You are a design researcher for a design studio. '
  + 'From the competitor outlines supplied, write a concise Markdown research note in English, '
  + 'at most 600 words, with exactly these sections: "Patterns" (what repeats across the sites), '
  + '"Opportunities" (what the new design should do differently), "Sources" (the URLs you used). '
  + 'Use only the supplied material. Never invent a site, a metric, or a quote. '
  + 'No preamble.'

/** Decode the handful of entities that matter for readable outlines. */
function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

/** The visible text of the given tags, capped. */
function textsOf(html, tag, limit = 12) {
  const out = []
  const pattern = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'gi')
  let match = pattern.exec(html)
  while (match !== null && out.length < limit) {
    const text = decodeEntities(match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
    if (text.length > 0) out.push(text.slice(0, 160))
    match = pattern.exec(html)
  }
  return out
}

/** The structure of one page: enough to describe it, without a DOM. */
export function outlineOf(html) {
  const body = String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
  const title = textsOf(body, 'title', 1)[0] ?? ''
  const nav = textsOf(body, 'nav', 1)[0] ?? ''
  const navLinks = [...body.matchAll(/<nav\b[\s\S]*?<\/nav>/gi)]
    .flatMap((entry) => [...entry[0].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)])
    .map((entry) => decodeEntities(entry[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())
    .filter((text) => text.length > 0)
    .slice(0, 12)
  return {
    title,
    headings: [
      ...textsOf(body, 'h1', 4),
      ...textsOf(body, 'h2', 8),
      ...textsOf(body, 'h3', 6),
    ],
    nav: navLinks.length > 0 ? navLinks : (nav.length > 0 ? [nav] : []),
    buttons: [...textsOf(body, 'button', 8), ...textsOf(body, 'a', 24)]
      .filter((text, index, all) => all.indexOf(text) === index)
      .slice(0, 16),
  }
}

/** Search queries for one brief, bounded in length. */
function queriesFor(topic) {
  const subject = String(topic ?? '').trim().slice(0, 80) || 'modern website'
  return [
    `${subject} website design examples`,
    `best ${subject} landing page design`,
  ]
}

/** The provider's host, for de-duplication. */
function hostOf(url) {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return ''
  }
}

/**
 * The provider codes that mean "no search provider can run here": a missing
 * credential, a missing provider, or an ambiguous choice. Fetch is a separate
 * capability with its own provider, so a results feed read through `web.fetch`
 * can still answer a search in these cases.
 */
function isSearchUnavailable(error) {
  const code = String(error?.code ?? '')
  return code === 'WEB_PROVIDER_CREDENTIAL_MISSING'
    || code === 'WEB_PROVIDER_UNAVAILABLE'
    || code === 'WEB_PROVIDER_CONFIGURED_MISSING'
    || code === 'WEB_PROVIDER_CONFIGURED_UNAVAILABLE'
    || code === 'WEB_PROVIDER_AMBIGUOUS'
}

/** The seam's normalized search sources as `{ url, title, snippet }`. */
function sourcesFromSearch(result) {
  const out = []
  for (const source of Array.isArray(result?.sources) ? result.sources : []) {
    const url = typeof source?.url === 'string' ? source.url : ''
    if (!/^https?:\/\//i.test(url)) continue
    out.push({
      url,
      title: String(source?.title ?? '').slice(0, 160),
      snippet: String(source?.snippet ?? source?.summary ?? '').slice(0, 400),
    })
  }
  return out
}

/** Append the unseen hosts of one result set, capped at `maxPages`. */
function addSources(sources, found, maxPages) {
  for (const entry of found) {
    if (sources.length >= maxPages) return
    const host = hostOf(entry.url)
    if (host.length === 0) continue
    if (sources.some((known) => known.host === host)) continue
    sources.push({ url: entry.url, host, title: entry.title, snippet: entry.snippet })
  }
}

/** Compose the research brief handed to the model. */
function promptFor(brief, pages) {
  const parts = [
    'Design brief:',
    String(brief ?? '').trim().slice(0, 1200),
    '',
    'Competitor outlines (one JSON object per site):',
  ]
  for (const page of pages) {
    parts.push('---', `URL: ${page.url}`, JSON.stringify(page.outline, null, 2))
    if (page.text.length > 0) {
      parts.push('Visible text excerpt:', page.text.slice(0, 3000))
    }
  }
  return parts.join('\n')
}

/**
 * Research the competitors of one brief.
 * @param options - the web service, the model call, the brief, an optional
 *   `browserSearch(query, signal)` discovery function, and cancellation.
 * @returns `{ ok: true, markdown, sources }` or `{ ok: false, reason }`.
 */
export async function researchCompetitors({ web, complete, brief, topic, signal, maxPages = 4, browserSearch = null }) {
  if (web === null || web === undefined || typeof web.fetch !== 'function') {
    return { ok: false, reason: 'the web service is unavailable' }
  }
  const sources = []
  let searchFailure = null
  let fallbackFailure = null
  for (const query of queriesFor(topic ?? brief)) {
    if (sources.length >= maxPages) break
    if (typeof web.search === 'function') {
      try {
        addSources(sources, sourcesFromSearch(await web.search({ query, maxResults: 6 }, signal)), maxPages)
        continue
      } catch (error) {
        if (!isSearchUnavailable(error)) {
          searchFailure = error
          continue
        }
        searchFailure = searchFailure ?? error
      }
    } else {
      searchFailure = searchFailure ?? new Error('the web service has no search capability')
    }
    if (typeof browserSearch !== 'function') continue
    try {
      const found = await browserSearch(query, signal)
      const entries = found !== null && typeof found === 'object' && found.ok === true
        ? (Array.isArray(found.sources) ? found.sources : [])
        : []
      if (entries.length === 0 && typeof found?.reason === 'string') {
        fallbackFailure = fallbackFailure ?? new Error(found.reason)
      }
      addSources(sources, entries.filter((entry) => matchesQuery(entry, query)), maxPages)
    } catch (error) {
      fallbackFailure = fallbackFailure ?? error
    }
  }
  if (sources.length === 0) {
    const detail = searchFailure === null
      ? ''
      : `: ${String(searchFailure.code ?? searchFailure.message ?? searchFailure)}`
    const fallback = fallbackFailure === null
      ? ''
      : `; the browser fallback returned nothing: ${String(fallbackFailure.message ?? fallbackFailure)}`
    return { ok: false, reason: `the web search returned no competitor page${detail}${fallback}` }
  }
  const pages = []
  for (const source of sources) {
    try {
      const result = await web.fetch({ url: source.url }, signal)
      if (result === null || result === undefined) continue
      if (typeof result.statusCode === 'number' && result.statusCode >= 400) continue
      const html = typeof result?.body?.content === 'string' ? result.body.content : ''
      if (html.length === 0) continue
      pages.push({
        url: source.url,
        outline: outlineOf(html),
        text: html
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 6000),
      })
    } catch {
      // A page that cannot be read is skipped; the others still serve.
    }
  }
  if (pages.length === 0) {
    return { ok: false, reason: `the competitor pages could not be read (${sources.length} found)` }
  }
  if (typeof complete !== 'function') return { ok: false, reason: 'no model is available to summarize the research' }
  try {
    const answer = await complete({
      system: SYSTEM,
      user: promptFor(brief, pages),
      maxTokens: 1800,
      signal,
    })
    const markdown = String(answer?.text ?? '').trim()
    if (markdown.length === 0) return { ok: false, reason: 'the model returned an empty research note' }
    return { ok: true, markdown, sources: pages.map((page) => page.url) }
  } catch (error) {
    return { ok: false, reason: String(error && error.message ? error.message : error) }
  }
}
