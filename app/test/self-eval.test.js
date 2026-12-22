import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { run, verdict } from '../scripts/self-eval.mjs'


function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wan-eval-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = name => path.join(root, name)
  const rows = ['怎麼辦呀', '晚安', '天氣的話題', '庭院有幾盆蘭花', '隔壁的燈還亮著嗎', '晚安！', '小方，等等我', '那張圖是誰的？</script>'].map((heard, i) => ({
    at: 10000000 + (i === 1 ? 2000 : 3600000 * i), where: 'group', place: '群甲', model: '舊腦',
    think: '不能給的規劃', analysis: '不能給的分析', writes: [{ text: '不要輸出草稿' }],
    heard, silent: i === 6, said: i === 6 ? '' : '這是舊回答' + i
  }))
  rows.at(-1).context = [{ id: 'm1', at: 100000, speaker: '小方', text: '看看我拍的月亮', images: [{ id: 'i1', owner: '小方' }] },
    { id: 'm2', at: rows.at(-1).at + 1, speaker: '晚晚', text: '未來資料' }]
  rows.push({ ...rows.at(-1), analysis: '（本輪讀取了經授權的私訊文件，未保留分析和草稿。）', heard: '敏感文件' })
  const put = (f, a) => fs.writeFileSync(f, a.map(x => JSON.stringify(x)).join('\n'))
  const read = name => fs.readFileSync(file('set/' + name), 'utf8').trim().split('\n').map(x => JSON.parse(x))
  put(file('in'), rows)
  run(['prepare', file('set'), file('in')])
  return { file, put, read, base: file('set/baseline.jsonl'), set: file('set'), next: file('next') }
}

test('FR-38：離線題組按整段切時間、避開保留題、未來發言和受保護的回合', t => {
  const { set, read, file } = fixture(t)
  const cases = read('cases.jsonl')
  assert.doesNotMatch(JSON.stringify(cases), /這是舊回答|規劃|草稿|分析|未來資料|敏感文件|gold|舊腦/)
  assert.equal(cases.filter(c => /晚安/.test(c.heard)).length, 1)
  assert.equal(cases.at(-1).context[0].images[0].owner, '小方')
  assert.equal(cases.at(-1).split, 'holdout')
  assert.equal(cases[0].split, 'dev')
  assert.throws(() => run(['prepare', set, file('in')]), /已存在/)
  assert.throws(() => run(['prepare', path.resolve('test', '禁止產出'), file('in')]), /專案/)
})

