


import fs from 'node:fs'
import { EXPRESSIONS, learnExpressions } from '../dsh-bridge/lib/expressions.js'

const EXAMPLE_INPUTS = [] 
const files = process.argv.length > 2 ? process.argv.slice(2) : EXAMPLE_INPUTS
const rows = files.flatMap((f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l) } catch { return null } }))
  .filter((r) => r && !r.bot && !r.ai && !r.self && String(r.text ?? '').trim().length >= 2)
  .sort((a, b) => String(a.at).localeCompare(String(b.at)))
const got = await learnExpressions(rows, { log: (s) => console.log(s) })
if (!got.length) { console.log('一條都沒學到（模型沒回或語料是空的），不覆蓋原本的'); process.exit(1) }
fs.writeFileSync(EXPRESSIONS.file, `${JSON.stringify(got, null, 1)}\n`)
console.log(`學了 ${rows.length} 則真人的話，得到 ${got.length} 條表達習慣 → ${EXPRESSIONS.file}`)
