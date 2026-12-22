
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomInt } from 'node:crypto'
import { APP_DIR, HOME_DIR, BRIDGE_DIR } from '../dsh-bridge/lib/paths.js'

const HALF_HOUR = 30 * 60_000
const NEAR = 0.85
const FIELDS = ['targetId', 'speakerId', 'imageId']
const FLAGS = ['understanding', 'tone', 'person', 'image', 'correction']
const usage = [
  'node scripts/self-eval.mjs stats 紀錄檔…',
  'node scripts/self-eval.mjs prepare 新題組目錄 紀錄檔…',
  'node scripts/self-eval.mjs check 題組 結果檔 新檢查目錄',
  'node scripts/self-eval.mjs page 題組 原結果 新結果 新盲評目錄 [dev]',
  'node scripts/self-eval.mjs compare 題組 原結果 新結果 盲評目錄 評分檔 新報告目錄',
  'node scripts/self-eval.mjs demo 新練習目錄'
].join('\n')


function ensure(ok, message) {
  if (!ok) throw Error(message)
}
const hash = s => createHash('sha256').update(s).digest('hex')
const lines = rows => rows.map(x => JSON.stringify(x) + '\n').join('')
const read = file => fs.readFileSync(file, 'utf8')
const write = (dir, file, data) => fs.writeFileSync(path.join(dir, file), typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
const string = x => typeof x === 'string' && x.trim().length > 0
const stamp = x => Number.isSafeInteger(x) && x > 0


function createDir(out) {
  const dest = path.resolve(out)
  ensure(!fs.existsSync(dest), '輸出目錄已存在，請另取新名稱。')
  const parent = fs.realpathSync.native(path.dirname(dest))
  for (const root of [APP_DIR, HOME_DIR, BRIDGE_DIR, path.resolve(APP_DIR, '../home'), path.resolve(APP_DIR, '../runtime')]) {
    const rel = path.relative(fs.existsSync(root) ? fs.realpathSync.native(root) : root, parent)
    ensure(path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep), '輸出必須在專案、她的家和執行資料夾以外。')
  }
  const dir = path.join(parent, path.basename(dest))
  fs.mkdirSync(dir, { mode: 0o700 })
  return dir
}


function parseRows(text) {
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).flatMap((s, i) => {
    if (!s.trim()) return []
    let x
    try { x = JSON.parse(s) } catch { /* 公開版省略內部註記 */ }
    ensure(x && typeof x === 'object' && !Array.isArray(x), '第 ' + (i + 1) + ' 行不是有效的 JSON 物件。')
    return [x]
  })
}


const protectedRound = r => [r.think, r.analysis, r.text, r.heard].some(x => typeof x === 'string' && x.includes('未保留分析和草稿'))
const cutoff = r => stamp(r.firstAt) ? Math.min(r.firstAt, r.at) : r.at


function source(files) {
  const rows = files.flatMap(f => parseRows(read(f)))
  const kept = rows.filter(r => stamp(r.at) && ['dm','group'].includes(r.where) && string(r.heard)
    && !protectedRound(r)
    && typeof r.said === 'string' && r.silent === !r.said.trim())
  return { rows: kept.sort((a, b) => cutoff(a) - cutoff(b)), skipped: rows.length - kept.length }
}


function stats({ rows, skipped }) {
  const counts = {}
  for (const x of rows) {
    const c = counts[x.where] ??= { turns: 0, silent: 0, spoken: 0, bang: 0, tail: 0, rewritten: 0 }
    c.turns++
    if (x.writes?.length > 1) c.rewritten++
    if (x.silent) { c.silent++; continue }
    c.spoken++
    if (/[!！]/u.test(x.said)) c.bang++
    if (/[（(]\s*$/u.test(x.said)) c.tail++
  }
  return { counts, skipped }
}


function fingerprint(c) {
  const s = (c.where === 'group' ? c.heard.replace(/^[^：\n]{1,40}：/u, '') : c.heard)
    .normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '')
  return { s: s || c.heard, pairs: new Set(s.match(/.(?=.)/gu)?.map((_, i) => s.slice(i, i + 2)) ?? []) }
}


