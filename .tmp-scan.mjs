import fs from 'node:fs'
import path from 'node:path'

const base = path.join(process.env.DSH_INSTALL_DIR, 'node_modules', '@deepseek-ai')
const want = /(client|web|renderer|modules|host-runner|attachment|action-cards)/i
const needles = ['host.call', 'Package-private JSON RPC', 'hostRpc', 'host.call(']
let scanned = 0
const hits = []

function walk(dir, depth) {
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) {
    if (scanned > 6000) return
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (depth < 6 && e.name !== 'node_modules' && e.name !== 'dist') walk(p, depth + 1)
      continue
    }
    if (!/\.(js|mjs|cjs|ts|tsx)$/.test(e.name)) continue
    let size = 0
    try { size = fs.statSync(p).size } catch { continue }
    if (size > 3_000_000) continue
    scanned++
    let text
    try { text = fs.readFileSync(p, 'utf8') } catch { continue }
    for (const n of needles) {
      const i = text.indexOf(n)
      if (i >= 0) {
        const line = text.slice(0, i).split('\n').length
        hits.push({ n, file: p, line })
      }
    }
  }
}

const names = fs.readdirSync(base).filter((n) => want.test(n))
console.log('packages:', names.join(', '))
for (const n of names) walk(path.join(base, n), 0)
console.log('scanned files:', scanned)
for (const h of hits.slice(0, 60)) console.log(`${h.n} :: ${h.file}:${h.line}`)
