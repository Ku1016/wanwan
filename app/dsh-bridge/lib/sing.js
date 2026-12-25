


import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createBili } from '../../src/providers/bili.js'
import { RECIPE, sepDone, sepVersion, singPaths } from '../../scripts/sing-job.js'
import { gpuFreeMb, herModel as savedHerModel, herParams, killJobProcs, listJobs, SING, startSong, stopJob, downloadSong, fetchYt, ytId } from '../../workbench/modules/sing.js'
import { allowedAudio } from './hear.js'
import { songRefs, videoPath } from './toolbox.js'
import { XIAXI_ROOT } from './social.js'
import { songEvidence, songKey, songQuestionJobs } from './group-song.js'

const JOB_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'sing-job.js')




export const HER_SING = { maxSec: 480, everyMs: 10_000, noteMs: 2 * 60 * 60_000, maxWait: 5, holdMs: 10 * 60_000 }
const BV = /BV[0-9A-Za-z]{10}/
const SHORT_LINK = /https?:[/][/]b23[.]tv[/][0-9A-Za-z]+/



export function tookText(jobs, names, n = 5) {
  const has = (j, name) => (j.steps ?? []).some((x) => x.name === name)
  
  const secs = jobs.filter((j) => has(j, names[0]) && has(j, names.at(-1)) && !(j.sepFrom && names.includes('拆人聲、去混響')))
    .map((j) => j.steps.filter((x) => names.includes(x.name)).reduce((t, x) => t + (Number(x.sec) || 0), 0)).filter((t) => t > 0).slice(0, n)
  if (!secs.length) return ''
  const fmt = (t) => (t < 90 ? `${Math.round(t)} 秒` : `${Math.round(t / 6) / 10} 分鐘`)
  const lo = Math.min(...secs), hi = Math.max(...secs)
  return `前 ${secs.length} 首花了 ${fmt(lo)}${fmt(hi) !== fmt(lo) ? `～${fmt(hi)}` : ''}`
}


function hhmm(t) {
  return new Date(t+8*3600000).toISOString().slice(11,16)
}


function postedSongs(jobs,room,p,now,outbox,within = HER_SING.noteMs) {
  const result = new Map()
  let files
  for (const job of jobs) {
    if (job.status!=='done' || !Array.isArray(job.sent) || !/^[a-z0-9_-]+$/iu.test(job.id ?? '')) continue
    for (const s of job.sent) {
      if (!Number.isFinite(s?.at) || s.at>now || now-s.at>=within ||
        !Number.isFinite(job.finishedAt) || s.at<job.finishedAt || s.at<=result.get(job)) continue
      if (Object.hasOwn(job.sentRooms ?? {},room)) {
        if (job.sentRooms[room]===s.at) result.set(job,s.at)
        continue
      }
      files ??= (outbox?.() ?? []).filter(x=>x.room===room && typeof x.audio==='string')
      if (files.some(x=>path.dirname(x.audio)===path.join(p.jobs,job.id) &&
          Date.parse(x.at)<=s.at && s.at-Date.parse(x.at)<=2000)) result.set(job,s.at)
    }
  }
  return result
}


const elsewhere = (s, job) => s?.to === '星夢的私訊' || Boolean(job.away?.includes(s?.at))


const sentHere = (job, posted) => posted.has(job) || (job.sent?.some((s) => !elsewhere(s, job)) ? null : false)

const unsentText = (job, posted) => job.status === 'done' && sentHere(job, posted) === false
  ? `「${String(job.title ?? '').slice(0, 30)}」唱好了，還沒發${job.sent?.length ? '到這個群' : ''}（job ${job.id}）` : ''



export function unsentSongs({ p = singPaths(), room, now = Date.now, history } = {}) {
  const t = now(), since = t - HER_SING.noteMs
  const jobs = listJobs(p, Infinity, since).filter((j) => j.by === 'her' && j.where?.kind === 'group' && j.where.to?.room === room && (j.finishedAt ?? 0) > since)
  const posted = postedSongs(jobs, room, p, t, () => history?.(room)?.outbox?.() ?? [])
  const left = jobs.filter((j) => unsentText(j, posted))
  return { line: left.length ? `（你的翻唱：${left.map((j) => unsentText(j, posted)).join('；')}。）` : '', fresh: left.some((j) => t - j.finishedAt < HER_SING.holdMs) }
}




