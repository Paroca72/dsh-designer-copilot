/**
 * Host-half smoke test, run with the bundled Node:
 *   node test/host-smoke.mjs
 *
 * Stubs the Cordis context and the provider, then checks the tool contracts,
 * the transport fallback, the temporary media store, and the physical
 * deletion that approval, discard, and the retention sweep perform.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

process.env.DSH_PROFILE_DIR = 'C:/Users/ASUS/.dsh/profiles/desktop'
process.env.OPENROUTER_API_KEY = 'smoke-test-key'

const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PNG_BYTES = Buffer.from(PNG_1X1, 'base64')

const calls = []
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null })
  const target = String(url)
  if (target.endsWith('/images/models') || target.endsWith('/videos/models')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: [{
          id: target.endsWith('/videos/models') ? 'mock/video' : 'mock/seedream',
          name: 'Mock model',
          supports_streaming: false,
          supported_resolutions: ['720p'],
          supported_durations: [5],
        }],
      }),
    }
  }
  if (target.endsWith('.md')) {
    return { ok: true, status: 200, text: async () => 'Official documentation for the mock model.' }
  }
  if (target.endsWith('/videos') && init && init.method === 'POST') {
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 'job1', status: 'pending', polling_url: 'http://mock.local/api/v1/videos/job1' }),
    }
  }
  if (target.endsWith('/videos/job1')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({ id: 'job1', status: 'completed', unsigned_urls: ['http://mock.local/clip.mp4'] }),
    }
  }
  if (target.endsWith('clip.mp4')) {
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([7, 7, 7, 7]).buffer,
      headers: { get: () => null },
    }
  }
  if (target.endsWith('/audio/speech/models')) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: [{
          id: 'mock/tts',
          name: 'Mock TTS',
          output_modalities: [{
            type: 'speech',
            supported_parameters: { voice: { type: 'enum', values: ['george', 'sarah'] } },
          }],
        }],
      }),
    }
  }
  if (target.endsWith('/audio/speech')) {
    return {
      ok: true,
      status: 200,
      headers: { get: (name) => (String(name).toLowerCase() === 'content-type' ? 'audio/mpeg' : null) },
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4, 5]).buffer,
    }
  }
  if (target.endsWith('/images')) {
    const count = init && init.body ? JSON.parse(init.body).n : 1
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: Array.from({ length: count }, () => ({ b64_json: PNG_1X1, media_type: 'image/png' })),
        usage: { cost: 0.04 },
      }),
    }
  }
  throw new Error(`unexpected fetch ${target}`)
}

const { apply, Config, name } = await import('../index.js')
const {
  createProject,
  readProject,
  advancePhase,
  setMediaPlan,
  updateAsset,
  handoffReady,
} = await import('../workflow.js')

assert.equal(name, 'designer-copilot')
assert.ok(Config !== undefined && Config !== null, 'Config schema should resolve')
assert.ok(Config.dict || Config.toString().includes('baseUrl'), 'Config should describe its fields')

const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'dc-smoke-'))
const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dc-home-'))
process.env.DSH_HOME = home
const tmpRoot = path.join(home, 'designer-copilot', 'tmp')
const callDir = (callId) => path.join(tmpRoot, callId)

const waitFor = async (predicate, timeoutMs = 3000) => {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return false
}

// The designer workflow owns one project on disk, and the state survives a
// reread because nothing lives in process memory.
const wfRoot = path.join(cwd, 'workflow-test')
const project = await createProject(wfRoot, { title: 'Neon site', brief: 'A landing page for a neon shop' })
assert.equal(project.phase, 'proposal')
assert.equal(project.phases.find((entry) => entry.id === 'proposal').status, 'active')
assert.equal((await readProject(wfRoot, project.id)).title, 'Neon site')
assert.equal(await readProject(wfRoot, '../escape'), null, 'a project id cannot escape the design root')
await advancePhase(wfRoot, project.id, 'directions')
assert.equal((await readProject(wfRoot, project.id)).phase, 'directions')
await setMediaPlan(wfRoot, project.id, [
  { id: 'hero', kind: 'image', purpose: 'Hero background', destination: 'web hero', prompt: 'neon street' },
  { id: 'loop', kind: 'video', purpose: 'Ambient loop', destination: 'web background' },
])
assert.equal((await readProject(wfRoot, project.id)).mediaPlan.assets.length, 2)
assert.equal(handoffReady(await readProject(wfRoot, project.id)), false, 'the handoff waits for every asset')
await updateAsset(wfRoot, project.id, 'hero', { status: 'approved', path: 'Images/hero.png', width: 1024, height: 1024 })
assert.equal(handoffReady(await readProject(wfRoot, project.id)), false)
await updateAsset(wfRoot, project.id, 'loop', { status: 'approved', path: 'Video/loop.mp4' })
const ready = await readProject(wfRoot, project.id)
assert.equal(handoffReady(ready), true)
assert.equal(ready.mediaPlan.assets[0].path, 'Images/hero.png')

// A call left behind by an earlier run, older than the retention window: the
// startup sweep must delete it without anyone approving or discarding it.
await fs.mkdir(path.join(tmpRoot, 'old-call'), { recursive: true })
await fs.writeFile(path.join(tmpRoot, 'old-call', '0.png'), PNG_BYTES)
await fs.writeFile(path.join(tmpRoot, 'old-call', 'meta.json'), JSON.stringify({
  callId: 'old-call',
  tool: 'image_generate',
  sessionId: 'session_gone',
  model: 'mock/seedream',
  transport: 'images',
  prompt: 'old generation',
  createdAt: Date.now() - 10 * 86_400_000,
  files: [{ index: 0, name: '0.png', mediaType: 'image/png', bytes: PNG_BYTES.length, width: 1, height: 1, label: '' }],
}))

const routes = []
const saved = []
const llmCalls = []
let configEdit = null
const handlers = new Map()
const session = { id: 'session_smoke' }
const bulkSession = { id: 'session_bulk' }
const workspace = {
  id: 'ws_smoke',
  title: 'Smoke workspace',
  defaultEnvironmentId: 'env_smoke',
  createdAt: '',
  updatedAt: '',
  sessionIds: [session.id],
}
const legacyWorkspace = {
  id: 'ws_legacy',
  title: 'Earlier workspace',
  // Before DSH 0.4 a Workspace stored its directory directly.
  path: cwd,
  createdAt: '',
  updatedAt: '',
  sessionIds: [],
}
let sessionDirectory = cwd
const ctx = {
  get: (service) => {
    if (service === 'webServer') {
      return {
        register: (route) => {
          const entry = { ...route }
          if (typeof route.handler === 'function' && typeof route.resource !== 'function') {
            // The Host registers handler routes so POST reaches them; the test
            // drives the same handler through a Request/Response adapter.
            entry.resource = async (request) => {
              const body = Buffer.from(await request.arrayBuffer())
              const req = {
                method: request.method,
                url: new URL(request.url).pathname + new URL(request.url).search,
                headers: Object.fromEntries(request.headers),
                async *[Symbol.asyncIterator]() {
                  if (body.length > 0) yield body
                },
              }
              let status = 200
              const headers = {}
              let payload = Buffer.alloc(0)
              const res = {
                set statusCode(value) { status = value },
                get statusCode() { return status },
                setHeader(key, value) { headers[String(key).toLowerCase()] = String(value) },
                end(chunk) {
                  if (chunk !== undefined && chunk !== null) {
                    payload = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
                  }
                },
              }
              await route.handler(req, res)
              return new Response(payload.length > 0 ? payload : null, { status, headers })
            }
          }
          routes.push(entry)
          return () => {}
        },
      }
    }
    if (service === 'llm') {
      return {
        stream: (options) => {
          llmCalls.push(options)
          const text = String(options?.messages?.[0]?.content?.[0]?.text ?? '')
          return (async function* generate() {
            // The planner asks for one JSON object; the stub answers by category
            // so the test can prove the planned prompt and settings reach the
            // provider.
            if (String(options?.system ?? '').startsWith('You are the media planner of Designer Copilot')) {
              const category = /^Category: (\w+)/m.exec(text)?.[1] ?? 'image'
              const brief = /Brief \(what the user asked for\):\n([\s\S]*?)\n\n/.exec(text)?.[1] ?? ''
              if (brief.includes('HEURISTIC')) {
                yield { type: 'text-delta', text: 'No JSON here, just prose about the shot.' }
                yield { type: 'finish', reason: { kind: 'stop' } }
                return
              }
              const plan = category === 'video'
                ? {
                  prompt: `ENRICHED VIDEO: ${brief}`,
                  duration: 5,
                  resolution: '720p',
                  aspect_ratio: '16:9',
                  generate_audio: true,
                  reason: 'web loop: 720p keeps the clip light',
                }
                : category === 'speech'
                  ? {
                    prompt: `ENRICHED SPEECH: ${brief}`,
                    voice: 'george',
                    speed: 1.1,
                    format: 'mp3',
                    reason: 'narration voice, slightly faster pacing',
                  }
                  : {
                    prompt: `ENRICHED IMAGE: ${brief}`,
                    resolution: '1K',
                    aspect_ratio: '16:9',
                    reason: 'web hero: 1K keeps the page fast',
                  }
              yield { type: 'text-delta', text: JSON.stringify(plan) }
              yield { type: 'finish', reason: { kind: 'stop' } }
              return
            }
            if (String(options?.system ?? '').startsWith('You are the lead of a design studio')) {
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  title: 'Neon site',
                  summary: 'Research, three directions, a media plan, and a build brief.',
                  expectedAssets: 3,
                  notes: 'Keep it small.',
                }),
              }
              yield { type: 'finish', reason: { kind: 'stop' } }
              return
            }
            if (String(options?.system ?? '').startsWith('You are a design researcher')) {
              yield { type: 'text-delta', text: '## Patterns\n- Big heroes\n## Opportunities\n- Differ\n## Sources\n- https://alpha.example' }
              yield { type: 'finish', reason: { kind: 'stop' } }
              return
            }
            if (String(options?.system ?? '').startsWith('You are the art director of a design studio')) {
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  directions: [
                    { title: 'Editorial', rationale: 'calm and typographic', prompt: 'editorial layout mockup' },
                    { title: 'Bold', rationale: 'loud and graphic', prompt: 'bold layout mockup' },
                    { title: 'Minimal', rationale: 'clean and airy', prompt: 'minimal layout mockup' },
                  ],
                }),
              }
              yield { type: 'finish', reason: { kind: 'stop' } }
              return
            }
            if (String(options?.system ?? '').startsWith('You are the media planner of a design studio')) {
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  assets: [
                    { kind: 'image', purpose: 'Hero background', destination: 'full-bleed 16:9', prompt: 'neon street' },
                    { kind: 'video', purpose: 'Ambient loop', destination: 'muted 8s loop', prompt: 'neon sign flicker' },
                    { kind: 'speech', purpose: 'Intro voice-over', destination: '20s narration', prompt: 'warm narrator' },
                  ],
                }),
              }
              yield { type: 'finish', reason: { kind: 'stop' } }
              return
            }
            if (String(options?.system ?? '').startsWith('You are the design lead')) {
              yield {
                type: 'text-delta',
                text: JSON.stringify({
                  sections: [{ name: 'Hero', layout: 'full-bleed', notes: 'one CTA' }],
                  tokens: { colors: { background: '#0b0b0f', accent: '#ff2d55' } },
                }),
              }
              yield { type: 'finish', reason: { kind: 'stop' } }
              return
            }
            yield { type: 'text-delta', text: '## Overview\n\nA mock guide written by the stub LLM.\n' }
            yield { type: 'finish', reason: { kind: 'stop' } }
          })()
        },
      }
    }
    if (service === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'openrouter', model: 'mock/llm' }) }
    if (service === 'agents') {
      return {
        get: (id) => {
          if (id === session.id) return { session }
          if (id === bulkSession.id) return { session: bulkSession }
          return undefined
        },
        list: () => [{ session }, { session: bulkSession }],
      }
    }
    if (service === 'web') {
      return {
        search: async () => ({
          sources: [
            { url: 'https://alpha.example', title: 'Alpha' },
            { url: 'https://beta.example', title: 'Beta' },
            { url: 'https://gamma.example', title: 'Gamma' },
          ],
        }),
        fetch: async (request) => ({
          url: request.url,
          statusCode: 200,
          body: {
            kind: 'html',
            content: '<title>Alpha shop</title><h1>Neon</h1><h2>Collection</h2>'
              + '<nav><a>Home</a><a>Shop</a></nav><button>Buy</button>',
          },
          truncated: false,
        }),
      }
    }
    if (service === 'workspaceRegistry') {
      return {
        get: (id) => (id === workspace.id ? workspace : (id === legacyWorkspace.id ? legacyWorkspace : undefined)),
        list: () => [workspace],
        resolveByPath: async (target) => (target === cwd ? workspace : undefined),
        // DSH 0.4: Workspace.path is gone; its default environment owns the
        // directories and the first is the shared project root.
        environments: {
          mainDirectory: (id) => (id === workspace.defaultEnvironmentId ? cwd : undefined),
        },
      }
    }
    if (service === 'configEditor') {
      return {
        entries: () => [{ id: 'include:designer-copilot' }],
        edit: async (entry, change) => {
          configEdit = change({ imageModel: 'mock/old-image' }, {})
        },
      }
    }
    return undefined
  },
  effect(fn) {
    const disposer = fn()
    return typeof disposer === 'function' ? disposer : () => {}
  },
  on(eventName, handler) {
    handlers.set(eventName, handler)
    return () => { handlers.delete(eventName) }
  },
  inject(_dependencies, callback) {
    const scoped = {
      get: (service) => ctx.get(service),
      effect: (fn) => {
        const disposer = fn()
        return typeof disposer === 'function' ? disposer : () => {}
      },
    }
    callback(scoped)
    return () => {}
  },
  tools: {
    register(definition) {
      saved.push({ kind: 'tool', definition })
      return () => {}
    },
  },
  commands: { register(definition) { saved.push({ kind: 'command', definition }); return () => {} } },
  workingDirectory: {
    async ensure() { return sessionDirectory },
    get() { return cwd },
  },
}

apply(ctx, {
  baseUrl: 'http://mock.local/api/v1',
  imageModel: 'mock/seedream',
  speechModel: 'mock/tts',
  videoModel: 'mock/video',
  transport: 'auto',
  guidesAuto: false,
  tempRetentionDays: 7,
})

// Competitor research reads the market through the web service and asks the
// model for a note; without a web provider the phase is skipped, not failed.
const { researchCompetitors } = await import('../research.js')
let researchPrompt = ''
const research = await researchCompetitors({
  web: ctx.get('web'),
  complete: async (options) => {
    researchPrompt = options.user
    return { text: '## Patterns\n- Big heroes\n## Opportunities\n- Differ\n## Sources\n- alpha', by: 'test' }
  },
  brief: 'a neon shop landing page',
  signal: new AbortController().signal,
})
assert.equal(research.ok, true)
assert.equal(research.sources.length, 3, 'each competitor host is read once')
assert.match(research.markdown, /Patterns/)
assert.match(researchPrompt, /Neon/, 'the page outline reaches the model')
assert.equal(
  (await researchCompetitors({ web: null, complete: async () => ({ text: 'x' }), brief: 'x' })).ok,
  false,
  'a missing web provider is reported, not thrown',
)
const failingSearch = {
  search: async () => {
    const error = new Error('no search provider')
    error.code = 'WEB_PROVIDER_UNAVAILABLE'
    throw error
  },
  fetch: async () => ({}),
}
const failedResearch = await researchCompetitors({
  web: failingSearch,
  complete: async () => ({ text: 'x' }),
  brief: 'x',
})
assert.equal(failedResearch.ok, false)
assert.match(failedResearch.reason, /WEB_PROVIDER_UNAVAILABLE/, 'the real search failure is reported')

// Without a search credential the phase still runs: the installed browser
// discovers the pages, and a decoy result is dropped before it becomes a source.
let browsedQueries = []
const browsed = await researchCompetitors({
  web: {
    search: async () => {
      const error = new Error('no search credential')
      error.code = 'WEB_PROVIDER_CREDENTIAL_MISSING'
      throw error
    },
    fetch: async (request) => ({
      url: request.url,
      statusCode: 200,
      body: { kind: 'html', content: '<title>Delta</title><h1>Work</h1><nav><a>Studio</a></nav>' },
      truncated: false,
    }),
  },
  browserSearch: async (query) => {
    browsedQueries.push(query)
    return {
      ok: true,
      sources: [
        { url: 'https://delta.example/work', title: 'Calm portfolio studio', snippet: 'A quiet portfolio grid' },
        { url: 'https://decoy.example/', title: 'Summer Place Apartments', snippet: 'Decoy results are served to bots' },
      ],
    }
  },
  complete: async () => ({ text: '## Patterns\n- quiet grids' }),
  brief: 'a calm portfolio',
})
assert.equal(browsed.ok, true, 'a missing search credential degrades to the browser fallback')
assert.equal(browsedQueries.length, 2, 'each query is browsed once')
assert.deepEqual(browsed.sources, ['https://delta.example/work'], 'only the relevant browser results are read')
assert.equal(
  (await researchCompetitors({
    web: { search: async () => { throw new Error('x') }, fetch: async () => ({}) },
    browserSearch: async () => ({ ok: false, reason: 'no Chrome or Edge installation was found' }),
    complete: async () => ({ text: 'x' }),
    brief: 'x',
  })).ok,
  false,
  'a browser that finds nothing still skips the phase',
)

// The browser fallback reads a real results page: the wrapper link is decoded
// to its target, and the page's own chrome is not mistaken for a result.
const { resultsOf } = await import('../browsersearch.js')
const resultDom = '<ol id="b_results"><li class="b_algo" data-id="" iid="SERP.1">'
  + '<h2><a target="_blank" href="https://www.bing.com/ck/a?!&amp;&amp;p=abc&amp;u=a1aHR0cHM6Ly9leGFtcGxlLmNvbS9h&amp;ntb=1">Example A</a></h2>'
  + '<div class="b_caption"><p class="b_lineclamp2">A quiet grid</p></div></li>'
  + '<li class="b_pag">next</li></ol>'
assert.deepEqual(resultsOf(resultDom, 6), [
  { url: 'https://example.com/a', title: 'Example A', snippet: 'A quiet grid' },
])

// Three directions are planned, rendered once at 1K, and stored in the project
// folder so the library stays free of proposals.
const { planDirections, writeDirections } = await import('../directions.js')
const specs = await planDirections({
  complete: async () => ({
    text: JSON.stringify({
      directions: [
        { title: 'Editorial', rationale: 'calm and typographic', prompt: 'editorial layout mockup' },
        { title: 'Bold', rationale: 'loud and graphic', prompt: 'bold layout mockup' },
        { title: 'Minimal', rationale: 'clean and airy', prompt: 'minimal layout mockup' },
      ],
    }),
  }),
  brief: 'a neon shop landing page',
  research: '## Patterns\n- big heroes',
})
assert.equal(specs.length, 3)
assert.deepEqual(specs.map((entry) => entry.id), ['direction-1', 'direction-2', 'direction-3'])
const storedDirections = await writeDirections({
  root: wfRoot,
  projectId: project.id,
  directions: specs,
  generateImage: async () => ({ data: PNG_BYTES, mediaType: 'image/png' }),
})
assert.equal(storedDirections.length, 3)
const directionDir = path.join(wfRoot, '.designer-copilot', 'design', project.id, 'directions')
assert.ok(await fs.stat(path.join(directionDir, 'direction-2.png')))
const directionIndex = JSON.parse(await fs.readFile(path.join(directionDir, 'index.json'), 'utf8'))
assert.equal(directionIndex[0].imagePath, 'directions/direction-1.png')

// The media plan is derived, validated, and capped before the user confirms it.
const { planMediaAssets } = await import('../mediaplan.js')
const plannedAssets = await planMediaAssets({
  complete: async () => ({
    text: JSON.stringify({
      assets: [
        { kind: 'image', purpose: 'Hero background', destination: 'full-bleed 16:9', prompt: 'neon street' },
        { kind: 'video', purpose: 'Ambient loop', destination: 'muted 8s loop', prompt: 'neon sign flicker' },
        { kind: 'speech', purpose: 'Intro voice-over', destination: '20s narration', prompt: 'warm narrator' },
        { kind: 'image', purpose: '', prompt: 'dropped: the purpose is empty' },
      ],
    }),
  }),
  brief: 'a neon shop landing page',
  direction: { title: 'Bold', rationale: 'loud', prompt: 'bold mockup' },
  research: '',
})
assert.equal(plannedAssets.length, 3, 'an asset without a purpose is dropped')
assert.deepEqual(plannedAssets.map((entry) => entry.id), ['asset-1', 'asset-2', 'asset-3'])
assert.equal(plannedAssets[1].kind, 'video')
const manyAssets = await planMediaAssets({
  complete: async () => ({
    text: JSON.stringify({
      assets: Array.from({ length: 12 }, (_, index) => ({ kind: 'image', purpose: `Asset ${index + 1}` })),
    }),
  }),
  brief: 'x',
  direction: null,
  research: '',
})
assert.equal(manyAssets.length, 8, 'the plan is capped at eight assets')

// The handoff composes the build brief from the state and refuses while an
// asset is still missing.
const { writeHandoff } = await import('../handoff.js')
const handoffProject = await readProject(wfRoot, project.id)
const handoff = await writeHandoff({
  root: wfRoot,
  projectId: project.id,
  project: handoffProject,
  research: '## Patterns\n- Big heroes',
  direction: { title: 'Bold', rationale: 'loud', prompt: 'bold mockup' },
  assets: handoffProject.mediaPlan.assets,
  complete: async () => ({
    text: JSON.stringify({
      sections: [
        { name: 'Opening', layout: 'full-bleed, left-aligned copy', notes: 'one CTA' },
        { name: 'Gallery', layout: '3-column grid', notes: '' },
      ],
      assets: [{ id: 'hero', section: 'Opening' }],
      tokens: { colors: { background: '#0b0b0f', accent: '#ff2d55' }, typography: { family: 'Inter' } },
    }),
  }),
})
assert.equal(handoff.briefPath, 'BRIEF.md')
const projectDir = path.join(wfRoot, '.designer-copilot', 'design', project.id)
const briefText = await fs.readFile(path.join(projectDir, 'BRIEF.md'), 'utf8')
assert.match(briefText, /## Build instructions/)
assert.match(briefText, /Hero/)
const tokens = JSON.parse(await fs.readFile(path.join(projectDir, 'tokens.json'), 'utf8'))
assert.equal(tokens.colors.accent, '#ff2d55')
const manifest = JSON.parse(await fs.readFile(path.join(projectDir, 'assets.json'), 'utf8'))
assert.equal(manifest.assets[0].section, 'Opening', 'the model asset mapping is used')

// The app recipe: portrait screen directions and a screen-structure brief.
const appBriefProject = await createProject(wfRoot, {
  type: 'app',
  title: 'App brief',
  brief: 'A mobile app for a coffee subscription.',
})
let appAspect = ''
await writeDirections({
  root: wfRoot,
  projectId: appBriefProject.id,
  directions: [{ id: 'direction-1', title: 'Home', rationale: '', prompt: 'a home screen' }],
  type: 'app',
  generateImage: async ({ aspectRatio }) => {
    appAspect = aspectRatio
    return { data: Buffer.from('app'), mediaType: 'image/png' }
  },
})
assert.equal(appAspect, '9:16', 'app directions render portrait')
const appHandoff = await writeHandoff({
  root: wfRoot,
  projectId: appBriefProject.id,
  project: {
    ...appBriefProject,
    mediaPlan: { confirmedAt: '2026-01-01T00:00:00.000Z', assets: handoffProject.mediaPlan.assets },
  },
  research: '',
  direction: { title: 'Warm', rationale: '', prompt: 'warm app' },
  assets: handoffProject.mediaPlan.assets,
  complete: async () => ({
    text: JSON.stringify({
      sections: [{ name: 'Home', layout: 'feed', notes: '' }],
      assets: [{ id: 'hero', section: 'Home' }],
      tokens: { colors: { background: '#fff' } },
    }),
  }),
})
assert.equal(appHandoff.briefPath, 'BRIEF.md')
const appBriefText = await fs.readFile(
  path.join(wfRoot, '.designer-copilot', 'design', appBriefProject.id, 'BRIEF.md'),
  'utf8',
)
assert.match(appBriefText, /## Screen structure/, 'the app brief speaks of screens')
assert.match(appBriefText, /Implement the screens and the navigation/)

// The PDF recipe: A4 portrait directions and a document-structure brief.
const pdfBriefProject = await createProject(wfRoot, {
  type: 'pdf',
  title: 'PDF brief',
  brief: 'A print lookbook for a coffee roastery.',
})
let pdfAspect = ''
await writeDirections({
  root: wfRoot,
  projectId: pdfBriefProject.id,
  directions: [{ id: 'direction-1', title: 'Cover', rationale: '', prompt: 'an A4 cover' }],
  type: 'pdf',
  generateImage: async ({ aspectRatio }) => {
    pdfAspect = aspectRatio
    return { data: Buffer.from('pdf'), mediaType: 'image/png' }
  },
})
assert.equal(pdfAspect, '3:4', 'pdf directions render A4 portrait')
const pdfHandoff = await writeHandoff({
  root: wfRoot,
  projectId: pdfBriefProject.id,
  project: {
    ...pdfBriefProject,
    mediaPlan: { confirmedAt: '2026-01-01T00:00:00.000Z', assets: handoffProject.mediaPlan.assets },
  },
  research: '',
  direction: { title: 'Editorial', rationale: '', prompt: 'editorial print' },
  assets: handoffProject.mediaPlan.assets,
  complete: async () => ({
    text: JSON.stringify({
      sections: [{ name: 'Cover', layout: 'full-bleed photograph, masthead top', notes: '3 mm bleed' }],
      assets: [{ id: 'hero', section: 'Cover' }],
      tokens: { colors: { background: '#fbf6ef', text: '#2b1d14' } },
    }),
  }),
})
assert.equal(pdfHandoff.briefPath, 'BRIEF.md')
const pdfBriefText = await fs.readFile(
  path.join(wfRoot, '.designer-copilot', 'design', pdfBriefProject.id, 'BRIEF.md'),
  'utf8',
)
assert.match(pdfBriefText, /## Document structure/, 'the pdf brief speaks of pages')
assert.match(pdfBriefText, /print-ready PDF/)
let handoffRefused = false
try {
  await writeHandoff({
    root: wfRoot,
    projectId: project.id,
    project: { ...handoffProject, mediaPlan: { ...handoffProject.mediaPlan, assets: [{ id: 'x', status: 'planned' }] } },
    research: '',
    direction: null,
    assets: [],
    complete: async () => ({ text: '{}' }),
  })
} catch {
  handoffRefused = true
}
assert.ok(handoffRefused, 'the handoff refuses while an asset is planned')

assert.ok(await waitFor(async () => {
  try {
    await fs.stat(path.join(tmpRoot, 'old-call'))
    return false
  } catch {
    return true
  }
}), 'the startup sweep deletes calls older than the retention window')

const tools = saved.filter((entry) => entry.kind === 'tool')
assert.equal(tools.length, 5, 'every media tool, the guide tool, and the workflow tool are registered globally')
const imageTool = tools.find((entry) => entry.definition.name === 'image_generate').definition
const speech = tools.find((entry) => entry.definition.name === 'speech_generate').definition
const video = tools.find((entry) => entry.definition.name === 'video_generate').definition
const guideTool = tools.find((entry) => entry.definition.name === 'media_guide').definition
const workflow = tools.find((entry) => entry.definition.name === 'designer_workflow').definition
assert.ok(imageTool && speech && video && guideTool && workflow, 'all five tools are registered')
assert.equal(workflow.timeoutMs, 300000, 'the workflow tool outlives research and three images')
assert.ok(imageTool.parameters.prompt.required, 'prompt should be required')
assert.equal(video.timeoutMs, 900000, 'the video tool must outlive the job')

const controller = new AbortController()
const value = await imageTool.execute(
  { prompt: 'a neon storefront at night', context: 'hero image of a marketing website', count: 1 },
  { callId: 'call_smoke', agent: session, signal: controller.signal },
)
assert.equal(value.transport, 'images', 'catalog hit should select the images API')
assert.equal(value.files.length, 1)
assert.equal(value.files[0].mediaType, 'image/png')
assert.equal(value.files[0].width, 1, 'the plugin reads image dimensions from the stored bytes')
assert.equal(value.files[0].height, 1)
assert.ok(typeof value.files[0].path === 'string' && await fs.stat(value.files[0].path), 'the image result names the temporary file')
assert.equal(value.costUsd, 0.04)
assert.ok(calls.some((entry) => entry.url.endsWith('/images')), 'should post to the images endpoint')

// The planner rewrote the prompt for the model and sized the image for the
// destination: the enriched prompt and the planned settings reach the provider.
assert.equal(value.prompt, 'ENRICHED IMAGE: a neon storefront at night', 'the planned prompt is the one sent')
assert.equal(value.planSource, 'model', 'the configured model planned this call')
assert.equal(value.resolution, '1K', 'a web hero gets the light tier')
assert.equal(value.aspectRatio, '16:9')
const imageRequest = calls.find((entry) => entry.url.endsWith('/images') && entry.body?.prompt)
assert.ok(imageRequest, 'the image request carries the prompt')
assert.equal(imageRequest.body.prompt, 'ENRICHED IMAGE: a neon storefront at night')
assert.equal(imageRequest.body.resolution, '1K')
assert.equal(imageRequest.body.aspect_ratio, '16:9')
assert.ok(
  llmCalls.some((call) => String(call.system ?? '').startsWith('You are the media planner')),
  'the plugin plans the prompt before generating',
)

// The media is stored by the plugin, not in the host attachment store.
assert.ok(await fs.stat(callDir('call_smoke')), 'the temporary call directory exists')
assert.ok(await fs.stat(path.join(callDir('call_smoke'), '0.png')), 'the image bytes are stored verbatim')

// The agent names and describes the asset when the file is created.
const tempMeta = JSON.parse(await fs.readFile(path.join(callDir('call_smoke'), 'meta.json'), 'utf8'))
assert.ok(tempMeta.files[0].title.length > 0, 'a title is assigned at creation')
assert.ok(tempMeta.files[0].description.length > 0, 'a description is assigned at creation')
const createdTitle = tempMeta.files[0].title
assert.equal(tempMeta.prompt, 'ENRICHED IMAGE: a neon storefront at night', 'the sent prompt is stored')
assert.equal(tempMeta.brief, 'a neon storefront at night', 'the original brief is stored')
assert.equal(tempMeta.context, 'hero image of a marketing website', 'the destination is stored')
assert.equal(tempMeta.plan.source, 'model')
assert.equal(tempMeta.plan.settings.resolution, '1K')
assert.equal(tempMeta.plan.reason, 'web hero: 1K keeps the page fast')

const rendered = imageTool.output.render(undefined, value)
assert.equal(rendered.length, 1, 'the tool result is text only: the model does not receive image blocks')
assert.equal(rendered[0].type, 'text')
assert.match(rendered[0].text, /Awaiting user approval/)

// Browser reads: the card gets the file list, and the byte route serves it.
const resultRoute = routes.find((entry) => entry.path === '/designer-copilot/result')
assert.ok(resultRoute !== undefined, 'the result route should be registered')
const resultBody = await (await resultRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/result?session=session_smoke&callId=call_smoke',
))).json()
assert.equal(resultBody.files.length, 1)
assert.equal(resultBody.files[0].name.endsWith('.png'), true)
const mediaRoute = routes.find((entry) => entry.path === '/designer-copilot/media')
assert.ok(mediaRoute !== undefined, 'the media route should be registered')
const mediaResponse = await mediaRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/media?call=call_smoke&i=0',
))
assert.equal(mediaResponse.status, 200)
assert.equal(mediaResponse.headers.get('content-type'), 'image/png')
assert.deepEqual(Buffer.from(await mediaResponse.arrayBuffer()), PNG_BYTES)

// Approval copies the bytes into the gallery and deletes the temporary copy.
const command = saved.find((entry) => entry.kind === 'command' && entry.definition.name === 'designer-save')
assert.ok(command, 'save command should be registered')
const discardCommand = saved.find((entry) => entry.kind === 'command' && entry.definition.name === 'designer-discard')
assert.ok(discardCommand, 'discard command should be registered')

const result = await command.definition.handler({
  commandId: 'cmd_1',
  agent: session,
  rawInput: 'call_smoke hero',
  attachments: [],
  signal: new AbortController().signal,
})
assert.equal(result.kind, 'success', `save should succeed: ${JSON.stringify(result)}`)

const galleryDir = path.join(cwd, '.designer-copilot', 'gallery', 'Images')
const entries = await fs.readdir(galleryDir)
const image = entries.find((entry) => entry.endsWith('.png'))
const sidecar = entries.find((entry) => entry.endsWith('.png.json'))
assert.ok(image, 'the approved image should exist on disk')
assert.ok(sidecar, 'the sidecar should exist on disk')
const meta = JSON.parse(await fs.readFile(path.join(galleryDir, sidecar), 'utf8'))
assert.equal(meta.prompt, 'ENRICHED IMAGE: a neon storefront at night', 'the sidecar keeps the prompt that produced the file')
assert.equal(meta.brief, 'a neon storefront at night')
assert.equal(meta.context, 'hero image of a marketing website')
assert.equal(meta.plan.source, 'model')
assert.equal(meta.callId, 'call_smoke')
assert.equal(meta.width, 1)
assert.equal(meta.model, 'mock/seedream')
assert.equal(meta.transport, 'images')
assert.equal(meta.name, createdTitle, 'the sidecar keeps the title assigned at creation')
assert.ok(typeof meta.name === 'string' && meta.name.length > 0, 'properties are generated with the item')
assert.ok(typeof meta.description === 'string' && meta.description.length > 0)

assert.ok(await waitFor(async () => {
  try {
    await fs.stat(callDir('call_smoke'))
    return false
  } catch {
    return true
  }
}), 'approval deletes the temporary media from disk')

// An explicit setting wins over the plan, and an unusable planning answer
// degrades to heuristics without rewriting the brief.
const explicit = await imageTool.execute(
  { prompt: 'a neon storefront at dusk', context: 'hero image of a marketing website', resolution: '4K' },
  { callId: 'call_explicit', agent: session, signal: new AbortController().signal },
)
assert.equal(explicit.resolution, '4K', 'an explicit resolution wins over the planned one')
assert.equal(
  calls.find((entry) => entry.url.endsWith('/images') && entry.body?.prompt === 'ENRICHED IMAGE: a neon storefront at dusk').body.resolution,
  '4K',
)
const heuristic = await imageTool.execute(
  { prompt: 'HEURISTIC full-page illustration for an A4 PDF', context: 'full-page illustration in an A4 PDF' },
  { callId: 'call_heuristic', agent: session, signal: new AbortController().signal },
)
assert.equal(heuristic.planSource, 'heuristic', 'a planner that answers prose falls back to heuristics')
assert.equal(heuristic.prompt, 'HEURISTIC full-page illustration for an A4 PDF', 'a heuristic never rewrites the brief')
assert.equal(heuristic.resolution, '2K', 'a PDF destination gets a high tier without a planner')

const again = await command.definition.handler({
  commandId: 'cmd_2', agent: session, rawInput: 'call_smoke', attachments: [],
  signal: new AbortController().signal,
})
assert.equal(again.kind, 'success')
assert.match(again.text, /Already saved/)
assert.equal((await fs.readdir(galleryDir)).length, 2, 'a second approval must not duplicate files')

// Once the temporary copy is gone, the card is told the item was saved.
const expired = await resultRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/result?session=session_smoke&callId=call_smoke',
))
assert.equal(expired.status, 410)
const expiredBody = await expired.json()
assert.equal(expiredBody.expired, true)
assert.equal(expiredBody.approved.length, 1, 'the expired result names the gallery copy')

// A multi-image call keeps one file per image, and the library stays rooted at
// the workspace even when the Session directory is a subdirectory of it.
const nested = path.join(cwd, 'nested')
await fs.mkdir(nested, { recursive: true })
sessionDirectory = nested
const multiValue = await imageTool.execute(
  { prompt: 'two neon angles', count: 2 },
  { callId: 'call_multi', agent: session, signal: new AbortController().signal },
)
assert.equal(multiValue.files.length, 2)
const multiSaved = await command.definition.handler({
  commandId: 'cmd_3', agent: session, rawInput: 'call_multi', attachments: [],
  signal: new AbortController().signal,
})
sessionDirectory = cwd
assert.equal(multiSaved.kind, 'success')
const pathsOf = (text) => text.replace(/^(Saved \d+ files? to |Already saved: )/, '').split(', ')
const firstPaths = pathsOf(multiSaved.text)
assert.equal(firstPaths.length, 2, `both images are reported: ${multiSaved.text}`)
assert.equal(new Set(firstPaths).size, 2, `each image gets its own file: ${multiSaved.text}`)
assert.ok(
  firstPaths.every((entry) => entry.startsWith('.designer-copilot/gallery/Images/')),
  `gallery paths are workspace-relative, not session-relative: ${multiSaved.text}`,
)
const multiAgain = await command.definition.handler({
  commandId: 'cmd_4', agent: session, rawInput: 'call_multi', attachments: [],
  signal: new AbortController().signal,
})
assert.equal(multiAgain.kind, 'success')
assert.deepEqual(pathsOf(multiAgain.text).sort(), firstPaths.sort(), 'a second approval reports the same two files')

// Speech: text in, one temporary file out, approved into its own category.
const speechValue = await speech.execute(
  { text: 'Ciao dal designer, questa e una prova.' },
  { callId: 'call_speech', agent: session, signal: new AbortController().signal },
)
assert.equal(speechValue.model, 'mock/tts')
assert.equal(speechValue.mediaType, 'audio/mpeg')
assert.equal(speechValue.voice, 'george', 'the planner chooses a declared voice')
assert.equal(speechValue.prompt, 'ENRICHED SPEECH: Ciao dal designer, questa e una prova.', 'the planned script is the one spoken')
assert.equal(speechValue.planSource, 'model')
const speechRequest = calls.find((entry) => entry.url.endsWith('/audio/speech') && entry.body?.input)
assert.equal(speechRequest.body.input, 'ENRICHED SPEECH: Ciao dal designer, questa e una prova.')
assert.equal(speechRequest.body.voice, 'george')
assert.ok(speechValue.name.endsWith('.mp3'))
assert.ok(typeof speechValue.path === 'string' && await fs.stat(speechValue.path), 'the result names the temporary file so the session can use it')
const speechRendered = speech.output.render(undefined, speechValue)
assert.equal(speechRendered.length, 1)
assert.equal(speechRendered[0].type, 'text')
assert.match(speechRendered[0].text, /Temporary file:/)

const pendingRoute = routes.find((entry) => entry.path === '/designer-copilot/pending')
assert.ok(pendingRoute, 'the pending route is registered')
const pendingBefore = await (await pendingRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/pending?session=session_smoke',
))).json()
const pendingSpeech = pendingBefore.items.find((item) => item.callId === 'call_speech')
assert.ok(pendingSpeech, 'an unapproved clip is listed as pending')
assert.equal(pendingSpeech.files[0].mediaType, 'audio/mpeg')
assert.equal(pendingSpeech.files[0].index, 0)

const speechSaved = await command.definition.handler({
  commandId: 'cmd_5', agent: session, rawInput: 'call_speech voiceover', attachments: [],
  signal: new AbortController().signal,
})
assert.equal(speechSaved.kind, 'success', JSON.stringify(speechSaved))
const pendingAfterSave = await (await pendingRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/pending?session=session_smoke',
))).json()
assert.equal(
  pendingAfterSave.items.some((item) => item.callId === 'call_speech'),
  false,
  'approval clears the pending item',
)

// Approve and Discard from the panel go through loopback routes, not the Client
// command bridge: the same gesture must work without that bridge.
const routeValue = await speech.execute(
  { text: 'Approvato dal pannello.' },
  { callId: 'call_route', agent: session, signal: new AbortController().signal },
)
assert.equal(routeValue.mediaType, 'audio/mpeg')
const approveRoute = routes.find((entry) => entry.path === '/designer-copilot/media/approve')
assert.ok(approveRoute !== undefined, 'the approve route is registered')
const approveResponse = await approveRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/media/approve',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 'session_smoke', callId: 'call_route' }),
  },
))
assert.equal(approveResponse.status, 200)
const approveBody = await approveResponse.json()
assert.equal(approveBody.ok, true)
assert.match(approveBody.text, /Saved/)
const pendingAfterApprove = await (await pendingRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/pending?session=session_smoke',
))).json()
assert.equal(
  pendingAfterApprove.items.some((item) => item.callId === 'call_route'),
  false,
  'the approve route clears the pending item',
)

const dropValue = await speech.execute(
  { text: 'Da scartare.' },
  { callId: 'call_drop', agent: session, signal: new AbortController().signal },
)
assert.equal(dropValue.mediaType, 'audio/mpeg')
const discardRoute = routes.find((entry) => entry.path === '/designer-copilot/media/discard')
assert.ok(discardRoute !== undefined, 'the discard route is registered')
const discardResponse = await discardRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/media/discard',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 'session_smoke', callId: 'call_drop' }),
  },
))
assert.equal(discardResponse.status, 200)
const pendingAfterDiscard = await (await pendingRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/pending?session=session_smoke',
))).json()
assert.equal(
  pendingAfterDiscard.items.some((item) => item.callId === 'call_drop'),
  false,
  'the discard route deletes the temporary file',
)
const speechDir = path.join(cwd, '.designer-copilot', 'gallery', 'Audio')
const speechEntries = await fs.readdir(speechDir)
const speechMetas = await Promise.all(speechEntries
  .filter((entry) => entry.endsWith('.mp3.json'))
  .map(async (entry) => JSON.parse(await fs.readFile(path.join(speechDir, entry), 'utf8'))))
const speechMeta = speechMetas.find((meta) => meta.prompt === 'ENRICHED SPEECH: Ciao dal designer, questa e una prova.')
assert.ok(speechMeta, 'the approved clip should exist on disk')
assert.equal(speechMeta.model, 'mock/tts', 'the sidecar names the speech model that produced the clip')
assert.equal(speechMeta.mediaType, 'audio/mpeg')
assert.equal(speechMeta.transport, '/audio/speech')
assert.equal(speechMeta.prompt, 'ENRICHED SPEECH: Ciao dal designer, questa e una prova.')
assert.equal(speechMeta.brief, 'Ciao dal designer, questa e una prova.')
assert.equal(speechMeta.plan.settings.voice, 'george')

// approval: "auto" saves straight into the library: no pending item is left.
const autoValue = await speech.execute(
  { text: 'Salvata senza approvazione.', approval: 'auto' },
  { callId: 'call_auto', agent: session, signal: new AbortController().signal },
)
assert.equal(autoValue.approved, true, 'the auto call reports the approval')
assert.ok(Array.isArray(autoValue.libraryPaths) && autoValue.libraryPaths.length === 1)
assert.ok(await fs.stat(path.join(cwd, autoValue.libraryPaths[0])), 'the auto-approved file is in the gallery')
const pendingAfterAuto = await (await pendingRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/pending?session=session_smoke',
))).json()
assert.equal(
  pendingAfterAuto.items.some((item) => item.callId === 'call_auto'),
  false,
  'an auto-approved call is not pending',
)

// Approve all and Discard all act on every pending call of one Session.
await speech.execute(
  { text: 'Bulk uno.' },
  { callId: 'call_bulk_1', agent: bulkSession, signal: new AbortController().signal },
)
await speech.execute(
  { text: 'Bulk due.' },
  { callId: 'call_bulk_2', agent: bulkSession, signal: new AbortController().signal },
)
const bulkApprove = await approveRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/media/approve',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 'session_bulk' }),
  },
))
assert.equal(bulkApprove.status, 200)
const bulkApproveBody = await bulkApprove.json()
assert.equal(bulkApproveBody.ok, true)
assert.equal(bulkApproveBody.approved, 2, 'every pending call of the Session is approved')
const bulkPending = await (await pendingRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/pending?session=session_bulk',
))).json()
assert.equal(bulkPending.items.length, 0)

await speech.execute(
  { text: 'Drop uno.' },
  { callId: 'call_drop_1', agent: bulkSession, signal: new AbortController().signal },
)
await speech.execute(
  { text: 'Drop due.' },
  { callId: 'call_drop_2', agent: bulkSession, signal: new AbortController().signal },
)
const bulkDiscard = await discardRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/media/discard',
  {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 'session_bulk' }),
  },
))
assert.equal(bulkDiscard.status, 200)
const bulkDiscardBody = await bulkDiscard.json()
assert.equal(bulkDiscardBody.discarded, 2, 'every pending call of the Session is discarded')
const dropPending = await (await pendingRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/pending?session=session_bulk',
))).json()
assert.equal(dropPending.items.length, 0)

// Video: submit, poll, download, store — with the capability check in front.
const videoValue = await video.execute(
  { prompt: 'a slow pan over a mountain lake', duration: 5 },
  { callId: 'call_video', agent: session, signal: new AbortController().signal },
)
assert.equal(videoValue.mediaType, 'video/mp4')
assert.equal(videoValue.jobId, 'job1')
assert.equal(videoValue.duration, 5)
assert.equal(videoValue.prompt, 'ENRICHED VIDEO: a slow pan over a mountain lake', 'the planned shot is the one submitted')
assert.equal(videoValue.resolution, '720p', 'the planner sizes the clip for the web destination')
assert.equal(videoValue.planSource, 'model')
const videoRequest = calls.find((entry) => entry.url.endsWith('/videos') && entry.body?.prompt)
assert.equal(videoRequest.body.prompt, 'ENRICHED VIDEO: a slow pan over a mountain lake')
assert.equal(videoRequest.body.duration, 5)
assert.equal(videoRequest.body.resolution, '720p')
assert.equal(videoRequest.body.generate_audio, true)
assert.ok(videoValue.name.endsWith('.mp4'))
assert.ok(typeof videoValue.path === 'string' && await fs.stat(videoValue.path), 'the video result names the temporary file')
const videoSaved = await command.definition.handler({
  commandId: 'cmd_6', agent: session, rawInput: 'call_video', attachments: [],
  signal: new AbortController().signal,
})
assert.equal(videoSaved.kind, 'success', JSON.stringify(videoSaved))
const videoDir = path.join(cwd, '.designer-copilot', 'gallery', 'Video')
assert.ok((await fs.readdir(videoDir)).some((entry) => entry.endsWith('.mp4')))

let refused = false
try {
  await video.execute(
    { prompt: 'too long', duration: 9 },
    { callId: 'call_video2', agent: session, signal: new AbortController().signal },
  )
} catch (error) {
  refused = /does not support 9s/.test(String(error && error.message))
}
assert.ok(refused, 'an unsupported duration is refused before spending')

// Media approved before the Images/Audio/Video split is moved once, when the
// library is first touched.
const legacyFolder = path.join(cwd, '.designer-copilot', 'gallery', 'image')
await fs.mkdir(legacyFolder, { recursive: true })
await fs.writeFile(path.join(legacyFolder, 'legacy.png'), PNG_BYTES)
await fs.writeFile(path.join(legacyFolder, 'legacy.png.json'), JSON.stringify({
  callId: 'legacy',
  prompt: 'old generation',
  model: 'mock/seedream',
  transport: 'images',
  mediaType: 'image/png',
  createdAt: '2026-01-01T00:00:00.000Z',
  bytes: PNG_BYTES.length,
  width: 1,
  height: 1,
  name: 'Legacy asset',
  description: 'Approved before the folder split.',
}))
const exists = async (target) => {
  try {
    await fs.stat(target)
    return true
  } catch {
    return false
  }
}

// The media library: one shared view per workspace, browsable and editable.
const libraryRoute = routes.find((entry) => entry.path === '/designer-copilot/library')
assert.ok(libraryRoute !== undefined, 'the library route should be registered')
const libraryResponse = await libraryRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/library?workspace=ws_smoke',
))
assert.equal(libraryResponse.status, 200)
const libraryBody = await libraryResponse.json()
assert.equal(libraryBody.workspace, 'ws_smoke')
assert.ok(libraryBody.items.length >= 4, `every approved item is listed: ${libraryBody.items.length}`)
assert.ok(libraryBody.items.some((item) => item.category === 'Images'), 'images live in Images')
assert.ok(libraryBody.items.some((item) => item.category === 'Audio'), 'speech lives in Audio')
assert.ok(libraryBody.items.some((item) => item.category === 'Video'), 'video lives in Video')
assert.ok(
  await exists(path.join(cwd, '.designer-copilot', 'gallery', 'Images', 'legacy.png')),
  'a legacy image folder is migrated into Images',
)
assert.equal(await exists(legacyFolder), false, 'the legacy folder is removed once empty')
assert.ok(libraryBody.items.some((item) => item.name === 'Legacy asset'), 'the migrated item is listed')

// The chat header knows only its Session: the same library is resolved from it.
const sessionLibraryResponse = await libraryRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/library?session=session_smoke',
))
assert.equal(sessionLibraryResponse.status, 200)
const sessionLibrary = await sessionLibraryResponse.json()
assert.deepEqual(
  sessionLibrary.items.map((item) => item.path).sort(),
  libraryBody.items.map((item) => item.path).sort(),
  'the Session-scoped library is the workspace library',
)
// Pre-0.4 workspaces still carry their directory on the record itself.
const legacyLibraryResponse = await libraryRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/library?workspace=ws_legacy',
))
assert.equal(legacyLibraryResponse.status, 200)
const legacyLibrary = await legacyLibraryResponse.json()
assert.equal(legacyLibrary.workspace, 'ws_legacy')
assert.deepEqual(
  legacyLibrary.items.map((item) => item.path).sort(),
  libraryBody.items.map((item) => item.path).sort(),
  'a pre-0.4 workspace still resolves its library',
)
const imageItem = libraryBody.items.find((item) => item.prompt === 'ENRICHED IMAGE: a neon storefront at night')
assert.ok(imageItem, 'the approved image is in the library')
assert.ok(typeof imageItem.name === 'string' && imageItem.name.length > 0)
assert.equal(imageItem.category, 'Images')
assert.equal(imageItem.brief, 'a neon storefront at night', 'the library keeps the original brief too')
assert.equal(imageItem.context, 'hero image of a marketing website')
assert.equal(imageItem.plan.source, 'model', 'the library keeps how the prompt was planned')

const libraryFileRoute = routes.find((entry) => entry.path === '/designer-copilot/library/file')
assert.ok(libraryFileRoute !== undefined, 'the library byte route should be registered')
const libraryFileResponse = await libraryFileRoute.resource(new Request(
  `http://127.0.0.1/designer-copilot/library/file?workspace=ws_smoke&path=${encodeURIComponent(imageItem.path)}`,
))
assert.equal(libraryFileResponse.status, 200)
assert.equal(libraryFileResponse.headers.get('content-type'), 'image/png')
assert.deepEqual(Buffer.from(await libraryFileResponse.arrayBuffer()), PNG_BYTES)

const traversal = await libraryFileRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/library/file?workspace=ws_smoke&path=..%2Fsecret.txt',
))
assert.equal(traversal.status, 400, 'a path outside the library is refused')

// The preview opens the file with the OS default app; the route validates the
// path first, so nothing outside the library can be opened.
const openRoute = routes.find((entry) => entry.path === '/designer-copilot/library/open')
assert.ok(openRoute !== undefined, 'the open route is registered')
const badOpen = await openRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/open', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: '../secret.txt' }),
}))
assert.equal(badOpen.status, 400, 'a path outside the library is refused')
const missingOpen = await openRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/open', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'nope', path: 'Images/x.png' }),
}))
assert.equal(missingOpen.status, 404)

const libraryUpdateRoute = routes.find((entry) => entry.path === '/designer-copilot/library/update')
assert.ok(libraryUpdateRoute !== undefined, 'the library update route should be registered')
const updated = await libraryUpdateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/update', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: imageItem.path, name: 'Renamed asset', description: 'Edited in the library.' }),
}))
assert.equal(updated.status, 200)
assert.equal((await updated.json()).name, 'Renamed asset')
const renamedSidecar = JSON.parse(await fs.readFile(path.join(cwd, imageItem.path) + '.json', 'utf8'))
assert.equal(renamedSidecar.name, 'Renamed asset')
assert.equal(renamedSidecar.description, 'Edited in the library.')

// The prompt is editable, and the edited prompt regenerates the item in place.
const promptUpdate = await libraryUpdateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/update', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    workspace: 'ws_smoke',
    path: imageItem.path,
    name: 'Renamed asset',
    description: 'Edited in the library.',
    prompt: 'a neon storefront by day',
  }),
}))
assert.equal(promptUpdate.status, 200)
assert.equal((await promptUpdate.json()).prompt, 'a neon storefront by day')
assert.equal(
  JSON.parse(await fs.readFile(path.join(cwd, imageItem.path) + '.json', 'utf8')).prompt,
  'a neon storefront by day',
  'the edited prompt is saved even before regenerating',
)

const regenerateRoute = routes.find((entry) => entry.path === '/designer-copilot/library/regenerate')
assert.ok(regenerateRoute !== undefined, 'the regenerate route should be registered')
const regenerated = await regenerateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/regenerate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: imageItem.path, prompt: 'a quiet storefront at dawn' }),
}))
assert.equal(regenerated.status, 200)
const regeneratedBody = await regenerated.json()
assert.equal(regeneratedBody.prompt, 'a quiet storefront at dawn')
assert.ok(typeof regeneratedBody.rev === 'string' && regeneratedBody.rev.length > 0, 'a revision is returned for cache busting')
const regeneratedSidecar = JSON.parse(await fs.readFile(path.join(cwd, imageItem.path) + '.json', 'utf8'))
assert.equal(regeneratedSidecar.prompt, 'a quiet storefront at dawn')
assert.equal(regeneratedSidecar.previousPrompt, 'a neon storefront by day', 'the replaced prompt is kept')
assert.ok(typeof regeneratedSidecar.regeneratedAt === 'string')
assert.equal(regeneratedSidecar.width, 1, 'the new dimensions are recorded')
const regenerateRequest = calls.filter((entry) => entry.url.endsWith('/images')).at(-1)
assert.equal(regenerateRequest.body.prompt, 'a quiet storefront at dawn')
assert.equal(regenerateRequest.body.resolution, '1K', 'the stored plan settings are reused')

const emptyRegeneration = await regenerateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/regenerate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: imageItem.path, prompt: '   ' }),
}))
assert.equal(emptyRegeneration.status, 400, 'an empty prompt is refused')

const escapeRegeneration = await regenerateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/regenerate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: '../secret.png', prompt: 'x' }),
}))
assert.equal(escapeRegeneration.status, 400, 'a path outside the library is refused')

// A speech item is regenerated with its stored voice and container.
const speechItem = libraryBody.items.find((item) => item.category === 'Audio')
const speechRegenerated = await regenerateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/regenerate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: speechItem.path, prompt: 'Ciao di nuovo dal designer.' }),
}))
assert.equal(speechRegenerated.status, 200)
const speechRegenerateRequest = calls.filter((entry) => entry.url.endsWith('/audio/speech')).at(-1)
assert.equal(speechRegenerateRequest.body.input, 'Ciao di nuovo dal designer.')
assert.equal(speechRegenerateRequest.body.voice, 'george', 'the stored voice is reused')
assert.equal(
  JSON.parse(await fs.readFile(path.join(cwd, speechItem.path) + '.json', 'utf8')).prompt,
  'Ciao di nuovo dal designer.',
)

// Editing works from a Session-scoped panel too (the chat header entry).
const legacyItem = libraryBody.items.find((item) => item.name === 'Legacy asset')
const updatedFromSession = await libraryUpdateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/update', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ session: 'session_smoke', path: legacyItem.path, name: 'Legacy renamed', description: 'From the chat.' }),
}))
assert.equal(updatedFromSession.status, 200)
assert.equal((await updatedFromSession.json()).name, 'Legacy renamed')

const libraryDeleteRoute = routes.find((entry) => entry.path === '/designer-copilot/library/delete')
assert.ok(libraryDeleteRoute !== undefined, 'the library delete route should be registered')
const deleted = await libraryDeleteRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/delete', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: imageItem.path }),
}))
assert.equal(deleted.status, 200)
assert.ok(await waitFor(async () => {
  try {
    await fs.stat(path.join(cwd, imageItem.path))
    return false
  } catch {
    return true
  }
}), 'deleting from the library removes the media file')
const libraryAfterDelete = await (await libraryRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/library?workspace=ws_smoke',
))).json()
assert.equal(libraryAfterDelete.items.some((item) => item.path === imageItem.path), false)

// Discard deletes the temporary media immediately, without writing a gallery file.
const discardedValue = await speech.execute(
  { text: 'Scarta questa prova.' },
  { callId: 'call_discard', agent: session, signal: new AbortController().signal },
)
assert.ok(discardedValue.name.endsWith('.mp3'))
assert.ok(await fs.stat(callDir('call_discard')), 'the temporary call exists before discarding')
const discarded = await discardCommand.definition.handler({
  commandId: 'cmd_7', agent: session, rawInput: 'call_discard', attachments: [],
  signal: new AbortController().signal,
})
assert.equal(discarded.kind, 'success')
assert.ok(await waitFor(async () => {
  try {
    await fs.stat(callDir('call_discard'))
    return false
  } catch {
    return true
  }
}), 'discard deletes the temporary media from disk')
const discardedAgain = await discardCommand.definition.handler({
  commandId: 'cmd_8', agent: session, rawInput: 'call_discard', attachments: [],
  signal: new AbortController().signal,
})
assert.equal(discardedAgain.kind, 'error', 'a second discard reports that nothing is left')

const missing = await command.definition.handler({
  commandId: 'cmd_9', agent: session, rawInput: 'call_unknown', attachments: [],
  signal: new AbortController().signal,
})
assert.equal(missing.kind, 'error')

// The model picker's catalogue route.
const route = routes.find((entry) => entry.path === '/designer-copilot/models')
assert.ok(route !== undefined, 'the catalogue route should be registered')
assert.equal(route.kind, 'exact')
const response = await route.resource(new Request('http://127.0.0.1/designer-copilot/models'))
const catalogue = await response.json()
assert.equal(response.status, 200)
assert.deepEqual(catalogue.models.map((entry) => entry.id), ['mock/seedream'])
assert.equal(catalogue.current, 'mock/seedream')
assert.equal(catalogue.category, 'image')
assert.equal(catalogue.transport, 'auto')

// A selected model gets its guide written once, in the application store.
const guideRoute = routes.find((entry) => entry.path === '/designer-copilot/guide')
assert.ok(guideRoute !== undefined, 'the guide route should be registered')
const first = await (await guideRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/guide?category=image&model=mock%2Fseedream&generate=1',
))).json()
assert.equal(first.status, 'ready', JSON.stringify(first))
assert.match(first.markdown, /A mock guide written by the stub LLM/)
assert.equal(first.meta.writtenBy, 'openrouter/mock/llm')
assert.deepEqual(first.meta.sources, ['https://openrouter.ai/docs/guides/overview/multimodal/image-generation.md'])
const stored = await fs.readFile(path.join(home, 'designer-copilot', 'guides', 'image', 'mock-seedream.md'), 'utf8')
assert.match(stored, /category: image \| model: mock\/seedream/)
const second = await (await guideRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/guide?category=image&model=mock%2Fseedream',
))).json()
assert.equal(second.status, 'ready')
assert.equal(
  llmCalls.filter((call) => JSON.stringify(call.messages).includes('usage guide')).length,
  1,
  'a stored guide must not call the model again',
)

// The agent reads the configured model's guide before writing a prompt.
const guideValue = await guideTool.execute({ category: 'image' }, { signal: new AbortController().signal })
assert.equal(guideValue.guides.length, 1)
assert.equal(guideValue.guides[0].model, 'mock/seedream')
assert.match(guideValue.guides[0].markdown, /A mock guide written by the stub LLM/)
assert.equal(guideValue.missing.length, 0)
const guideRendered = guideTool.output.render(undefined, guideValue)
assert.equal(guideRendered[0].type, 'text')
assert.match(guideRendered[0].text, /Usage guide — image: mock\/seedream/)
for (const definition of [imageTool, speech, video]) {
  assert.match(
    definition.description,
    /media_guide/,
    `${definition.name} must tell the agent to read the model guide first`,
  )
}

// A category whose guide was never written is generated on demand, and an
// unknown category is refused instead of returning the wrong model.
const speechGuide = await guideTool.execute({ category: 'speech' }, { signal: new AbortController().signal })
assert.equal(speechGuide.guides.length, 1)
assert.equal(speechGuide.guides[0].model, 'mock/tts')
let refusedCategory = false
try {
  await guideTool.execute({ category: 'hologram' }, { signal: new AbortController().signal })
} catch (error) {
  refusedCategory = /Unknown media category/.test(String(error && error.message))
}
assert.ok(refusedCategory, 'an unknown category is refused')

// The designer workflow runs end to end through its tool: proposal, research,
// three directions, the media plan, and the handoff.
const wfExec = { agent: session, signal: new AbortController().signal, callId: 'call_workflow' }
const proposed = await workflow.execute({ action: 'propose', brief: 'A landing page for a neon shop' }, wfExec)
assert.equal(proposed.ok, true)
assert.equal(proposed.phase, 'proposal')
assert.equal(proposed.expectedAssets, 3)
const appProposed = await workflow.execute(
  { action: 'propose', brief: 'A mobile app for a coffee subscription', type: 'app' },
  wfExec,
)
assert.equal(appProposed.ok, true)
const appProposalProject = await readProject(cwd, appProposed.project)
assert.equal(appProposalProject.type, 'app', 'the app recipe is recorded on the project')
const pdfProposed = await workflow.execute(
  { action: 'propose', brief: 'A print lookbook for the roastery', type: 'pdf' },
  wfExec,
)
assert.equal(pdfProposed.ok, true)
const pdfProposalProject = await readProject(cwd, pdfProposed.project)
assert.equal(pdfProposalProject.type, 'pdf', 'the pdf recipe is recorded on the project')
const wfId = proposed.project
const wfDir = path.join(cwd, '.designer-copilot', 'design', wfId)
assert.ok(await fs.stat(path.join(wfDir, 'workflow.json')), 'the proposal creates the project state')
const started = await workflow.execute({ action: 'start', project: wfId }, wfExec)
assert.equal(started.phase, 'research')
const researched = await workflow.execute({ action: 'research', project: wfId }, wfExec)
assert.equal(researched.ok, true)
assert.equal(researched.phase, 'directions')
assert.match(await fs.readFile(path.join(wfDir, 'research.md'), 'utf8'), /Patterns/)
const directed = await workflow.execute({ action: 'directions', project: wfId }, wfExec)
assert.equal(directed.directions.length, 3)
assert.ok(await fs.stat(path.join(wfDir, 'directions', 'direction-1.png')))
const chosen = await workflow.execute({ action: 'choose_direction', project: wfId, direction: directed.directions[0].id }, wfExec)
assert.equal(chosen.phase, 'media')
const planned = await workflow.execute({ action: 'plan_media', project: wfId }, wfExec)
assert.equal(planned.assets.length, 3)
const confirmed = await workflow.execute({ action: 'confirm_media', project: wfId }, wfExec)
assert.equal(confirmed.assets.length, 3)
let workflowHandoffRefused = false
try {
  await workflow.execute({ action: 'handoff', project: wfId }, wfExec)
} catch {
  workflowHandoffRefused = true
}
assert.ok(workflowHandoffRefused, 'the handoff waits for every approved asset')
for (const asset of confirmed.assets) {
  await updateAsset(cwd, wfId, asset.id, {
    status: 'approved',
    path: `Images/${asset.id}.png`,
    width: 1024,
    height: 1024,
  })
}
const handed = await workflow.execute({ action: 'handoff', project: wfId }, wfExec)
assert.equal(handed.phase, 'done')
assert.match(await fs.readFile(path.join(wfDir, 'BRIEF.md'), 'utf8'), /## Build instructions/)
const workflowStatus = await workflow.execute({ action: 'status', project: wfId }, wfExec)
assert.equal(workflowStatus.phase, 'done')
assert.equal(workflowStatus.handoff.briefPath, 'BRIEF.md')

// Approving a linked generation updates the plan and advances the project.
const linkProject = await createProject(cwd, { title: 'Linked project', brief: 'A linked hero' })
await setMediaPlan(cwd, linkProject.id, [{ id: 'hero', kind: 'image', purpose: 'Hero', destination: 'web hero' }])
const linkedValue = await imageTool.execute(
  { prompt: 'a linked hero', designer_asset: { project: linkProject.id, asset: 'hero' } },
  { callId: 'call_link', agent: session, signal: new AbortController().signal },
)
assert.equal(linkedValue.files.length, 1)
const linkedTemp = JSON.parse(await fs.readFile(path.join(callDir('call_link'), 'meta.json'), 'utf8'))
assert.deepEqual(linkedTemp.designerAsset, { project: linkProject.id, asset: 'hero' })
const linkedSave = await command.definition.handler({
  commandId: 'cmd_link',
  agent: session,
  rawInput: 'call_link linked hero',
  attachments: [],
  signal: new AbortController().signal,
})
assert.equal(linkedSave.kind, 'success', JSON.stringify(linkedSave))
const linkedProject = await readProject(cwd, linkProject.id)
const linkedAsset = linkedProject.mediaPlan.assets.find((entry) => entry.id === 'hero')
assert.equal(linkedAsset.status, 'approved')
assert.match(linkedAsset.path, /^\.designer-copilot\/gallery\/Images\//)
assert.equal(linkedProject.phase, 'handoff', 'the last approval advances the project')

// The workflow routes back the chat card and the sidebar: status, a direction
// image, accept, choose, and confirm.
const wfStatusRoute = routes.find((entry) => entry.path === '/designer-copilot/workflow/status')
assert.ok(wfStatusRoute, 'the workflow status route is registered')
const wfStatusBody = await (await wfStatusRoute.resource(new Request(
  `http://127.0.0.1/designer-copilot/workflow/status?session=session_smoke&project=${encodeURIComponent(wfId)}`,
))).json()
assert.equal(wfStatusBody.project.phase, 'done')
assert.equal(wfStatusBody.project.handoff.briefPath, 'BRIEF.md')
const wfFileRoute = routes.find((entry) => entry.path === '/designer-copilot/workflow/file')
assert.ok(wfFileRoute, 'the workflow file route is registered')
const wfFileResponse = await wfFileRoute.resource(new Request(
  `http://127.0.0.1/designer-copilot/workflow/file?session=session_smoke&project=${encodeURIComponent(wfId)}`
  + `&path=${encodeURIComponent('directions/direction-1.png')}`,
))
assert.equal(wfFileResponse.status, 200)
assert.equal(wfFileResponse.headers.get('content-type'), 'image/png')
const wfFileEscape = await wfFileRoute.resource(new Request(
  `http://127.0.0.1/designer-copilot/workflow/file?session=session_smoke&project=${encodeURIComponent(wfId)}`
  + `&path=${encodeURIComponent('directions/../workflow.json')}`,
))
assert.equal(wfFileEscape.status, 400, 'a direction path cannot leave its folder')
const routeProject = await createProject(cwd, { title: 'Route project', brief: 'x' })
const postWorkflow = async (path, body) => {
  const route = routes.find((entry) => entry.path === `/designer-copilot/workflow/${path}`)
  const response = await route.resource(new Request(`http://127.0.0.1/designer-copilot/workflow/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ session: 'session_smoke', ...body }),
  }))
  return response.json()
}
const acceptedRoute = await postWorkflow('accept', { project: routeProject.id })
assert.equal(acceptedRoute.phase, 'research')
const researchedRoute = await postWorkflow('research', { project: routeProject.id })
assert.equal(researchedRoute.phase, 'directions')
const directedRoute = await postWorkflow('directions', { project: routeProject.id })
assert.equal(directedRoute.directions.length, 3)
const chosenRoute = await postWorkflow('choose', {
  project: routeProject.id,
  direction: directedRoute.directions[0].id,
})
assert.equal(chosenRoute.phase, 'media')
const plannedRoute = await postWorkflow('plan', { project: routeProject.id })
assert.equal(plannedRoute.assets.length, 3)
const confirmedRoute = await postWorkflow('confirm', { project: routeProject.id })
assert.equal(confirmedRoute.assets.length, 3)
for (const asset of confirmedRoute.assets) {
  await updateAsset(cwd, routeProject.id, asset.id, {
    status: 'approved',
    path: `Images/${asset.id}.png`,
  })
}
const handedRoute = await postWorkflow('handoff', { project: routeProject.id })
assert.equal(handedRoute.phase, 'done')
assert.ok(await fs.stat(path.join(cwd, '.designer-copilot', 'design', routeProject.id, 'BRIEF.md')))

// The model dialog writes through the plugin's own config entry, not the
// settings namespace: a workspace-linked bundle has no settings entry.
const configRoute = routes.find((entry) => entry.path === '/designer-copilot/config')
assert.ok(configRoute, 'the config route is registered')
const configResponse = await configRoute.resource(new Request('http://127.0.0.1/designer-copilot/config', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ key: 'imageModel', value: 'mock/new-image' }),
}))
assert.equal(configResponse.status, 200)
assert.ok(await waitFor(() => configEdit !== null), 'the config edit is applied')
assert.equal(configEdit.imageModel, 'mock/new-image')

// Mockups produced outside the plugin are attached as directions, so the
// choice stays inside the workflow.
const attachProject = await createProject(cwd, { title: 'Attach project', brief: 'x' })
await advancePhase(cwd, attachProject.id, 'directions')
await fs.writeFile(path.join(cwd, 'agent-mock.png'), PNG_BYTES)
const attached = await workflow.execute({
  action: 'add_directions',
  project: attachProject.id,
  mockups: [{ title: 'Agent A', rationale: 'built by the agent', source: 'agent-mock.png' }],
}, wfExec)
assert.equal(attached.directions.length, 1)
assert.equal(attached.directions[0].id, 'agent-1')
assert.ok(await fs.stat(path.join(cwd, '.designer-copilot', 'design', attachProject.id, 'directions', 'agent-1.png')))
let outsideMockupRefused = false
try {
  await workflow.execute({
    action: 'add_directions',
    project: attachProject.id,
    mockups: [{ source: '../escape.png' }],
  }, wfExec)
} catch {
  outsideMockupRefused = true
}
assert.ok(outsideMockupRefused, 'a mockup outside the workspace is refused')
const chosenAttached = await workflow.execute({
  action: 'choose_direction',
  project: attachProject.id,
  direction: 'agent-1',
}, wfExec)
assert.equal(chosenAttached.phase, 'media')

// --- Library folders: real directories, manual organization, references ---
const galleryRoot = path.join(cwd, '.designer-copilot', 'gallery')
const postLibrary = async (pathName, body) => {
  const route = routes.find((entry) => entry.path === `/designer-copilot/library/${pathName}`)
  assert.ok(route, `library route ${pathName} is registered`)
  const response = await route.resource(new Request(`http://127.0.0.1/designer-copilot/library/${pathName}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ workspace: 'ws_smoke', ...body }),
  }))
  return { response, body: await response.json().catch(() => null) }
}
const readLibrary = async () => (await libraryRoute.resource(new Request(
  'http://127.0.0.1/designer-copilot/library?workspace=ws_smoke',
))).json()

// Create real folders (including an empty one) inside Images.
const createdFolder = await postLibrary('folder/create', { category: 'Images', parent: '', name: 'Cliente' })
assert.equal(createdFolder.response.status, 200, JSON.stringify(createdFolder.body))
assert.equal(createdFolder.body.folder.path, 'Cliente')
assert.ok((await fs.stat(path.join(galleryRoot, 'Images', 'Cliente'))).isDirectory(), 'the folder exists on disk')
const createdNested = await postLibrary('folder/create', { category: 'Images', parent: 'Cliente', name: 'Manuale' })
assert.equal(createdNested.response.status, 200)
assert.equal(createdNested.body.folder.path, 'Cliente/Manuale')
assert.ok((await fs.stat(path.join(galleryRoot, 'Images', 'Cliente', 'Manuale'))).isDirectory())
const createdEmpty = await postLibrary('folder/create', { category: 'Images', parent: '', name: 'Vuota' })
assert.equal(createdEmpty.response.status, 200)
assert.equal((await postLibrary('folder/create', { category: 'Images', parent: '', name: 'Cliente' })).response.status, 409, 'a duplicate folder is refused')
assert.equal((await postLibrary('folder/create', { category: 'Images', parent: '', name: 'bad/name' })).response.status, 400, 'a slash in a folder name is refused')
assert.equal((await postLibrary('folder/create', { category: 'Images', parent: '../', name: 'x' })).response.status, 400, 'a parent traversal is refused')
assert.equal((await postLibrary('folder/create', { category: 'Documents', parent: '', name: 'x' })).response.status, 400, 'an unknown media category is refused')

// Move a linked media file by hand into a nested folder, without its sidecar.
const linkedSource = path.join(cwd, linkedAsset.path)
const linkedSidecarBefore = JSON.parse(await fs.readFile(`${linkedSource}.json`, 'utf8'))
const manualFolder = path.join(galleryRoot, 'Images', 'Cliente', 'Manuale')
const manualTarget = path.join(manualFolder, path.basename(linkedSource))
await fs.rename(linkedSource, manualTarget)
const afterManual = await readLibrary()
const movedItem = afterManual.items.find((item) => item.path === `.designer-copilot/gallery/Images/Cliente/Manuale/${path.basename(linkedSource)}`)
assert.ok(movedItem, 'a media file moved by hand is discovered recursively')
assert.equal(movedItem.folder, 'Cliente/Manuale')
assert.equal(movedItem.callId, 'call_link', 'the orphan sidecar is re-associated by file name')
assert.equal(movedItem.name, linkedSidecarBefore.name, 'the moved file keeps its properties through the orphan sidecar')
assert.ok(afterManual.folders.some((entry) => entry.category === 'Images' && entry.path === 'Cliente'), 'parent folder listed')
assert.ok(afterManual.folders.some((entry) => entry.category === 'Images' && entry.path === 'Cliente/Manuale'), 'nested folder listed')
assert.ok(afterManual.folders.some((entry) => entry.category === 'Images' && entry.path === 'Vuota'), 'an empty folder is listed')

// A media file with no sidecar is still listed with fallback properties.
await fs.writeFile(path.join(galleryRoot, 'Images', 'Vuota', 'manuale.png'), PNG_BYTES)
const withManualFile = await readLibrary()
const bareItem = withManualFile.items.find((item) => item.folder === 'Vuota' && item.file === 'manuale.png')
assert.ok(bareItem, 'a manually copied media file is listed')
assert.equal(bareItem.name, 'manuale')
assert.equal(bareItem.mediaType, 'image/png')
assert.equal(bareItem.bytes, PNG_BYTES.length)

// Editing the moved item heals the orphan sidecar next to the media file.
const healed = await postLibrary('update', { path: movedItem.path, name: 'Titolo guarito', description: 'Spostato a mano' })
assert.equal(healed.response.status, 200, JSON.stringify(healed.body))
assert.ok(await fs.stat(`${manualTarget}.json`), 'the sidecar is healed next to the media file')
assert.equal((await fs.stat(`${linkedSource}.json`).then(() => true, () => false)), false, 'the old orphan sidecar is removed')
assert.equal(JSON.parse(await fs.readFile(`${manualTarget}.json`, 'utf8')).name, 'Titolo guarito')

// Handoff resolves the moved media by callId and records its current path.
const handedLink = await postWorkflow('handoff', { project: linkProject.id })
assert.equal(handedLink.phase, 'done', JSON.stringify(handedLink))
const linkedProjectAfter = await readProject(cwd, linkProject.id)
const linkedHeroAfter = linkedProjectAfter.mediaPlan.assets.find((entry) => entry.id === 'hero')
assert.equal(linkedHeroAfter.path, movedItem.path, 'the project asset is re-resolved to the moved file')
assert.equal(linkedHeroAfter.callId, 'call_link', 'the asset keeps the media identity')
const linkDir = path.join(cwd, '.designer-copilot', 'design', linkProject.id)
const manifestAfter = JSON.parse(await fs.readFile(path.join(linkDir, 'assets.json'), 'utf8'))
assert.equal(manifestAfter.assets.find((entry) => entry.id === 'hero').path, movedItem.path)
assert.ok((await fs.readFile(path.join(linkDir, 'BRIEF.md'), 'utf8')).includes(movedItem.path), 'the build brief names the moved path')

// Renaming the folder from the panel moves it on disk and updates references.
const renamedFolder = await postLibrary('folder/rename', { category: 'Images', path: 'Cliente/Manuale', name: 'Archivio' })
assert.equal(renamedFolder.response.status, 200, JSON.stringify(renamedFolder.body))
assert.equal(renamedFolder.body.folder.path, 'Cliente/Archivio')
assert.equal(await fs.stat(path.join(galleryRoot, 'Images', 'Cliente', 'Manuale')).then(() => true, () => false), false, 'the old folder is gone')
const renamedPath = movedItem.path.replace('Cliente/Manuale', 'Cliente/Archivio')
assert.ok(await fs.stat(path.join(cwd, renamedPath)), 'the media file moved with its folder')
const renamedProject = await readProject(cwd, linkProject.id)
assert.equal(renamedProject.mediaPlan.assets.find((entry) => entry.id === 'hero').path, renamedPath, 'workflow.json follows the rename')
const manifestRenamed = JSON.parse(await fs.readFile(path.join(linkDir, 'assets.json'), 'utf8'))
assert.equal(manifestRenamed.assets.find((entry) => entry.id === 'hero').path, renamedPath, 'assets.json follows the rename')
const briefRenamed = await fs.readFile(path.join(linkDir, 'BRIEF.md'), 'utf8')
assert.ok(briefRenamed.includes(renamedPath) && !briefRenamed.includes(movedItem.path), 'BRIEF.md follows the rename')
assert.equal((await postLibrary('folder/delete', { category: 'Images', path: 'Cliente/Archivio' })).response.status, 409, 'a non-empty folder is not deleted')
assert.equal((await postLibrary('folder/rename', { category: 'Images', path: 'Cliente/Archivio', name: 'Archivio' })).response.status, 200, 'renaming to the same name is a no-op')

// Moving one media item from the panel moves media and sidecar together.
const movedName = path.basename(movedItem.path)
const blockedTarget = path.join(galleryRoot, 'Images', 'Vuota', movedName)
await fs.writeFile(blockedTarget, PNG_BYTES)
const collided = await postLibrary('move', { category: 'Images', path: renamedPath, folder: 'Vuota' })
assert.equal(collided.response.status, 409, 'a destination collision is refused')
assert.ok(await fs.stat(path.join(cwd, renamedPath)), 'the refused move leaves the source in place')
await fs.rm(blockedTarget, { force: true })
const movedByPanel = await postLibrary('move', { category: 'Images', path: renamedPath, folder: 'Vuota' })
assert.equal(movedByPanel.response.status, 200, JSON.stringify(movedByPanel.body))
assert.equal(movedByPanel.body.path, `.designer-copilot/gallery/Images/Vuota/${movedName}`)
assert.ok(await fs.stat(path.join(galleryRoot, 'Images', 'Vuota', movedName)))
assert.ok(await fs.stat(path.join(galleryRoot, 'Images', 'Vuota', `${movedName}.json`)), 'the sidecar moved with its media')
assert.equal(await fs.stat(path.join(galleryRoot, 'Images', 'Cliente', 'Archivio', movedName)).then(() => true, () => false), false)
const movedProject = await readProject(cwd, linkProject.id)
assert.equal(movedProject.mediaPlan.assets.find((entry) => entry.id === 'hero').path, movedByPanel.body.path, 'workflow.json follows the item move')
assert.equal(await fs.stat(path.join(galleryRoot, 'Images', 'Cliente', 'Archivio')).then(() => true, () => false), true, 'the emptied folder stays on disk')
assert.equal((await postLibrary('folder/delete', { category: 'Images', path: 'Cliente/Archivio' })).response.status, 200, 'an empty folder is deleted')
assert.equal(await fs.stat(path.join(galleryRoot, 'Images', 'Cliente', 'Archivio')).then(() => true, () => false), false)

// Cross-type and path-traversal moves are refused; nested bytes are served.
const audioItemForMove = (await readLibrary()).items.find((item) => item.category === 'Audio' && item.folder === '')
assert.ok(audioItemForMove, 'an approved audio item is available')
assert.equal((await postLibrary('move', { category: 'Images', path: audioItemForMove.path, folder: '' })).response.status, 400, 'a media item cannot be moved from another type')
assert.equal((await postLibrary('move', { category: 'Images', path: movedByPanel.body.path, folder: '../' })).response.status, 400, 'a folder traversal is refused')
const nestedFile = await libraryFileRoute.resource(new Request(
  `http://127.0.0.1/designer-copilot/library/file?workspace=ws_smoke&path=${encodeURIComponent(movedByPanel.body.path)}`,
))
assert.equal(nestedFile.status, 200, 'a nested media file is served')
const nestedRegen = await regenerateRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/regenerate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: movedByPanel.body.path, prompt: 'regenerated in a folder' }),
}))
assert.equal(nestedRegen.status, 200, 'regeneration works inside a folder')
const nestedRegenBody = await nestedRegen.json()
assert.equal(nestedRegenBody.path, movedByPanel.body.path, 'regeneration keeps the item in its folder')
assert.ok(await fs.stat(path.join(galleryRoot, 'Images', 'Vuota', movedName)))
const nestedDelete = await libraryDeleteRoute.resource(new Request('http://127.0.0.1/designer-copilot/library/delete', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ workspace: 'ws_smoke', path: movedByPanel.body.path }),
}))
assert.equal(nestedDelete.status, 200, 'delete works inside a folder')
assert.equal(await fs.stat(path.join(galleryRoot, 'Images', 'Vuota', movedName)).then(() => true, () => false), false)
assert.equal(await fs.stat(path.join(galleryRoot, 'Images', 'Vuota', `${movedName}.json`)).then(() => true, () => false), false, 'delete removes the sidecar too')
const afterNestedDelete = await readLibrary()
assert.equal(afterNestedDelete.items.some((item) => item.path === movedByPanel.body.path), false)
assert.ok(afterNestedDelete.folders.some((entry) => entry.category === 'Images' && entry.path === 'Vuota'), 'empty folders survive after their media are deleted')

await fs.rm(cwd, { recursive: true, force: true })
await fs.rm(home, { recursive: true, force: true })
console.log('host smoke: ok')
