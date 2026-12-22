
// 照 HDM（baigeiexe325/DSH-hdm v0.3.1，MIT License，Copyright (c) 2026 HDM Contributors）的 lib/backup.js 改寫。



import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { HOME_DIR } from './paths.js'

export const BACKUP = { home: HOME_DIR, root: path.join(path.dirname(HOME_DIR), '_old', 'home-snapshots'), keep: 20, everyMs: 60 * 60_000 }
const TMP = /\.(tmp|part|swp)$/i 
const sha256 = (b) => createHash('sha256').update(b).digest('hex')
const slash = (rel) => rel.split(path.sep).join('/')
const statOrNull = (f) => fs.stat(f).catch(() => null)


async function walk(root) {
  const out = [], stack = ['']
  while (stack.length) {
    const rel = stack.pop()
    let entries = []
    try { entries = await fs.readdir(rel ? path.join(root, rel) : root, { withFileTypes: true }) } catch { continue }
    for (const e of entries) {
      const child = rel ? path.join(rel, e.name) : e.name
      if (TMP.test(e.name)) continue
      if (e.isDirectory()) stack.push(child)
      else if (e.isFile()) out.push(child)
    }
  }
  return out.sort()
}


export const digestOf = (files) => sha256(Buffer.from(files.map((f) => `${f.rel}:${f.sha256}`).sort().join('\n'), 'utf8'))


export async function captureState(home = BACKUP.home) {
  const files = []
  for (const rel of await walk(home)) {
    const bytes = await fs.readFile(path.join(home, rel))
    files.push({ rel: slash(rel), bytes: bytes.length, sha256: sha256(bytes) })
  }
  return { files, digest: digestOf(files) }
}


async function versions(root) {
  let names = []
  try { names = await fs.readdir(root) } catch { return [] }
  const rows = []
  for (const name of names.filter((n) => /^v-/.test(n))) {
    const dir = path.join(root, name)
    if (!(await statOrNull(dir))?.isDirectory()) continue
    let manifest = null
    try { manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')) } catch { /* 公開版省略內部註記 */ }
    rows.push({ version: name, dir, manifest, at: Number(manifest?.createdAt) || 0 })
  }
  return rows.sort((a, b) => b.at - a.at || b.version.localeCompare(a.version))
}
const versionName = (now) => `v-${new Date(now).toISOString().replace(/[-:]/g, '').replace(/\..+$/, '')}-${Math.random().toString(36).slice(2, 6)}`


export async function prune({ root = BACKUP.root, keep = BACKUP.keep, newest = '', protect = [] } = {}) {
  const removed = []
  for (const row of (await versions(root)).slice(keep)) {
    if (row.version === newest || protect.includes(row.version)) continue
    await fs.rm(row.dir, { recursive: true, force: true }).catch(() => {})
    removed.push(row.version)
  }
  return removed
}


export async function snapshot({ home = BACKUP.home, root = BACKUP.root, keep = BACKUP.keep, reason = 'manual', now = Date.now(), force = false, prune: doPrune = true, protect = [] } = {}) {
  const state = await captureState(home)
  const latest = (await versions(root))[0]
  if (!force && latest?.manifest?.digest === state.digest) return { ok: true, skipped: true, version: latest.version }
  const version = versionName(now), dir = path.join(root, version)
  await fs.mkdir(dir, { recursive: true })
  try {
    for (const f of state.files) { const to = path.join(dir, f.rel); await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(path.join(home, f.rel), to) }
    const bytes = state.files.reduce((s, f) => s + f.bytes, 0)
    await fs.writeFile(path.join(dir, 'manifest.json'), `${JSON.stringify({ version, createdAt: now, home: path.resolve(home), reason: String(reason), digest: state.digest, bytes, files: state.files }, null, 2)}\n`)
    const pruned = doPrune ? await prune({ root, keep, newest: version, protect }) : []
    return { ok: true, skipped: false, version, dir, files: state.files.length, bytes, pruned }
  } catch (err) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
    return { ok: false, error: String(err?.message ?? err) }
  }
}


export async function list({ root = BACKUP.root } = {}) {
  return (await versions(root)).map((r) => ({ version: r.version, createdAt: r.manifest?.createdAt ?? null, reason: r.manifest?.reason ?? '（manifest 壞了）', files: r.manifest?.files?.length ?? null, bytes: r.manifest?.bytes ?? null }))
}


export async function verify({ dir, manifest }) {
  if (!manifest) return { ok: false, problems: ['manifest.json 不見或壞了'] }
  const problems = []
  for (const f of manifest.files ?? []) {
    let bytes
    try { bytes = await fs.readFile(path.join(dir, f.rel)) } catch { problems.push(`少了 ${f.rel}`); continue }
    if (bytes.length !== f.bytes) problems.push(`${f.rel} 大小不對`)
    else if (sha256(bytes) !== f.sha256) problems.push(`${f.rel} 內容哈希不對`)
  }
  if (digestOf(manifest.files ?? []) !== manifest.digest) problems.push('整份摘要跟 manifest 對不上')
  return { ok: !problems.length, problems }
}


export async function findVersion(version, { root = BACKUP.root } = {}) { return (await versions(root)).find((r) => r.version === version) ?? null }


export async function restore({ home = BACKUP.home, root = BACKUP.root, keep = BACKUP.keep, version, now = Date.now() } = {}) {
  const target = await findVersion(version, { root })
  if (!target) return { ok: false, error: `找不到版本 ${version}` }
  const check = await verify(target)
  if (!check.ok) return { ok: false, error: `那一版驗不過，家沒動：${check.problems.join('；')}` }
  const rollback = await snapshot({ home, root, keep, reason: `還原前（要還原成 ${target.version}）`, now, force: true, prune: false })
  if (!rollback.ok) return { ok: false, error: `還原前替現在拍一版失敗，家沒動：${rollback.error}` }
  try {
    for (const name of await fs.readdir(home)) await fs.rm(path.join(home, name), { recursive: true, force: true })
    for (const f of target.manifest.files) { const to = path.join(home, f.rel); await fs.mkdir(path.dirname(to), { recursive: true }); await fs.copyFile(path.join(target.dir, f.rel), to) }
  } catch (err) { return { ok: false, error: `換到一半失敗（還原前那版是 ${rollback.version}）：${String(err?.message ?? err)}`, rollback: rollback.version } }
  const pruned = await prune({ root, keep, newest: rollback.version, protect: [target.version, rollback.version] })
  const exact = (await captureState(home)).digest === target.manifest.digest
  return { ok: exact, version: target.version, rollback: rollback.version, exact, pruned, error: exact ? null : '還原後跟那一版對不上（可能還原時有東西在寫，她要先停）' }
}


export async function snapshotIfChanged(opts = {}) {
  try { return await snapshot(opts) } catch (err) { return { ok: false, error: String(err?.message ?? err) } }
}