export function singLine({ p = singPaths(), isAlive = alive, now = Date.now, dmOnly = false, room = null, history, proof, status = false } = {}) {
  const t = now(), name = (j) => `「${String(j.title ?? '').slice(0, 30)}」`
  
  const all = listJobs(p, Infinity)
  const line = waitingOf(p,all).map(x=>x.id)
  const visible = room ? all : all.slice(0,SING.jobs)
  const jobs = visible.filter((j) => j.by === 'her' && (!dmOnly || j.where?.kind === 'dm') && (room === null || (room && j.where?.kind === 'group' && j.where.to?.room === room)))
  let log
  const outbox = () => (log ??= history?.(room))?.outbox?.() ?? []
  const posted = room ? postedSongs(jobs,room,p,t,outbox) : null
  
  function active(j) {
    if ((j.status === 'running' && isAlive(j.pid)) || (j.status === 'queued' && t - (j.createdAt ?? 0) < 60_000)) return `${name(j)}${j.until === 'key' ? '正在量音域' : '正在唱'}${j.step ? `（${j.step}）` : ''}`
    if (j.status === 'checked' && t - (j.createdAt ?? 0) < HER_SING.noteMs) return `${name(j)}量好音域了，在等你決定，還沒開始唱（job ${j.id}）`
    if (j.status === 'done' && t - (j.finishedAt ?? j.createdAt ?? 0) < HER_SING.noteMs) {
      if (room) return unsentText(j, posted)
      if (dmOnly && !j.sent?.length) return `${name(j)}唱好了，還沒發（job ${j.id}）`
    }
    if (j.status === 'waiting') return `${name(j)}排隊等${j.until === 'key' ? '量音域' : '唱'}（第 ${line.indexOf(j.id) + 1} 個）`
    return ''
  }
  const items = new Map()
  for (const job of jobs) {
    const line = active(job)
    if (line) items.set(job,line)
  }
  let state = items.size ? `（你的翻唱：${[...items.values()].join('；')}。）` : ''
  if (dmOnly || !room || !(status || proof?.aim || proof?.status)) return state
  log ??= history?.(room)
  if (!log) return state
  const focus = songQuestionJobs(proof?.aim,[...items.keys(),...posted.keys()])
  const evidence = songEvidence({room,...log,now:t,jobs,proof,focus})
  if (focus?.plural && !status && !evidence?.mine?.length) {
    if (evidence) proof.code = evidence.code
    return state || '本群未核對到多首點歌。'
  }
  if (focus && !focus.matches.length && !status) {
    if (focus.explicit && evidence) proof.code = evidence.code
    if (focus.explicit) return state || '本群未核對到這首歌的工作。'
    
    if (focus.open) return state || '本群還不能確認問的是哪一首。'
    return proof.required ? state : ''
  }
  
  const sent = focus && !status ? new Map([...posted].filter(([j])=>(focus.plural ? evidence.mine : focus.matches).includes(j))) : posted
  const target = evidence?.job
  if (proof?.aim && evidence && !target) proof.code = evidence.code
  const budget = state.length || '本群目前沒有進行中或近期唱好待發的工作。'.length
  
  function present(text) {
    if (proof?.aim) { proof.code = 1; proof.title = evidence.title }
    return text
  }
  
  const sentToo = !status && evidence?.code===3 ? evidence.mine.filter(j=>sent.has(j)).length : 0
  const tail = sentToo ? '；另'+sentToo+'首已交寄' : ''
  if (items.size && (evidence?.labels.size || tail)) {
    const order = [...items.keys()]
    if (items.has(target)) order.unshift(...order.splice(order.indexOf(target),1))
    const lines = order.map(j=>items.get(j))
    let space = budget-lines.join('；').length-tail.length
    const changes = []
    for (const [i,j] of order.entries()) {
      const source = evidence.labels.get(j)
      if (!source) continue
      
      const label = source.whole ? `${source.speaker}${hhmm(source.at)}點「${source.title}」` : `${source.speaker} ${hhmm(source.at)}說「${source.title}」`
      changes.push({i,j,label,cost:label.length-name(j).length})
    }
    
    let shown = tail && space>=0
    for (const {i,j,label,cost} of changes.sort((a,b)=>Math.min(a.cost,0)-Math.min(b.cost,0))) {
      if (cost>space) continue
      lines[i] = label + lines[i].slice(name(j).length)
      space -= cost
      shown = true
      if (j===target) present(lines[i])
    }
    if (shown) {
      const all = lines.join('；')+tail, wrapped = `（你的翻唱：${all}。）`
      state = wrapped.length<=budget ? wrapped : all
      if (!status && items.has(target)) return state
    }
  }
  if (!sent.size) return state
  const own = target && sent.get(target)
  
  function postedLine(title,at) {
    const line = `《${title}》${hhmm(at)}已交寄`
    return !status && line.length>budget && title.includes('【') ? title+'已交寄'+hhmm(at) : line
  }
  if (own) {
    const first = postedLine(evidence.title,own)
    
    if (!status && items.size) {
      const summary = first+'；另'+items.size+'首未發'
      return summary.length<=budget ? present(summary) : state
    }
    if (first.length<=budget && (!status || (sent.size===1 && !state))) {
      return present(first.length+4<=budget ? first+'·未核收' : first)
    }
  }
  
  if (!status && !proof?.status && !proof?.aim) return state
  const ordered = [...sent].sort(([a,x],[b,y])=>a===target?-1:b===target?1:y-x)
  const lines = ordered.map(([j,at])=>{
    const raw = String(j.title ?? '').replace(/[\r\n]+/g,' ').trim()
    const title = j===target ? evidence.title : /《([^《》／/]+)/u.exec(raw)?.[1] || raw
    return postedLine(title.slice(0,30),at) + (status ? `（job ${j.id}）` : '')
  })
  if (status) return [...lines,'以上為本群交寄，點歌人和收件情況未核對',state].filter(Boolean).join('；')
  if (state) return state
  const latest = lines[0] + (lines.length>1 ? `，共${lines.length}首` : '')
  
  if (latest.length<=budget) return latest
  const summary = `本群${hhmm(ordered[0][1])}已交寄${lines.length>1 ? '，共'+lines.length+'首' : '，未核收'}`
  return summary.length<=budget ? summary : '本群近期有交寄，未核收。'
}



