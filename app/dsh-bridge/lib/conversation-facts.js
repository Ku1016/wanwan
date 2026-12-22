
import path from 'node:path'
import { createHash } from 'node:crypto'
import { toTw } from './tw.js'
import { isRoom } from './paths.js'

const WINDOW = 15 * 60_000
export const SHARED_DOC = '私訊文件'
const HOUR = 3600_000
const SHARE = /^(?:那|到時候|然後)?(?:你|妳)?(?:再|就|記得)?(?:跟我|和我|給我)?(?:分享|說說)(?:一下|給我|看完的感想|感想|心得|吧|喔|哦|啊|好嗎)*[。！？!?]*$/u
const FOLLOW = /分享|感想|心得|讀後感|[讀看]完|[讀看]了[沒嗎]|[讀看]到哪/
const CANCEL = /算了|取消|撤回|撤銷|收回授權|(?:改到|換到|換個|改去|換去).{0,35}(?:群|分享)|(?:別|禁止|停止|暫停|終止|結束|不).{0,30}(?:去|到|在|發|傳|講|說|分享|提|讀|看|公開|同意|授權)/
const OTHER = /昨[天日晚]|前天|上[週次月回]|以前|那天|前幾天|\d+[月日號/-]|別人|其他人|群[裡裏友]|照片|圖片|圖檔|影片|電影|貼圖|語音/
const ASK_SHARE = /^(?:汀晚|晚晚)?[，,。！!]*(?:你|妳)?(?:再|來|能不能|可以)?(?:(?:跟我|和我)?分享(?:一下|感想|心得|讀後感)?|(?:[讀看]完(?:後)?的?)?(?:感想|心得|讀後感)|[讀看]完(?:了)?|[讀看]了沒|[讀看]到哪)(?:呢|了|嗎|沒|啊|呀|吧|如何|怎麼樣|就好|[，,。！!？?…])*$/u

export function fileKey(file) {
  const key = path.resolve(file)
  return createHash('sha256').update(process.platform === 'win32' ? key.toLowerCase() : key).digest('hex')
}


export function attachedFiles(text) {
  const note = /\n\n（他傳了 \d+ 個文件，用 read_doc 讀：\r?\n([\s\S]+?)）\s*$/u.exec(String(text))
  return note ? note[1].split(/\r?\n/).filter(p => path.isAbsolute(p)).map(fileKey) : []
}


export function asksForPrivateFile(text) {
  const s = toTw(text).replace(/\s+/g, '')
  if (OTHER.test(s) || CANCEL.test(s)) return false
  const m = /^(.*?)私(?:訊|聊|信)(.*)$/u.exec(s)
  if (!m || !/^(?:汀晚|晚晚)?[，,。！!]*(?:你|妳)?(?:還記得|記不記得|回想一下|想想|看一下)?[我剛才方稍早今天在用已經就有都從把是否不的]*$/u.test(m[1])) return false
  
  return /^(?:裡|裏|那邊|中)?[我剛才已經都就再的]*(?:檔|文件|(?:傳|發)了?(?:給[你妳]|的|文件|檔)|給[你妳]看)/u.test(m[2])
}


const bodyOf = text => toTw(String(text ?? '').trim().replace(/^（回覆 [^\r\n]*）\r?\n/u, '')).replace(/[^\S\r\n]/g, '')
const cancelled = text => CANCEL.test(bodyOf(text).replace(/\s/g, ''))


