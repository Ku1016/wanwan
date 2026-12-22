




import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { HER_WORK_DIR } from './paths.js'

export const SHELL = {
  bash: 'C:\\Program Files\\Git\\bin\\bash.exe',
  timeoutMs: 120_000,
  chars: 10_000,
  readChars: 10_000,
  writeBytes: 1_000_000,
  
  secret: /(^|[\\/\s'"=])(\.env\b[^\\/\s'"]*|[^\\/\s'"]*\.(key|pem|pfx|p12)\b|id_(rsa|ed25519|ecdsa)\b[^\\/\s'"]*|\.credentials[^\\/\s'"]*|credentials\.json|application_default_credentials\.json|(?:credentials|access_tokens)\.db|gcloud[\\/]|bili\.json|[^\\/\s'"]*cookies?\b[^\\/\s'"]*|login data|social-chrome)/i,
  
  block: [
    ['存取 Google Cloud 登入環境', /\bgcloud\b/i],
    ['刪、改、搬工作資料夾以外的檔', /\b(rm|rmdir|del|erase|rd|mv|move|ren|rename|cp|copy|xcopy|robocopy|tee|touch|mkdir|ln|chmod|chown|truncate|dd|Remove-Item|Move-Item|Copy-Item|Rename-Item|Set-Content|Add-Content|Out-File|New-Item|Clear-Content)\b[^|;&\n]*([A-Za-z]:[\\/]|(^|\s|['"=])\/|~|\$HOME|%USERPROFILE%|\$env:|\.\.)/i],
    ['寫到工作資料夾以外（> 導向）', />{1,2}\s*['"]?([A-Za-z]:[\\/]|\/|~|\$HOME|\.\.)/i],
    ['離開工作資料夾（cd 到別處再動檔）', /(^|[;&|(]\s*|\s)(cd|pushd|chdir|Set-Location)\s+['"]?([A-Za-z]:|\/|~|\$HOME|%USERPROFILE%|\.\.)/i],
    ['用 find 刪檔或對每個檔跑指令', /\bfind\b[^|;&\n]*\s-(delete|exec|execdir|ok)\b/i],
    ['git 到別的資料夾', /\bgit\s+(-C|--git-dir|--work-tree)\b/i],
    ['格式化', /\b(format(\.com)?\s+[a-z]:|mkfs|diskpart)\b/i],
    ['關機、重開機', /\b(shutdown|reboot|poweroff|halt|Restart-Computer|Stop-Computer)\b/i],
    ['改系統設定（登錄檔、服務、防火牆、使用者、排程、環境變數）', /\b(reg(\.exe)?\s+(add|delete|import|copy|load|unload|restore)|regedit|Set-ItemProperty|New-ItemProperty|Remove-ItemProperty|sc(\.exe)?\s+(stop|delete|config|create)|Stop-Service|Set-Service|New-Service|Remove-Service|net\s+(stop|user|localgroup)|netsh|New-NetFirewallRule|Set-NetFirewall\w*|New-LocalUser|Remove-LocalUser|Add-LocalGroupMember|schtasks|Register-ScheduledTask|Unregister-ScheduledTask|bcdedit|setx|Set-ExecutionPolicy)\b/i],
    ['停掉程式（她自己、DSH、其他服務）', /\b(taskkill|Stop-Process|kill|killall|pkill|wmic\s+process)\b/i],
    ['編碼過的指令（看不到在做什麼）', /\s-(e|en|enc|encodedcommand)\s+[A-Za-z0-9+/=]{16,}/i],
  ],
  
  env: ['PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMFILES', 'ProgramFiles', 'ProgramData', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'LANG'],
}

const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}\n…（太長了，後面 ${s.length - n} 字沒給）` : s)


export function blockedCommand(cmd) {
  const c = String(cmd ?? '')
  if (SHELL.secret.test(c)) return '碰到金鑰、登入資料'
  for (const [why, re] of SHELL.block) if (re.test(c)) return why
  return ''
}


export function readable(file) {
  let real
  try { real = fs.realpathSync(String(file ?? '')) } catch { return '' }
  return SHELL.secret.test(real) ? '' : real
}


export function writable(file, root = HER_WORK_DIR) {
  fs.mkdirSync(root, { recursive: true })
  const base = fs.realpathSync(root)
  const full = path.resolve(base, String(file ?? ''))
  let probe = full
  while (!fs.existsSync(probe)) probe = path.dirname(probe) 
  const real = path.join(fs.realpathSync(probe), path.relative(probe, full))
  return (real === base || real.startsWith(base + path.sep)) && !SHELL.secret.test(real) ? real : ''
}


function envFor(root) {
  const env = {}
  for (const k of SHELL.env) if (process.env[k] != null) env[k] = process.env[k]
  return { ...env, HOME: root, LANG: 'C.UTF-8' }
}


export function shellTools({ root = HER_WORK_DIR, run = execFile, bash = SHELL.bash } = {}) {
  const text = (out) => [{ type: 'text', text: out.text }]
  return [
    {
      name: 'bash',
      description: `在你的電腦上跑指令（Git Bash，bash 的寫法），在你的工作資料夾（${root}）裡跑，最多 2 分鐘、結果最多 1 萬字。看檔、搜檔、算東西、跑程式都可以；寫、刪、搬只能在工作資料夾裡。刪別處的檔、格式化、關機、改系統設定、停掉程式、碰金鑰和登入資料的指令會被擋下來。`,
      parameters: { type: 'object', properties: { command: { type: 'string', minLength: 1, description: '要跑的指令' } }, required: ['command'] },
      output: { render: (_a, out) => text(out) },
      async execute(args = {}) {
        const cmd = String(args.command ?? '').trim()
        const why = blockedCommand(cmd)
        if (why) return { ok: false, text: `沒跑：這條指令會${why}（你只能寫、刪工作資料夾裡的東西）。` }
        fs.mkdirSync(root, { recursive: true })
        return new Promise((resolve) => {
          run(bash, ['-c', cmd], { cwd: root, env: envFor(root), timeout: SHELL.timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (err, stdout = '', stderr = '') => {
            const out = [String(stdout).trim(), String(stderr).trim() && `（錯誤輸出）\n${String(stderr).trim()}`].filter(Boolean).join('\n\n')
            const head = err ? (err.killed ? '跑太久（超過 2 分鐘）被停掉了。' : `結束代碼 ${err.code ?? '?'}。`) : ''
            resolve({ ok: !err, text: cut([head, out || '（沒有輸出）'].filter(Boolean).join('\n'), SHELL.chars) })
          })
        })
      },
    },
    {
      name: 'read_file',
      description: '讀你電腦上的一個文字檔（哪裡都能讀，金鑰、登入資料不行）；一次最多 1 萬字，太長用 from 接著讀（第幾個字開始）。',
      parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, description: '檔案路徑' }, from: { type: 'number', description: '從第幾個字開始（可以不給）' } }, required: ['path'] },
      output: { render: (_a, out) => text(out) },
      async execute(args = {}) {
        const real = readable(args.path)
        if (!real) return { ok: false, text: '讀不了：檔案不在，或是金鑰、登入資料。' }
        try {
          if (fs.statSync(real).isDirectory()) return { ok: true, text: `${real} 是資料夾，裡面有：\n${fs.readdirSync(real).slice(0, 200).join('\n')}` }
          const buf = fs.readFileSync(real)
          if (buf.subarray(0, 8000).includes(0)) return { ok: false, text: '這不是文字檔（圖、音檔、程式檔用別的工具看）。' }
          const all = buf.toString('utf8'), from = Math.max(0, Number(args.from) || 0)
          const part = all.slice(from, from + SHELL.readChars)
          return { ok: true, text: `${real}（第 ${from} 到 ${from + part.length} 字，共 ${all.length} 字）\n${part}` }
        } catch (err) { return { ok: false, text: `讀不了：${String(err?.message ?? err).slice(0, 160)}` } }
      },
    },
    {
      name: 'write_file',
      description: `在你的工作資料夾（${root}）裡寫檔：給相對路徑，資料夾沒有會自己建；append 是接在後面寫。工作資料夾以外的寫不了。`,
      parameters: { type: 'object', properties: { path: { type: 'string', minLength: 1, description: '檔名（從工作資料夾算的相對路徑）' }, content: { type: 'string', description: '要寫的內容' }, append: { type: 'boolean', description: '接在後面寫（預設整個蓋掉）' } }, required: ['path', 'content'] },
      output: { render: (_a, out) => text(out) },
      async execute(args = {}) {
        const full = writable(args.path, root)
        if (!full) return { ok: false, text: '寫不了：只能寫在你的工作資料夾裡（也不能寫金鑰、登入資料那類檔）。' }
        const body = String(args.content ?? '')
        if (Buffer.byteLength(body) > SHELL.writeBytes) return { ok: false, text: '太大了（最多 1 MB）。' }
        try {
          fs.mkdirSync(path.dirname(full), { recursive: true })
          if (args.append) fs.appendFileSync(full, body); else fs.writeFileSync(full, body)
          return { ok: true, text: `寫好了：${full}（${Buffer.byteLength(body)} 位元組${args.append ? '，接在後面' : ''}）` }
        } catch (err) { return { ok: false, text: `寫不了：${String(err?.message ?? err).slice(0, 160)}` } }
      },
    },
  ]
}