export function namedSong(file, name) {
  const clean = String(name ?? '').replace(/【[^】]*】|\[[^\]]*\]/g, ' ').replace(/[\u0000-\u001f/:*?"<>|]/g, ' ').replaceAll(String.fromCharCode(92), ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'song'
  const out = path.join(path.dirname(file), `${clean}(晚晚)${path.extname(file) || '.mp3'}`)
  try { fs.copyFileSync(file, out); return out } catch { return file }
}



export async function expandShort(text, fetchImpl = fetch) {
  const url = String(text ?? '').match(SHORT_LINK)?.[0]
  if (!url) return ''
  try { const r = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000) }); r.body?.cancel?.(); return String(r.url ?? '') } catch { return '' }
}
const readJob = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'job.json'), 'utf8')) } catch { return null } }
const writeJob = (dir, job) => fs.writeFileSync(path.join(dir, 'job.json'), JSON.stringify(job, null, 1))
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`
const sign = (k) => `${k > 0 ? '+' : ''}${k}`

const keySay = (job, key = job.key ?? 'auto') => key === 'auto' && job.keyInfo?.duet?.duet
  ? `女生的句子轉 ${sign(job.keyInfo.duet.k)}、男生的句子轉 ${sign(job.keyInfo.duet.kMale)}`
  : `轉 ${sign(key === 'auto' ? job.semitones ?? 0 : Number(key))}`
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }




const waitingOf = (p, jobs = listJobs(p, Infinity)) => jobs.filter((j) => j.by === 'her' && j.status === 'waiting').sort((a, b) => (a.until === 'key') - (b.until === 'key') || (a.createdAt ?? 0) - (b.createdAt ?? 0))

const doing = (j) => `${j.until === 'key' ? '量' : '唱'}「${j.title}」`

const nameable = (j, at) => at?.kind !== 'group' || (j.where?.kind === 'group' && !!at.to?.room && j.where.to?.room === at.to.room)




const heldJob = (jobs, t, except = '') => jobs.filter((j) => j.by === 'her' && j.id !== except && (j.status === 'checked' || (j.status === 'done' && !j.sent?.length)) && j.finishedAt && t - j.finishedAt < HER_SING.holdMs)
  .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0]
const heldText = (j) => `「${j.title}」${j.status === 'checked' ? '量好音域了還沒唱' : '唱好了還沒發'}，一首唱完發出去才輪下一首（星夢定的；最多等它 ${HER_SING.holdMs / 60_000} 分鐘）`

const runningAll = (jobs, isAlive, t) => jobs.filter((j) => (j.status === 'running' && isAlive(j.pid)) || (j.status === 'queued' && t - (j.createdAt ?? 0) < 60_000))
const launchJob = (dir) => spawn(process.execPath, [JOB_SCRIPT, dir], { detached: true, stdio: 'ignore', windowsHide: true }).unref()

const probeSec = (file) => new Promise((resolve) => execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { windowsHide: true, timeout: 20_000 }, (err, out) => resolve(err ? null : Number(String(out).trim()) || null)))

const biliClient = () => { let cookie = ''; try { cookie = JSON.parse(fs.readFileSync(path.join(XIAXI_ROOT, 'data', 'bili.json'), 'utf8')).cookie ?? '' } catch { /* 公開版省略內部註記 */ } return createBili({ cookie }) }

export const herModel = savedHerModel 


export async function singAvailability({ p = singPaths(), model = savedHerModel(p), diffSteps = herParams(p).diffSteps, gpu = gpuFreeMb } = {}) {
  if (!model) return '沒有可用的翻唱模型'
  const need = model.kind === 'sovits' || diffSteps > 0 ? SING.minFreeMbSv : SING.minFreeMb
  const free = await gpu()
  if (free == null) return '顯存未確認'
  return '新工作需 ' + need + ' MiB 顯存，目前空閒 ' + free + ' MiB，' + (free < need ? '不足以立即開始' : '達到顯存門檻')
}



async function beginRender(job, key, { p, gpu, launch, isAlive, now, at = job.where }) {
  const title = nameable(job, at) ? `「${job.title}」` : '這首'
  const fail = (note) => ({ ok: false, note })
  
  const busy = runningAll(listJobs(p), isAlive, now())[0]
  const queued = waitingOf(p).some((w) => w.until !== 'key')
  const dir = path.join(p.jobs, job.id)
  const free = busy || queued ? null : await gpu()
  const low = free != null && free < SING.minFreeMb
  if (busy || queued) {
    if (waitingOf(p).length >= HER_SING.maxWait) return fail(`已經排了 ${HER_SING.maxWait} 首在等，排不下了；等前面的做完再叫。`)
    writeJob(dir, { ...job, until: '', key, status: 'waiting', createdAt: now(), told: '' })
    return { ok: true, note: `${!busy ? '' : nameable(busy, at) ? `現在在${doing(busy)}，` : '前面還有一首在做，'}${title}（${keySay(job, key)}）排在後面第 ${waitingOf(p).findIndex((w) => w.id === job.id) + 1} 個；輪到了會自己開始唱，唱好會告訴你。` }
  }
  if (low) return fail(`顯示卡只剩 ${(free / 1024).toFixed(1)} GB（要 ${(SING.minFreeMb / 1024).toFixed(1)} GB），現在唱不了（語音服務開著會佔掉一部分）。`)
  writeJob(dir, { ...job, until: '', key, status: 'queued', createdAt: now(), told: '' })
  launch(dir)
  const took = tookText(listJobs(p), ['轉聲', '擴散', '混音'])
  return { ok: true, note: `開始唱${title}（${keySay(job, key)}）${took ? `：唱的這段${took}` : ''}，唱好會告訴你。` }
}



export function rangeFacts(job, next = '') {
  const k = job.keyInfo ?? {}
  if (k.note) return `「${job.title}」${k.note}（有音高的只有 ${k.voiced ?? 0}%），可能不是在唱歌。`
  
  if (job.recipe === RECIPE && k.table) {
    const pct = (x) => (x == null ? '-' : `${Math.round(Number(x) * 100)}%`)
    const best = Object.entries(k.scores ?? {}).sort((a, b) => a[1] - b[1] || Math.abs(a[0]) - Math.abs(b[0])).slice(0, 4).map(([kk, v]) => `${sign(Number(kk))} ${pct(v)}`)
    return [
      `「${job.title}」量好音域了${job.sec ? `（長 ${mmss(job.sec)}）` : ''}：原唱的音高大多在 ${k.p5 ?? '-'}～${k.p95 ?? '-'} Hz。`,
      `參考 dsh-singinglab 的做法定調：拿你現在這個模型量過的啞音表（每個音唱出來有多少比例是沙的）算每個調的平均，挑最不沙、離原調最近的，這首是轉 ${sign(k.k ?? 0)}（平均沙 ${pct(k.scores?.[String(k.k)])}；照原調 ${pct(k.scores?.['0'])}）。${k.tableNote ? `${k.tableNote}。` : ''}`,
      best.length ? `最不沙的幾個調：${best.join('、')}。` : '',
      job.pitchFix?.raisedSec > 0 ? `原唱有 ${job.pitchFix.raisedSec} 秒被和聲拉低一個八度，抓音高時已經升回去了。` : '',
      next || `要唱就叫 sing action=render job=${job.id}（可以給 key 換調，不給就照上面算的）；不唱就不用管它。`,
    ].filter(Boolean).join('\n')
  }
  const [lo, hi] = k.her ?? [247, 523]
  const keys = Object.entries(k.keys ?? {}).map(([kk, [up, down]]) => ({ kk: Number(kk), up, down })).sort((a, b) => a.kk - b.kk)
  const at = keys.find((x) => x.kk === k.k)
  const hot = (k.hot ?? []).map(([s, e, p, side]) => `${mmss(s)}～${mmss(e)} 有 ${p}% 的音${side === 'high' ? '高過' : '低過'}你唱過的`)
  
  
  
  
  const rule = k.male ? '原唱比 255 Hz 低，當成男生的歌算是' : k.capped ? `${k.alto ? '原唱在 255～300 Hz（女低音 +1），' : ''}原本的調轉完有超過 ${k.cap ?? 11}% 的音高過你唱過的，往下降算是` : k.alto ? '原唱在 255～300 Hz，當成女低音的歌算是' : '照原調唱是'
  
  const duet = k.duet?.duet ? k.duet : null
  return [
    `「${job.title}」量好音域了${job.sec ? `（長 ${mmss(job.sec)}）` : ''}：原唱的音高大多在 ${k.p5 ?? '-'}～${k.p99 ?? '-'} Hz，你唱過的在 ${lo}～${hi} Hz。`,
    `星夢說唱男生的歌都轉 +9（伴奏轉 -3，你比伴奏高一個八度），女低音 +1，其他照原調不轉，女生的歌不往下降；程式只看音高，原唱中位數 255～300 Hz 算成女低音、低過 255 Hz 才自動算成 +9，這首是 ${k.med ?? '-'} Hz。`,
    duet ? `聲紋聽起來是兩個人（男女對唱：低的句子跟高的句子聲紋相似 ${duet.sim}，一個人唱的歌量過都在 0.63 以上），所以自動分人轉調：${keySay(job, 'auto')}（男生的比女生的高一個八度，伴奏照女生的調），男生的句子佔 ${duet.maleShare}%；給 key 就整首用同一個調。`
      : at ? `${rule}轉 ${sign(k.k)}：轉完有 ${at.up}% 的音高過、${at.down}% 低過你唱過的。` : `${rule}轉 ${sign(k.k ?? 0)}。`,
    k.duet?.note ? `${k.duet.note}。` : '',
    keys.length ? `${duet ? '整首同一個調的話，' : '其他調'}轉完高過／低過你唱過的：${keys.filter((x) => duet || x.kk !== k.k).map((x) => `${sign(x.kk)} ${x.up}%／${x.down}%`).join('、')}。` : '',
    hot.length && !duet ? `超出比較多的地方：${hot.join('；')}。` : '',
    k.jumps != null ? `抓原唱音高時每分鐘跳八度 ${k.jumps} 次${k.jumps >= 10 ? '（多的話可能有和聲，或兩個人一起唱）' : ''}。` : '',
    
    k.clean != null && k.clean < 0.8 ? `這首原唱的人聲大多加了效果（乾淨度 ${k.clean}，一般的歌 0.95 以上），轉出來容易有電音。` : '',
    next || `要唱就叫 sing action=render job=${job.id}（可以給 key 換調，不給就照上面算的）；不唱就不用管它。`,
  ].filter(Boolean).join('\n')
}


export function jobNews(job, p = singPaths(), next = '') {
  if (job.status === 'checked') return `（翻唱）${rangeFacts(job, next)}`
  if (job.status === 'done') {
    const sec = Math.round((job.steps ?? []).reduce((n, s) => n + (Number(s.sec) || 0), 0))
    return `（翻唱）「${job.title}」唱好了（${keySay(job)}，前後花了 ${sec} 秒），檔案在 ${path.join(p.jobs, job.id, job.out ?? 'song.mp3')}。` +
      `要發出去就叫 sing action=send job=${job.id}（要附一句話就給 text，不給就只發歌），會發到你叫 send 時在的地方（現在是${job.where?.kind === 'group' ? '那個群' : '星夢的私訊'}）；不發也可以。`
  }
  if (job.status === 'failed') return `（翻唱）「${job.title}」沒唱成：${job.error || '原因沒寫'}`
  if (job.status === 'stopped') return `（翻唱）「${job.title}」${job.error}；要再唱得重新 check。` 
  return ''
}



export function watchSingJobs({ p = singPaths(), tell, isAlive = alive, everyMs = HER_SING.everyMs, log = () => {}, gpu = gpuFreeMb, launch = launchJob, now = Date.now } = {}) {
  
  
  let ticking = false
  const tick = async () => {
    if (ticking) return
    ticking = true
    try { await look() } finally { ticking = false }
  }
  const look = async () => {
    for (const j of listJobs(p).filter((x) => x.by === 'her')) {
      const dir = path.join(p.jobs, j.id)
      let job = j
      if (job.status === 'running' && job.pid && !isAlive(job.pid)) job = { ...job, status: 'failed', error: `${job.step || '做到一半'}：程式不見了（電腦或程式重開）` }
      if (!['checked', 'done', 'failed', 'stopped'].includes(job.status) || job.told === job.status) continue
      
      
      let next = ''
      if (job.status === 'checked' && !job.keyInfo?.note) {
        const r = await beginRender(job, 'auto', { p, gpu, launch, isAlive, now }).catch((err) => ({ ok: false, note: String(err?.message ?? err).slice(0, 120) }))
        next = r.ok
          ? `${r.note.startsWith('開始唱') ? `量完已經接著開始唱了（${keySay(job, 'auto')}），唱好會告訴你` : `量完已經接著排進去唱了：${r.note.replace(/[。]$/, '')}`}；想換調或不唱，叫 sing action=stop job=${job.id} 停掉，再重新 check。`
          : `量完本來要接著唱，沒開始：${r.note.replace(/[。]$/, '')}。要唱再叫 sing action=render job=${job.id}。`
        if (r.ok) log('翻唱量好接著唱：', job.title)
      }
      const text = jobNews(job, p, next)
      
      
      if (job !== j) writeJob(dir, job)
      try { await tell(job, text); writeJob(dir, { ...(readJob(dir) ?? job), told: job.status }) } catch (err) { log('翻唱的結果沒告訴到她（下次再試）：', String(err?.message ?? err).slice(0, 120)) }
    }
    
    const jobs = listJobs(p, Infinity)
    const next = runningAll(jobs, isAlive, now()).length ? null : waitingOf(p,jobs)[0]
    if (!next || (next.until === 'key' && heldJob(jobs, now(), next.id))) return
    const dir = path.join(p.jobs, next.id), need = next.kind === 'sovits' || next.diffSteps > 0 ? SING.minFreeMbSv : SING.minFreeMb
    const free = await gpu()
    if (free != null && free < need) return writeJob(dir, { ...next, status: 'failed', error: `輪到時顯示卡只剩 ${(free / 1024).toFixed(1)} GB（要 ${(need / 1024).toFixed(1)} GB），沒開始${next.until === 'key' ? '量音域' : '唱'}（語音服務開著會佔掉一部分）` })
    writeJob(dir, { ...next, status: 'queued', createdAt: now() })
    launch(dir)
    log('翻唱排隊的開始了：', doing(next))
  }
  const timer = setInterval(() => { tick().catch(() => {}) }, everyMs)
  timer.unref?.()
  return () => clearInterval(timer)
}



export function singTool({ where = () => ({ kind: 'dm' }), history, send, p = singPaths(), dirs = [], gpu = gpuFreeMb, launch = launchJob, client = biliClient, probe = probeSec, isAlive = alive, now = Date.now, helper = null, expand = expandShort, kill = killJobProcs, ytRun = null } = {}) {
  const fail = (note) => ({ ok: false, note })
  const herJob = (id) => {
    const job = readJob(path.join(p.jobs, path.basename(String(id ?? ''))))
    return job?.by === 'her' ? job : null
  }
  
  function activeSong(at, source, yt = '') {
    const jobs = listJobs(p).filter(j => yt
      ? j.source && path.dirname(j.source) === p.songs && path.parse(j.source).name === `yt_${yt}`
      : j.source === source)
    const active = [...jobs.filter(j => j.status === 'waiting'), ...runningAll(jobs, isAlive, now())]
    const job = active.find(j => j.by === 'her' && j.where?.kind === at.kind &&
      (at.kind === 'dm' || (at.kind === 'group' && at.to?.room && j.where.to?.room === at.to.room)))
    const result = job ? { ok: true, note: `「${job.title}」${job.status === 'waiting' ? '還在排隊' : '已經開始處理'}（job=${job.id}），沒有重複排。` } : null
    return { busy: active.length > 0, result }
  }
  
  function sourceFail(exec, reason) {
    const search = exec?.canSearchBili === false ? '' : 'bili 的 action=search 可用 keyword 查歌名，結果含 BV 號。'
    return fail(reason + search)
  }
  
  async function check(args, exec) {
    const raw = String(args.url ?? args.bvid ?? '')
    const at = where(exec) ?? { kind: 'dm' }
    const dm = exec?.privateMai && at.kind === 'dm'
    const group = exec?.groupRoom != null
    if (group && (!exec.groupRoom || at.kind !== 'group' || at.to?.room !== exec.groupRoom)) return fail('無法核對本群的影片來源，未下載、未排工作。')
    const refs = dm || group ? songRefs(raw, group) : []
    if (group && raw.trim() && refs.length !== 1) return sourceFail(exec, '這次沒有單一可核對的 B 站或 YouTube 影片來源，未下載、未排工作。')
    const ref = refs[0]
    const yt = ref?.startsWith('yt:') ? ref.slice(3) : !ref && !group ? ytId(raw) : ''
    const verified = dm || group
    let bv = yt ? '' : verified ? ref : raw.match(BV)?.[0]
    
    if (ref && exec.sourced?.(ref) !== true) {
      if (group) return sourceFail(exec, '本群最近 15 分鐘沒有同群真人提供或搜尋查到的這個影片來源，未下載、未排工作。')
      return sourceFail(exec, '這個 BV 號或短鏈在本私訊最近 15 分鐘內沒有可核對的來源，未下載、未排工作。可用星夢提供的影片連結。')
    }
    
    if (verified ? ref?.startsWith('b23.tv/') : !yt && !bv && /b23[.]tv/.test(raw)) {
      const target = await expand(verified ? 'https://' + ref : raw)
      if (verified) {
        try { bv = videoPath(new URL(target)) } catch { bv = '' }
      } else bv = target.match(BV)?.[0]
      if (!bv) return fail('這個 b23.tv 短連結打不開（轉不到 B 站的影片網址）；要給 BV 號或完整的影片網址。')
    }
    const result = await prepare(args, exec, at, { raw: group && yt ? 'https://youtu.be/' + yt : raw, yt, bv })
    return ref ? { ...result, sourced: true } : result
  }
  
  async function prepare(args, exec, at, { raw, yt, bv }) {
    let source = '', sec = null, title = ''
    if (yt) {
      const { result } = activeSong(at, '', yt)
      if (result) return result
      const r = await fetchYt(raw, { p, maxSec: HER_SING.maxSec, ...(ytRun ? { run: ytRun } : {}) })
      if (!r.ok) return fail(r.note)
      source = r.file; sec = r.sec; title = r.title
    } else if (bv) {
      const bili = client()
      const v = await bili.view(bv)
      if (v.duration > HER_SING.maxSec) return fail(`「${v.title}」有 ${mmss(v.duration)}，超過 ${HER_SING.maxSec / 60} 分鐘，不唱。`)
      if ((exec?.groupRoom || (exec?.privateMai && at.kind === 'dm')) && v.bvid !== bv) {
        return sourceFail(exec, 'B 站回傳的影片編號與核對的 BV 號不符，未下載、未排工作。')
      }
      source = path.join(p.songs, `${v.bvid}.m4a`)
      const { busy, result } = activeSong(at, source)
      if (result) return result
      
      if (!busy || !fs.existsSync(source)) {
        const r = await downloadSong(v, { client: bili, p })
        if (!r.ok) return r
      }
      sec = v.duration; title = v.title
    } else if (args.path) {
      source = allowedAudio(args.path, dirs)
      if (!source) return fail('這個路徑不是給你的音檔，或檔案已經不在了。')
      sec = await probe(source)
      if (sec != null && sec > HER_SING.maxSec) return fail(`這個音檔有 ${mmss(sec)}，超過 ${HER_SING.maxSec / 60} 分鐘，不唱。`)
      title = String(args.name ?? '').trim().slice(0, 60) || path.basename(source) 
    } else if (at.kind === 'dm' && raw.trim()) {
      return sourceFail(exec, '填入的值不是可用的 BV 號或網址。check 收 B 站 BV 號、B 站或 YouTube 影片網址，或收到的音檔路徑。')
    } else return fail('給 bvid（B 站的 BV 號或網址）、url（YouTube 網址），或 path（別人傳給你的音檔路徑）。')
    const model = herModel(p)
    if (!model) return fail(`還沒有你的唱歌模型（${p.models}）。`)
    if (!yt && !bv) {
      const { result } = activeSong(at, source)
      if (result) return result
    }
    if (waitingOf(p).length >= HER_SING.maxWait) return fail(`已經排了 ${HER_SING.maxWait} 首在等，排不下了；等前面的做完再叫。`)
    const mark = (dir) => writeJob(dir, { ...readJob(dir), title, sec, by: 'her', until: 'key', where: at })
    const held = heldJob(listJobs(p), now()) 
    
    const r = await startSong({ source, model: model.value, key: 'auto', ...herParams(p) }, {
      p, picsDir: path.dirname(source), gpu, isAlive, now, wait: true, queue: Boolean(held),
      launch: (dir) => { mark(dir); launch(dir) },
    })
    if (r.waiting) { mark(r.dir); return { ok: true, note: `${exec?.groupRoom || ((r.busy || held) && !nameable(r.busy || held, at)) ? '' : r.busy ? `現在在${doing(r.busy)}，` : held ? `${heldText(held)}；` : ''}「${title}」排在後面第 ${waitingOf(p).findIndex((w) => w.id === path.basename(r.dir)) + 1} 個；輪到了會自己開始量音域，量好會告訴你。` } }
    if (!r.ok) return fail(r.note.replace('：語音服務開著會佔掉，關掉語音服務再唱。', '，現在唱不了（語音服務開著會佔掉一部分）。'))
    
    let reused = null
    try { reused = sepDone(source, sepVersion(model.kind === 'rvc' ? RECIPE : ''), p.jobs, r.dir ? path.basename(r.dir) : '') } catch { /* 公開版省略內部註記 */ }
    if (reused) return { ok: true, note: `開始量「${title}」的音域了：這首之前拆過人聲（${reused.id}），這次直接用那份，只抓音高，量好會告訴你；這段時間照常聊天。` }
    const took = tookText(listJobs(p), ['轉格式', '拆人聲、去混響', '修音高', '算轉調'])
    return { ok: true, note: `開始量「${title}」的音域了（先拆人聲、抓音高${took ? `；量音域${took}` : ''}），量好會告訴你；這段時間照常聊天。` }
  }
  async function render(args, exec) {
    const job = herJob(args.job)
    if (!job) return fail('找不到這個工作（job 照量好音域那時給你的抄）。')
    if (job.status !== 'checked') return fail(`這首現在是「${job.status}」，要量好音域（checked）的才能唱。`)
    const key = args.key == null || args.key === '' ? 'auto' : String(args.key).trim()
    if (key !== 'auto' && !(/^[+-]?\d+$/.test(key) && Math.abs(Number(key)) <= 12)) return fail('key 是 -12～12 的半音數，不給就照量音域時算的。')
    
    const at = where(exec)
    if (exec?.groupRoom != null && (!exec.groupRoom || at?.kind !== 'group' || at.to?.room !== exec.groupRoom)) return fail('無法核對目前的群組。')
    return beginRender(job, key, { p, gpu, launch, isAlive, now, at })
  }
  async function sendOut(args, exec) {
    const job = herJob(args.job)
    if (!job) return fail('找不到這個工作。')
    if (job.status !== 'done') return fail(`這首還沒唱好（現在是「${job.status}」）。`)
    const text = String(args.text ?? '').trim() 
    
    const at = where(exec) ?? { kind: 'dm' }
    const name = String(args.name ?? '').trim()
    const audio = namedSong(path.join(p.jobs, job.id, job.out ?? 'song.mp3'), name || job.title)
    const r = await send({ ...job, where: at }, text, audio)
    
    if (r?.ok) {
      const dir = path.join(p.jobs, job.id), j = readJob(dir) ?? job
      const time = now(), room = at.kind==='group' && at.to?.room
      
      
      const own = j.where?.kind==='group' && j.where.to?.room
      const original = Boolean(room) && own===room, away = Boolean(room && own) && own!==room
      
      const alias = original && name && path.basename(audio).match(/^(.+)\(晚晚\)\.[^.]+$/u)?.[1]
      const sent = [...(j.sent ?? []), {at:time,to:at.kind==='group' ? at.to?.place || '群' : '星夢的私訊', ...(alias && {alias})}]
      writeJob(dir, { ...j, sent, ...(original && {sentRooms:{...j.sentRooms,[room]:time}}), ...(away && {away:[...(j.away ?? []), time]}) })
    }
    return r
  }
  
  async function stopIt(args) {
    const job = herJob(args.job)
    if (!job) return fail('找不到這個工作（job 照開始時給你的抄）。')
    const r = await stopJob(job.id, { p, by: '汀晚自己', extra: { told: 'stopped' }, kill, now })
    return r.ok ? { ok: true, note: `${r.note}要再唱得重新 check。` } : fail(r.note)
  }
  
  
  
  function sungBefore(name, room) {
    const words = name.replace(/[(（]晚晚[)）]/gu, ' ').replace(/\.(?:mp3|m4a|wav|flac|ogg|opus|aac)$/iu, '').split(/[\s\-—_,，、的《》〈〉「」『』]+/u).map(songKey).filter(Boolean)
    const t = now(), when = (at) => new Date(at + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ')
    const past = (j) => ['done', 'failed', 'stopped'].includes(j.status) || (j.status === 'checked' && t - (j.createdAt ?? 0) >= HER_SING.noteMs)
    const found = !words.length ? [] : listJobs(p, Infinity).filter((j) => j.by === 'her' && j.where?.kind === 'group' && j.where.to?.room === room && past(j)
      && [j.title, ...(j.sent ?? []).map(s => s.alias)].some(title => title && words.every(w => songKey(title).includes(w))))
    const jobs = [...found.filter((j) => j.status === 'done'), ...found.filter((j) => j.status !== 'done')].slice(0, 5)
    const posted = postedSongs(jobs, room, p, t, () => history?.(room)?.outbox?.() ?? [], Infinity)
    const sent = (j) => ({ true: '發過', null: '有發過的紀錄，沒有群號可核對是不是這裡' }[sentHere(j, posted)] ?? `還沒發${j.sent?.length ? '到這個群' : ''}`)
    const state = (j) => ({ done: `唱好了，${sent(j)}`, failed: `沒唱成（${j.error}）`, stopped: '停掉了' }[j.status] ?? '量好音域，沒有唱')
    return jobs.map((j) => `「${j.title}」${when(j.finishedAt ?? j.createdAt ?? 0)} ${state(j)}（job ${j.id}）`).join('\n')
  }
  
  function status() {
    const mine = listJobs(p).filter((j) => j.by === 'her').slice(0, 5)
    if (!mine.length) return { ok: true, note: '你還沒唱過。' }
    const run = runningAll(listJobs(p), isAlive, now()) 
    const held = waitingOf(p).length ? heldJob(listJobs(p), now()) : null 
    const line = waitingOf(p).map((x) => x.id)
    const hhmm = (t) => new Date(t).toTimeString().slice(0, 5)
    const sentNote = (j) => (j.sent?.length ? `（${j.sent.map((s) => `${hhmm(s.at)} 發到${s.to}`).join('、')}）` : '，還沒發')
    const st = (j) => ({ checked: '量好音域，還沒開始唱（要唱叫 render）', done: `唱好了${sentNote(j)}`, failed: `沒唱成（${j.error}）`, stopped: j.error, queued: '準備中', waiting: `排隊等${j.until === 'key' ? '量音域' : '唱'}（第 ${line.indexOf(j.id) + 1} 個）` }[j.status] ?? (j.status === 'running' && !isAlive(j.pid) ? '中斷了' : `正在「${j.step ?? ''}」`))
    return { ok: true, note: [run.length ? run.map((b) => `現在在${b.until === 'key' ? '量音域' : '唱'}：「${b.title}」`).join('；') : '現在沒在唱。', ...(held ? [`排著的在等：${heldText(held)}。`] : []),...mine.map((j) => `${j.id}「${j.title}」：${st(j)}`)].join('\n') }
  }
  return {
    name: 'sing',
    description: '用你的聲音翻唱一首歌（本機顯示卡做；一次只做一首，一首唱完發出去才輪下一首〔星夢定的；前一首量好或唱好 10 分鐘內沒唱、沒發，就不再等它〕；別首在跑或在等時叫 check 會排隊〔最多排 5 首〕，輪到了自己開始）。action=check 給 bvid（B 站 BV 號或網址）、url（YouTube 網址）或 path（別人傳給你的音檔路徑），要有人聲的原唱（伴奏量不出音高），先拆人聲、量原唱的音域，量好就照算好的調自己接著唱，同時告訴你轉幾調、有多少音高過或低過你唱過的、現在到哪一步（量出來不像在唱歌、或顯示卡不夠時不會自己唱）；' +
      'action=render 給 job 開始唱（可給 key 換調；量完沒有自己開始的那首才用得到），唱好告訴你檔案；action=send 給 job，把歌發到你現在在的地方（群組那段發到正在聊的那個群，私訊那段發給星夢），要附一句話就給 text；action=status 看現在唱到哪；' +
      'action=stop 給 job，停掉正在量音域、正在唱或排著隊的那首（做到一半的不留，要再唱得重新 check；星夢也可以在工作台停，停了會告訴你）。想換調或不唱，就 stop 停掉再重新 check；發不發、停不停都是你決定。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['check', 'render', 'send', 'status', 'stop'], description: '要做什麼。' },
        bvid: { type: 'string', description: 'check：B 站的 BV 號或網址（b23.tv 短連結也可以）。' },
        url: { type: 'string', description: 'check：YouTube 影片網址（youtube.com/watch?v=…、youtu.be/…、shorts 都可以）。' },
        path: { type: 'string', description: 'check：別人傳給你的音檔路徑，照給你的抄。' },
        job: { type: 'string', description: 'render／send／stop：量音域時給你的工作編號。' },
        key: { type: 'integer', minimum: -12, maximum: 12, description: 'render：轉幾個半音；不給就照量音域時算的。' },
        text: { type: 'string', description: 'send：跟歌一起發的那句話；不給就只發歌。' },
        name: { type: 'string', description: '歌名。send：發出去的檔名是「歌名(晚晚).mp3」，不給就用影片標題；check 給 path 時當標題；status：在群裡另外列出這個群以前叫過、歌名對得上的。' },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' }, note: { type: 'string' } }, required: ['ok', 'note'] },
      render: (_args, out) => [{ type: 'text', text: out.ok ? out.note : `[沒做到：${out.note}]` }],
    },
    async execute(args = {}, exec) {
      try {
        if (helper?.isHelper(exec?.agent?.session?.header?.id)) return fail('小弟不能替汀晚唱歌。')
        if (args.action === 'check') return await check(args, exec)
        if (args.action === 'render') return await render(args, exec)
        if (args.action === 'send') return await sendOut(args, exec)
        if (args.action === 'status' && exec?.groupRoom != null) {
          if (!exec.groupRoom || where(exec)?.to?.room !== exec.groupRoom) return fail('無法核對目前的群組。')
          
          const state = singLine({ room: exec.groupRoom, p, isAlive, now, history, status:true }) || '本群目前沒有進行中或近期唱好待發的工作。'
          const name = String(args.name ?? '').trim(), before = name && sungBefore(name, exec.groupRoom)
          if (!name) return { ok: true, note: state }
          return { ok: true, note: `${state}\n${before ? `本群以前叫過、歌名對得上「${name}」的（唱好的在前）：\n${before}` : `本群的翻唱紀錄裡沒有找到歌名對得上「${name}」的。`}` }
        }
        if (args.action === 'status') return status()
        if (args.action === 'stop') return await stopIt(args)
        return fail('action 只能是 check、render、send、status、stop。')
      } catch (err) { return fail(String(err?.message ?? err).slice(0, 160)) }
    },
  }
}