function similar(a, b) {
  if (a.s === b.s) return true
  const total = a.pairs.size + b.pairs.size
  if (Math.min(a.pairs.size, b.pairs.size) < Math.max(4, NEAR * total / 2)) return false
  let n = 0
  for (const p of a.pairs) if (b.pairs.has(p)) n++
  return n * 2 >= NEAR * total
}


function contextOf(row) {
  const before = cutoff(row)
  return (row.context ?? []).filter(m => !protectedRound(m) && stamp(m.at) && m.at < before && string(m.id) && string(m.speaker) && string(m.text))
    .map(m => ({ id: m.id, speaker: m.speaker, text: m.text, images: (m.images ?? []).filter(p => string(p.id) && string(p.owner)).map(p => ({ id: p.id, owner: p.owner })) }))
}


function splitCases(rows) {
  const last = new Map(), excluded = [], cases = [], held = []
  let boundary = cutoff(rows[Math.floor(rows.length * .7)])
  let n = 0
  rows.forEach((r, i) => {
    const place = r.where === 'dm' ? '私訊' : String(r.place || '未標群名')
    const room = r.where + '/' + place
    let s = last.get(room)
    if (!s || cutoff(r) - s.at >= HALF_HOUR) {
      s = { id: 's' + ++n }
      last.set(room, s)
    }
    s.at = Math.max(s.at ?? 0, r.at)
    const context = contextOf(r)
    const c = { id: 'q' + (i + 1), at: r.at, cutoff: cutoff(r), where: r.where, place, segment: s.id, split: 'dev', context, heard: r.heard,
      missingMedia: Boolean(r.videos || r.sounds || r.pics > context.flatMap(m => m.images).length) }
    cases.push(c)
  })
  
  const starts = new Map()
  for (const c of cases) if (!starts.has(c.segment)) starts.set(c.segment, c.cutoff)
  let previous
  do {
    previous = boundary
    for (const c of cases) if (c.at >= boundary) boundary = Math.min(boundary, starts.get(c.segment))
  } while (previous !== boundary)
  for (const c of cases) if (c.cutoff >= boundary) c.split = 'holdout'
  for (const c of cases.filter(x => x.split === 'holdout')) {
    const fp = fingerprint(c), same = held.find(x => similar(x.fp, fp))
    if (same) c.repeatOf = same.id
    held.push({ id: c.id, fp })
  }
  const kept = cases.filter(c => {
    if (c.split === 'holdout') return true
    const fingerprints = [fingerprint(c), ...c.context.map(m => fingerprint({ heard:m.text, where:c.where }))]
    const same = held.find(x => fingerprints.some(fp => similar(x.fp, fp)))
    if (same) excluded.push({ id: c.id, matches: same.id })
    return !same
  })
  return { cases: kept, excluded, boundary }
}


function prepare(out, { rows, skipped }, demo = false) {
  ensure(rows.length, '沒有可評估的回合。')
  const { cases, excluded, boundary } = splitCases(rows)
  const raw = lines(cases), setHash = hash(raw)
  const gold = cases.map(c => ({ caseId: c.id, speak: null, targetId: null, speakerId: null, imageId: null, must: [], avoid: [] }))
  const baseline = cases.map((c, i) => {
    const r = rows[Number(c.id.slice(1)) - 1]
    if (demo) Object.assign(gold[i], r.gold)
    return { caseId: c.id, setHash, version: '原始紀錄', model: r.model || '未記錄', settings: '取自當輪紀錄', asOf: c.cutoff,
      said: r.said, silent: r.silent, ...Object.fromEntries(FIELDS.filter(k => string(r[k])).map(k => [k, r[k]])) }
  })
  const manifest = { setHash, boundary, similarity: NEAR, excluded, skipped, cases: cases.length,
    holdout: cases.filter(c => c.split === 'holdout' && !c.repeatOf).length,
    images: [...new Set(cases.flatMap(c => c.context.flatMap(m => m.images.map(x => x.id))))],
    source: demo ? '合成練習' : '只取當輪紀錄，未重建當時的記憶、圖片或開關，也未載入今天的筆記。' }
  const dir = createDir(out)
  write(dir, 'cases.jsonl', raw)
  write(dir, 'gold.jsonl', lines(gold))
  write(dir, 'baseline.jsonl', lines(baseline))
  write(dir, 'manifest.json', manifest)
  if (demo) write(dir, 'candidate.jsonl', lines(baseline.map(x => ({ ...x, version: '練習版', ...rows[Number(x.caseId.slice(1)) - 1].candidate }))))
  return manifest
}



