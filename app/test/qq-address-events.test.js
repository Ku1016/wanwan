
import test from 'node:test'
import assert from 'node:assert/strict'
import {twReady} from '../dsh-bridge/lib/tw.js'
import {addressedToHer,callsByName,namedPart} from '../dsh-bridge/lib/group-focus.js'


async function check(actions,want,leads=['明天','記得','等一下']){
  await twReady
  for(const lead of leads)for(const action of actions)for(const name of [' 晚晚','　汀晚','\n阿晚']){
    const text=lead+'提醒我'+action+name
    for(const to of [{at:['other']},{re:'other'},{at:['other'],re:'other'}]){
      const line={text,called:true,to}
      assert.equal(callsByName(line),want,text)
      assert.equal(addressedToHer(line,true),want,text)
      assert.equal(Boolean(namedPart(line,text)),want,text)
    }
  }
}

test('FR-35：接到電話和送達地點可以是時間條件，後面的動作另行核對',async()=>{
  const complete='接到電話後回公司 接到通知後回家 送到公司後打給客戶 送到萬華後聯絡客戶 送到郵局後回學校 領到快遞後回公司 收到包裹後打給我'.split(' ')
  await check(complete,true)
  await check(complete,true,['晚上九點','20:30'])
  await check('接到電話後 送到公司後 送到公司後打給 接到電話後接 送到萬華後聯絡 送到公司後接回家 接到電話後他會來 接到電話後他沒來 送到公司後會長沒來'.split(' '),false)
})

test('FR-35：後門和後面仍是送達地點，單獨的目的地不當成完整請託',async()=>{
  await check('送到公司後門 送到學校後面 送到公司後門口 送到公司 送到萬華'.split(' '),false)
})

test('FR-35：會長沒來是近況，找會長仍是完整動作',async()=>{
  await check('會長沒來 會長還沒來 會長沒有來 會長遲到 會長沒到 會計還沒來 小明沒來 下班後會長沒來'.split(' '),false)
  await check('找會長 聯絡副會長 叫會長一起來 找會計師'.split(' '),true)
})

test('FR-35：後勤部門是目的地，接送及歸還已有對象時保留交辦',async()=>{
  await check('接到電話後在公司接妹妹回家 接到電話後還書給老師 接到電話後在學校接孩子回家 接到電話後在萬華帶妹妹去學校 接到電話後還錢給老闆 接到電話後還傘給同學 送到公司後在車站接媽媽回家'.split(' '),true)
  await check('送到公司後勤部門 送到學校後勤處 送到公司後勤辦公室 接到電話後在公司接回家 接到電話後在公司送到學校 接到電話後還書給 接到電話後還錢給 接到電話後還沒到家 接到電話後還在公司 接到電話後在公司很累'.split(' '),false)
})

test('FR-35：收件後在明確地點接人或還書，仍不能把地點當成對象',async()=>{
  await check('接到電話後在公司接妹妹 接到電話後在公司接人 接到電話後在學校接他 接到電話後在車站送爸爸 接到通知後在公司把妹妹接回家 收到訊息後在家還書給老師'.split(' '),true)
  await check('接到電話後在公司接 接到電話後在車站接到萬華 接到電話後在學校送到車站 接到電話後在圖書館還書給'.split(' '),false)
})

test('FR-35：收到通知後在公司跟客戶開會有明確的對象和動作',async()=>{
  await check(['接到電話後在公司跟客戶開會','收到通知後在公司和老師見面'],true)
  await check(['接到電話後在公司跟客戶','收到通知後在公司和老師'],false)
})

test('FR-35：收件後的拍照、簽收、回電等兩字動作足以獨立成立',async()=>{
  const actions='拍照 簽收 驗貨 拆箱 集合 上樓 下樓 回電 影印 截圖 錄音 對帳 登記'.split(' ')
  for(const when of ['收到包裹後','收到通知後','收到訊息後']){
    await check(actions.map(a=>when+a),true)
    await check(['聯絡','接回家','交給','找'].map(a=>when+a),false)
  }
})

test('FR-35：「小心遲到」是提醒，不把小心認成姓名',async()=>{
  await check(['小心遲到'],true)
  await check(['小明遲到','阿明遲到','會長沒來'],false)
  for(const text of ['明天提醒我小心遲到，晚晚','晚晚，明天提醒我小心遲到']){
    for(const to of [{at:['other']},{re:'other'},{at:['other'],re:'other'}])assert.equal(callsByName({text,called:true,to}),true,text)
  }
})