test('FR-38：盲評分離版本、封存資料、辨認該沉默卻開口和錯認圖主，全程斷網', t => {
  t.mock.method(globalThis, 'fetch', () => { throw Error('不該連網') })
  const { file, put, read, set, base, next } = fixture(t)
  const gold = read('gold.jsonl'), a = read('baseline.jsonl')
  gold.at(-2).speak = false
  Object.assign(gold.at(-1), { speakerId: '小方', imageId: 'i1', avoid: ['想得美'] })
  put(file('set/gold.jsonl'), gold)
  Object.assign(a.at(-1), { speakerId: '小方', imageId: 'i1' })
  put(base, a)
  const b = a.map(x => ({ ...x, version: '新版代號', model: '新腦', said: '想得美', silent: false, speakerId: '小莊' }))
  put(next, b)
  const check = run(['check', set, next, file('check')])
  assert.equal(check.spokeInstead, 1)
  assert.equal(check.failed.speakerId, 1)
  const dir = file('blind')
  run(['page', set, base, next, dir])
  const html = fs.readFileSync(file('blind/index.html'), 'utf8')
  assert.doesNotMatch(html, /新版代號|新腦|舊腦|誰的？<\/script>|不能給的|https?:\/\//)
  assert.match(html, /都不好/)
  const key = JSON.parse(fs.readFileSync(file('blind/key.json')))
  const votes = { form: key.form, votes: key.order.map(({ id }) => ({ id, pick: 'tie' })) }
  fs.writeFileSync(file('votes'), JSON.stringify(votes))
  const compare = out => run(['compare', set, base, next, dir, file('votes'), file(out)])
  const r = compare('report')
  assert.equal(r.decision, '不建議採用')
  assert.ok(r.regressions.some(x => x.field === 'speak'))
  assert.ok(r.regressions.some(x => x.field === 'speakerId'))
  assert.equal(globalThis.fetch.mock.callCount(), 0)
  put(next, b.slice(1))
  assert.throws(() => compare('changed'), /不符/)
  fs.appendFileSync(file('set/cases.jsonl'), '\n')
  assert.throws(() => run(['check', set, next, file('bad')]), /雜湊/)
})

test('FR-38：缺交、作廢、時間未證明和重複編號分開列，全部排除在勝負外', t => {
  const { file, put, read, set, next } = fixture(t)
  const a = read('baseline.jsonl')
  delete a[0].asOf
  a[1].asOf += 1
  a[2].said = ''
  put(next, [...a.slice(0, -1), a[3]])
  const { invalid } = run(['check', set, next, file('check')])
  for (const reason of ['未證明時間', '使用未來資料', '重複', '缺交', '輸出矛盾']) assert.ok(invalid.some(x => x.reason === reason), reason)
})

test('FR-38：同一段只算一票，保留題不足或沒有顯著差異都不能判勝', () => {
  const many = Array.from({ length: 22 }, (_, i) => ({ segment: String(i), win: 1 }))
  assert.equal(verdict(many.slice(0, 19)).decision, '證據不足')
  assert.equal(verdict(many.map(x => ({ ...x, segment: '同一段' }))).decision, '證據不足')
  assert.equal(verdict(many).decision, '新版較好')
  assert.equal(verdict(many.map((x, i) => ({ ...x, win: i % 2 ? -1 : 1 }))).decision, '證據不足')
})


test('FR-38：合成練習能離線產出盲評頁，所有題目評完才可下載，評分可讀回', async t => {
  const { file } = fixture(t)
  const vm = await import('node:vm')
  const dir = file('練習')
  const { count } = run(['demo', dir])
  assert.equal(count, 3)
  const html = fs.readFileSync(path.join(dir,'blind/index.html'), 'utf8')
  const nodes = new Map()
  let downloaded
  const create = () => ({ append() {}, closest() {}, setAttribute() {}, replaceChildren() {}, click() {} })
  const document = { createElement: create, getElementById(id) {
    if (!nodes.has(id)) nodes.set(id, create())
    return nodes.get(id)
  } }
  const URL = { createObjectURL(b) { downloaded = b }, revokeObjectURL() {} }
  vm.runInNewContext(html.match(/<script>([\s\S]+)<\/script>/)[1], { document, Blob, URL, setTimeout: fn => fn() })
  for (let i = 0; i < count; i++) {
    assert.equal(nodes.get('save').disabled, true)
    nodes.get('bad').onclick()
    if (i + 1 < count) nodes.get('next').onclick()
  }
  assert.equal(nodes.get('save').disabled, false)
  nodes.get('save').onclick()
  fs.writeFileSync(file('ratings'), await downloaded.text())
  const report = run(['compare', dir, path.join(dir,'baseline.jsonl'), path.join(dir,'candidate.jsonl'), path.join(dir,'blind'), file('ratings'), file('練習報告')])
  assert.equal(report.decision, '證據不足')
  assert.equal(report.bothBad, 3)
})


test('FR-38：題組依首則切分，跨群整段不交錯，開發題前文也排除保留題和受保護內容', t => {
  const { file, put } = fixture(t)
  const rows = Array.from({length:10}, (_,i) => ({
    at:10000000+i*300000, where:'group', place:i===7?'群3':'群'+i, model:'合成',
    heard:'故事'+i, silent:false, said:'原來如此'
  }))
  rows[9].heard = '小池：你會煮芋頭嗎？'
  rows[2].context = [{id:'x',at:10,speaker:'甲',text:'甲：你會煮芋頭嗎！'},{id:'y',at:20,speaker:'晚晚',text:'不該出現在盲評頁的回覆'}]
  rows[1].context = [{id:'a',at:10,speaker:'甲',text:'保密字串',analysis:'未保留分析和草稿'}]
  rows[0].firstAt = rows[0].at - 120000
  put(file('資料'), rows)
  const set = file('測試')
  run(['prepare',set,file('資料')])
  const list = name => fs.readFileSync(path.join(set,name+'.jsonl'),'utf8').trim().split('\n').map(JSON.parse)
  const cases = list('cases')
  assert.equal(cases.find(c => c.id === 'q4').split, 'holdout')
  assert.ok(Math.max(...cases.filter(c=>c.split==='dev').map(c=>c.at)) < Math.min(...cases.filter(c=>c.split==='holdout').map(c=>c.cutoff)))
  assert.doesNotMatch(JSON.stringify(cases), /保密字串|不該出現在盲評頁/)
  const a = list('baseline')
  assert.equal(a[0].asOf,rows[0].firstAt)
  a[0].asOf++
  a[1].targetId = {analysis:'保密字串'}
  put(file('答'),a)
  assert.deepEqual(run(['check',set,file('答'),file('輸出')]).invalid.map(x=>x.reason),['使用未來資料','識別欄格式錯誤'])
})

test('FR-38：封存左右對照，展示相同算平手，開發模式的報告不含保留題', t => {
  const { file, put, read, set, base, next } = fixture(t)
  assert.throws(()=>run(['page',set,base,base,file('盲評')]), /完全相同/)
  put(next,read('baseline.jsonl').map(x=>({...x,version:'另一版'})))
  for (const split of ['dev','holdout']) {
    const dir = file(split), keyFile = path.join(dir,'key.json')
    run(['page',set,base,next,dir,...(split==='dev'?['dev']:[])])
    const key = JSON.parse(fs.readFileSync(keyFile))
    fs.writeFileSync(file('評分'), JSON.stringify({ form:key.form, votes:key.order.map(({id,left})=>({id,pick:left?'B':'A'})) }))
    const compare = () => run(['compare',set,base,next,dir,file('評分'),file(split+'報告')])
    const report = compare()
    assert.equal(report.wins,0)
    assert.equal(report.ties,report.count)
    if (split==='dev') assert.ok(report.candidate.items.every(i=>i.split==='dev'))
    key.order[0].left = !key.order[0].left
    fs.writeFileSync(keyFile,JSON.stringify(key))
    assert.throws(compare,/雜湊不符/)
  }
})

test('FR-38：保留集重複題不計票，仍逐題核對沉默退步，開發集也一樣', t => {
  const { file, put } = fixture(t)
  const set = file('另組'), base = path.join(set,'baseline.jsonl'), gold = path.join(set,'gold.jsonl')
  const rows = Array.from({length:10}, (_,i) => ({ at:10000000+i*3600000, where:'dm', model:'合成', heard:'測試'+Math.min(i,8), silent:true, said:'' }))
  put(file('題'),rows)
  run(['prepare',set,file('題')])
  const list = path => fs.readFileSync(path,'utf8').trim().split('\n').map(JSON.parse)
  put(gold,list(gold).map(g=>({...g,speak:false})))
  put(file('答案'),list(base).map(a=>['q1','q10'].includes(a.caseId)?{...a,silent:false,said:'不該說'}:a))
  run(['page',set,base,file('答案'),file('頁')])
  const key = JSON.parse(fs.readFileSync(file('頁/key.json')))
  assert.equal(key.order.length,2)
  fs.writeFileSync(file('評'),JSON.stringify({ form:key.form,votes:key.order.map(({id})=>({id,pick:'tie'})) }))
  const r = run(['compare',set,base,file('答案'),file('頁'),file('評'),file('結論')])
  assert.deepEqual(r.regressions.map(g=>g.id),['q1','q10'])
  assert.equal(r.decision,'不建議採用')
})


test('FR-38：長回合拉早切點後，仍須保留跨過新切點的整段對話', t => {
  const { file, put } = fixture(t)
  const data = Array.from({length:10}, (_,i)=>({at:10000000+i*300000,where:'group',place:'群'+i,heard:'問候'+i,said:'嗯',silent:false}))
  data[6].place = data[4].place
  data[5].firstAt = data[5].at
  data[5].at = data[8].at
  put(file('交錯'),data)
  run(['prepare',file('交錯題組'),file('交錯')])
  const rows = fs.readFileSync(file('交錯題組/cases.jsonl'),'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(rows[4].split, 'holdout')
  assert.equal(rows[4].split,rows[6].split)
})

test('FR-38：沉默顯示相同，空白與單邊標籤不能造成票差或退步', t => {
  const { file, put, read, set, base, next } = fixture(t)
  put(next,read('baseline.jsonl').map(x=>x.silent?{...x,said:' '} : x))
  run(['page',set,base,next,file('同答')])
  const key = JSON.parse(fs.readFileSync(file('同答/key.json')))
  const votes = key.order.map(({id,left})=>({id,pick:left?'B':'A',[left?'B':'A']:['person']}))
  fs.writeFileSync(file('評分'), JSON.stringify({form:key.form,votes}))
  const r = run(['compare',set,base,next,file('同答'),file('評分'),file('結論')])
  assert.equal(r.wins,0)
  assert.deepEqual(r.regressions,[])
  assert.equal(r.decision,'證據不足')
})


test('FR-38：共缺媒體、基線未測另列，新版獨有漏測或缺交仍不判勝', t => {
  const { file, put } = fixture(t)
  const rows = Array.from({length:74},(_,i)=>({
    at:Date.UTC(2026,0,1,i),where:'group',place:'練習群',model:'替身',
    heard:'今天'+String.fromCharCode(0x5000+i),said:'舊回覆',silent:false,pics:Number(i===73)
  }))
  put(file('群聊'),rows)
  const set=file('群聊題組'), read=name=>fs.readFileSync(path.join(set,name),'utf8').trim().split('\n').map(JSON.parse)
  run(['prepare',set,file('群聊')])
  const gold=read('gold.jsonl')
  gold.at(-2).speakerId='小方'
  put(path.join(set,'gold.jsonl'),gold)
  const a=read('baseline.jsonl'), b=a.map(x=>({...x,version:'新版',said:'新回覆'}))
  
  function compare(label) {
    put(file('甲'),a)
    put(file('乙'),b)
    const dir=file(label)
    run(['page',set,file('甲'),file('乙'),dir])
    const key=JSON.parse(fs.readFileSync(path.join(dir,'key.json')))
    fs.writeFileSync(file('票'),JSON.stringify({ form:key.form, votes:key.order.map(({id,left})=>({id,pick:left?'B':'A'})) }))
    return run(['compare',set,file('甲'),file('乙'),dir,file('票'),file(label+'報告')])
  }
  const ok=compare('可比')
  assert.equal(ok.wins,22)
  assert.equal(ok.decision,'新版較好')
  assert.deepEqual(ok.missingMedia,['q74'])
  assert.deepEqual(ok.baselineUntested,[{id:'q73',field:'speakerId'}])
  assert.match(fs.readFileSync(file('可比報告/摘要.txt'),'utf8'),/只適用於可比較/)
  const old={...a.at(-3)}
  gold.at(-3).avoid=['新回覆']
  put(path.join(set,'gold.jsonl'),gold)
  Object.assign(a.at(-3),{silent:true,said:''})
  const mistake=compare('舊版沉默而新版用了禁句')
  assert.ok(mistake.wins>=20)
  assert.equal(mistake.decision,'證據不足')
  assert.deepEqual(mistake.unknown,[{id:'q72',field:'avoid'}])
  assert.deepEqual(mistake.regressions,[])
  Object.assign(a.at(-3),old)
  gold.at(-3).avoid=[]
  put(path.join(set,'gold.jsonl'),gold)
  a.at(-2).speakerId='小方'
  assert.equal(compare('新版漏答人物').decision,'證據不足')
  b.at(-2).speakerId='小方'
  b.at(-3).error=true
  assert.equal(compare('新版執行出錯').decision,'證據不足')
  delete b.at(-3).error
  b.pop()
  assert.equal(compare('缺圖仍需交付').decision,'證據不足')
})


test('FR-38：重複的缺圖題不多投票，但任一方漏交都不能判勝', t => {
  const { file, put } = fixture(t)
  const rows = Array.from({length:74}, (_, i) => ({
    at:Date.UTC(2026,0,1,i), where:'group', place:'練習群', model:'替身',
    heard:'今天'+String.fromCharCode(0x5000+Math.min(i,72)), said:'前一版', silent:false, pics:Number(i===73)
  }))
  const set = file('重複題')
  put(file('對話'),rows)
  run(['prepare',set,file('對話')])
  const load = name => fs.readFileSync(path.join(set,name),'utf8').trim().split('\n').map(JSON.parse)
  assert.equal(load('cases.jsonl').at(-1).repeatOf,'q73')
  const a = load('baseline.jsonl'), b = a.map(x => ({...x, version:'新版', said:'新一版'}))
  for (const side of ['交齊','甲缺','乙缺']) {
    const dir = file(side)
    put(file('甲'), side === '甲缺' ? a.slice(0,-1) : a)
    put(file('乙'), side === '乙缺' ? b.slice(0,-1) : b)
    run(['page',set,file('甲'),file('乙'),dir])
    const key = JSON.parse(fs.readFileSync(path.join(dir,'key.json')))
    const votes = key.order.map(({id,left}) => ({id,pick:left?'B':'A'}))
    fs.writeFileSync(file('票'),JSON.stringify({ form:key.form,votes }))
    const r = run(['compare',set,file('甲'),file('乙'),dir,file('票'),file(side+'報告')])
    assert.equal(r.wins,22)
    assert.equal(r.decision,side === '交齊' ? '新版較好' : '證據不足',side)
    assert.deepEqual(r.skipped,side === '交齊' ? [] : ['q74'])
    assert.deepEqual(r.missingMedia,side === '交齊' ? ['q74'] : [])
  }
})