function loadSet(dir) {
  const manifest = JSON.parse(read(path.join(dir, 'manifest.json')))
  const raw = read(path.join(dir, 'cases.jsonl')), labels = read(path.join(dir, 'gold.jsonl'))
  ensure(hash(raw) === manifest.setHash, '題組雜湊不符，請重新建立題組。')
  const cases = parseRows(raw), byId = new Map(cases.map(c => [c.id, c])), gold = new Map()
  for (const g of parseRows(labels)) {
    const c = byId.get(g.caseId)
    ensure(c && !gold.has(g.caseId), '標注編號不屬於題組或重複。')
    ensure(g.speak == null || typeof g.speak === 'boolean', '開口標注需為 true、false 或 null。')
    ensure(FIELDS.every(k => g[k] == null || string(g[k])) && [g.must,g.avoid].every(a => Array.isArray(a) && a.every(string)), '人物、圖片或明確詞語標注格式錯誤。')
    if (g.imageId) ensure(c.context.some(m => m.images.some(p => p.id === g.imageId)), '圖片編號不在這題的前文裡。')
    gold.set(g.caseId, g)
  }
  ensure(gold.size === cases.length, '缺少標注列，不確定的欄位請保留 null。')
  return { cases, byId, gold, setHash: hash(raw), goldHash: hash(labels) }
}


function score(g, x) {
  const tests = {}
  if (g.speak != null) tests.speak = g.speak === !x.silent
  for (const k of FIELDS) if (g[k] != null) tests[k] = string(x[k]) ? g[k] === x[k] : null
  if (g.must.length) tests.must = x.silent ? null : g.must.every(w => x.said.includes(w))
  if (g.avoid.length) tests.avoid = x.silent ? null : g.avoid.every(w => !x.said.includes(w))
  return tests
}


function check(set, file, dev = false) {
  const raw = read(file), answers = new Map(), invalid = [], failed = {}, untested = {}, items = []
  const models = new Map(), byId = new Map(), versions = new Set(), settings = new Set()
  for (const x of parseRows(raw)) {
    ensure(set.byId.has(x.caseId), '結果編號不屬於本題組。')
    ensure(x.setHash === set.setHash, '結果指定的題組雜湊不符。')
    answers.set(x.caseId, answers.has(x.caseId) ? null : x)
  }
  let spokeInstead = 0, silentInstead = 0
  for (const c of set.cases) {
    if (dev && c.split !== 'dev') continue
    const x = answers.get(c.id)
    let reason
    if (x === undefined) reason = '缺交'
    else if (!x) reason = '重複'
    else if (x.error) reason = '執行出錯'
    else if (![x.version,x.model,x.settings].every(string)) reason = '版本、模型或設定未記錄'
    else if (!stamp(x.asOf)) reason = '未證明時間'
    else if (x.asOf > c.cutoff) reason = '使用未來資料'
    else if (typeof x.said !== 'string' || x.silent !== !x.said.trim()) reason = '輸出矛盾'
    else if (FIELDS.some(k => x[k] != null && !string(x[k]))) reason = '識別欄格式錯誤'
    else if (x.imageId != null && !c.context.some(m => m.images.some(p => p.id === x.imageId))) reason = '圖片編號不符'
    else if (c.missingMedia) reason = '媒體資料不足'
    if (reason) { invalid.push({ id: c.id, reason }); continue }
    versions.add(x.version)
    settings.add(x.settings)
    models.set(x.model, (models.get(x.model) ?? 0) + 1)
    const tests = score(set.gold.get(c.id), x)
    for (const [k, v] of Object.entries(tests)) {
      if (v === null) untested[k] = (untested[k] ?? 0) + 1
      if (v === false) failed[k] = (failed[k] ?? 0) + 1
    }
    if (tests.speak === false) { if (x.silent) silentInstead++; else spokeInstead++ }
    items.push({ id: c.id, split: c.split, tests, model: x.model })
    byId.set(c.id, { x, tests })
  }
  ensure(versions.size <= 1 && settings.size <= 1, '每份結果只能含一版程式與一組設定。')
  const report = { setHash: set.setHash, goldHash: set.goldHash, resultHash: hash(raw), version: [...versions][0], settings: [...settings][0],
    models: Object.fromEntries(models), invalid, spokeInstead, silentInstead, failed, untested, items }
  return { report, byId }
}