test('FR-35：收件與送達能補足兩字動作，單獨說同一個詞不補認',async()=>{
  const actions=(
    '歸檔 轉傳 確認 報告 退件 開箱 換班 交班 回報 入帳 記帳 存款 離開 移動 休假 熱身 暖車 卸貨 上傳 出貨 倒車 上車 下車 換裝 '+
    '拆封 點收 清點 盤點 核對 列印 掃描 入庫 上架 冷藏 冷凍 試穿 試吃 組裝 收納 退款 換貨 補貨 寄出 消毒 丟棄 回收 分類 填表 存放 '+
    '請款 提款 封箱 理貨 點貨 查帳 補件 改期 調班 開工 收工 返家'
  ).split(' ')
  await check(actions.map(a=>'收到包裹後'+a),true)
  await check(actions.map(a=>'送到公司後'+a),true,['晚上九點'])
  await check(actions,false)
})

test('FR-35：收件時間可連用，保留原本的動作修飾、地點和空白稱呼',async()=>{
  const complete=[
    '收到文件後先確認一下','接到通知之後馬上回報','送到公司以後開箱','送到車站時下車','收到包裹的時候幫我點收',
    '下班後收到文件後歸檔','拿到合約後十分鐘掃描','收到文件後簽收並歸檔','收到文件後回公司列印','接到電話後上車吧','收到訊息後確認好'
  ]
  await check(complete,true)
  await check(complete,true,['晚上九點','20:30'])
  await check(['收到文件後在公司歸檔','領到薪水後在家記帳'],true,['明天','等一下'])
  for(const text of ['晚晚 晚上九點提醒我收到文件後確認','明天提醒我收到文件後歸檔，晚晚']){
    assert.equal(callsByName({text,called:true,to:{re:'other'}}),true,text)
  }
})

test('FR-35：收到物件或訊息後可直接說下載，只有來電或送達地點仍需明確次數',async()=>{
  await check(['收到文件後下載一下','收到通知後下載','收到訊息後下載','收到包裹後下載','領到合約之後下載','接到電話後下載一次','送到公司後下載兩次'],true)
  await check(['下載','下載一下','下班後下載','接到電話後下載','收到來電後下載一下','送到公司後下載','送到公司後下載一下','收到通知後下載0次','收到文件後下載幾次','收到包裹後下載一趟'],false)
})

test('FR-35：收件後還缺人名的動作、假設和轉述都不另算交辦',async()=>{
  const open='通知 聯絡 告知 邀請 招待 轉交 轉傳給 回報給 交給 聯絡一下 找 探望 照顧 審核 寄回 安裝 試用 接回家 他沒來'.split(' ')
  await check(open.map(a=>'收到包裹後'+a),false)
  await check(['下班後轉傳','他沒收到包裹之後確認','收到文件後在公司聯絡','收到包裹後在公司轉傳給','收到通知時打給'],false)
  for(const text of ['他說：明天提醒我收到包裹後開箱 晚晚','如果，明天提醒我收到文件後歸檔 晚晚','「明天提醒我收到通知後確認 晚晚」']){
    assert.equal(callsByName({text,called:true,to:{at:['other']}}),false,text)
  }
})

test('FR-35：簡體收件提醒及帳、賬兩種寫法判定一致',async()=>{
  await check(['收到文件后对账','收到通知后入账','领到薪水后记账','收到快递后开箱','收到文件后上传','结账','对账'],true)
  await check(['记账','入账','收到消息后转传给'],false)
})

test('FR-35：先結帳再送達也認賬字，先對帳再轉交仍要說轉交給誰',async()=>{
  await check(['先結帳再送到公司後開箱','先結賬再送到公司後開箱','先结账再送到公司后开箱'],true,['晚上九點','明天'])
  await check(['先對帳再轉交','先對賬再轉交','先对账再转交','先轉賬再聯絡','收到文件後先對賬再轉交'],false)
  await check(['收到文件後先確認再處理'],true)
})

test('FR-35：收件後在明確地點執行兩字動作，保留一下、一聲、好來核對對象',async()=>{
  const leads=['明天','等一下','記得','晚上九點','20:30']
  await check([
    '收到文件後在公司歸檔','收到文件後在公司歸檔一下','收到通知後在公司回報一聲','收到訊息後在家確認好',
    '收到包裹後在公司簽收','收到包裹後在公司簽名','接到電話後在公司回報一下','送到公司後在車站卸貨',
    '收到文件後在公司下載一下','收到文件后在公司归档一下'
  ],true,leads)
  await check([
    '收到文件後在公司轉傳給','收到文件後在公司聯絡一下','收到文件後在公司交給','收到文件後在公司很累',
    '收到文件後在公司確認了','收到通知後在公司面試一下','接到電話後在公司下載','接到電話後在公司下載一下',
    '送到公司後在家下載','收到文件後在很遠歸檔','收到文件後在歸檔一下','收到文件後還在公司歸檔'
  ],false,leads)
  await check(['下班後在公司影印一下','下班後在公司確認一下'],false)
  await check(['下班後在公司簽收'],false,['記得','晚上九點'])
})
