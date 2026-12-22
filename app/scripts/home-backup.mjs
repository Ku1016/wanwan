




import { BACKUP, findVersion, list, restore, snapshot, verify } from '../dsh-bridge/lib/home-backup.js'

const [cmd = 'list', version = '', flag = ''] = process.argv.slice(2)
const when = (t) => (t ? new Date(t).toLocaleString('sv-SE') : '？')

if (cmd === 'list') {
  const rows = await list()
  console.log(`她的家：${BACKUP.home}\n快照放在：${BACKUP.root}（留最近 ${BACKUP.keep} 版）`)
  console.log(rows.length ? rows.map((r) => `${r.version}  ${when(r.createdAt)}  ${r.files ?? '?'} 個檔  ${((r.bytes ?? 0) / 1048576).toFixed(1)} MB  ${r.reason}`).join('\n') : '還沒有存過。')
} else if (cmd === 'snapshot') {
  const r = await snapshot({ reason: '手動' })
  console.log(!r.ok ? `沒存成：${r.error}` : r.skipped ? `跟最新那版（${r.version}）一模一樣，沒再存。` : `存好了：${r.version}（${r.files} 個檔，${(r.bytes / 1048576).toFixed(1)} MB）${r.pruned.length ? `；刪掉最舊的 ${r.pruned.length} 版` : ''}`)
} else if (cmd === 'verify') {
  const row = await findVersion(version)
  if (!row) { console.log(`找不到版本「${version}」，先用 list 看有哪些。`); process.exit(1) }
  const r = await verify(row)
  console.log(r.ok ? `${version} 驗過了：檔都在、哈希都對。` : `${version} 有問題：\n${r.problems.join('\n')}`)
  process.exit(r.ok ? 0 : 1)
} else if (cmd === 'restore') {
  if (flag !== '--confirm') { console.log(`還原會把她的家整個換成 ${version || '<版本>'}（會先替現在拍一版）。她要先停。確定的話加 --confirm 再跑一次。`); process.exit(1) }
  const r = await restore({ version })
  console.log(r.ok ? `還原好了：她的家現在是 ${r.version}；還原前的樣子存成 ${r.rollback}（要換回來就還原那一版）。` : `沒還原成：${r.error}`)
  process.exit(r.ok ? 0 : 1)
} else {
  console.log('用法：list | snapshot | verify <版本> | restore <版本> --confirm')
  process.exit(1)
}