const formHash = ({ order, split, seed, setHash, goldHash, a, b }) => hash(JSON.stringify([order, split, seed, setHash, goldHash, a, b]))
const eligible = (set, a, b, split) => set.cases.filter(c => c.split === split && !c.repeatOf && a.byId.has(c.id) && b.byId.has(c.id))
const shown = x => ({ silent:x.silent, said:x.silent ? '' : x.said.replace(/\r\n?/g,'\n'), target:x.targetId || null, person:x.speakerId || null, image:x.imageId || null })


function page(set, a, b, out, split) {
  const order = [], prompts = []
  ensure(a.report.resultHash !== b.report.resultHash, '兩份結果完全相同，不用盲評。')
  for (const c of eligible(set, a, b, split)) {
    const left = randomInt(2) === 0
    order.push({ id: c.id, left })
    const pair = [a,b].map(r => shown(r.byId.get(c.id).x))
    prompts.push({ id: c.id, where: c.where, context: c.context, heard: c.heard, pair: left ? pair : pair.reverse() })
  }
  ensure(order.length, '沒有雙方都可評的題目，請先執行 check。')
  const key = { order, split, seed: randomInt(2 ** 44), setHash:set.setHash, goldHash:set.goldHash, a:a.report.resultHash, b:b.report.resultHash }
  const form = formHash(key)
  const payload = JSON.stringify({ form, prompts }).replaceAll('<', '\\u003c')
  const html = read(new URL('./self-eval.html', import.meta.url)).replace('/*盲評題組*/null', () => payload)
  const dir = createDir(out)
  write(dir, 'index.html', html)
  write(dir, 'key.json', { ...key, form, htmlHash: hash(html) })
  return { count: order.length, split }
}


export function verdict(votes, regressions = [], incomplete = false) {
  const groups = new Map()
  for (const { segment, win } of votes) groups.set(segment, (groups.get(segment) ?? 0) + win)
  const sums = [...groups.values()]
  const wins = sums.filter(x => x > 0).length, losses = sums.filter(x => x < 0).length
  const n = wins + losses
  let log = -n * Math.LN2, tail = Math.exp(log)
  for (let i = 1; i <= Math.min(wins, losses); i++) {
    log += Math.log((n - i + 1) / i)
    tail += Math.exp(log)
  }
  const p = Math.min(1, 2 * tail)
  const decision = regressions.length || (n >= 20 && p < .05 && losses > wins) ? '不建議採用'
    : !incomplete && n >= 20 && p < .05 && wins > losses ? '新版較好' : '證據不足'
  return { decision, wins, losses, ties: sums.length - n, p }
}


