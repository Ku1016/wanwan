

import fs from 'node:fs'
import path from 'node:path'
import { BRIDGE_DIR } from './paths.js'

export const SETTINGS_FILE = path.join(BRIDGE_DIR, 'settings.json')

export const SETTINGS = {
  recentChars: { label: '最近的對話帶多少字', def: 8000, min: 1000, max: 30000, step: 500 },
  groupRecentChars: { label: '群組最近的對話帶多少字（她在回的那個群的群組紀錄，更早的她用 group_log 翻）', def: 8000, min: 1000, max: 30000, step: 500 }, 
  sureCards: { label: '回憶卡：分數最高的前幾張一定給', def: 3, min: 0, max: 6, step: 1 },
  sureScore: { label: '回憶卡：一定給的那幾張，分數最低要多少', def: -4, min: -10, max: 0, step: 0.5 },
  maxCards: { label: '回憶卡：一次最多幾張', def: 6, min: 0, max: 10, step: 1 },
  helperWaitSec: { label: '小弟做幾秒還沒好，就先回她「還在做」', def: 60, min: 10, max: 600, step: 10 },
  lookWaitSec: { label: '舊版私訊預聽等待秒數（已停用）', def: 20, min: 0, max: 300, step: 10 }, 
  mindRounds: { label: '她一輪最多問幾次模型（用一次工具算一次）', def: 8, min: 2, max: 20, step: 1 },
  subDailyMax: { label: '潛意識一天最多看幾次（主人定的）', def: 80, min: 0, max: 300, step: 10 },
  auTurnsPerHour: { label: '她玩 Among Us 時，一小時最多自動把遊戲狀況拿給她看幾輪（她說要繼續玩才會自動拿；每輪問好幾次模型）', def: 60, min: 0, max: 240, step: 10 },
  mcTurnsPerHour: { label: 'MC 每小時自動提供現況的輪數（開啟 MC 就開始，休息就停，0 關閉自動接續；每輪會用模型）', def: 30, min: 0, max: 120, step: 5 },
  
  groupDailyMax: { label: '群組一天最多給她看幾輪（到了之後只給叫到她的；每輪問一次模型；沒有上限）', def: 150, min: 0, step: 1 },
}
const defaults = () => Object.fromEntries(Object.entries(SETTINGS).map(([k, v]) => [k, v.def]))


const valid = (key, v) => typeof v === 'number' && Number.isFinite(v) && v >= SETTINGS[key].min && (SETTINGS[key].max == null || v <= SETTINGS[key].max)


export function readSettings(file = SETTINGS_FILE) {
  const out = defaults()
  if (file === SETTINGS_FILE && process.env.NODE_TEST_CONTEXT) return out
  let saved = {}
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return out }
  for (const k of Object.keys(SETTINGS)) if (valid(k, saved?.[k])) out[k] = saved[k]
  return out
}


export const setting = (key, file = SETTINGS_FILE) => readSettings(file)[key]


export function saveSettings(values, file = SETTINGS_FILE) {
  const now = readSettings(file)
  const changed = {}
  for (const [k, raw] of Object.entries(values ?? {})) {
    if (!SETTINGS[k]) return { ok: false, note: `沒有「${k}」這個參數。`, changed: {} }
    const v = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw
    if (!valid(k, v)) return { ok: false, note: `「${SETTINGS[k].label}」要是 ${SETTINGS[k].max == null ? `${SETTINGS[k].min} 以上` : `${SETTINGS[k].min}～${SETTINGS[k].max} `}的數字。`, changed: {} }
    if (v !== now[k]) changed[k] = [now[k], v]
  }
  if (!Object.keys(changed).length) return { ok: true, note: '沒有改動。', changed }
  const next = { ...now, ...Object.fromEntries(Object.entries(changed).map(([k, [, v]]) => [k, v])) }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
  return { ok: true, note: `存好了，她下一次開口就用新的：${Object.entries(changed).map(([k, [a, b]]) => `${SETTINGS[k].label} ${a} → ${b}`).join('；')}`, changed }
}



