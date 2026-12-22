
const tools = { voice:'voice_say', song:'sing' }
const labels = { voice:'語音', song:'翻唱' }
const finalActions = new Set(['reply','wait','discord_say','sticker'])


export function performanceKind(name, args) {
  if (name === 'voice_say') return 'voice'
  if (name === 'sing' && ['check','render','send'].includes(args?.action)) return 'song'
  return ''
}


async function state(c, kind) {
  const tool = c.tools.get(tools[kind])
  if (!tool || tool.handy?.() === false) return '本輪未開放'
  let timer
  try {
    return await Promise.race([c.mediaStatus?.(kind), new Promise(resolve => { timer = setTimeout(resolve, 700) })]) || '狀態未確認'
  } catch { return '狀態未確認' }
  finally { clearTimeout(timer) }
}


export function groupPerformance(c) {
  const records = [], latest = new Map()
  
  async function receive(batch) {
    if (!c.group || !c.lessonPlace || !c.groupSongs?.performance) return ''
    const fresh = new Map()
    for (const line of batch) {
      if (!line.id) continue
      for (const kind of c.groupSongs.performance(c.lessonPlace, line.id)) {
        if (!fresh.has(kind)) fresh.set(kind, [])
        fresh.get(kind).push(line.id)
      }
    }
    return (await Promise.all([...fresh].map(async ([kind,ids]) => {
      const prev = latest.get(kind)
      const row = {kind, ids, choice:'未明選'}
      if (prev?.choice === '未明選') prev.ids.push(...ids)
      else { latest.set(kind,row); records.push(row) }
      const method = kind === 'voice' ? 'voice_say 會把你填的話交給本群語音佇列，合成失敗可能改發文字'
        : 'sing 依來源翻唱，check 量音域、render 製作、send 發歌。念字不會唱出旋律'
      return '（' + ids.map(id=>'['+id+']').join('、') + ' 要求' + labels[kind] + '。' + method + '。' + tools[kind] + ' ' + await state(c,kind) + '。執行和拒絕由你明選，只有工具呼叫會動作。）'
    }))).join('\n')
  }
  
  function fields(tool) {
    const f = tool.function
    if (!finalActions.has(f.name)) return tool
    const pending = records.filter(r => r.choice === '未明選')
    if (!pending.length) return tool
    const p = f.parameters, properties = {...p.properties}, required = [...(p.required ?? [])]
    for (const {kind} of pending) {
      const key = kind + '_decision'
      properties[key] = { type:'string', enum:['執行','拒絕'], description:'本群的' + labels[kind] + '要求。執行須實際呼叫 ' + tools[kind] +
        (kind === 'song' ? ' 的 check、render 或 send' : '') + '，單填欄位不會發送。拒絕仍可回文字或沉默。' }
      if (f.name !== 'sticker') required.push(key)
    }
    return {...tool,function:{...f,parameters:{...p,properties,required}}}
  }
  
  function validate(calls, available) {
    if (!records.length) return ''
    const actions = calls.map(({ function:f }) => {
      let args
      try { args = JSON.parse(f?.arguments || '{}') } catch { /* 公開版省略內部註記 */ }
      return {name:f?.name, args, kind:performanceKind(f?.name,args)}
    })
    const ends = actions.filter(a => finalActions.has(a.name) && (a.name !== 'sticker' || a.args?.action === 'send'))
    const declined = []
    for (const row of latest.values()) {
      const action = actions.some(a => a.kind === row.kind)
      const picks = actions.filter(a => a.kind === row.kind || ends.includes(a))
        .map(a => a.args?.[row.kind + '_decision']).filter(x => x != null)
      if (action && !available.some(t => t.function.name === tools[row.kind])) return '發聲工具本步未開放'
      if (action && (row.choice === '拒絕' || picks.some(x => x !== '執行'))) return '發聲選擇衝突'
      if (row.choice !== '未明選' || action || !ends.length) continue
      if (!picks.length || picks.some(x => x !== '拒絕')) return '發聲未明選或缺少執行動作'
      declined.push(row)
    }
    for (const row of declined) row.choice = '拒絕'
    return ''
  }
  
  function ran(u) {
    if (!u) return
    const row = latest.get(performanceKind(u.name,u.args))
    if (!row) return
    row.choice = '執行'
    row.action = row.kind === 'song' ? 'sing.' + u.args.action : 'voice_say'
    row.result = u.isError || u.failed ? '工具失敗' : '工具受理'
  }
  
  function facts() {
    return records.map(r => {
      const decision = r.action ? '選執行，' + r.action + ' ' + r.result + '，未核對送達。'
        : r.choice === '拒絕' ? '選拒絕。' : '尚無執行結果。'
      return '（' + r.ids.map(id => '[' + id + ']').join('、') + ' ' + labels[r.kind] + decision + '）'
    }).join('\n')
  }
  return { records, receive, fields, validate, ran, facts }
}
