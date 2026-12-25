

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fromGemini, GEMINI_NATIVE, schemaOf, toGemini } from '../dsh-bridge/lib/gemini.js';
import { fitMedia, forBrain, hearPaths, nativeOn, NATIVE, plainMedia, swapOld, viewCount, viewParts, withPics, withViews } from '../dsh-bridge/lib/vision.js';
import { askModel, seeImageTool } from '../dsh-bridge/lib/mind.js';
import { biliTool, createWatcher } from '../dsh-bridge/lib/bili.js';
import { createBili } from '../src/providers/bili.js';
import { hearPcm } from '../dsh-bridge/lib/ears-direct.js';
import { SWITCHES } from '../dsh-bridge/lib/settings.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'native-'));
const slash = (p) => p.split(path.sep).join('/');
const img = { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/' } };

function fakeAv({ sec = 12, audio = true } = {}) {
  const calls = [];
  const run = (cmd, args, _opts, cb) => {
    calls.push([cmd, args]);
    if (cmd === 'ffprobe') return cb(null, JSON.stringify({ format: { duration: String(sec) }, streams: [{ codec_type: 'video', nb_frames: '300' }, ...(audio ? [{ codec_type: 'audio' }] : [])] }), '');
    const out = args.at(-1);
    if (out.includes('%02d')) { const n = Number(args[args.indexOf('-frames:v') + 1]) || 1; for (let i = 1; i <= n; i += 1) fs.writeFileSync(out.replace('%02d', String(i).padStart(2, '0')), Buffer.from([0xff, 0xd8, 0xff, 0xd9])); }
    else fs.writeFileSync(out, Buffer.from(`fake${path.extname(out)}`));
    return cb(null, '', '');
  };
  return { run, calls };
}
let hasFfmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true }); } catch { hasFfmpeg = false; }

