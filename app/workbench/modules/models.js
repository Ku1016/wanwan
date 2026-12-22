










import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import Anthropic from '@anthropic-ai/sdk';
import { GPT } from '../../dsh-bridge/lib/gpt.js';
import { CLAUDE, CLAUDE_MODELS } from '../../dsh-bridge/lib/claude.js';
import { brain, GEMINI, GEMINI_MODELS, MIND } from '../../dsh-bridge/lib/mind.js';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';
import { chatConfig, RERANK } from '../../dsh-bridge/lib/recall.js';
import { isOn, setSwitch, waysOf } from '../../dsh-bridge/lib/settings.js';
import { EMBED_MODEL, EMBED_URL } from '../../dsh-bridge/lib/related.js';
import { singPaths } from '../../scripts/sing-job.js';
import { writeEnvKeys } from '../../src/providers/bybit.js';
import { VOICE_URL } from '../../src/providers/voice.js';
import { gpuMemory, listProcs, serviceItem } from '../procs.js';
import { herModel, listModels } from './sing.js';


export const MODELS = { singRows: 6, askMs: 700, askTtlMs: 5000, keyMs: 10_000 };


const GEMINI_KEY_RE = /^(?!sk-)[\w.-]{20,200}$/;

const liveRoot = (ctx) => (ctx.bridgeDir === BRIDGE_DIR ? ctx.root : null);




