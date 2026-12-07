/**
 * Minimal OpenRouter-compatible provider for local testing without an API key.
 *
 *   node test/mock-provider.mjs [port]
 *
 * Serves `GET /api/v1/images/models` and `POST /api/v1/images` with a generated
 * gradient. Point the plugin at `http://127.0.0.1:<port>/api/v1` and set
 * `apiKeyEnv` to any variable that exists, such as `PATH`.
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const port = Number(process.argv[2] ?? 8799)
const here = path.dirname(fileURLToPath(import.meta.url))
const image = fs.readFileSync(path.join(here, '..', '.mock-image.b64'), 'utf8').trim()

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', 'http://localhost')
  const json = (status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }
  if (request.method === 'GET' && url.pathname === '/api/v1/images/models') {
    return json(200, { data: [{ id: 'mock/gradient', name: 'Mock gradient', supports_streaming: false }] })
  }
  if (request.method === 'POST' && url.pathname === '/api/v1/images') {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      let parsed = {}
      try { parsed = JSON.parse(body) } catch { /* ignore */ }
      console.log(`images request: model=${parsed.model} prompt=${String(parsed.prompt).slice(0, 60)} n=${parsed.n}`)
      json(200, { data: [{ b64_json: image, media_type: 'image/png' }], usage: { cost: 0.01 } })
    })
    return undefined
  }
  return json(404, { error: { message: `no route ${request.method} ${url.pathname}` } })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`mock provider listening on http://127.0.0.1:${port}/api/v1`)
})