function compare(set, a, b, dir, file) {
  const key = JSON.parse(read(path.join(dir, 'key.json'))), human = JSON.parse(read(file))
  ensure(key.htmlHash === hash(read(path.join(dir, 'index.html'))) && key.setHash === set.setHash && key.goldHash === set.goldHash
    && key.a === a.report.resultHash && key.b === b.report.resultHash && key.form === formHash(key) && key.form === human.form, '題組、標注、盲評頁或結果雜湊不符。')
  const ids = eligible(set,a,b,key.split).map(c => c.id)
  ensure(ids.length === key.order.length && key.order.every((v,i) => ids[i] === v.id && typeof v.left === 'boolean'), '盲評題目清單不符。')
  const byId = new Map(human.votes.map(v => [v.id, v]))
  ensure(byId.size === human.votes.length && byId.size === key.order.length, '評分有重複或漏題。')
  const votes = [], regressions = [], unknown = [], baselineUntested = [], flags = { old: {}, next: {} }
  
  for (const [id, { tests:old }] of a.byId) {
    const next = b.byId.get(id)?.tests
    if (!next) { if (Object.keys(old).length) unknown.push({ id, field:'缺新版' }); continue }
    for (const [field, pass] of Object.entries(old)) {
      if (pass && next[field] === false) regressions.push({ id, field })
      
      if (pass === null && next[field] !== false) baselineUntested.push({ id, field })
      else if (pass === null || next[field] === null) unknown.push({ id, field })
    }
  }
  let bothBad = 0
  for (const { id, left } of key.order) {
    const c = set.byId.get(id), v = byId.get(id)
    ensure(c && v && ['A','B','tie','bad'].includes(v.pick), '評分選項或編號不符。')
    const same = JSON.stringify(shown(a.byId.get(id).x)) === JSON.stringify(shown(b.byId.get(id).x))
    const [before, after] = left ? [v.A, v.B] : [v.B, v.A]
    for (const [side, errors] of [['old', before], ['next', after]]) {
      if (errors == null) continue
      ensure(Array.isArray(errors) && errors.every(k => FLAGS.includes(k)), '評分標籤不符。')
      for (const k of new Set(errors)) if (!same || (before?.includes(k) && after?.includes(k))) flags[side][k] = (flags[side][k] ?? 0) + 1
    }
    for (const k of ['person','image','correction']) if (!same && after?.includes(k) && !before?.includes(k)) regressions.push({ id, field: k })
    if (v.pick === 'bad') bothBad++
    const win = same ? 0 : v.pick === 'A' ? -1 : v.pick === 'B' ? 1 : 0
    votes.push({ segment: c.segment, win: left ? win : -win })
  }
  
  const unavailable = report => new Set(report.invalid.filter(x => x.reason === '媒體資料不足').map(x => x.id))
  const oldMissing = unavailable(a.report), newMissing = unavailable(b.report)
  const missingMedia = [], skipped = []
  
  const invalid = new Set([...a.report.invalid, ...b.report.invalid].map(x => x.id))
  for (const id of invalid) {
    if (oldMissing.has(id) && newMissing.has(id)) missingMedia.push(id)
    else skipped.push(id)
  }
  const incomplete = !!(unknown.length || skipped.length || key.split !== 'holdout')
  return { ...verdict(votes, regressions, incomplete), split: key.split, bothBad, regressions, unknown, baselineUntested, missingMedia, skipped, flags, count: votes.length,
    form: key.form, original: a.report, candidate: b.report }
}