export const SWITCHES_FILE = path.join(BRIDGE_DIR, 'switches.json')
export const SWITCHES = {
  
  
  'arch:classic': { group: '架構', label: '用汀晚現在的架構（開著＝照舊）。關掉就改用 MaiBot 式：想的那層只帶人設和一份小範本，工具要用時先搜，寫回覆的那層照 MaiBot 的排法寫；切了下一輪就換，不用重開。私訊、群組都會換，語音頻道、玩 Among Us 照舊' },
  
  'mech:fast': { group: '架構', label: '快速思考（開著＝快）：群裡別人叫她只等 1 秒（星夢叫她本來就不等）；QQ 群第一則不先停 1.5 秒、要發的話 0.2 秒看一次；MaiBot 式想的那層不開思考，交給她之前也不先翻記憶、查梗、查熱詞（MaiBot 式看不到那些；擺在告示板的詞表和梗百科那份例外，照查，梗百科只問本機重排模型）；你私訊她時心情照樣更新，但不等它寫好。關掉就照原本的' },
  
  'mech:prebybit': { group: '架構', label: '先查好 Bybit 帳戶（MaiBot 式；開著＝擺）：她有倉位、掛單、現貨或今天有交易時，你私訊她的那輪、你在群裡叫她的那批，程式先查好她的帳戶擺給想的那層看，她不用自己叫 bybit 看帳戶；最多多等 0.3 秒。別人在群裡叫她的那批不擺。每個腦各記一份，Gemini 那一份預設關：Gemini 看到這份會當成自己已經看過，你叫她看盤、看看時不去用工具（離線拿你叫她看盤的那幾輪重問 25 次，擺著只有 2 次去用工具、不擺 13 次；DeepSeek 擺著 10 次有 7 次照樣去看），關著時她要看帳戶就自己叫 bybit' },
  
  
  
  'brain:nogpt': { group: '架構', label: '沿用下方的主腦選擇。關掉這顆就改用 GPT-6.3 Astra（思考 low），也可到「模型」直接選。缺 GPT 金鑰時用 DeepSeek。' },
  'brain:deepseek': { group: '架構', label: '大腦用 DeepSeek（開著＝照舊）。關掉就改問 Google 的 Gemini 或 Anthropic 的 Claude（下面三顆選哪一個、哪一版；「模型」頁大腦卡選這三家時用這幾顆）：她想事情、開口、邊聽邊學都換；潛意識、每天整理這些便宜的判斷照舊問 DeepSeek。切了她下一次問模型就換，不用重開；.env 沒有那個腦的金鑰（GEMINI_API_KEY、CLAUDE_API_KEY）時照舊用 DeepSeek；出錯（金鑰失效、額度用完、拒答）的那一次自動改問 DeepSeek。切的時候，「她的機制」裡說話那幾個開關（標著「每個腦各記一份」的）也跟著換成那個腦自己的那一份' },
  
  'brain:gemini36': { group: '架構', label: '開啟時選用 Gemini 3.6 Flash，關閉時選用 Gemini 3.8 Flash。' },
  
  'brain:gemini': { group: '架構', label: '不用 DeepSeek 時用 Gemini（開著＝照舊）。關掉改用 Anthropic 的 Claude（Sonnet 5.5 或 Haiku 5.5，看下面那顆）：她想事情、開口、邊聽邊學都換，潛意識那些判斷照舊問 DeepSeek；.env 沒有 CLAUDE_API_KEY 時照舊用 DeepSeek；Claude 出錯、額度用完、拒答的那一次自動改問 DeepSeek。大腦是 DeepSeek 時按了也照舊用 DeepSeek；切了她下一次問模型就換，不用重開' },
  
  'brain:sonnet': { group: '架構', label: 'Claude 用 Sonnet 5.5（開著＝照舊）。關掉改用 Haiku 5.5（claude-haiku-5-5）：便宜很多（每百萬詞元輸入 $0.10、輸出 $0.50，Sonnet 是 $2、$10），花的是同一筆 Claude 額度。大腦不是 Claude 時按了也照舊；切了她下一次問模型就換，不用重開' },
  'tool:discord_say': { group: '她的工具', label: '多發一則、引用、在群裡說話（discord_say；她直接寫的字不受影響）' },
  'tool:voice_say': { group: '她的工具', label: '用聲音說（voice_say）' },
  'tool:voice_channel': { group: '她的工具', label: '進出語音頻道（voice_channel）' },
  'tool:helper': { group: '她的工具', label: '派小弟處理多步、耗時的工作（DSH）。搜尋、看圖、讀檔與聽音檔可直接用她的工具' },
  'tool:see_image': { group: '她的工具', label: '看之前傳的圖、GIF、影片或這批未附的畫面（see_image）' },
  'tool:forum': { group: '她的工具', label: '讀貼吧、知乎（forum；用你登入的專用 Chrome，只讀不發）' },
  'tool:plan': { group: '她的工具', label: '計畫本（plan）' },
  'tool:pending': { group: '她的工具', label: '記著還沒了的事（pending，未決掛念；私訊每一輪擺給她看）' },
  'tool:study': { group: '她的工具', label: '學習筆記（study）' },
  'tool:my_files': { group: '她的工具', label: '讀寫日記、筆記、想法、人設與認識頁（my_files，關掉也會暫停每日寫日記）' },
  'mech:diary': { group: '她的機制', label: '每天寫日記（台北 23 點後，已有就跳過，漏寫會補）。用她目前的腦寫私人日記，每天最多問 3 次，關閉後暫停，重開會補缺。' },
  'tool:remember': { group: '她的工具', label: '記憶條目（remember）' },
  'tool:lexicon': { group: '她的工具', label: '詞表（lexicon）：記、改、拿掉她聽到的暱稱、外號、黑話、新梗' },
  'tool:web_search': { group: '她的工具', label: '上網查（web_search）：看不懂的詞、不知道的事，她自己上網搜一下再回（幾秒回來；只送出她要查的那幾個字）' },
  'tool:news': { group: '她的工具', label: '看消息面（news）：PTT 幣圈版、TradingView 觀點、鉅亨網、YouTube、B 站，每一筆附來源；只讀，群組誰叫都能用（FR-37）' },
  'tool:wiki_open': { group: '她的工具', label: '認識頁與 LLM Wiki（wiki_open，群聊只讀公開頁，私訊可收錄原料及健檢）' },
  'tool:keep_talk': { group: '她的工具', label: '把一段往來標成重要、不會淡掉（keep_talk）' },
  'tool:search_talk': { group: '她的工具', label: '翻以前的對話（search_talk）' },
  'tool:alarm': { group: '她的工具', label: '鬧鐘（alarm）' },
  'tool:group_log': { group: '她的工具', label: '看群組記錄（group_log）' },
  'tool:group_wake': { group: '她的工具', label: '設群組什麼時候叫她（group_wake）' },
  'tool:au': { group: '她的工具', label: '玩 Among Us（au；工作台的 Among Us 開著、身體在一局裡時才有）' },
  'tool:mc': { group: '她的工具', label: '玩 Minecraft（mc；工作台的 MC 開著、身體在遊戲裡時才有）' },
  'tool:sticker': { group: '她的工具', label: 'QQ 表情包（sticker）。Mai 群聊每批優先看一張未收藏的新表情包，規劃時明選收藏或略過。發不發另選，私訊收藏只在私訊用。需同時開 QQ。' },
  'tool:qq': { group: '她的工具', label: 'QQ：戳、空間、按讚（qq）' },
  'tool:meme_wiki': { group: '她的工具', label: '梗百科：自己查梗、隨手翻梗（meme_wiki；本機詞庫）' },
  'mech:gate': { group: '她的機制', label: '出口檢查：每句打字的話送出前，她對著自己的說話備忘再看一遍、自己改（用聲音說的不檢查）' },
  'mech:layers': { group: '她的機制', label: '分兩層規劃和寫稿，讓回覆使用本輪所需的事實。' },
  'mech:hijack': { group: '她的機制', label: '思維鏈劫持（要分兩層開著）：想的那段不帶工具、不開思考模式，程式先替她寫好開頭（誰說了什麼，接一聲隨機的語氣像「欸……」「蛤？」，放幾個她學梗筆記裡的梗），她接著用自己的口氣把心裡話寫出來，再寫「紙條：」給開口那層；她寫「做：…」的事，另一支不思考的照她寫的叫工具，結果交回她再想' },
  'mech:script': { group: '她的機制', label: '回話時帶著她自己寫的說話守則（人設裡「我怎麼說話」「我會犯的錯」兩段、說話備忘；出口檢查也照它改）：關掉以後想的那層不看這些、出口檢查不做，其他人設、筆記、記憶照舊，她的檔不動' },
  
  
  'mech:fixasis': { group: '她的機制', label: 'GPT、Gemini 糾正時沿用完整分析。關掉啟用原話核對。GPT 未設定時跟隨 Gemini，手動選過就分開記。啟用核對後，GPT 回覆你在 QQ 群裡的指定訊息時，把分析標成「你理解的情況」，同輪有表情包收藏結果時維持原標示。明確糾正和接著追問時，寫稿前附原話，略過分析裡擬好的台詞和猜測。你直接談她的語氣後，15 分鐘內規劃和寫稿都能核對同一群或同一私訊最近兩句提醒。回你時暫停口頭語、疊詞和一般應答詞的換詞提示。群裡你引用別人並說明談的是誰，寫稿時會並列引文和你的說明。群聊最近 8 則發言有至少 5 則帶語氣詞時，寫稿也會看到數量。不改她的回答，不多問模型。適用 Mai 群聊和本人私訊。' },
  'mech:qqrsi': { group: '她的機制', label: 'QQ 群接話學習（RSI）。沒有同題示範時，輪流參考本群真人短答，近八輪用過的回話先略過。沒有接梗優先時，第一格優先參考同樣接問句或陳述的例子，與本群節奏的差距最多多一字。她近期重複反問、反駁或常說「典中典」、用「是吧」收尾或在不同句子重複較長的口語收尾時暫避同類示範，保留半邊括號。沒有指定回哪則的一般聊天也能參考節奏。多輪接梗、三位真人的短句接力、核對過前後對話的角色互動、玩笑、梗句、誇張反轉、擬人、主客倒置或同字換義時可優先一組有人接下去的短句，也核對被真人接下去的新詞和群友指出的誤會。部分收訊時，只給規劃看已整理的群友互相引用統計。開著防照搬時，她半小時內兩次用過的「是不是」短反問再出現，可能多改稿一次。全收模式會標出本群話題與引用，同帳號續話約等 3 秒，同題公開提問約等 4 秒，同群提早收批至少隔 15 秒。核對引用和排程不另問模型，熱鬧時可能多開幾批。關掉後恢復一般等待，指定對象時回到本群隨機短句。' },
  'mech:sampletarget': { group: '她的機制', label: '群聊接話選樣：Mai 使用真人樣本時，優先看她正在回的那句和接話長短，留一部分隨機，避開這個群剛用過的樣本。關掉就照原本的聊天前文選。這個開關只管通用樣本，QQ 群不使用通用樣本。' },
  'mech:voice': { group: '她的機制', label: '開口那層照真人樣本開口（要分兩層開著）：QQ 群只取同群真人接話，每輪最多兩組，不足就少放。其他場合可用真人語料包，這時不放她的人設筆記和心裡話；她寫好的那句照原話說，只有她最近說過的字那一處換個說法（開口那層不拿她那句的回合才照樣本自己回）；關掉就是帶著人設說' },
  
  'mech:lessonkey': { group: '她的機制', label: '糾正照關鍵詞挑給她看（開著＝照舊）。關掉就改成：私訊你每傳一句，請便宜的判斷看著當下的聊天，從今天和昨天的糾正（加上更早、你說過 3 次以上的）裡挑「現在這種情況用得上的」，最多 2 條；有挑到，寫回覆那層就只擺那幾條你的原話，沒挑到照舊照關鍵詞對。每輪私訊多問一次便宜的模型（不開思考，約 3 千詞元、九成命中快取，跟她想的那層同時問、不拖慢回話）；只有私訊、MaiBot 式；你正在糾正她的那一輪照舊只擺「說一句好或知道了就可以了」那一條。切了你下一句就換，不用重開' },
  'mech:echoasis': { group: '她的機制', label: '保留直接引用對方措辭的反問或評論。關閉後，寫稿會檢查這類重複。' },
  
  
  'mech:nocopy': { group: '她的機制', label: '照抄就重寫（MaiBot 式；開著＝查）：寫回覆那層寫好的話裡，整條出現了這一輪擺給它看的表達習慣的說法、真人範例的回話，或她自己說過的某一句（4 個字以上；真人範例的回話跟她那句連續 5 個字一樣也算），就把那條習慣或範例拿掉、說過的那句請它換說法，再寫一次（只多這一次，再寫還是照搬就照送；為了避開他糾正過的詞、或照原樣再寫的那一次又照搬了，也一樣拿掉再寫一次）。Gemini 常整句照搬（量到私訊 25%、群組 13%），DeepSeek 約 1%；查到的那幾輪多問一次模型。關掉就照送；切了她下一次開口就換，不用重開' },
  'mech:habits': { group: '她的機制', label: '表達習慣（QQ 群不套用）可在寫稿時提供同群近期的說法作為參考。' },
  
  
  
  
  
  'mech:bold': { group: '她的機制', label: '被逗、被嗆、被激時，可提供相近情境的表達樣本。關閉後沿用一般選樣。' },
  'mech:curse': { group: '她的機制', label: '你明講叫她罵時多擺罵人示範（MaiBot 式；開著＝擺）：QQ 群不套用。你說「罵他」「繼續罵」「帶髒字」「狠一點」的那批，多擺的跟上面那顆是同一段。Gemini 那一份預設關：離線量到不擺她也會罵（32 次裡 12 次帶髒字、擺了是 21 次），用的是她自己的話；想要她罵得更兇，大腦換到 Gemini 後把這顆打開' },
  'mech:asis': { group: '她的機制', label: '她寫好的那句沒有要換的字就直接照送（要分兩層開著）：她想的那層寫的就是要回的那句話，裡面沒有她最近說過、要換說法的詞，也不是照抄她說過的哪一句時，不再交給開口那層說一次（每輪少問一次模型，也不會被改成別的意思）；關掉就是每一句都交給開口那層照原話說一次' },
  'mech:stock': { group: '她的機制', label: '魚八股詞：開口那層寫好的話裡有「我認、認了、別繞、繞來繞去」這類詞，送出前請它換掉、再寫一次（只重寫一次；平常不提這些詞，查到才多問一次模型）。私訊她自己醒來那輪寫出「他」（把你叫成他）也走這條路重寫一次' }, 
  'mech:draft': { group: '她的機制', label: '開口那層照她寫好的那句說，回覆對象由規劃層決定。' },
  'mech:dodge': { group: '她的機制', label: '保留沒有正面回答的原稿。關閉後會檢查是否迴避了問題。' },
  'mech:learn': { group: '她的機制', label: '邊聽邊學：她待的群裡真人每說滿 30 則，程式拿那一段問一次模型學「什麼場合怎麼說」，記進資料庫（runtime/learned.db，記著哪個群、從誰的哪一句學的、聽到幾次）；QQ 群寫稿只從本群原句核對真人接話，還需開啟真人樣本和照抄重寫。其他群的 Mai 要開啟「表達習慣」才會選用收錄的說法。關掉就停止收錄和選用本群接話（每 30 則多問一次便宜模型）' },
  'mech:mouth': { group: '她的機制', label: '嘴（QQ 群不套用）：她打字的話送出前，另一個模型照最近的聊天和語料包裡真人的口氣換個說法再送，意思照她寫的（意思不一樣就照舊走出口檢查；她每輪看得到這件事；每則多問模型三次，約慢 2～4 秒；用聲音說的不換）' },
  'mech:planner': { group: '她的機制', label: 'Planner：每一輪先在心裡想、用工具把事做完（這段不傳出去），再另外寫要說出口的話（沒用工具的那輪直接送她想好的那句；用了工具的每輪多問一次模型，回話慢一點；語音頻道的話不分兩段，只問一次）' },
  'mech:claim': { group: '她的機制', label: '說了沒做：她那一輪說已經做了某件事、卻沒用工具做，結束前用一句事實告訴她（補不補她決定；每輪多問一次模型）' },
  
  
  'mech:handnews': { group: '她的機制', label: '群組手邊多放 news、web_search（MaiBot 式；開著＝放）：群組想的那層一開始就接上看新聞、上網查，不用先 tool_search 搜；每輪多帶兩個工具的說明' },
  
  'mech:bybitowner': { group: '她的機制', label: '群組不是你叫她的那批，Bybit 不放手邊（MaiBot 式；開著＝不放）：群組的 Bybit 只有你本人叫她的那批能用，別的批用了程式什麼都不做，但它的說明有五千多字、佔群組一開始接上的工具說明的 46%，每一輪都要送。開著時不是你叫的那批不先接上（找工具那句還列得到，她搜得到）；你叫她的那批照舊，別人叫的那批你中途插話叫她也會補接上。Gemini 當腦時群組第一通多半吃不到快取，這段照全價算，一通約省 NT$0.07；DeepSeek 有快取，差別很小。關掉＝照舊每批都放。改了不用重開' },
  'mech:sideds': { group: '她的機制', label: 'Gemini 或 GPT 當腦時，心情、邊聽邊學、比對「說了沒做」改問 DeepSeek。那次失敗才改問主腦。關掉會跟著主腦，DeepSeek 和 Claude 不受影響。改了不用重開' },
  
  'mech:ownertalk': { group: '她的機制', label: '私訊按需附群聊背景（Mai）：最近 6 小時的長段，首次、有新內容或你在 30 分鐘內叫過她、回覆過她才附。最近 15 分鐘的短段照舊。關掉就每輪都附長段。' },
  'mech:pastcheck': { group: '她的機制', label: '核對對你說的具體往事。首稿有明確時間和動作、紀錄涵蓋那段時間卻未找到出處時，告訴她核對結果。私訊首稿無依據地說你已讀時，也會告訴她紀錄沒有已讀狀態。優先併入原本的改稿，最多多寫一次。' },
  'mech:ownerboard': { group: '她的機制', label: '群聊按需附上你們最近的往來。你本人這一批對她問起剛才的群聊時，補上近一小時群聊前文沒有的往來。明確提到私訊時，只列近一小時最後三輪。指定話題或日期則由舊事查詢處理。' },
  'mech:boardfacts': { group: '她的機制', label: '提到以前的事時先翻原話。群聊只看你本人這一批對她說的話，依你點出的話題、日期和來源找。私訊仍會看你這句提到的人和事。' },
  'mech:boardsift': { group: '她的機制', label: '你只說「上次、之前、還記得、說過」時，照字面找到的舊話先給本機重排模型挑（MaiBot 式；開著＝挑過才擺）：只拿有內容的詞去找、重排模型判斷跟你那句像的才擺、最多 5 行，都不像就不擺；句子裡有「剛剛、剛才」的不翻。關掉＝照字面找到的直接擺（最多 9 行）。上面那個開關關著時這個沒作用' },
  'mech:acquaintances': { group: '她的機制', label: '逐步更新對人的認識。聊滿 3 次後、之後每多 10 次，她能寫下或保留看法。所有人合計每天最多多問模型 10 次。關閉時只更新名單，不再整理或把這份看法帶入聊天。' },
  'mech:ownerday': { group: '她的機制', label: '每天凌晨兩點後整理昨天你跟她的事，每天最多八條，保留原話出處。私訊照舊看前三天。群聊只在你本人對她問整天的事時附對應日期，昨天最多四條、前天最多兩條。指定私訊、群聊、時段或話題就不附整天摘要。' },
  'mech:ownertoday': { group: '她的機制', label: '私訊補上「今天稍早」（MaiBot 式；開著＝整理、擺）：私訊「最近的聊天」只有最後 75 行，聊得密時只涵蓋十幾分鐘。今天比那更早的私訊，每累積 20 行（或有 6 行放了半小時）請便宜的模型併進一份：「約定」（你交代的、說好還沒做完的、她替你做了的）整天最多 12 條，「聊過」只留最近 2 條；你糾正她用詞的請模型不列。擺在私訊想的那層「最近的聊天」前面（連開頭最多約 1,100 字、約 700 詞元；用「你」寫，只有事實）。接在「每天記一份」那一段後面：那顆關著時這一段也不整理、不擺。多花：DeepSeek 一次約一兩千詞元，私訊多的一天幾十次。改了不用重開' },
  'mech:mood': { group: '她的機制', label: '心情：Mai 的私訊和群聊各記她自己的感受，只供工作台畫圖。沒寫時，私訊和群裡叫到她、接她話的那批才另外估計。舊架構與瀏覽內容的心情照舊。' },
  'mech:memory': { group: '她的機制', label: '記憶框架：群裡對她說的話存久一點（存進 memory.db）、同一句話問過好幾次只給最新的、同一段事只給一張卡、你私訊她時附你在群裡跟她說的；關掉就照原本的翻法' },
  'mech:hotwords': { group: '她的機制', label: '常用詞：群裡這半小時好幾個人都在用的詞擺給她看、記下來，之後聊到差不多的事（群組、私訊）再翻出來，她自己也用過的會標出來；只擺事實' },
  'mech:spacesplit': { group: '她的機制', label: '連著發：她一行超過 14 個字時，在中文之間的空格那裡照長度平均分成幾則（每則 14 個字左右、最多 5 則，空格隔開的那幾段不拆開），隔一兩秒連著發（像小雨那樣；英文和數字旁邊的空格不切；14 個字以內整行一則，私訊跟群組一樣）；關掉就照原本只有分行才分則' },
  'mech:follow': { group: '她的機制', label: '話口：她回完話、你 15 秒沒再說話時給她看一眼（她最後一句是在問你的不看）；她自己傳的話 3 分鐘沒新的話、她在群裡說完 1 分鐘沒人接也給她看；接不接她決定（不再先問模型）' },
  'mech:followcount': { group: '她的機制', label: '話口多擺一句：你 15 秒沒再說話、程式給她看一眼時，照實多寫「這 10 分鐘裡，還沒收到回話你就又開口的有幾次」（只擺事實，說不說她決定；嫌她太安靜就關掉，關了不擺這句、不用重開）' },
  
  'mech:followpace': { group: '她的機制', label: '主動接話前提供近期訊息的間隔，供判斷對方是否仍在輸入。' },
  
  'mech:followask': { group: '她的機制', label: '私訊主動接話時，讓寫稿沿用規劃對是否開口的判斷。' },
  
  'mech:missed': { group: '她的機制', label: '在群組訊息中標註有哪些前文因長度等限制未送入。' },
  
  'mech:groupsay': { group: '她的機制', label: '群組規劃選擇回覆後，由寫稿層產生文字。關閉時寫稿層也可選擇不回覆。' },
  
  'mech:groupleft': { group: '她的機制', label: '群組裡她寫回覆時收到的新訊息，另開一輪處理。' },
  
  'mech:toolfacts': { group: '她的機制', label: '私訊規劃時提供最近二十分鐘的工具使用紀錄。' },
  
  'mech:replyagain': { group: '她的機制', label: '允許回覆已經回過的群組訊息。關閉後會先核對是否已經回過。' },
  'mech:urge': { group: '她的機制', label: '潛意識：她閒著時，看有沒有想開口的理由' },
  'mech:recall': { group: '她的機制', label: '自動回憶：你傳話時翻相關的舊記憶給她（她看過的影片、貼文、網頁、小弟查回來的也翻；舊私訊一次最多 3 張）' },
  'mech:associate': { group: '她的機制', label: '聯想：群組每批翻她想起的舊東西（私人的也翻）；群裡在聊、私訊聊完安靜時、語音頻道冷場時，潛意識看她會不會突然想起以前的事（群組一天最多 10 次、私訊 10 次、語音 10 次）' },
  'mech:meme': { group: '她的機制', label: '梗百科附註：聽到的話（私訊、語音頻道、群組）裡有人用了梗，把那條梗附給她（本機重排模型確認過才附，分數在邊緣的再問一次便宜的模型；含本機補充詞條）。MaiBot 式擺在想的那層的告示板：群組這批裡人說的話（整理那行不算）、你傳來的那句有人用了才擺（2026-12-10）；告示板那份只問本機重排模型、不問便宜的模型（有對到標題的那幾輪多等約 0.1 秒，重排卡住最多等 3 秒），詞庫的別名三個字以上的也比（kskbl）；告示板那份那個梗出現就擺、不等十分鐘（2026-12-19：告示板每輪重組，擺過一次就看不到了；附在話後面的照舊十分鐘內不重複）；快速思考開著也照查；重排模型沒開就查不出來' },
  'mech:lexicon': { group: '她的機制', label: '詞表附註：她用 lexicon 記的暱稱、外號、黑話、新梗，有人說到就把她記的那一條附在那批後面（同一條半小時內不重複）；MaiBot 式擺在想的那層的告示板（2026-12-10），告示板那份那個詞出現就擺、不等半小時（2026-12-19：告示板每輪重組，擺過一次就看不到了）；你在工作台「學習與記憶 → 詞表」自己加的也算，擺給她看時寫成「星夢在工作台加進你詞表的詞」（2026-12-19）；關掉只是不附，她記的、你加的照留' },
  'mech:qqmention': { group: '她的機制', label: 'QQ 群聊的名字提示。只提到她的名字，沒有標記或引用時，顯示「提到你的名字」。關閉後沿用「叫你」。各個腦共用，下一批生效，不改叫醒、指令權限或模型呼叫次數。' },
  'mech:photorecall': { group: '她的機制', label: '近期圖片回看（QQ）。同群直接問她、或你本人私訊明確追問時，這輪沒有新圖或引圖，才補一張 10 分鐘內能核對的原圖。會增加這輪的圖片用量，不另問模型。' },
  'mech:ownerrecent': { group: '她的機制', label: '同群近期對話（Mai）。你本人在群裡對她說話時，從這個群近 6 小時的原話補回她眼前沒看到的幾句，最多 600 字。只列橋接核對過的本人原話，重新起頭之前的不列。接續重要近況時，寫稿也可用一句原話替換較早的群聊，不增加字數。每個腦可分開關閉，需要開啟記憶框架。' },
  
  'mech:callback': { group: '她的機制', label: '在群組補入近期談過的同群內容，讓規劃層核對接話來源。' },
  
  'mech:viaself': { group: '她的機制', label: 'QQ 群：你登入她的帳號打的字，當成你說的給她聽（開著＝算）。要先在 SnowLuma 管理頁把 ws-default 的「上報自身訊息」打開，她帳號發出去的訊息才會送回橋接；沒開的話這顆開著也收不到。橋接把她的程式自己送的濾掉（對訊息號、對兩分鐘內剛送出去的字；橋接剛重開的十分鐘內再對群組紀錄裡她剛說過的字），都對不到的才算你打的；剛連上、剛有一則送出沒成的那一分鐘分不出來的不算；沒打字的（圖、表情包、語音、檔案）、「#sl」和它的狀態回覆不算。算你打的那幾則在群組裡標成「星夢」：她聽得到、叫她名字或回她的程式發的那則就算叫她（立刻給她）、糾正和讚照記；你沒叫她、也沒提到她的那幾則不會另外叫她看，除非碰到她在意的事或她設的字；其他的照她設的機率偶爾看一眼，沒擲中就跟著下一批一起給她（2026-12-19：你多半是在跟群友說話，不是每一則都在對她說；你自己帳號說的話也照這個規則，跟這顆開關開不開無關）；告示板另外擺一句事實，說哪幾則是從她的帳號發出去的、群友看到的發話人是她。給不給主人權限看下一顆開關；那一顆關著時不給主人權限：群組下單、問她私訊那邊的事、文件分享照舊只認你自己的帳號，認識名單也不算。關掉＝她帳號發出去的一律不給她看（跟以前一樣），橋接照樣判、在 qq.log 寫一行「（開關關著，沒給她）」，可以先這樣跑一陣子看判得對不對。不問模型、不花額度；改了不用重開' },
  
  'mech:viaselfowner': { group: '她的機制', label: 'QQ 群：你登入她的帳號打的字，給主人權限（開著＝給）。上一顆判定是你打的那幾則，同時帶上「橋接認出是你本人」的標記，也帶你的 QQ 號，跟你用自己帳號說的一樣：你叫她的那一批能用群組的 Bybit（照樣受 Bybit 頁的開關和上限擋著）、能在群裡排鬧鐘和休息、你問起私訊那邊的事會擺、文件分享、當輪糾正聚焦、翻記憶帶私訊背景、點歌、認識名單算成跟你的往來。兩種情況不給：你打的字跟她十分鐘內在同一個群說過的一模一樣（怕是她自己的話被認錯）、群組紀錄檔那一刻讀不到。要知道的事：開著的時候，能登入她 QQ 帳號的人在群裡打字就等於你本人；她的帳號要是被別人登入，把這顆關掉。關掉＝那幾則只帶「星夢」這個名字（她照樣聽得到、叫她照樣回、糾正和讚照記），下單和私訊那邊的事只認你自己的帳號。改了不用重開' },
  'mech:react': { group: '她的機制', label: '語音頻道邊聽邊先反應：你還在講，她聽到前半句就自己決定要不要先出一聲，你一停就聽到' },
  'mech:interject': { group: '她的機制', label: '語音頻道插話時機和冷場：冷場時（頻道裡還有別人）安靜 30 秒、2 分、5 分、之後每 10 分鐘告訴她一次（別人沒再講話最多 5 次，2026-11-18）；頻道安靜 2 秒（3 分鐘內有人講過話），程式告訴她有空檔、附上剛才大家說的，要不要插話她決定，不經過潛意識（一分鐘最多一次、十分鐘最多 4 次，每次多問一次模型）' },
  'mech:voicejudge': { group: '她的機制', label: '語音頻道讀空氣：沒叫她名字的話（和頻道安靜下來時）先給她的潛意識聽，判斷要不要叫她；叫的時候附一兩句事實，不叫的先收著、下次叫她時一起給（每批多問一次便宜模型，約 1 秒）' },
  'mech:times': { group: '她的機制', label: '時間詞：你說昨天、上禮拜五時，翻那天的原話給她' },
  'mech:look': { group: '她的機制', label: '舊版私訊預聽已停用。保留舊設定，不再另外轉字。' },
  
  'mech:nativevideo': { group: '她的機制', label: '附上影片和 B 站片段，包含影片原音。關閉後不附影片，也不開啟 B 站畫面。' },
  'mech:nativeaudio': { group: '她的機制', label: '用 Gemini 聽語音、音檔與音樂，含小弟。歌名、節拍是估計。關閉後不附獨立音檔。' },
  'mech:officialmedia': { group: '她的機制', label: '官方視聽。含圖片、動圖、影片、語音或音樂的回合，會把附件和這輪上下文一起交給 Google 官方 Gemini 處理，包含群聊和已開放的好友。主腦選 GPT 時，後續純文字寫稿與改稿交回 GPT。小弟會另外送附件或桌面截圖和交代給 Google，只拿回文字。純文字仍用選定的腦。關閉後不附媒體。已開放的 QQ 好友語音在本輪處理完後仍會於本機轉字，留在該好友紀錄供後續聊天和已開啟的「認識」使用。' },
  'mech:afterChat': { group: '她的機制', label: '你聊完走開 15 分鐘，她醒一次' },
  'mech:praise': { group: '她的機制', label: '讚：你對她哪一句說讚（回覆她那句，整句只打「讚」「好活」「這句可以」「神了」「絕了」「笑死」「哈哈哈」「有活人感」這種；私訊就接在她那句後面說），程式把她那句記下來，之後每輪挑 3 句擺給她看、當她自己的例子（記在 praises.json；單獨一個「6」「樂」不算）' },
  'mech:quiz': { group: '她的機制', label: '記你糾正她的話，供下次回覆前核對。' },
  
  'mech:tradelearn': { group: '她的機制', label: '交易版糾正清單：你糾正她交易的話（策略、下單操作；私訊和群裡對她說的都算）程式另外記一份，不混進說話那份、不進聊天的告示板，只在她看帳戶和要下單時擺給她看。開新倉的單分兩步：第一次不送出，先回這張單、她自己的策略和你糾正過的話，10 分鐘內她再確認一次才送出（平倉、撤單、只減倉的單照舊）。記的在工作台「學習與記憶」的「交易上糾正過的」，記錯的可以刪。關掉＝不記、不擺、下單照舊一次送出' },
  
  'mech:watch': { group: '她的機制', label: '盯盤：她用 bybit watch 自己設條件（碰到某價、進到某區間、某週期收盤在某價上下、某週期出現轉向或突破），程式每分鐘拿 Bybit 公開行情比一次，碰到就從私訊那邊叫醒她一次（她在休息就等她醒），只寫碰到了什麼，條件是她定的。關掉＝不看也不叫（她設的照樣算時間，到期就失效），她看帳戶時會寫你關掉了。看行情不花錢；叫醒的那一輪照大腦算錢。改了不用重開。' },
  'mech:calendar': { group: '她的機制', label: '經濟日曆：每小時從 TradingView 經濟日曆抓一次重要度最高的數據和事件（美國、歐元區、英國、日本、中國；公布後補實際值），她看帳戶、下單第一步時附過去 12 小時和接下來 24 小時的。關掉＝不抓也不附。不花模型額度。改了不用重開。' },
  'mech:digest': { group: '她的機制', label: '每天群組整理：凌晨 2 點後把前一天每個群整理成幾段事實（聊了什麼、她說了什麼、別人怎麼回她、語氣），存在 live/群組整理/，她下次醒來告訴她一次；每個群另外累積一份「這個群的人怎麼講話」在 live/群組語氣/，她當天第一次自己醒來時給全文；記什麼、學不學由她決定（每天約問便宜模型幾次）' },
  'mech:free': { group: '她的機制', label: '自己玩（次數和時段是她自己定的；這裡只是你臨時關掉，不改她定的數字）' },
  'mech:auRsi': { group: '她的機制', label: 'Among Us 對局回顧（統計真人局公開結果，同局面最多回顧三次，關閉即停止收集和回顧）' },
  'mech:auIdle': { group: '她的機制', label: 'Among Us：她下過目標之後身體又站著 30 秒，每次都叫醒她（關掉＝每一局只叫第一次，之後的記著）' },
}