function ownWords(text) {
  const s = bodyOf(text)
  return /轉發|轉傳|^>|^（回覆|如果|假如|要是|假設|「|」|[“”"]/mu.test(s) ? '' : s.replace(/\s+/g, '')
}


const roomName = place => toTw(String(place ?? '')).replace(/\s+/g, '').replace(/^(?:QQ官方|QQ|DC)・/, '')


function contentRoom(rows, words, now) {
  if (/[?？嗎]|可不可以|能不能|[否不別]|昨天|上次/.test(words)) return ''
  const parts = words.replace(/^(?:汀晚|晚晚)?[，,]?(?:我(?:明確)?(?:同意|允許|授權))?(?:請)?(?:你|妳)?(?:可以)?/, '')
    .replace(/[。！!]*$/, '').split(/(?:這|那)?(?:一?份|個)?(?:私訊的?)?(?:檔案|文件)的?(?:內容|全文)/)
  if (parts.length !== 2) return ''
  const [before, after] = parts
  const target = !after ? /^(?:在|去|到)(.+?)(?:裡|內)?分享$/u.exec(before)?.[1]
    : /^(?:把|將)$/.test(before) ? /^分享(?:到|給|至)(.+)$/u.exec(after)?.[1]
    : before === '分享' && /^(?:到|給|至)(.+)$/u.exec(after)?.[1]
  if (!target || /^(?:那個|這個|某個|那|這)?群(?:裡|內|組)?$/.test(target)) return ''
  return exactRoom(rows, target, now)
}


function exactRoom(rows, target, now) {
  const names = new Map(), matches = []
  for (const r of rows) {
    if (!isRoom(r.room) || !(Date.parse(r.at) <= now)) continue
    names.set(r.room, r.place)
  }
  for (const [room, place] of names) {
    const name = roomName(place)
    const id = room.split(':')[1]
    if ((name && (target === name || target === name + '群')) || target === '群號' + id || target === id + '群') matches.push(room)
  }
  return matches.length === 1 ? matches[0] : ''
}


function roomFor(rows, words, now, generic) {
  const matches = new Set()
  for (const r of rows) {
    if (!r.room || Date.parse(r.at) > now) continue
    const name = roomName(r.place)
    const num = String(r.room).split(':').at(-1)
    if (name && (words.includes(name + '群') || words.includes('群' + name) || words === name)
        || num && (words === num || words.includes('群號' + num) || words.includes(num + '群'))) matches.add(r.room)
  }
  if (matches.size) return matches.size === 1 ? [...matches][0] : ''
  if (!generic) return ''
  const calls = rows.filter(r => r.room && r.speaker === '星夢' && r.called && now >= Date.parse(r.at) && now - Date.parse(r.at) < WINDOW)
  return calls.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]?.room || ''
}


const clock = time => new Date(time).toTimeString().slice(0, 8)


function activityLine(rows, words, now, named) {
  const generic = /^(?:晚晚)?(?:我)?(?:等下|等一下|待會|現在|剛才|剛剛)?(?:去|到|在|回)?(?:那個|這個)?群(?:裡|裏|聊|組|內|有人|有誰|呢|有沒|現在|[?？]|$)/u.test(words)
  const room = named || roomFor(rows, words, now, generic)
  if (!room) return '你這裡的紀錄無法確認是哪個群。'
  const here = rows.filter(r => r.room === room && Date.parse(r.at) <= now)
  const msgs = here.filter(r => now - Date.parse(r.at) < WINDOW && !r.mine && r.speaker && !/^(?:星夢$|（)/.test(r.speaker))
  const who = generic && !named ? '星夢最近叫你的群' : '星夢問的群'
  return who + '近 15 分鐘' + (msgs.length
    ? '其他發言者的訊息有 ' + msgs.length + ' 則，最後一則 ' + clock(Math.max(...msgs.map(r => Date.parse(r.at)))) + '。'
    : '你這裡沒有其他發言者的訊息紀錄。')
}


export function searchCoverage(hits, scope, now) {
  if (!scope?.batch) return ''
  const rows = hits.filter(h => h.channel === 'dm' && Number.isFinite(h.at) && h.at <= now)
  const days = rows.map(h => Math.floor((now - h.at) / 86400000))
  const age = d => d ? d + ' 天前' : '近一天'
  const range = days.length ? age(Math.max(...days)) + (Math.min(...days) !== Math.max(...days) ? '到' + age(Math.min(...days)) : '') : '沒有帶日期的私訊片段'
  const found = rows.some(h => Math.abs(h.at - scope.batch.at) < WINDOW && h.files?.some(id => scope.batch.docs.has(id)))
  return '你這次搜尋列出的私訊片段範圍為' + range + '，' + (found ? '已對到' : '未對到') + '這次收件，不是完整清單。'
}


