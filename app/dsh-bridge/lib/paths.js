



import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'






export const noPicPaths = (t) => String(t ?? '').replace(/\s*（(?:他?傳了|他回覆的那則的圖|你們這一串在講的圖)[^）「」]*?[\\/]pics[\\/][^）「」]*）/g, '').replace(/\s*(?:[A-Za-z]:)?[\\/][^\s（）()「」]*?[\\/]pics[\\/][^\s）)」]*/g, '')


export function bracketEnds(text) {
  const ends = new Map(), stack = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '[') stack.push(i)
    else if (text[i] === ']' && stack.length) ends.set(stack.pop(), i + 1)
  }
  return ends
}

export const QUOTE_LIMIT = 300

export const UNCONFIRMED_QQ = '你的帳號（沒查到是你發的）'

export const HAND_TYPED_QQ = '星夢用你的帳號發的'

export function quoteText(text) {
  return String(text ?? '').trim().replace(/[^\S\uFEFF]+/gu, gap => /[\r\n\v\u2028\u2029]/u.test(gap) ? '\v' : ' ')
}

export function quoteBody(text) {
  const t = quoteText(text)
  return t.length > QUOTE_LIMIT ? `${t.slice(0, QUOTE_LIMIT)}…` : t
}


export const APP_DIR = path.resolve(path.dirname(fs.realpathSync(fileURLToPath(import.meta.url))), '..', '..')


export function dirsFor(appDir, { env = process.env, userHome = os.homedir() } = {}) {
  const beside = (name, legacy) => (fs.existsSync(path.join(path.dirname(appDir), name)) ? path.join(path.dirname(appDir), name) : legacy)
  return { home: env.XIAXI_HOME || beside('home', path.join(userHome, 'xiaxi-home')), bridge: beside('runtime', path.join(userHome, '.xiaxi-bridge')) }
}

const dirs = dirsFor(APP_DIR)
export const HOME_DIR = dirs.home
export const BRIDGE_DIR = dirs.bridge

export const HER_WORK_DIR = path.join(dirs.bridge, 'her-work')

export const cleanName = (name) => String(name ?? '').replace(/\p{Cc}+/gu, '')


export const looksOwner = (name) => /^星[夢梦夣]$/.test(String(name ?? '').replace(/[\s\p{Cc}\p{Cf}\u034f\ufe00-\ufe0f]/gu, ''))

export const isQQGroup = room => /^qq(?:bot)?:/.test(String(room ?? ''))


export const isRoom = (room) => /^(?:qq|dc):\d+$|^qqbot:[0-9A-Za-z_-]{6,64}$/.test(String(room ?? ''))


export const LEGACY_HOME_DIR = path.join(os.homedir(), 'xiaxi-home')
