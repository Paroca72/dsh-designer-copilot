import fs from 'node:fs'
import path from 'node:path'

const base = path.join(process.env.DSH_INSTALL_DIR, 'node_modules', '@deepseek-ai')
const pkgs = fs.readdirSync(base).filter((n) => n.startsWith('dsh-client-'))
const needles = ['commands.execute', 'get("remote")', "get('remote')", 'remote.goal', 'remote.commands']
const out = []
for (const p of pkgs) {
  const root = path.join(base, p)
  const walk = (dir, depth) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const f = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (depth < 4 && e.name !== 'node_modules') walk(f, depth + 1)
        continue
      }
      if (!/\.(js|mjs|ts|tsx)$/.test(e.name)) continue
      let text
      try {
        if (fs.statSync(f).size > 4_000_000) continue
        text = fs.readFileSync(f, 'utf8')
      } catch { continue }
      for (const n of needles) {
        let i = text.indexOf(n)
        let count = 0
        while (i >= 0 && count < 3) {
          out.push(`${p} :: ${path.relative(root, f)} :: ${n} :: ...${text.slice(Math.max(0, i - 120), i + 160).replace(/\s+/g, ' ')}...`)
          i = text.indexOf(n, i + n.length)
          count++
        }
      }
    }
  }
  walk(root, 0)
}
fs.writeFileSync(path.join(import.meta.dirname, '.tmp-scan.json'), JSON.stringify(out, null, 1))
