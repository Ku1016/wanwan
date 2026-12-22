




import { app, BrowserWindow, dialog, protocol, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { benchRoutes, memoryRoutes } from './routes.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))

const ROOT = (() => { try { return fs.readFileSync(path.join(HERE, 'root.txt'), 'utf8').trim() } catch { return path.resolve(HERE, '..') } })()
const PAGE = 'tingwan://bench/'
const BAR = 56 
let win = null, library = null


protocol.registerSchemesAsPrivileged([{ scheme: 'tingwan', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])


let dark = true
const overlay = () => ({ color: '#00000000', symbolColor: dark ? '#F4F3F0' : '#17171A', height: BAR })

const isDark = (c) => { const n = parseInt(String(c).slice(1, 7), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 128 }


function open() {
  win = new BrowserWindow({
    width: 1320, height: 880, minWidth: 960, minHeight: 620,
    title: '汀晚工作台', icon: path.join(HERE, 'icon.png'),
    
    
    backgroundColor: '#0C0C0D',
    titleBarStyle: 'hidden', titleBarOverlay: overlay(),
    webPreferences: { contextIsolation: true, sandbox: true },
  })
  const toBrowser = (url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url) }
  win.webContents.setWindowOpenHandler(({ url }) => { toBrowser(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('tingwan://')) { e.preventDefault(); toBrowser(url) } })
  
  win.webContents.on('did-change-theme-color', (_e, color) => { if (!/^#[0-9a-f]{6}/i.test(color ?? '')) return; dark = isDark(color); win?.setTitleBarOverlay(overlay()); win?.setBackgroundColor(color.slice(0, 7)) })
  win.on('closed', () => { win = null })
  win.loadURL(PAGE + '?app=1')
}


async function wire() {
  try {
    const W = await import(pathToFileURL(path.join(ROOT, 'workbench', 'server.js')).href)
    const M = await import(pathToFileURL(path.join(ROOT, 'scripts', 'memory-view.js')).href)
    const bench = benchRoutes({ W, mods: await W.loadModules(), ctx: W.makeCtx(), dir: path.join(ROOT, 'workbench') })
    const store = library = M.openLibrary()
    store.fresh().catch(() => {}) 
    const memory = memoryRoutes({ M, store })
    protocol.handle('tingwan', (req) => (new URL(req.url).host === 'memory' ? memory(req) : bench(req)))
    return true
  } catch (err) {
    dialog.showErrorBox('工作台載不起來', `找不到或載不起 ${path.join(ROOT, 'workbench', 'server.js')}：${String(err?.message ?? err).slice(0, 300)}`)
    return false
  }
}

app.setAppUserModelId('wanwan.tingwan.bench') 
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
  app.whenReady().then(async () => {
    if (!(await wire())) return app.quit()
    open()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => { library?.close() })
}