export const PER_BRAIN = ['mech:fixasis', 'mech:bold', 'mech:curse', 'mech:voice', 'mech:habits', 'mech:nocopy', 'mech:echoasis', 'mech:stock', 'mech:lessonkey', 'mech:script', 'mech:prebybit', 'mech:groupsay', 'mech:groupleft', 'mech:replyagain', 'mech:toolfacts', 'mech:callback', 'mech:ownerrecent']






export const GEMINI_FIRST = { off: ['mech:bold', 'mech:curse', 'mech:habits', 'mech:prebybit', 'mech:groupsay', 'mech:groupleft', 'mech:replyagain'], on: [] }

const GEMINI_SEEN_0 = ['mech:bold', 'mech:curse']


function readSwitches(file = SWITCHES_FILE) {
  const list = (a) => new Set(Array.isArray(a) ? a.filter((k) => typeof k === 'string') : [])
  let d = {}
  if (!(file === SWITCHES_FILE && process.env.NODE_TEST_CONTEXT)) { try { d = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {} } catch { /* 公開版省略內部註記 */ } }
  const saved = Boolean(d.gemini) && typeof d.gemini === 'object', g = saved ? d.gemini : GEMINI_FIRST
  const gemini = { off: list(g.off), on: list(g.on) }
  
  
  
  if (saved) { const seen = list(Array.isArray(g.seen) ? g.seen : GEMINI_SEEN_0); for (const k of GEMINI_FIRST.off) if (!seen.has(k) && !gemini.on.has(k)) gemini.off.add(k) }
  
  const claude = { off: list(d.claude?.off), on: list(d.claude?.on) }
  const gpt = { off: list(d.gpt?.off ?? GEMINI_FIRST.off), on: list(d.gpt?.on) }
  return { off: list(d.off), gemini, saved, claude, gpt, boardClosed: Number(d.boardClosed) || 0 }
}