test('FR-28：Gemini 原本的接口的請求照官方格式換（系統提示、圖、影片聲音、工具呼叫和簽名、工具結果併一則、沒簽名的補 skip、思考、不留紀錄、不送 temperature）', () => {
  const body = {
    messages: [
      { role: 'system', content: '人設' },
      { role: 'user', content: [{ type: 'text', text: '看這個' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,IMG' } }, { type: 'media', media: { kind: 'video', mime: 'video/mp4', data: 'VID', bytes: 3, file: 'f', who: '', label: '（下面這段是 f）' } }] },
      { role: 'assistant', content: '我看看', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'bili', arguments: '{"action":"watch"}' }, extra_content: { google: { thought_signature: 'S1' } } }, { id: 'c2', type: 'function', function: { name: 'query_memory', arguments: '壞掉的' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '看完了' },
      { role: 'tool', tool_call_id: 'c2', content: '' },
      { role: 'user', content: '（你用工具看的畫面）' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'd1', type: 'function', function: { name: 'wait', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'd1', content: '好' },
    ],
    tools: [
      { type: 'function', function: { name: 'bili', description: '看 B 站', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['watch'], minLength: 1 }, n: { type: ['integer', 'null'], enum: [1, 2] } }, required: ['action'], additionalProperties: false } } },
      { type: 'function', function: { name: 'wait', description: '不說話', parameters: { type: 'object', properties: {} } } },
    ],
    thinking: { type: 'disabled' }, max_tokens: 1500, temperature: 1,
  };
  const req = toGemini(body, { least: 'minimal', minTokens: 4000 });
  assert.deepEqual(req.systemInstruction, { parts: [{ text: '人設' }] });
  assert.deepEqual(req.contents.map((c) => c.role), ['user', 'model', 'user', 'model', 'user']);
  assert.deepEqual(req.contents[0].parts, [{ text: '看這個' }, { inlineData: { mimeType: 'image/jpeg', data: 'IMG' } }, { text: '（下面這段是 f）' }, { inlineData: { mimeType: 'video/mp4', data: 'VID' } }], '有圖也有影片：照原順序');
  assert.deepEqual(req.contents[1].parts, [{ text: '我看看' }, { functionCall: { id: 'c1', name: 'bili', args: { action: 'watch' } }, thoughtSignature: 'S1' }, { functionCall: { id: 'c2', name: 'query_memory', args: {} } }], '簽名照相容接口給的放在 functionCall 旁邊，只有第一個有');
  assert.deepEqual(req.contents[2].parts, [{ functionResponse: { id: 'c1', name: 'bili', response: { result: '看完了' } } }, { functionResponse: { id: 'c2', name: 'query_memory', response: { result: '' } } }, { text: '（你用工具看的畫面）' }], '同一次叫的工具結果照順序放同一則，接在後面的畫面也併進來');
  assert.deepEqual(req.contents[3].parts, [{ functionCall: { id: 'd1', name: 'wait', args: {} }, thoughtSignature: GEMINI_NATIVE.skipSig }], '不是 Gemini 叫的（沒簽名）第一個補官方給的那串');
  assert.equal(GEMINI_NATIVE.skipSig, 'skip_thought_signature_validator');
  assert.deepEqual(req.tools[0].functionDeclarations[0], { name: 'bili', description: '看 B 站', parameters: { type: 'object', properties: { action: { type: 'string', enum: ['watch'], minLength: 1 }, n: { type: 'integer', nullable: true } }, required: ['action'] } });
  assert.deepEqual(req.tools[0].functionDeclarations[1], { name: 'wait', description: '不說話' }, '沒有參數的不帶 parameters');
  assert.deepEqual(req.generationConfig, { maxOutputTokens: 4000, thinkingConfig: { thinkingLevel: 'MINIMAL' } });
  assert.equal(req.store, false, '這一次不留紀錄');
  assert.ok(!JSON.stringify(req).includes('temperature'), '3.6 以後 temperature 被忽略、之後會報錯，不送');
  assert.equal(toGemini({ ...body, thinking: undefined, reasoning_effort: 'max' }).generationConfig.thinkingConfig.thinkingLevel, 'HIGH');
  assert.equal(toGemini({ ...body, thinking: { type: 'disabled' } }, { least: 'low' }).generationConfig.thinkingConfig.thinkingLevel, 'LOW', '3.8 不收 minimal，給 least');
  assert.equal(toGemini({ ...body, response_format: { type: 'json_object' } }).generationConfig.responseMimeType, 'application/json');
  assert.throws(() => toGemini({ messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }), /預填充/);
  assert.deepEqual(schemaOf({ type: 'object', properties: { a: { type: 'array', items: { type: 'string', const: 'x' } } }, $schema: 'x' }), { type: 'object', properties: { a: { type: 'array', items: { type: 'string' } } } });
  
  const solo = toGemini({ messages: [{ role: 'user', content: [{ type: 'text', text: '他傳的' }, { type: 'media', media: { kind: 'video', mime: 'video/mp4', data: 'V', label: '（下面這段是 f）' } }] }] });
  assert.deepEqual(solo.contents[0].parts, [{ text: '（下面這段是 f）' }, { inlineData: { mimeType: 'video/mp4', data: 'V' } }, { text: '他傳的' }]);
});

test('FR-28：Gemini 原本的接口的回應換回 DeepSeek 的樣子（想的那段不算、工具呼叫帶簽名、用量含想的和快取）；被擋、沒寫出東西、寫到上限時工具沒寫完都丟錯，錯裡帶著用量', () => {
  const out = fromGemini({ candidates: [{ content: { parts: [{ text: '先想想', thought: true }, { text: '好' }, { functionCall: { id: 'x1', name: 'reply', args: { text: 'hi' } }, thoughtSignature: 'SIG' }, { functionCall: { id: 'x2', name: 'wait', args: {} } }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 100, toolUsePromptTokenCount: 5, candidatesTokenCount: 20, thoughtsTokenCount: 30, totalTokenCount: 155, cachedContentTokenCount: 40 } });
  assert.equal(out.message.content, '好');
  assert.deepEqual(out.message.tool_calls, [{ id: 'x1', type: 'function', function: { name: 'reply', arguments: '{"text":"hi"}' }, extra_content: { google: { thought_signature: 'SIG' } } }, { id: 'x2', type: 'function', function: { name: 'wait', arguments: '{}' } }]);
  assert.deepEqual(out.usage, { prompt_tokens: 105, completion_tokens: 50, total_tokens: 155, prompt_tokens_details: { cached_tokens: 40 } });
  
  const again = toGemini({ messages: [{ role: 'user', content: 'a' }, out.message, { role: 'tool', tool_call_id: 'x1', content: '送出去了' }, { role: 'tool', tool_call_id: 'x2', content: '好' }] });
  assert.equal(again.contents[1].parts.find((p) => p.functionCall?.id === 'x1').thoughtSignature, 'SIG');
  assert.throws(() => fromGemini({ promptFeedback: { blockReason: 'SAFETY' } }), /擋下了：SAFETY/);
  assert.throws(() => fromGemini({ candidates: [{ content: { parts: [] }, finishReason: 'MALFORMED_FUNCTION_CALL' }] }), /MALFORMED_FUNCTION_CALL/);
  assert.throws(() => fromGemini({ candidates: [{ content: { parts: [{ functionCall: { name: 'reply', args: {} } }] }, finishReason: 'MAX_TOKENS' }] }), /字數上限/);
  assert.throws(() => fromGemini({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 52000, thoughtsTokenCount: 4000, totalTokenCount: 56000 } }), (err) => err.usage?.prompt_tokens === 52000 && err.usage?.completion_tokens === 4000, 'Google 照樣收錢的那次，錯裡帶著用量');
});

test('FR-28：大腦是 Gemini、要送的有影片或聲音才走原本的接口（帶金鑰標頭、不留紀錄、記進 Gemini 那本帳）；沒有照舊走相容接口；問不成改問 DeepSeek、DeepSeek 當腦時都換成一句事實；回覆不能用也照樣記帳', async () => {
  const dir = tmp(), ledger = path.join(dir, 'gemini-usage.jsonl');
  const sent = [];
  let native = 'ok';
  const fetchFn = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (url.includes(':generateContent')) {
      if (native === 'fail') return { ok: false, status: 400, text: async () => 'INVALID_ARGUMENT' };
      if (native === 'empty') return { ok: true, json: async () => ({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 777, totalTokenCount: 777 } }) };
      return { ok: true, json: async () => ({ candidates: [{ content: { role: 'model', parts: [{ text: '聽到了', thoughtSignature: 'T' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 10, thoughtsTokenCount: 5, totalTokenCount: 1015 } }) };
    }
    return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: '相容' } }], usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }) };
  };
  const audio = { type: 'media', media: { kind: 'audio', mime: 'audio/mp3', data: 'AAAA', bytes: 3, file: 'D:/x/pics/1-1.ogg', who: '', label: '（下面這段聲音是 D:/x/pics/1-1.ogg，約 3.0 秒）' } };
  const body = { messages: [{ role: 'system', content: '人設' }, { role: 'user', content: [{ type: 'text', text: '聽' }, audio] }] };
  const gemini = { name: 'Gemini', model: 'gemini-3.6-flash', cfg: { url: 'https://g.test/v1beta/openai', key: 'gk' } };
  const ds = () => ({ url: 'https://ds.test', key: 'dk' });
  const r = await askModel(body, { use: gemini, deepseek: ds, fetchFn, ledger, log: () => {} });
  assert.equal(sent[0].url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent');
  assert.equal(sent[0].headers['x-goog-api-key'], 'gk', '金鑰放標頭（不放網址）');
  assert.equal(sent[0].body.store, false);
  assert.deepEqual(sent[0].body.contents[0].parts.at(-1), { inlineData: { mimeType: 'audio/mp3', data: 'AAAA' } });
  assert.equal(sent[0].body.generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL', '預設同 askOnce 不開思考：3.6 給 minimal');
  assert.equal(r.message.content, '聽到了');
  assert.equal(r.usage.model, 'gemini-3.6-flash');
  assert.match(fs.readFileSync(ledger, 'utf8'), /"model":"gemini-3.6-flash","in":1000,"cached":0,"out":15/, '想的詞元也算輸出、記進 Gemini 那本帳');
  
  sent.length = 0;
  assert.equal((await askModel({ messages: [{ role: 'user', content: '在嗎' }] }, { use: gemini, deepseek: ds, fetchFn, ledger, log: () => {} })).message.content, '相容');
  assert.equal(sent[0].url, 'https://g.test/v1beta/openai/chat/completions');
  
  sent.length = 0;
  native = 'fail';
  const logs = [];
  assert.equal((await askModel(body, { use: gemini, deepseek: ds, fetchFn, ledger, log: (s) => logs.push(s) })).message.content, '相容');
  assert.equal(sent[1].url, 'https://ds.test/chat/completions');
  assert.ok(!JSON.stringify(sent[1].body).includes('"media"'), 'DeepSeek 收不到 media');
  assert.deepEqual(sent[1].body.messages[1].content.at(-1), { type: 'text', text: '（D:/x/pics/1-1.ogg 這段聲音這次沒附給你聽（這一次改問 DeepSeek）；要聽用 audio_text）' });
  assert.match(logs[0], /Gemini 這次問不成，改問 DeepSeek：Gemini（原本的接口）回 400：INVALID_ARGUMENT/);
  
  native = 'empty';
  const before = fs.readFileSync(ledger, 'utf8').trim().split('\n').length;
  assert.equal((await askModel(body, { use: gemini, deepseek: ds, fetchFn, ledger, log: () => {} })).message.content, '相容');
  const rows = fs.readFileSync(ledger, 'utf8').trim().split('\n');
  assert.equal(rows.length, before + 1);
  assert.match(rows.at(-1), /"in":777/);
  
  sent.length = 0;
  await askModel(body, { cfg: ds(), fetchFn });
  assert.match(sent[0].body.messages[1].content.at(-1).text, /這段聲音這次沒附給你聽（這一次是 DeepSeek 回）/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：給 Gemini 的整份請求太大（JSON 超過上限）就從最早的影音換成一句（留最新的）；沒有影音原樣回傳', async () => {
  const part = (file, n) => ({ type: 'media', media: { kind: 'audio', mime: 'audio/mp3', data: 'A'.repeat(n), bytes: n, file, who: '' } });
  const body = { messages: [{ role: 'user', content: [part('a.ogg', 1000)] }, { role: 'user', content: [{ type: 'text', text: '又傳' }, part('b.ogg', 2000)] }] };
  const size = Buffer.byteLength(JSON.stringify(body));
  const fit = await fitMedia(body, { limit: size - 500 });
  assert.deepEqual(fit.messages[0].content, [{ type: 'text', text: '（a.ogg 這段聲音這次沒附給你聽（這一次附的影片、聲音加起來太大）；要聽用 audio_text）' }]);
  assert.equal(fit.messages[1].content[1].type, 'media', '最新的留著');
  assert.equal(await fitMedia(body, { limit: size }), body);
  const plain = { messages: [{ role: 'user', content: '在嗎' }] };
  assert.equal(await plainMedia(plain), plain);
});

test('FR-28：看圖照腦給：Gemini 給影片和聲音本身（轉成小 mp4、mp3，最多前 3 分鐘、5 分鐘，說明寫整支多長）、Claude 給打包的一張張畫面（每張寫那一格的秒數）和本機轉的字、DeepSeek 照舊拼圖不附聲音', async () => {
  const dir = tmp(), d = slash(dir);
  for (const f of ['1-1.mp4', '1-2.ogg', '1-3.png', '1-4.mp4', '1-5.ogg']) fs.writeFileSync(path.join(dir, f), 'x');
  const text = `看 ${d}/1-1.mp4 ${d}/1-2.ogg ${d}/1-3.png`;
  assert.deepEqual(hearPaths(text, dir), [`${d}/1-2.ogg`]);
  const heard = [];
  const hear = async (f) => { heard.push(f); return { text: '[0:00] 你好', seconds: 3.2 }; };
  
  const g = fakeAv({ sec: 200 });
  const gp = await viewParts(text, { dir, run: g.run, brain: 'Gemini', hear });
  const video = gp.find((p) => p.media?.kind === 'video'), sound = gp.find((p) => p.media?.kind === 'audio');
  assert.equal(video.media.mime, 'video/mp4');
  assert.equal(Buffer.from(video.media.data, 'base64').toString(), 'fake.mp4');
  assert.equal(video.media.label, `（下面這段是 ${d}/1-1.mp4：影片約 200.0 秒，畫面和聲音一起附給你；太長，只附前 3 分鐘）`, '寫整支多長、只附前面');
  assert.equal(sound.media.mime, 'audio/mp3');
  assert.equal(sound.media.label, `（下面這段聲音是 ${d}/1-2.ogg，約 200.0 秒）`);
  const ff = g.calls.filter(([c]) => c === 'ffmpeg').map(([, a]) => a);
  const vf = ff.find((a) => a.includes('libx264'));
  assert.equal(vf[vf.indexOf('-t') + 1], String(NATIVE.videoSec), '影片最多前 3 分鐘');
  assert.match(vf[vf.indexOf('-vf') + 1], /^fps=2,scale=/, '先降成每秒 2 格再縮');
  assert.ok(ff.some((a) => a.includes('-ar') && a[a.indexOf('-t') + 1] === String(NATIVE.audioSec)), '聲音轉 16 kHz、最多前 5 分鐘');
  assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.mp3')), '轉好的聲音不寫進 pics（工作台唱歌頁會列出來）');
  assert.equal(gp.filter((p) => p.type === 'image_url').length, 1, '圖照舊');
  assert.equal(heard.length, 0, 'Gemini 不在本機轉字');
  const quiet = await viewParts(`${d}/1-4.mp4`, { dir, run: fakeAv({ sec: 5, audio: false }).run, brain: 'Gemini', hear });
  assert.match(quiet[0].media.label, /影片約 5\.0 秒，只有畫面（這段影片沒有聲音）/);
  
  const c = fakeAv({ sec: 12 });
  const cp = await viewParts(text, { dir, run: c.run, brain: 'Claude', hear });
  assert.ok(!cp.some((p) => p.type === 'media'), 'Claude 收不到 media');
  const pack = cp.find((p) => p.type === 'frames');
  assert.equal(pack.frames.file, `${d}/1-1.mp4`);
  const texts = pack.frames.parts.filter((p) => p.type === 'text').map((p) => p.text);
  assert.equal(texts[0], `（下面是 ${d}/1-1.mp4：影片約 12.0 秒，平均每 2.0 秒抽一張、共 6 張，每張前面寫是第幾秒）`);
  assert.deepEqual(texts.slice(1, 4), ['（0:01）', '（0:03）', '（0:05）'], '標的是那一格的中間');
  assert.equal(pack.frames.parts.filter((p) => p.type === 'image_url').length, 6);
  assert.equal(texts.at(-1), '（這段影片的聲音約 12 秒，程式在本機轉成的字（SenseVoice，可能有同音錯字，聽不出語氣）：\n[0:00] 你好）', '長度照 ffprobe 量的');
  assert.ok(cp.some((p) => p.text === `（${d}/1-2.ogg 這段聲音約 12 秒，程式在本機轉成的字（SenseVoice，可能有同音錯字，聽不出語氣）：\n[0:00] 你好）`));
  assert.deepEqual(viewCount(cp), { pics: 7, videos: 0, sounds: 2 });
  await viewParts(text, { dir, run: c.run, brain: 'Claude', hear });
  assert.equal(heard.length, 2, '同一個檔沒變過不再轉');
  const silent = await viewParts(`${d}/1-4.mp4`, { dir, run: fakeAv({ sec: 4, audio: false }).run, brain: 'Claude', hear });
  assert.equal(silent[0].frames.parts.at(-1).text, '（這段影片沒有聲音）');
  assert.deepEqual(viewCount(silent), { pics: 2, videos: 0, sounds: 0 }, '沒有聲音不算一段聲音');
  const long = await viewParts(`${d}/1-5.ogg`, { dir, run: fakeAv({ sec: 900 }).run, brain: 'Claude', hear: async () => ({ text: '很長', seconds: 600, truncated: true }) });
  assert.match(long[0].text, /這段聲音約 900 秒，程式在本機轉成的字（SenseVoice，可能有同音錯字，聽不出語氣）；只轉了前 10 分鐘：\n很長/);
  
  const ds = await viewParts(text, { dir, run: fakeAv().run, hear });
  assert.ok(ds.some((p) => p.text === `（下面這張是 ${d}/1-1.mp4：影片約 12.0 秒，平均抽 9 格拼成一張，從左上往右、一排一排看；聲音沒有附，要聽用 audio_text）`));
  assert.ok(!ds.some((p) => String(p.text ?? '').includes('1-2.ogg')), 'DeepSeek 不附聲音');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：群裡回覆一則當檔案傳的音檔，只給路徑、不附聲音（整首歌約 6 千詞元）；回覆語音、自己這則傳的照舊附', async () => {
  const dir = tmp(), d = slash(dir);
  for (const f of ['1-1.mp3', '1-2.mp3', '1-3.mp3']) fs.writeFileSync(path.join(dir, f), 'x');
  const text = `[1] 甲（QQ・屋）（叫你）：（回覆 乙那則「[檔案：春雨.mp3]」）\n唱這首\n\n（他回覆的那則的圖：\n${d}/1-1.mp3）\n`
    + `[2] 甲（QQ・屋）：（回覆 乙那則「[語音]」，那則有 1 個圖或檔）\n聽聽\n\n（他回覆的那則的圖：\n${d}/1-2.mp3）\n`
    + `[3] 丙（QQ・屋）：[檔案：夏天.mp3]\n\n（傳了 1 個語音或音檔：\n${d}/1-3.mp3）`;
  const got = await viewParts(text, { dir, run: fakeAv({ sec: 180 }).run, brain: 'Gemini', group: true, hear: async () => ({}) });
  assert.deepEqual(got.filter((p) => p.media).map((p) => path.basename(p.media.file)), ['1-2.mp3', '1-3.mp3']);
  assert.doesNotMatch(JSON.stringify(got), /1-1\.mp3/);
});

test('FR-28：送出前照腦換：一張張畫面給 Claude、Gemini 時打開，改問 DeepSeek 時換回一張拼圖（不送幾十張單張）；Claude 收不了影片聲音本身', async () => {
  const dir = tmp(), d = slash(dir);
  fs.writeFileSync(path.join(dir, '1-1.mp4'), 'x');
  const pack = { type: 'frames', frames: { file: `${d}/1-1.mp4`, who: '', parts: [{ type: 'text', text: '（下面是…）' }, { type: 'text', text: '（0:01）' }, img, { type: 'text', text: '（這段影片的聲音…）', heard: true }] } };
  const body = { messages: [{ role: 'user', content: [{ type: 'text', text: '看' }, pack] }] };
  const opened = [{ type: 'text', text: '看' }, { type: 'text', text: '（下面是…）' }, { type: 'text', text: '（0:01）' }, img, { type: 'text', text: '（這段影片的聲音…）' }];
  assert.deepEqual((await forBrain(body, 'Claude')).messages[0].content, opened);
  assert.deepEqual((await forBrain(body, 'Gemini')).messages[0].content, opened);
  const { run } = fakeAv({ sec: 12 });
  const ds = (await forBrain(body, 'DeepSeek', { why: '這一次改問 DeepSeek', run })).messages[0].content;
  assert.equal(ds.length, 3);
  assert.equal(ds[1].text, `（下面這張是 ${d}/1-1.mp4：影片約 12.0 秒，平均抽 9 格拼成一張，從左上往右、一排一排看；聲音沒有附，要聽用 audio_text（這一次改問 DeepSeek））`);
  assert.equal(ds[2].type, 'image_url');
  const media = { messages: [{ role: 'user', content: [{ type: 'media', media: { kind: 'audio', file: 'D:/no/1.ogg', who: '' } }] }] };
  assert.match((await forBrain(media, 'Claude', { why: '這一次是 Claude 回' })).messages[0].content[0].text, /這段聲音這次沒附給你聽（這一次是 Claude 回）/);
  assert.equal((await forBrain(media, 'Gemini')).messages[0].content[0].type, 'media');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：Claude 問不成改問 DeepSeek 時，影片的一張張畫面換回一張拼圖', { skip: !hasFfmpeg && '沒有 ffmpeg' }, async () => {
  const dir = tmp(), file = path.join(dir, '1-1.mp4'), d = slash(file);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x120:rate=10', file], { windowsHide: true });
  const frames = Array.from({ length: 16 }, (_, i) => [{ type: 'text', text: `（0:0${i % 10}）` }, img]).flat();
  const body = { messages: [{ role: 'user', content: [{ type: 'text', text: '看' }, { type: 'frames', frames: { file: d, who: '', parts: frames } }] }] };
  const sent = [];
  const fetchFn = async (url, init) => {
    if (String(url).includes('claude.test')) return new Response(JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: '額度用完' } }), { status: 429, headers: { 'content-type': 'application/json' } });
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '好' } }], usage: { prompt_tokens: 5, completion_tokens: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const r = await askModel(body, { use: { name: 'Claude', model: 'claude-sonnet-5-5', cfg: { url: 'https://claude.test', key: 'ck' } }, deepseek: () => ({ url: 'https://ds.test', key: 'dk' }), fetchFn, log: () => {} });
  assert.equal(r.message.content, '好');
  const content = sent[0].messages[0].content;
  assert.equal(content.filter((p) => p.type === 'image_url').length, 1, '一張拼圖，不是 16 張單張');
  assert.match(content[1].text, /平均抽 9 格拼成一張.*（這一次改問 DeepSeek）/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：開關 mech:nativevideo、mech:nativeaudio（預設開著，排在 mech:look 後面）關掉就三個腦都照舊；DeepSeek 開不開都照舊', () => {
  const keys = Object.keys(SWITCHES);
  assert.deepEqual(keys.slice(keys.indexOf('mech:look'), keys.indexOf('mech:look') + 3), ['mech:look', 'mech:nativevideo', 'mech:nativeaudio']);
  assert.equal(SWITCHES['mech:nativevideo'].group, '她的機制');
  assert.equal(SWITCHES['mech:nativeaudio'].group, '她的機制');
  const dir = tmp(), file = path.join(dir, 'switches.json');
  fs.writeFileSync(file, JSON.stringify({ off: ['mech:nativevideo'] }));
  assert.equal(nativeOn('Gemini', 'video', file), false);
  assert.equal(nativeOn('Claude', 'audio', file), true);
  assert.equal(nativeOn('DeepSeek', 'audio', file), false);
  fs.writeFileSync(file, JSON.stringify({ off: [] }));
  assert.equal(nativeOn('Gemini', 'video', file), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：B 站下一段來了，這一輪前面那段換成一句（只留最新的）；送出前拿掉自己記的 tag、heard', () => {
  const messages = [
    { role: 'user', content: 'a', pics: [{ type: 'text', text: '這段' }, { type: 'media', tag: 'bili', media: { kind: 'video' } }] },
    { role: 'user', content: 'b', pics: [{ type: 'text', text: '別的圖' }, img] },
  ];
  swapOld(messages, [{ type: 'frames', tag: 'bili', frames: { parts: [] } }]);
  assert.deepEqual(messages[0].pics, [{ type: 'text', text: '這段' }, { type: 'text', text: '（這裡原本附著前一段的畫面，看到新的一段了，不再附）' }]);
  assert.equal(messages[1].pics.length, 2, '別的圖不動');
  swapOld(messages, [img]);
  assert.equal(messages[1].pics.length, 2, '沒有 tag 的不換');
  const out = withPics([{ role: 'user', content: '看', pics: [{ type: 'text', text: '（0:05）', tag: 'bili' }, { type: 'text', text: '轉的字', heard: true }] }]);
  assert.deepEqual(out[0].content, [{ type: 'text', text: '看' }, { type: 'text', text: '（0:05）' }, { type: 'text', text: '轉的字' }]);
});

test('FR-28：B 站：Gemini 時這一段另外剪成小影片（不再另外轉字）、Claude 時一張張畫面（標那一格的中間），DeepSeek 照舊；剪不成照實說；轉字不成也給聲音的路徑；下一段刪掉上一段的', async () => {
  const shotDir = tmp();
  const clips = [], offsets = [];
  let clipFail = false, framesFail = false, sttFail = false;
  const fake = {
    view: async (bvid) => ({ bvid, aid: 1, cid: 2, title: '貓', desc: '', owner: 'C', duration: 130 }),
    subtitle: async () => [],
    frames: async () => { if (framesFail) throw new Error('ffmpeg 讀不到影片'); return { shots: Array.from({ length: 12 }, (_, i) => Buffer.from(String(i))), every: 5 }; },
    replies: async () => [], danmaku: async () => [],
    audioClip: async (b, c, from, len, file) => { fs.writeFileSync(file, 'wav'); return file; },
    clip: async (b, c, from, len, file) => { clips.push({ from, len }); if (clipFail) throw new Error('403'); fs.writeFileSync(file, 'mp4'); return file; },
  };
  const stt = { available: () => true, transcribe: async (f, offset) => { if (sttFail) throw new Error('轉字壞了'); offsets.push([path.dirname(f), offset]); return [{ text: '[1:05] 聽到的' }]; } };
  const open = () => createWatcher({ loadBili: async () => fake, loadStt: async () => stt, shotDir, nowFile: path.join(shotDir, 'now.json'), tile: async () => Buffer.from('grid') });
  const g = open();
  const p1 = await g.step({ action: 'watch', bvid: 'BV1ccccccccc', brain: 'Gemini' });
  assert.deepEqual(clips[0], { from: 0, len: 60 });
  assert.equal(fs.readFileSync(p1.clip.file, 'utf8'), 'mp4');
  assert.deepEqual([p1.clip.from, p1.clip.to], [0, 60]);
  assert.equal(p1.still.file, p1.images[0]);
  assert.match(p1.still.note, /^這一段的影片這次沒附；這段的畫面拼成一張 9 格的分鏡圖/);
  assert.match(p1.text, /這段的影片（0:00～1:00，畫面和聲音一起）接在下面。想看某一刻的原尺寸畫面，用 bili frame 加 at（秒）。/);
  assert.match(p1.text, /想聽人說了什麼用 audio_text。/);
  assert.match(p1.text, /（這一段沒有字幕，聲音在上面那段影片裡）/);
  assert.doesNotMatch(p1.text, /只有畫面和彈幕/);
  assert.equal(offsets.length, 0, '影片連聲音一起看，不另外轉字');
  await g.step({ action: 'watch', bvid: 'BV1ccccccccc', brain: 'Gemini' });
  assert.equal(fs.existsSync(p1.clip.file), false, '下一段就刪上一段的影片');
  clipFail = true;
  const p3 = await g.step({ action: 'watch', bvid: 'BV1ccccccccc', from: 0, brain: 'Gemini' });
  assert.equal(p3.clip, undefined);
  assert.match(p3.note, /（這段的影片沒剪成：403，改附分鏡圖）/);
  assert.match(p3.text, /這段的畫面拼成一張 9 格的分鏡圖/);
  framesFail = true;
  const p4 = await g.step({ action: 'watch', bvid: 'BV1ccccccccc', from: 0, brain: 'Gemini' });
  assert.match(p4.note, /（這段畫面沒抽到：ffmpeg 讀不到影片）（這段的影片沒剪成：403）/, '什麼都沒附就不說改附分鏡圖');
  framesFail = false;
  clipFail = false;
  
  offsets.length = 0;
  const w = open();
  await w.step({ action: 'watch', bvid: 'BV1ccccccccc' });
  const d2 = await w.step({ action: 'watch', bvid: 'BV1ccccccccc' });
  assert.deepEqual(offsets, [[shotDir, 0], [shotDir, 60]]);
  assert.match(d2.text, /這部沒有字幕，這一段聽到的（語音轉文字，可能聽錯）：\n\[1:05\] 聽到的/);
  assert.equal(d2.clip, undefined);
  assert.equal(d2.frames, undefined);
  sttFail = true;
  const bad = await w.step({ action: 'watch', bvid: 'BV1ccccccccc', from: 0 });
  assert.match(bad.note, /（這段沒聽成：轉字壞了）/);
  assert.match(bad.text, /這段的聲音存在 .*-audio\.wav（下一段就刪）/, '轉字不成也給聲音的路徑');
  sttFail = false;
  
  const c = await open().step({ action: 'watch', bvid: 'BV1ccccccccc', brain: 'Claude' });
  assert.equal(c.frames.length, 12);
  assert.deepEqual(c.frames.slice(0, 3).map((f) => f.t), [2.5, 7.5, 12.5]);
  assert.match(c.text, /這段的畫面一張一張接在下面（12 張，每張前面寫是第幾秒）/);
  assert.match(c.still.note, /^這一段的一張張畫面這次沒附；這段的畫面拼成/);
  
  const { run } = fakeAv();
  const gv = await withViews(biliTool(open()), shotDir, { run }).execute({ action: 'watch', bvid: 'BV1ccccccccc' }, { brain: 'Gemini' });
  assert.equal(gv.pics.length, 1);
  assert.deepEqual([gv.pics[0].type, gv.pics[0].tag, gv.pics[0].media.mime, Buffer.from(gv.pics[0].media.data, 'base64').toString()], ['media', 'bili', 'video/mp4', 'mp4']);
  assert.equal(gv.clip, undefined, 'clip 不留在結果裡');
  const fell = await plainMedia({ messages: [{ role: 'user', content: gv.pics }] }, { why: '這一次改問 DeepSeek', run });
  assert.match(fell.messages[0].content[0].text, /^（這一段的影片這次沒附；這段的畫面拼成一張 9 格的分鏡圖.*看那一刻的原尺寸畫面。（這一次改問 DeepSeek））$/s);
  assert.equal(fell.messages[0].content[1].type, 'image_url');
  const cv = await withViews(biliTool(open()), shotDir, { run }).execute({ action: 'watch', bvid: 'BV1ccccccccc' }, { brain: 'Claude' });
  assert.deepEqual([cv.pics.length, cv.pics[0].type, cv.pics[0].tag], [1, 'frames', 'bili']);
  assert.equal(cv.pics[0].frames.parts.length, 24);
  assert.deepEqual(cv.pics[0].frames.parts[0], { type: 'text', text: '（0:02）' });
  const broken = (cmd, args, _o, cb) => cb(new Error('ffmpeg 壞了'), '', '');
  const miss = await withViews(biliTool(open()), shotDir, { run: broken, view: async () => [img] }).execute({ action: 'watch', bvid: 'BV1ccccccccc' }, { brain: 'Claude' });
  assert.match(miss.text, /（上面說的一張張畫面這次沒附成，改附這一段的分鏡圖）$/);
  assert.deepEqual(miss.pics, [img]);
  fs.rmSync(shotDir, { recursive: true, force: true });
});

test('FR-28：B 站剪片（給 Gemini 看）：讀 480p 最小的畫面和最小的聲音、轉成 H.264＋AAC，一格都沒剪到當失敗；主要網址不行換備援，都不行丟錯；同時來的請求照樣隔 1 秒', async () => {
  const fetchImpl = async (url) => ({ ok: true, json: async () => (url.includes('finger/spi') ? { data: { b_3: 'x' } } : url.includes('/nav') ? { data: { isLogin: false } } : { code: 0, data: { dash: { video: [{ id: 64, bandwidth: 9, baseUrl: 'https://v64' }, { id: 32, bandwidth: 5, baseUrl: 'https://v32', backupUrl: ['https://v32b'] }, { id: 32, bandwidth: 7, baseUrl: 'https://v32x' }], audio: [{ bandwidth: 3, baseUrl: 'https://a3' }, { bandwidth: 1, baseUrl: 'https://a1' }] } } }) });
  const calls = [];
  const grab = async (args) => { calls.push(args); if (args.includes('https://v32')) throw new Error('403'); return Buffer.alloc(0); };
  assert.equal(await createBili({ fetchImpl, grab, sleep: async () => {} }).clip('BV1xx411c7mD', 2, 60, 60, 'out.mp4'), 'out.mp4');
  assert.equal(calls.length, 2, '主要網址不行換備援');
  const a = calls[1];
  assert.deepEqual(a.slice(0, 2), ['-abort_on', 'empty_output_stream']);
  assert.ok(a.includes('https://v32b') && a.includes('https://a1'), '同畫質挑最小的、聲音挑最小的');
  assert.deepEqual(a.slice(a.indexOf('-t'), a.indexOf('-t') + 2), ['-t', '60']);
  assert.ok(a.indexOf('-t') > a.lastIndexOf('-i'), '-t 放在輸出那邊');
  assert.deepEqual([a[a.indexOf('-map') + 1], a[a.lastIndexOf('-map') + 1]], ['0:v:0', '1:a:0']);
  assert.match(a[a.indexOf('-vf') + 1], /^fps=2,scale=/);
  assert.equal(a[a.indexOf('-c:v') + 1], 'libx264');
  await assert.rejects(createBili({ fetchImpl, grab: async () => { throw new Error('x'); }, sleep: async () => {} }).clip('BV1xx411c7mD', 2, 0, 60, 'o.mp4'), /影片剪不成/);
  
  const slept = [];
  const b = createBili({ fetchImpl, now: () => 5000, sleep: async (ms) => { slept.push(ms); } });
  await Promise.all([b.whoami(), b.whoami(), b.whoami()]);
  assert.deepEqual(slept, [1000, 2000]);
});

test('FR-28：本機轉字不卡住她的程式：有 decodeAsync 就用它（另一條執行緒算）；同時來的幾段排隊一段一段轉', async () => {
  let active = 0, most = 0;
  class Vad { constructor() { this.q = []; } acceptWaveform() {} isEmpty() { return !this.q.length; } front() { return this.q[0]; } pop() { this.q.shift(); } flush() { this.q.push({ start: 0, samples: new Float32Array(16000) }); } }
  const rec = {
    createStream: () => ({ acceptWaveform() {} }),
    decode: () => { throw new Error('不該用同步的'); },
    decodeAsync: async () => { active += 1; most = Math.max(most, active); await new Promise((r) => setTimeout(r, 15)); active -= 1; return { text: '你好' }; },
  };
  const load = async () => ({ s: { Vad }, rec });
  const pcm = new Float32Array(2 * 16000);
  const [a, b] = await Promise.all([hearPcm(pcm, { load }), hearPcm(pcm, { load })]);
  assert.deepEqual([a.map((x) => x.text), b.map((x) => x.text)], [['你好'], ['你好']]);
  assert.equal(most, 1, '一次只轉一段');
});

test('FR-28：see_image 看影片時 Gemini 附的是影片本身、Claude 是打包的一張張畫面，都算看到了；她的程式照現在的腦附（接線照字面檢查）；私訊語音在 Gemini、Claude 聽得到時不先請小弟聽；小弟看 B 站轉字走 DSH 自己的', async () => {
  const r = await seeImageTool({ see: async () => [{ type: 'media', media: { kind: 'video' } }] }).execute({ path: 'x' });
  assert.deepEqual([r.ok, r.note], [true, '畫面接在下面（1 個）。']);
  assert.equal((await seeImageTool({ see: async () => [{ type: 'frames', frames: { parts: [] } }] }).execute({ path: 'x' })).ok, true);
  assert.equal((await seeImageTool({ see: async () => [{ type: 'media', media: { kind: 'audio' } }] }).execute({ path: 'x' })).note, '畫面和聲音接在下面（1 個）。');
  const mind = fs.readFileSync(new URL('../dsh-bridge/lib/mind.js', import.meta.url), 'utf8');
  assert.ok(mind.includes('const look = (text) => see(text, { brain: brain().name })'));
  assert.equal(mind.split('await look(').length - 1, 3, '現在的架構兩處、MaiBot 式一處');
  assert.ok(mind.includes('see: look /*'), 'MaiBot 式插進來的話也照現在的腦');
  assert.ok(mind.includes('owner: Boolean(current?.owner), brain: brain().name })'), '工具（B 站）拿得到現在的腦');
  assert.ok(mind.includes("return askOnce(await forBrain(body, 'DeepSeek', { why: '這一次改問 DeepSeek' })"), '改問 DeepSeek 用原本那份換');
  const her = fs.readFileSync(new URL('../src/her.js', import.meta.url), 'utf8');
  
  assert.ok(her.includes('turnAsk:mediaTurn, see:officialViews'));
  assert.doesNotMatch(her, /lookFirst\(listenFiles|!nativeOn\(brain\(\).name, 'audio'\)/);
  const mai = fs.readFileSync(new URL('../dsh-bridge/lib/mai.js', import.meta.url), 'utf8');
  assert.ok(mai.includes('swapOld(messages, pics); messages.push({ role: \'user\', content: \'（你用工具看的畫面）\', pics })'));
  assert.ok(mai.includes('...viewCount(c.pics)'), '她看到的上下文那頁分開記圖、影片、聲音');
  const index = fs.readFileSync(new URL('../dsh-bridge/lib/index.js', import.meta.url), 'utf8');
  assert.ok(index.includes('const watcher = createWatcher({ loadStt: async () => ({ available: () => true, transcribe: async (file) => { const r = await dshTranscribe(ctx, file, [BILI_SHOT_DIR])'), '主人自己的 DSH 對話保留原本的轉字服務');
  assert.ok(index.includes('const helperWatcher = createWatcher({ official: true })'), '小弟用官方 Gemini，不讓 DSH 轉字');
});
