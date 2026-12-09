/**
 * Search through an installed browser when the harness has no search provider.
 *
 * The harness exposes two web operations: `fetch` reads a URL it is given, and
 * `search` needs a provider credential. Without that credential the research
 * phase has no way to discover a competitor URL — except by driving the browser
 * the machine already has. Chrome and Edge can render a results page in
 * headless mode and print the DOM, so a query becomes a list of real URLs with
 * no extra dependency and no visible window.
 *
 * The browser is only a discovery step: the pages it returns are read through
 * the harness's own fetch, and a result is kept only when it shares a topic
 * word with the query. Nothing here invents a source.
 *
 * @module @local/designer-copilot/browsersearch
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A current desktop Chrome identity; a headless one is served decoy results. */
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36'

/** Where the installed browsers live, per platform. */
function candidatePaths() {
  if (process.platform === 'win32') {
    const programFiles = process.env['ProgramFiles'] ?? 'C:\\Program Files'
    const programFilesX86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
    const localAppData = process.env['LOCALAPPDATA'] ?? ''
    return [
      join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      ...(localAppData.length > 0 ? [join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe')] : []),
      join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ]
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ]
  }
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']
}

/** The first installed browser, or an empty string when there is none. */
export function findBrowser(explicit = '') {
  const given = String(explicit ?? '').trim()
  if (given.length > 0) return existsSync(given) ? given : ''
  for (const candidate of candidatePaths()) {
    if (existsSync(candidate)) return candidate
  }
  return ''
}

/** Decode the handful of entities a results page puts in a title. */
function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
}