export function readOff(file = SWITCHES_FILE) { return readSwitches(file).off }

const brainOf = (off) => off.has('brain:nogpt') ? 'GPT' : (!off.has('brain:deepseek') ? 'DeepSeek' : off.has('brain:gemini') ? 'Claude' : 'Gemini')


export const waysOf = (file = SWITCHES_FILE) => brainOf(readSwitches(file).off)

function brainPrefs(key, {off,gpt,gemini,claude}) {
  const w = brainOf(off)
  if (w === 'GPT' && (key !== 'mech:fixasis' || gpt.off.has(key) || gpt.on.has(key))) return gpt
  return w === 'Claude' ? claude : gemini
}


export function isOn(key, file = SWITCHES_FILE, grantedAt = Infinity) {
  const settings = readSwitches(file), {off,boardClosed} = settings
  const mine = brainOf(off) === 'DeepSeek' ? null : brainPrefs(key,settings)
  if (key === 'mech:ownerboard' && boardClosed && grantedAt <= boardClosed) return false
  if (PER_BRAIN.includes(key) && mine) { if (mine.off.has(key)) return false; if (mine.on.has(key)) return true }
  return !off.has(key)
}

export function differs(key, file = SWITCHES_FILE) {
  const settings = readSwitches(file), {off} = settings, other = brainPrefs(key,settings)
  return PER_BRAIN.includes(key) && (other.off.has(key) ? !off.has(key) : other.on.has(key) && off.has(key))
}