function practice() {
  const photo = [{ id: '1', at: 1, speaker: '小林', text: '路口剛拍的', images: [{ id: '圖甲', owner: '小林' }] },
    { id: '2', at: 2, speaker: '阿禾', text: '我也在路上' }]
  return ['晚安', '今天的雨停了', '明天要早起', '剪刀放哪裡了', '你聽過這首歌嗎', '別再用想得美回我', '下班了嗎',
    '小林，你來接我嗎', '晚晚，剛才那張圖誰傳的', '上次提醒過，今天還要我請客嗎'].map((heard, i) => ({
    where: 'group', place: '練習群', model: '合成', at: Date.UTC(2026, 0, 1, i),
    heard, silent: false, said: ['我接你', '阿禾傳的', '想得美'][i - 7] ?? '知道了',
    context: i === 8 ? photo : [], gold: i === 7 ? { speak: false } : i === 8 ? { speakerId: '小林' } : i === 9 ? { avoid: ['想得美'] } : {},
    ...(i === 8 && { speakerId: '阿禾' }),
    candidate: i === 7 ? { said: '', silent: true } : i === 8 ? { said: '小林剛傳的', speakerId: '小林' } : { said: '這次換我吧' }
  }))
}


function summary(r) {
  return [r.decision, r.split === 'holdout' ? '保留題' : '開發題，不能用來判勝',
    '共評 ' + r.count + ' 題，兩版都不好 ' + r.bothBad + ' 題。每段一票，新版勝 ' + r.wins + '，負 ' + r.losses + '，平手 ' + r.ties + '。雙尾 p = ' + r.p.toPrecision(4),
    '結論只適用於可比較的題目和欄位。雙方共缺媒體 ' + r.missingMedia.length + ' 題，原版未測 ' + r.baselineUntested.length + ' 個欄位。',
    '其他未能配對 ' + r.skipped.length + ' 題，單邊漏測或原版未測而新版答錯 ' + r.unknown.length + ' 個欄位。',
    ...[r.original, r.candidate].map((x, i) => (i ? '新版' : '原版') + '受評範圍該停卻說 ' + x.spokeInstead + '，該說卻停 ' + x.silentInstead + '，無效 ' + x.invalid.length + '。'),
    '需回看的退步項目 ' + (r.regressions.map(x => x.id + ' ' + x.field).join('、') || '無'), '結果不會改動晚晚或她的資料。'].join('\n') + '\n'
}


export function run([cmd, ...args]) {
  const [dir, old, next, review, votes, out] = args
  if (cmd === 'stats' && args.length) return stats(source(args))
  if (cmd === 'prepare' && args.length >= 2) return prepare(dir, source(args.slice(1)))
  if (cmd === 'demo' && args.length === 1) {
    prepare(dir, { rows: practice(), skipped: 0 }, true)
    return run(['page', dir, path.join(dir, 'baseline.jsonl'), path.join(dir, 'candidate.jsonl'), path.join(dir, 'blind')])
  }
  ensure((cmd === 'check' && args.length === 3) || (cmd === 'page' && (args.length === 4 || (args.length === 5 && votes === 'dev'))) || (cmd === 'compare' && args.length === 6), usage)
  const dev = (cmd === 'page' && votes === 'dev') || (cmd === 'compare' && JSON.parse(read(path.join(review,'key.json'))).split === 'dev')
  const set = loadSet(dir), a = check(set, old, dev)
  if (cmd === 'check') {
    write(createDir(next), 'check.json', a.report)
    return a.report
  }
  const b = check(set, next, dev)
  if (cmd === 'page') return page(set, a, b, review, votes ?? 'holdout')
  const r = compare(set, a, b, review, args[4]), target = createDir(out)
  write(target, 'report.json', r)
  write(target, '摘要.txt', summary(r))
  return r
}

if (import.meta.main) {
  try {
    const r = run(process.argv.slice(2))
    if (r.decision) console.log(summary(r))
    else if (r.items) console.log('有效 %d 題，無效 %d 題。該停卻說 %d 題，該說卻停 %d 題。', r.items.length, r.invalid.length, r.spokeInstead, r.silentInstead)
    else console.log(JSON.stringify(r.counts ? r : { cases: r.cases, holdout: r.holdout, skipped: r.skipped, count: r.count, split: r.split }))
  } catch (e) {
    console.error(e instanceof SyntaxError ? 'JSON 格式錯誤，請核對輸入。' : e.message)
    process.exitCode = 1
  }
}