/** The text of a fragment, without tags, collapsed and capped. */
function textOf(fragment, limit) {
  return decodeEntities(String(fragment ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, limit)
}

/** Query words too generic to prove that a result is about the brief. */
const GENERIC_WORDS = new Set([
  'website', 'websites', 'design', 'designs', 'example', 'examples', 'best',
  'page', 'pages', 'site', 'sites', 'landing', 'ideas', 'inspiration', 'modern',
])

/**
 * Whether a discovered result plausibly answers the query: it shares at least
 * one topic word with it. Search engines serve decoy results to clients they
 * take for bots, so an unverified result is never passed off as a competitor.
 * @param entry - `{ url, title, snippet }`.
 * @param query - the query the result must answer.
 */
export function matchesQuery(entry, query) {
  const wanted = (String(query ?? '').toLowerCase().match(/[a-z0-9]{4,}/g) ?? [])
    .filter((token) => !GENERIC_WORDS.has(token))
  if (wanted.length === 0) return true
  const haystack = `${entry?.title ?? ''} ${entry?.snippet ?? ''} ${entry?.url ?? ''}`.toLowerCase()
  return wanted.some((token) => haystack.includes(token))
}

/**
 * The target of a result link. Engines wrap results in their own redirect:
 * DuckDuckGo uses `//duckduckgo.com/l/?uddg=<encoded>`, Bing uses
 * `https://www.bing.com/ck/a?…&u=a1<base64url>`.
 */
function targetOf(href) {
  const value = String(href ?? '').replace(/&amp;/g, '&')
  const duck = /[?&]uddg=([^&]+)/.exec(value)
  if (duck !== null) {
    try {
      const raw = decodeURIComponent(duck[1])
      if (/^https?:\/\//i.test(raw)) return raw
    } catch {
      // An undecodable payload falls through to the other shapes.
    }
  }
  const bing = /[?&]u=a1([A-Za-z0-9_%-]+)/.exec(value)
  if (bing !== null) {
    try {
      const payload = decodeURIComponent(bing[1]).replace(/-/g, '+').replace(/_/g, '/')
      const padded = payload + '='.repeat((4 - (payload.length % 4)) % 4)
      const raw = Buffer.from(padded, 'base64').toString('utf8')
      if (/^https?:\/\//i.test(raw)) return raw
    } catch {
      // A payload that does not decode falls through to the raw href.
    }
  }
  if (/^https?:\/\//i.test(value) && !/duckduckgo\.com\/l\//i.test(value) && !/bing\.com\/ck\/a/i.test(value)) {
    return value
  }
  return ''
}

/**
 * The organic results of a rendered results page, as `{ url, title, snippet }`.
 * A DuckDuckGo page is read first; a Bing page is read when the page carries no
 * DuckDuckGo result.
 * @param dom - the rendered document.
 * @param maxResults - the cap on returned entries.
 */
export function resultsOf(dom, maxResults = 6) {
  const html = String(dom ?? '')
  const out = []
  const anchorPattern = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  let match = anchorPattern.exec(html)
  while (match !== null && out.length < maxResults) {
    const url = targetOf(match[1])
    if (url.length > 0) {
      const tail = html.slice(match.index + match[0].length, match.index + match[0].length + 800)
      const snippet = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(tail)
      out.push({ url, title: textOf(match[2], 160), snippet: textOf(snippet?.[1] ?? '', 300) })
    }
    match = anchorPattern.exec(html)
  }
  if (out.length > 0) return out
  const blockPattern = /<li class="b_algo"[\s\S]*?(?=<li class="b_algo"|<li class="b_pag"|<\/ol>)/gi
  for (const block of html.matchAll(blockPattern)) {
    if (out.length >= maxResults) break
    const blockHtml = block[0]
    const heading = /<h2[^>]*>([\s\S]*?)<\/h2>/i.exec(blockHtml)
    const anchor = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(heading?.[1] ?? '')
    const url = targetOf(anchor?.[1] ?? '')
    if (url.length === 0) continue
    const caption = /<p\b[^>]*class="[^"]*b_lineclamp[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(blockHtml)
      ?? /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(blockHtml)
    out.push({
      url,
      title: textOf(anchor?.[2] ?? heading?.[1] ?? '', 160),
      snippet: textOf(caption?.[1] ?? '', 300),
    })
  }
  return out
}

/** Run one headless browser page load and resolve its DOM. */
function renderPage(browserPath, url, { timeoutMs, signal }) {
  return new Promise((resolve, reject) => {
    const profileDir = join(tmpdir(), `designer-copilot-browser-${process.pid}-${Date.now()}`)
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--mute-audio',
      '--window-size=1280,900',
      `--user-agent=${DESKTOP_UA}`,
      `--user-data-dir=${profileDir}`,
      '--virtual-time-budget=9000',
      '--dump-dom',
      url,
    ]
    let child = null
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (signal !== null && signal !== undefined && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort)
      }
      rm(profileDir, { recursive: true, force: true }).catch(() => {})
      if (error !== null) reject(error)
      else resolve(value)
    }
    const onAbort = () => {
      if (child !== null) child.kill()
      finish(new Error('the browser search was cancelled'))
    }
    const timer = setTimeout(() => {
      if (child !== null) child.kill()
      finish(new Error(`the browser did not answer within ${timeoutMs} ms`))
    }, timeoutMs)
    if (signal !== null && signal !== undefined && typeof signal.addEventListener === 'function') {
      if (signal.aborted === true) {
        finish(new Error('the browser search was cancelled'))
        return
      }
      signal.addEventListener('abort', onAbort)
    }
    try {
      child = spawn(browserPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)))
      return
    }
    const chunks = []
    let size = 0
    child.stdout.on('data', (chunk) => {
      size += chunk.length
      if (size > 12 * 1024 * 1024) {
        child.kill()
        finish(new Error('the browser returned more than 12 MB of DOM'))
        return
      }
      chunks.push(chunk)
    })
    child.stderr.on('data', () => {})
    child.on('error', (error) => finish(error))
    child.on('close', (code) => {
      const dom = Buffer.concat(chunks).toString('utf8')
      if (dom.length === 0) {
        finish(new Error(`the browser exited with code ${code} and no page`))
        return
      }
      finish(null, dom)
    })
  })
}

/** The results pages to try, in order; the first one with a result wins. */
const ENGINES = [
  (query) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=us-en`,
  (query) => `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en-US&cc=US`,
]

/**
 * Search one query through the installed browser.
 * @param options - the query, the browser executable, and cancellation.
 * @returns `{ ok: true, sources }` or `{ ok: false, reason }`.
 */
export async function searchWithBrowser({ query, browserPath = '', signal, timeoutMs = 30000, maxResults = 6 }) {
  const browser = findBrowser(browserPath)
  if (browser.length === 0) return { ok: false, reason: 'no Chrome or Edge installation was found' }
  let lastReason = 'the browser returned no result on the page'
  for (const url of ENGINES.map((engine) => engine(query))) {
    try {
      const dom = await renderPage(browser, url, { timeoutMs, signal })
      const relevant = resultsOf(dom, maxResults).filter((entry) => matchesQuery(entry, query))
      if (relevant.length > 0) return { ok: true, sources: relevant }
      lastReason = 'every result the browser returned was off-topic'
    } catch (error) {
      lastReason = String(error && error.message ? error.message : error)
    }
  }
  return { ok: false, reason: lastReason }
}