export function setSwitch(key, on, file = SWITCHES_FILE) {
  if (!SWITCHES[key]) return { ok: false, note: `沒有「${key}」這個開關。` }
  const { off, gemini, saved, claude, gpt, boardClosed } = readSwitches(file), w = brainOf(off)
  const mine = PER_BRAIN.includes(key) && w !== 'DeepSeek' ? (w === 'GPT' ? gpt : w === 'Gemini' ? gemini : claude) : null
  
  const keepGemini = key === 'mech:ownerrecent' && !mine && on === off.has(key)
  if (mine) {
    mine.off.delete(key); mine.on.delete(key)
    
    if (on === off.has(key) || (mine === gpt && key === 'mech:fixasis')) (on ? mine.on : mine.off).add(key)
  }
  else {
    
    
    
    if (PER_BRAIN.includes(key) && on === off.has(key)) {
      for (const other of keepGemini ? [claude, gemini, gpt] : [claude, gpt]) {
        if (other === gpt && key === 'mech:fixasis') continue
        if (!other.off.has(key) && !other.on.has(key)) (off.has(key) ? other.off : other.on).add(key)
      }
    }
    if (on) off.delete(key); else off.add(key)
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  
  
  
  const both = (x) => ({ off: [...x.off].sort(), on: [...x.on].sort() })
  
  const closed = key === 'mech:ownerboard' && !on ? Date.now() : boardClosed
  const text = `${JSON.stringify({ off: [...off].sort(), ...(closed && { boardClosed: closed }), ...(mine === gemini || saved || keepGemini ? { gemini: { ...both(gemini), seen: [...GEMINI_FIRST.off].sort() } } : {}), ...(claude.off.size || claude.on.size ? { claude: both(claude) } : {}), ...(mine===gpt || gpt.on.size || gpt.off.size!==GEMINI_FIRST.off.length || GEMINI_FIRST.off.some(k=>!gpt.off.has(k)) ? {gpt:both(gpt)} : {}) }, null, 2)}\n`
  
  
  const tmp = `${file}.${process.pid}.tmp`
  try { fs.writeFileSync(tmp, text, { mode: 0o600 }); fs.renameSync(tmp, file) } catch { fs.writeFileSync(file, text, { mode: 0o600 }); try { fs.rmSync(tmp, { force: true }) } catch { /* 公開版省略內部註記 */ } }
  return { ok: true, note: `${on ? '打開了' : '關掉了'}${mine ? `（${w} 那一份）` : ''}：${SWITCHES[key].label}。她下一次開口就生效。` }
}