export async function saveGeminiKey(ctx, values = {}, { root = liveRoot(ctx), fetchFn = fetch } = {}) {
  if (!root) return { ok: false, note: '這是測試用的暫存資料夾，不寫 .env。' };
  const key = String(values?.key ?? '').trim();
  if (!GEMINI_KEY_RE.test(key)) return { ok: false, note: '要貼 Google AI Studio 給的 API 金鑰（AIza 開頭那一串；前後的空白會自動拿掉）。' };
  let note = 'Gemini 的金鑰接上了（Google 說這組可以用）';
  try {
    const res = await fetchFn(`${GEMINI.url}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(MODELS.keyMs) });
    if ([400, 401, 403].includes(res.status)) {
      const t = await res.text(), why = /"message":\s*"([^"]*)"/.exec(t)?.[1] ?? t;
      return { ok: false, note: `沒有存：Google 說這組不行（${res.status}）——${why.replaceAll(key, '…').slice(0, 200)}` };
    }
    if (!res.ok) note = `存起來了，但現在問不到 Google，還不知道這組對不對（Google 回 ${res.status}）`;
  } catch (err) { note = `存起來了，但現在問不到 Google，還不知道這組對不對（${String(err?.message ?? err).slice(0, 100)}）`; }
  writeEnvKeys(root, { GEMINI_API_KEY: key }, GEMINI_KEY_RE);
  return { ok: true, note: `${note}${waysOf(ctx.switchesFile)!=='Gemini' ? `；要她用 Gemini，把上面 ${GEMINI.model} 那顆開關打開` : '，她下一次問模型就用 Gemini'}。` };
}


const CLAUDE_KEY_RE = /^sk-ant-[\w-]{20,300}$/;


export async function saveClaudeKey(ctx, values = {}, { root = liveRoot(ctx), fetchFn } = {}) {
  if (!root) return { ok: false, note: '這是測試用的暫存資料夾，不寫 .env。' };
  const key = String(values?.claude ?? '').trim(); 
  if (!CLAUDE_KEY_RE.test(key)) return { ok: false, note: '要貼 Claude Console 給的 API 金鑰（sk-ant- 開頭那一串；前後的空白會自動拿掉）。' };
  let note = 'Claude 的金鑰接上了（Anthropic 說這組可以用）';
  try { await new Anthropic({ apiKey: key, authToken: null, baseURL: CLAUDE.url, maxRetries: 0, timeout: MODELS.keyMs, ...(fetchFn ? { fetch: fetchFn } : {}) }).models.list(); } catch (err) {
    const why = String(err?.message ?? err).replaceAll(key, '…');
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return { ok: false, note: `沒有存：Anthropic 說這組不行（${err.status}）——${why.slice(0, 200)}` };
    note = `存起來了，但現在問不到 Anthropic，還不知道這組對不對（${why.slice(0, 100)}）`;
  }
  writeEnvKeys(root, { CLAUDE_API_KEY: key }, CLAUDE_KEY_RE);
  return { ok: true, note: `${note}${waysOf(ctx.switchesFile) === 'Claude' ? '，她下一次問模型就用 Claude' : '；要她用 Claude，按上面 Sonnet 或 Haiku 那列的開關'}。` };
}


const GPT_KEY_RE = /^sk-(?!(?:admin|ant)-)[\w-]{20,400}$/;
export async function saveGptKey(ctx, values = {}, { root = liveRoot(ctx), fetchFn = fetch } = {}) {
  if (!root) return {ok:false,note:'測試資料夾不會存金鑰。'};
  const key=String(values.gpt??'').trim();
  if (!GPT_KEY_RE.test(key)) return {ok:false,note:'請填 OpenAI 專案 API 金鑰。這裡不接受組織管理金鑰。'};
  try {
    const r=await fetchFn(GPT.url+'/models/'+GPT.model,{headers:{authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(MODELS.keyMs)});
    if (!r.ok || (await r.json()).id!==GPT.model) return {ok:false,note:'無法核對 GPT-6.3 Astra 存取權。原設定保留。'};
    writeEnvKeys(root,{GPT_API_KEY:key},GPT_KEY_RE);
  } catch { return {ok:false,note:'無法核對或儲存 OpenAI 金鑰，請稍後再試。'}; }
  return {ok:true,note:'已存 OpenAI 金鑰。模型清單已確認，實際呼叫以專案權限和額度為準。'};
}


export function useBrain(ctx, use) {
  const want = { deepseek: [true, null, null, null], '3.6': [false, true, true, null], '3.8': [false, true, false, null], sonnet: [false, false, null, true], haiku: [false, false, null, false] }[use];
  if (use === 'gpt') {
    const result=setSwitch('brain:nogpt',false,ctx.switchesFile);
    return result.ok ? {ok:true,note:`大腦換成 GPT-6.3 Astra（${GPT.model}），她下一次問模型就換。`} : result;
  }
  if (!Array.isArray(want)) return {ok:false,note:'請從主腦清單選擇模型。'};
  ['brain:deepseek', 'brain:gemini', 'brain:gemini36', 'brain:sonnet'].forEach((key, i) => { if (want[i] !== null) setSwitch(key, want[i], ctx.switchesFile); });
  if (!isOn('brain:nogpt',ctx.switchesFile)) setSwitch('brain:nogpt',true,ctx.switchesFile);
  return { ok: true, note: `大腦換成 ${use === 'deepseek' ? `DeepSeek（${MIND.model}）` : CLAUDE_MODELS[use] ? `${CLAUDE_MODELS[use].name}（${CLAUDE_MODELS[use].model}）` : `Gemini ${use} Flash（${GEMINI_MODELS[use].model}）`}，她下一次問模型就換。` };
}


const asked = new Map();
async function ask(url) {
  const hit = asked.get(url), now = Date.now();
  if (hit && now - hit.at < MODELS.askTtlMs) return hit.json;
  let json = null;
  try { const r = await fetch(url, { signal: AbortSignal.timeout(MODELS.askMs) }); json = r.ok ? await r.json() : null; } catch { /* 公開版省略內部註記 */ }
  asked.set(url, { at: now, json });
  return json;
}



export const LMS_EXE = path.join(os.homedir(), '.cache', 'lm-studio', 'bin', 'lms.exe');
const LM_MODELS = EMBED_URL.replace(/\/embeddings$/, '/models');
const RR_MODELS = RERANK.url.replace(/\/rerank$/, '/models'); 
const execAsync = promisify(execFile);



export async function switchEmbed(on, { exe = LMS_EXE, run = (file, args) => execAsync(file, args, { windowsHide: true, timeout: 30_000 }) } = {}) {
  if (!fs.existsSync(exe)) return { ok: false, note: `找不到 LM Studio 的 lms 指令（${exe}），要到 LM Studio 的開發者頁自己${on ? '開' : '關'}伺服器。` };
  try {
    if (on) await run(exe, ['server', 'start', '--port', new URL(EMBED_URL).port]);
    else { await run(exe, ['server', 'stop']); await run(exe, ['unload', EMBED_MODEL]).catch(() => {}); }
  } catch (err) {
    
    const why = String(err?.stderr || err?.stdout || err?.message || err).replace(/\x1b\[[\d;]*m/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
    return { ok: false, note: `LM Studio 的伺服器沒有${on ? '開' : '關'}成：${why.slice(0, 160)}` };
  }
  asked.delete(LM_MODELS); 
  return { ok: true, note: on ? 'LM Studio 的伺服器開了，她下一次翻舊記憶就用得到（第一次會多等一兩秒載入模型）。' : 'LM Studio 的伺服器關了、向量模型卸下來了：她翻不到舊記憶，照字面找的不受影響。' };
}



const pyDefault = (file, re, fallback) => { try { return fs.readFileSync(file, 'utf8').match(re)?.[1] ?? fallback; } catch { return fallback; } };



export const downChips = ({ lmOn, rerankOn, rrOn }) => [
  ...(lmOn ? [] : [{ label: '記憶向量', value: '沒開', tone: 'bad' }]),
  ...(rrOn ? [] : [{ label: '記憶重排', value: rerankOn ? '沒回應' : '沒開', tone: 'bad' }]),
];


const card = (id, list, now) => {
  const it = serviceItem(id, list, now);
  return { on: it.on, state: it.note?.startsWith('正在開') ? '正在開' : it.on ? '開著' : '沒開', tone: it.on ? 'ok' : 'off', ...(it.note ? { note: it.note } : {}), ...(it.button ? { switch: true, button: { ...it.button, m: 'status' } } : {}) };
};

export default {
  id: 'models', title: '模型管理：她用到的模型，照用途一張卡', order: 12,
  
  async data(ctx, { procs = listProcs, gpu = gpuMemory, health = () => ask(`${VOICE_URL}/health`), lm = () => ask(LM_MODELS), rr = () => ask(RR_MODELS),
    sing = () => { const p = singPaths(); return { models: listModels(p), her: herModel(p) }; },
    py = (file, re, fallback) => pyDefault(path.join(ctx.root, 'voice', file), re, fallback), gemini, claude, gpt } = {}) {
    const now = ctx.now();
    
    const g = gemini ? gemini() : liveRoot(ctx) ? chatConfig('GEMINI', GEMINI.url) : null;
    const k = claude ? claude() : liveRoot(ctx) ? chatConfig('CLAUDE', CLAUDE.url) : null;
    const o = gpt ? gpt() : liveRoot(ctx) ? chatConfig('GPT', GPT.url) : null;
    const want = waysOf(ctx.switchesFile), gem = brain({file:ctx.switchesFile,gemini:()=>g,claude:()=>k,gpt:()=>o}).name !== 'DeepSeek';
    const use38 = !isOn('brain:gemini36', ctx.switchesFile); 
    
    const chosen = want==='GPT' ? 'gpt' : want==='DeepSeek' ? 'deepseek' : want==='Claude' ? (isOn('brain:sonnet', ctx.switchesFile) ? 'sonnet' : 'haiku') : use38 ? '3.8' : '3.6', NO_KEY = '.env 還沒有 GEMINI_API_KEY（在「模型」頁的金鑰那格貼），現在照舊用 DeepSeek';
    const NO_CLAUDE = '.env 還沒有 CLAUDE_API_KEY（在「模型」頁的金鑰那格貼），現在照舊用 DeepSeek', SPEND = '花的是 Ultra 方案每期 200 美元的 API 額度（Sonnet、Haiku 共用，「用量和花費」頁看得到這期用了多少、剩多少）；出錯、額度用完、拒答的那一次自動改問 DeepSeek';
    const rowOf = (use, label) => ({ state: chosen === use ? (gem ? '她現在用' : '沒有金鑰') : '沒在用', tone: chosen === use ? (gem ? 'ok' : 'warn') : 'off', on: chosen === use, switch: true, button: { label: chosen === use ? '換回 DeepSeek' : label, action: 'brain', args: { use: chosen === use ? 'deepseek' : use } } });
    const list = await procs().catch(() => []);
    const voice = card('voice', list, now), rerank = card('reranker', list, now), dsh = card('dsh', list, now);
    const h = voice.on ? await health().catch(() => null) : null;
    const lmOn = Boolean(await lm().catch(() => null));
    
    const rrOn = Boolean(await rr().catch(() => null)) || rerank.state === '正在開';
    const vram = await gpu().catch(() => null);
    const s = (() => { try { return sing(); } catch { return { models: [], her: undefined }; } })();
    
    const songs = [...s.models].sort((a, b) => Number(b.value === s.her?.value) - Number(a.value === s.her?.value));
    const ready = (ok) => (!voice.on ? { state: '沒開', tone: 'off' } : ok ? { state: '好了', tone: 'ok' } : { state: '還在載入', tone: 'warn' });
    
    const failed = !h?.speak && h?.speakError ? { state: '合成失敗', tone: 'bad' } : null;
    if (failed) Object.assign(voice, failed, { note: `${h.speakError}，詳見 logs/voice.log 和 logs/cosyvoice.log。` });
    const tts = h?.tts === 'voxcpm' ? 'VoxCPM2 → samplevoice RVC' : `CosyVoice 3（${py('cosyvoice_server.py', /CV_MODEL",\s*"[^"]*\/([^"/]+)"/, '她自己的聲音')}）`;
    return { summary: downChips({ lmOn, rerankOn: rerank.on, rrOn }), blocks: [
      { type: 'providers', items: [
        { name: '大腦', kind: '雲端', by: 'DeepSeek、Google、Anthropic、OpenAI', link: { label: '用量和花費', page: 'usage' }, rows: [
          { name: MIND.model, tags: ['語言模型'], note: '想、開口、判斷翻到的記憶有沒有關，都問它', ...(gem ? {} : { state: '她現在用', tone: 'ok' }), on: chosen === 'deepseek', switch: true, button: { label: chosen === 'deepseek' ? '用著' : '換回 DeepSeek', action: 'brain', args: { use: 'deepseek' } } },
          { name: '小弟的模型', tags: ['在 DSH 裡設定'], state: dsh.state, tone: dsh.tone },
          
          { name: GEMINI.model, tags: ['語言模型', 'Google'], note: chosen === '3.6' && !gem ? NO_KEY : '開著＝她想事情、開口改問 Gemini 3.6 Flash，潛意識那些判斷照舊問 DeepSeek；切了她下一次問模型就換；Gemini 出錯（金鑰失效、額度用完）的那一次自動改問 DeepSeek',
            ...rowOf('3.6', '換成 3.6') },
          { name: GEMINI_MODELS['3.8'].model, tags: ['語言模型', 'Google'], note: chosen === '3.8' && !gem ? NO_KEY : '使用 Gemini 3.8 Flash 規劃和寫稿。開關與 DeepSeek 設定分開。',
            ...rowOf('3.8', '換成 3.8') },
          
          { name: CLAUDE_MODELS.sonnet.model, tags: ['語言模型', 'Anthropic'], note: chosen === 'sonnet' && !gem ? NO_CLAUDE : `開著＝她想事情、開口改問 Claude Sonnet 5.5（思考 low），潛意識那些判斷照舊問 DeepSeek；記憶四個腦共用。${SPEND}`,
            ...rowOf('sonnet', '換成 Sonnet') },
          { name: CLAUDE_MODELS.haiku.model, tags: ['語言模型', 'Anthropic'], note: chosen === 'haiku' && !gem ? NO_CLAUDE : `開著＝她想事情、開口改問 Claude Haiku 5.5（思考 low；每百萬詞元輸入 $0.10、輸出 $0.50，約 Sonnet 的 1/20），潛意識那些判斷照舊問 DeepSeek；記憶四個腦共用。${SPEND}`,
            ...rowOf('haiku', '換成 Haiku') },
          { name:GPT.model, tags:['語言模型','OpenAI'], note:(chosen==='gpt'&&!o?'還沒有 GPT 金鑰，目前使用 DeepSeek。':'')+
            '思考 low。OpenAI API 另計費，每百萬詞元輸入 US$8、快取讀 $0.40、寫入 $10（30 分鐘）或 $20（12 小時）、輸出 $40。輸入超過 27.2 萬時整次輸入與快取加倍，輸出 $60。附件交給 Gemini，文字請求失敗時改問 DeepSeek。',
            ...rowOf('gpt','換成 GPT') },
        ],
        
        form: { title: `Gemini 的金鑰：${g ? '已經存了一組，要換就貼新的' : '還沒有'}。在 Google AI Studio 建好貼上，先問 Google 這組對不對，對了才存進 .env；存了不會再顯示出來`, action: 'gemini-key', submit: g ? '換這組' : '存起來', fields: [
          { key: 'key', label: 'Gemini API 金鑰', type: 'password' },
        ] },
        
        
        forms: [{ title: `Claude 的金鑰：${k ? '已經存了一組，要換就貼新的' : '還沒有'}。在 Claude Console 連到 Ultra 方案的那個組織建好貼上，先問 Anthropic 這組對不對，對了才存進 .env；存了不會再顯示出來`, action: 'claude-key', submit: k ? '換這組' : '存起來', fields: [
          { key: 'claude', label: 'Claude API 金鑰', type: 'password' },
        ] }, {title:`GPT 的金鑰：${o?'已設定，換新時才需要填寫':'未設定'}。只查官方模型權限，不會發送聊天內容。`,
          action:'gpt-key',submit:o?'換這組':'存起來',fields:[{key:'gpt',label:'OpenAI 專案 API 金鑰',type:'password'}]}] },
        { name: '聲音', kind: '本機', by: '語音服務', ...voice, rows: [
          { name: tts, tags: ['說話'], ...(failed ?? ready(h?.speak)) },
          { name: py('server.py', /\{NANO\}\/(Fun-ASR-[\w.-]+)"/, 'Fun-ASR-Nano'), tags: ['聽寫'], ...ready(h?.listen) },
          { name: 'fsmn-vad', tags: ['切出有人講話的段', '跑 CPU'], ...ready(h?.listen) },
          { name: 'CAM++', tags: ['認是不是星夢', '跑 CPU'], ...(voice.on && h ? (h.voiceprint ? { state: '聲紋錄好了', tone: 'ok' } : { state: '還沒錄聲紋', tone: 'warn' }) : { state: '沒開', tone: 'off' }) },
        ] },
        { name: '唱歌', kind: '本機', by: 'RVC', link: { label: '到唱歌頁', page: 'sing' }, empty: '唱歌的資料夾裡還沒有模型。', count: `${songs.length} 個模型`, rows: [
          ...songs.slice(0, MODELS.singRows).map((m) => ({ name: m.label, tags: [m.kind === 'rvc' ? 'RVC' : 'so-vits', ...(m.index ? [`index：${path.basename(m.index)}`] : [])], ...(m.value === s.her?.value ? { state: '她現在用', tone: 'ok' } : {}) })),
          ...(songs.length > MODELS.singRows ? [{ name: `還有 ${songs.length - MODELS.singRows} 個`, tags: ['全部在唱歌頁的選單裡'] }] : []),
        ] },
        { name: '記憶', kind: '本機', by: 'LM Studio、llama-server', rows: [
          
          { name: EMBED_MODEL, tags: ['文字向量', 'LM Studio'], state: lmOn ? '開著' : '沒開', tone: lmOn ? 'ok' : 'off', ...(lmOn ? {} : { note: 'LM Studio 沒開時翻不到舊記憶；它的伺服器不會跟著 LM Studio 視窗自己開，用這一列的開關開' }),
            on: lmOn, switch: true, button: lmOn ? { label: '停掉', action: 'embed', args: { on: false }, tone: 'danger' } : { label: '開起來', action: 'embed', args: { on: true } } },
          
          { name: RERANK.model, tags: ['重排'], ...rerank, ...(rerank.on && !rrOn ? { state: '沒回應', tone: 'warn', note: '程序開著，可是問不到它（還在載入模型，或卡住了）；一直這樣就停掉再開' } : {}) },
        ] },
      ] },
      ...(vram ? [{ type: 'cards', title: '顯示卡', items: [{ label: '顯示卡記憶體', value: `${(vram.used / 1024).toFixed(1)}／${(vram.total / 1024).toFixed(1)} GB`, tone: vram.used / vram.total > 0.85 ? 'warn' : '', note: voice.on ? '她的聲音的模型在裡面，停掉聲音會放出來' : '她的聲音沒有佔用' }] }] : []),
    ] };
  },
  actions: [{ id: 'gemini-key', label: 'Gemini 的金鑰', run: (ctx, { values } = {}) => saveGeminiKey(ctx, values) }, { id: 'claude-key', label: 'Claude 的金鑰', run: (ctx, { values } = {}) => saveClaudeKey(ctx, values) }, { id:'gpt-key',label:'GPT 的金鑰',run:(ctx,{values}={})=>saveGptKey(ctx,values) }, { id: 'brain', label: '大腦用哪個', run: (ctx, args = {}) => useBrain(ctx, args.use) },
    { id: 'embed', label: '向量模型（LM Studio 的伺服器）', run: (ctx, args = {}) => switchEmbed(args.on === true) }],
};
