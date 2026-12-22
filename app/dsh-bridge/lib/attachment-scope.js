
import fs from 'node:fs'
import { AsyncLocalStorage } from 'node:async_hooks'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'
import { viewParts, viewPaths } from './vision.js'


function real(file) {
  try { return fs.realpathSync.native(String(file ?? '')) } catch { return '' }
}


function inside(file, dir) {
  const root = dir && real(dir)
  return Boolean(root && file && file.startsWith(root + path.sep))
}


export function hideAttachments(text, pics = path.join(BRIDGE_DIR, 'pics')) {
  text = String(text ?? '')
  if (!text.toLowerCase().includes(path.basename(pics).toLowerCase())) return text
  const root = pics.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('/', '[/\\\\]')
  return String(text ?? '').replace(new RegExp(root + String.raw`[/\\][^\s）)」』，。；、]+`, 'gi'), '（私訊附件）')
}


function hideReceipt(text) {
  return hideAttachments(text)
    .replace(/\[[^\r\n]*?：太大，沒收\]/gu, '（私訊附件過大，沒收）')
    .replace(/\[(?:檔案|档案|文件)[:：](?:[^\r\n]*\]|[^\r\n]*$)/gmu, '（私訊附件）')
    .replace(/（他傳的檔有 (\d+) 個沒交到你手上：[^\r\n]*/gu, '（他傳的檔有 $1 個沒交到你手上）')
}


const GAP = String.raw`[^\S\r\n]*`
const NO = String.raw`[0-9０-９]+`
const QQ = String.raw`(?:[QqＱｑ]{2}${GAP})?`
const COLLECTION = String.raw`(?:程式${GAP})?收藏`
export const STICKER_KIND = String.raw`${QQ}(?:${COLLECTION}${GAP})?表情包`
const INDEX = String.raw`(?:[#＃]${GAP})?${NO}`
const PREFIX = String.raw`${INDEX}${GAP}[號号]${GAP}`
const STICKER_NUMBERED = String.raw`(?:${STICKER_KIND}${GAP}${INDEX}(?:${GAP}[號号])?|${QQ}${COLLECTION}${GAP}${PREFIX}表情包|[QqＱｑ]{2}${GAP}${PREFIX}表情包)`
const NUMBERED = String.raw`(?:${STICKER_NUMBERED}|${PREFIX}${STICKER_KIND})`
export const NUMBERED_MARK = String.raw`[[［]${GAP}${NUMBERED}${GAP}(?:[：:][^\]］\r\n]*)?[\]］]`
const stickerNumbers = new RegExp(NUMBERED_MARK, 'gu')


export const hideStickerNumbers = text => String(text ?? '').replace(stickerNumbers, '[表情包]')


export const hideStickerNotes = text => hideStickerNumbers(text).replace(/[[［]表情包[：:][^\]］\r\n]*(?:[\]］]|$)/gmu, '[表情包]')


export function withoutStickerNotes(rows) {
  return rows.map(r => ({ ...r, her: (r.her ?? []).map(h => /^\[表情包：.*\]$/u.test(h) ? '[表情包]' : h) }))
}


const publicTalk = new AsyncLocalStorage()
export const withTalkScope = (restricted, run) => publicTalk.run(restricted, run)

export const frameRows = rows => publicTalk.getStore() ? withoutStickerNotes(rows) : rows


export function sharedTalk(rows) {
  return withoutStickerNotes(rows).map(r => ({ ...r, me: hideReceipt(r.me), her: r.her.map(hideReceipt) }))
}


const fileKey = file => path.resolve(file).replace(/^[a-z]:/, d => d.toUpperCase())


function allowed({ files, pics, bili, home }, qq = false) {
  let known
  return input => {
    const file = real(input)
    if (!file) return false
    if (inside(file, bili)) return true
    if (!inside(file, pics)) return qq && inside(file, home)
    known ??= new Set(files().map(fileKey))
    return known.has(fileKey(file))
  }
}


export function roomViews(policy, view = viewParts) {
  return (text, opts) => {
    
    const quoteBatch = opts?.group && opts.quoteBatch?.filter(x=>inside(real(x.file),policy.pics))
    return view(text, { ...opts, ...(quoteBatch && {quoteBatch}), allow: allowed(policy) })
  }
}


function roomPictures(text, policy) {
  const paths = viewPaths(String(text ?? '').replaceAll('\\', '/'), policy.pics)
  return paths.filter(allowed(policy))
}

const missing = '這個檔案沒有本群的收件紀錄，或檔案已經不在了。舊紀錄沒記來源的檔也要在本群重傳。'


export function roomTools(tools, policy) {
  return tools.map(tool => {
    const { name } = tool
    if (!['read_doc', 'see_image', 'sing', 'qq'].includes(name) && !name.startsWith('audio_')) return tool
    return { ...tool, ...(name === 'see_image' && { roomPictures: text => roomPictures(text, policy) }),
      get description() { return tool.description }, async execute(args = {}, exec) {
      const p = name === 'qq' ? args.params ?? {} : args
      if (name === 'qq' && args.action === 'add_custom_face' && /^https:\/\//.test(String(p.file).trim())) return tool.execute(args, exec)
      const paths = name === 'qq' ? [p.file, ...[p.images].flat()] :
        name === 'see_image' ? String(p.path ?? '').split(/\s+/) : [p.file, p.path]
      if (!paths.filter(Boolean).every(allowed(policy, name === 'qq'))) return { ok: false, note: missing, text: missing }
      return tool.execute(args, exec)
    } }
  })
}


export function groupTaskError(task, files) {
  const plain = String(task ?? '').replace(/https?:\/\/[^\s「」〈〉，。]+|(?:^|\s)(?:[\w-]+\.)+[a-z]{2,}\/[^\s「」〈〉，。]+/gi, ' ')
  const local = /file:|[a-z]:[\\/]|\\\\|(?:^|[\s，。；：、:「『（【("'=])(?:\.{1,2})?(?!\/r\/[\w-]+(?:\s|$))[\\/]\S|[\\/]pics[\\/]/i
  const joined = /(?<![\w./-])(?:pics|~)[\\/]\S|\/(?:tmp|home|etc|var|mnt|Users)\//i
  if (files?.length || local.test(plain) || joined.test(plain))
    return '群組小弟這件沒做，不能收本機檔案。本群的附件有 read_doc、audio_text、see_image 可以用。'
  return ''
}


export function helperAccess(tool, groupHelper, bili) {
  const media = ['see_image', 'audio_text'].includes(tool.name)
  if (!media && !['memory', 'social_scroll', 'read_doc'].includes(tool.name)) return tool
  return { ...tool, async execute(args, exec) {
    const header = exec?.agent?.session?.header
    const restricted = !header?.id || header.agentPreset === 'xiaxi-helper-group' || groupHelper.isHelper(header.id)
    if (!restricted || (media && inside(real(args?.path), bili))) return tool.execute(args, exec)
    const note = '群組小弟或無法核對的對話不能翻舊工作、使用登入動態或開本機附件。'
    return { ok: false, note, message: note, text: '' }
  } }
}
