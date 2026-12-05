import fs from 'node:fs'
import path from 'node:path'

const base = path.join(process.env.DSH_INSTALL_DIR, 'node_modules', '@deepseek-ai')
const pkgs = [
  'dsh-client-ui-goal',
  'dsh-client-ui-user-questions',
  'dsh-client-ui-skill',
  'dsh-client-ui-tool',
]
const out = []
for (const p of pkgs) {
  const root = path.join(base, p)
  const walk = (dir, depth) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const f = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (depth < 5 && e.name !== 'node_modules') walk(f, depth + 1)
        continue
      }
      if (!/\.(ts|tsx|js|mjs)$/.test(e.name)) continue
      let text
      try {
        if (fs.statSync(f).size > 2_000_000) continue
        text = fs.readFileSync(f, 'utf8')
      } catch { continue }
      const lines = text.split('\n')
      lines.forEach((line, i) => {
        if (/remote|commands\.execute|\.call\(/.test(line) && line.length < 400) {
          out.push(`${p} :: ${path.relative(root, f)}:${i + 1} :: ${line.trim()}`)
        }
      })
    }
  }
  walk(root, 0)
}
fs.writeFileSync(join(import.meta.dirname, '.tmp-scan.json'), JSON.stringify(out, null, 1))
function join(a, b) { return a.replace(/[\\/]$/, '') + path.sep + b }
