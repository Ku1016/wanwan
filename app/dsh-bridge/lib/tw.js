


import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { XIAXI_ROOT } from './social.js'

let conv = null, back = null 
export const twReady = import(pathToFileURL(path.join(XIAXI_ROOT, 'node_modules', 'opencc-js', 'dist', 'esm', 'full.js')).href)
  .then((m) => { conv = m.Converter({ from: 'cn', to: 'tw' }); back = m.Converter({ from: 'tw', to: 'cn' }) })
  .catch((err) => console.warn('[xiaxi-bridge] 繁體轉換載不到，照原樣送', String(err?.message ?? err).slice(0, 120)))


const KEEP = new Set(['台', '了', '凶'])





const FIX = [[/復制/g, '複製'], [/別隻/g, '別只'], [/是隻有/g, '是只有'], [/迴星夢/g, '回星夢']]



export const cnChar = (ch) => (back ? back(ch) : null)


export function toTw(text, c = conv) {
  const s = String(text ?? '')
  if (!c) return s
  return s.replace(/[^\s，。！？、：；,.!?:;「」『』《》（）()［］【】…~～—\-"'“”‘’]+/g, (run) => {
    const chars = [...run]
    if (!chars.some((ch) => !KEEP.has(ch) && c(ch) !== ch)) return run
    const out = [...c(run)]
    return FIX.reduce((t, [bad, good]) => t.replace(bad, good), out.length === chars.length ? out.map((ch, i) => (KEEP.has(chars[i]) ? chars[i] : ch)).join('') : out.join(''))
  })
}