export function createConversationFacts({ rows = () => [], now = Date.now, enabled = () => true, readDoc } = {}) {
  let batch, grant, singleFile
  
  function receive(paths, count = paths.length) {
    grant = null
    batch = paths.length ? { at: now(), single: count === 1 && paths.length === 1, docs: new Map(paths.map(p => [fileKey(p), { pages: [] }])) } : null
    singleFile = batch?.single ? paths[0] : null
  }
  
  function delivered({ id, from, end, total }) {
    const doc = batch?.docs.get(id)
    if (!doc || !(0 <= from && from < end && end <= total)) return
    if (doc.total !== total) doc.pages = []
    doc.total = total
    doc.pages.push([from, end])
    doc.pages.sort((a, b) => a[0] - b[0])
    doc.end = 0
    for (const [a, b] of doc.pages) if (a <= doc.end) doc.end = Math.max(doc.end, b)
  }
  
  const fresh = () => batch && now() - batch.at < HOUR
  
  function active() {
    if (grant && (grant.batch !== batch || now() - grant.at >= WINDOW || !enabled(grant.at))) grant = null
    return Boolean(grant)
  }
  
  function arrive(text) {
    const s = ownWords(text)
    if (!batch?.single || !enabled() || cancelled(text)) { grant = null; return }
    const sharing = active() && grant.content
    if (!fresh() && !sharing) { grant = null; return }
    if (s.includes('分享') && /內容|全文/.test(s)) {
      
      if (sharing && SHARE.test(s.replace(/(?:內容|全文)/, ''))) return
      const at = now(), room = fresh() && contentRoom(rows(), s, at)
      grant = room ? { batch, at, readyAt: at, room, content: true } : null
      return
    }
    const m = /^(?:等下|等一下|待會|現在)?(?:我|你|妳)?(?:等下|等一下|待會)?(?:去|到)([^，,。！？]{0,35}?)群(?:裡|裏|組|聊|內)?(?:叫你|找你|喊你|@你)?[，,。]?(.*)$/u.exec(s)
    if (m) {
      
      if (sharing) {
        if (m[1] && exactRoom(rows(), m[1] + '群', now()) !== grant.room) grant = null
        return
      }
      const room = m[1] ? roomFor(rows(), m[1], now(), false) : ''
      grant = (m[1] && !room) || (m[2] && !SHARE.test(m[2])) ? null
        : { batch, at: now(), room, readyAt: SHARE.test(m[2]) ? now() : null }
    } else if (active() && SHARE.test(s)) grant.readyAt ??= now()
    else if (grant?.readyAt == null) grant = null
  }
  
  function direct(text) {
    const s = ownWords(text)
    const follow = active() && SHARE.test(s)
    const sharing = s.includes('分享') && /內容|全文/.test(s) && /檔案|文件/.test(s)
    const activity = sharing ? (active() && grant.content
      ? '星夢同意你在指定群讀取這份私訊文件，期限到 ' + clock(grant.at + WINDOW) + '。'
      : '你這裡沒有生效的內容授權，需確認一份文件、唯一的群和明確的分享同意。')
      : s.includes('群') || follow ? activityLine(rows(), follow ? '群裡' : s, now(), follow && grant.room) : ''
    return { activity, batch: fresh() && (follow || asksForPrivateFile(s) || FOLLOW.test(s) || /檔案|文件/.test(s)) ? batch : null }
  }
  
  function called(room, text) {
    if (!active()) return
    if (!room || grant.room && room !== grant.room || cancelled(text)) grant = null
    else grant.room = room
  }
  
  function shared(room, at) {
    return active() && grant.content && grant.room === room && Number.isFinite(at) && at >= grant.at && at <= now() ? grant : null
  }
  
  function ownFile(file) {
    return Boolean(typeof file === 'string' && path.isAbsolute(file) && !file.split(/[\\/]/).includes('..') && fresh() && batch.docs.has(fileKey(file)))
  }
  
  function deliveryGuard(file) {
    if (typeof file !== 'string' || !batch?.docs.has(fileKey(file))) return null
    const received = batch
    return room => received === batch && active() && grant.content === true && grant.room === room
  }
  
  async function readShared(scope, from) {
    if (!scope || shared(scope.room, scope.at) !== scope) return null
    const file = singleFile
    let page
    try { page = await readDoc({ path: file, from }) } catch { /* 公開版省略內部註記 */ }
    if (shared(scope.room, scope.at) !== scope) return null
    if (!page?.ok) return { note: '私訊文件無法開啟或沒有可讀文字。', ok: false }
    if (!page.text) return { note: '已到文件末尾，沒有新內容。', ok: true }
    const { end, total } = page
    return { ok: true, note: page.note, text: page.text, read: { id: fileKey(file), from: page.from, end, total } }
  }
  
  function group(room, text, at = now()) {
    if (!room || !enabled() || !fresh() || at < batch.at) return null
    const s = ownWords(text)
    if (cancelled(text)) { grant = null; return null }
    if (OTHER.test(s)) return null
    if (asksForPrivateFile(s)) return { room, batch }
    if (!active() || grant.readyAt == null || at < grant.readyAt || grant.room !== room || !ASK_SHARE.test(s)) return null
    return { room, batch, grant }
  }
  
  function status(scope) {
    if (!scope?.batch || scope.batch !== batch || !fresh() || scope.room && !enabled() || scope.grant && (!active() || grant !== scope.grant)) return ''
    const docs = [...batch.docs.values()]
    const progress = docs.map(doc => !doc.end ? (doc.total ? '未從頭連續讀取' : '未讀（沒有已交付頁面）')
      : doc.end === doc.total ? '已讀完共 ' + doc.total + ' 字' : '已讀到第 ' + doc.end + ' 字，共 ' + doc.total + ' 字')
    return '你在 ' + clock(batch.at) + ' 收到星夢私訊傳來的 ' + docs.length + ' 份文件，' + progress.join('、') + '。'
  }
  return { receive, delivered, arrive, direct, called, group, status, shared, readShared, deliveryGuard, ownFile }
}
