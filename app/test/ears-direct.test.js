
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EARS, hearDirect, hearPcm, musicTools, omniTools } from '../dsh-bridge/lib/ears-direct.js';
import { audioText } from '../dsh-bridge/lib/hear.js';

const R = EARS.rate;

const fakeLoad = (segs) => {
  const decoded = [];
  class Vad { constructor() { this.q = [] } acceptWaveform() {} isEmpty() { return !this.q.length } front() { return this.q[0] } pop() { this.q.shift() } flush() { this.q.push(...segs.map(([a, b]) => ({ start: a * R, samples: new Float32Array((b - a) * R) }))) } }
  const rec = { createStream: () => { const st = { acceptWaveform: (w) => { st.n = w.samples.length; st.off = w.samples.byteOffset / 4 } }; return st }, decode: () => {}, getResult: (st) => { decoded.push([st.off / R, (st.off + st.n) / R]); return { text: `第${decoded.length}段` } } };
  return { load: async () => ({ s: { Vad }, rec }), decoded };
};

test('FR-28：她自己轉字：有人說話的地方併成最長 28 秒一段、前後多留 0.2 秒再轉；沒人說話回空的', async () => {
  const pcm = new Float32Array(60 * R);
  const f = fakeLoad([[1, 2], [3, 5], [40, 41]]);
  const out = await hearPcm(pcm, { load: f.load });
  assert.deepEqual(f.decoded.map(([a, b]) => [Number(a.toFixed(2)), Number(b.toFixed(2))]), [[0.8, 5.2], [39.8, 41.2]], '1～5 秒併成一段，40 秒那段自己一段');
  assert.deepEqual(out.map((o) => [Number(o.at.toFixed(2)), o.text]), [[0.8, '第1段'], [39.8, '第2段']]);
  assert.deepEqual(await hearPcm(pcm, { load: fakeLoad([]).load }), [], '沒人說話（純音樂、雜音）不轉');
  const long = fakeLoad([[0, 10], [12, 25], [26, 30]]);
  await hearPcm(pcm, { load: long.load });
  assert.equal(long.decoded.length, 2, '併起來超過 28 秒就換下一段');
});

test('FR-28：她自己轉字：ffmpeg 解成 16 kHz 浮點樣本，每段標時間、轉成繁體；太長只聽前面', async () => {
  const floats = new Float32Array(3 * R);
  const run = (cmd, args, opts, cb) => { assert.equal(cmd, 'ffmpeg'); assert.ok(args.includes('f32le') && args.includes('16000')); cb(null, Buffer.from(floats.buffer)); };
  const r = await hearDirect('x.mp3', { run, load: fakeLoad([[0.5, 2]]).load, maxS: 600 });
  assert.equal(r.ok, true);
  assert.equal(r.seconds, 3);
  assert.equal(r.text, '[0:00] 第1段');
  assert.equal(r.truncated, false);
  const cut = await hearDirect('x.mp3', { run, load: fakeLoad([]).load, maxS: 3 });
  assert.equal(cut.truncated, true);
});

test('FR-28：她的 audio_text 先用她自己轉的（不問 DSH），轉不了才用語音服務，兩邊的原因一起照實說', async () => {
  const ok = await audioText('a.mp3', { direct: async () => ({ ok: true, text: '[0:00] 你好', seconds: 2 }) });
  assert.equal(ok.ok, true);
  assert.equal(ok.text, '[0:00] 你好');
  const run = (cmd, args, opts, cb) => { fs.writeFileSync(args.at(-1), Buffer.alloc(44 + 32000)); (cb ?? opts)(null, ''); };
  const failed = await audioText('a.mp3', { direct: async () => { throw new Error('模型載不到'); }, run, fetchFn: async () => { throw new Error('連不上'); } });
  assert.equal(failed.ok, false);
  assert.match(failed.note, /語音服務/);
  assert.match(failed.note, /程式的 SenseVoice 也轉不了（模型載不到）/);
});

test('FR-28：她的聽音樂工具：better-ears 的 7 個只接 5 個（轉字那兩個不接）、中文說明在前、只開給她的資料夾、結果轉繁體；載不到就沒有', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ears-'));
  const mod = path.join(dir, 'tools.mjs');
  fs.writeFileSync(mod, `export function createTools() { return ['audio_read','audio_speech','audio_rhythm','audio_tonal','audio_structure','audio_probe','audio_status'].map((name) => ({ name, description: 'English', parameters: { type: 'object', properties: { file: { type: 'string' } } }, async execute(a) { return { text: '时长 ' + a.file } } })) }`);
  const song = path.join(dir, 'song.mp3');
  fs.writeFileSync(song, 'x');
  const tools = await musicTools([dir], { file: mod });
  assert.deepEqual(tools.map((t) => t.name), ['audio_read', 'audio_rhythm', 'audio_tonal', 'audio_structure', 'audio_probe']);
  assert.match(tools[1].description, /^聽節奏：速度（BPM）、拍子、重拍在哪。\nEnglish$/);
  assert.equal((await tools[1].execute({ file: song })).text, `時長 ${fs.realpathSync(song)}`, '簡體轉繁體、路徑換成實際的');
  assert.match((await tools[1].execute({ file: 'C:/Windows/win.ini' })).text, /^這個路徑不是給你的音檔/);
  const logs = [];
  assert.deepEqual(await musicTools([dir], { file: path.join(dir, '沒有.mjs'), log: (s) => logs.push(s) }), []);
  assert.match(logs[0], /better-ears 載不到/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：她的認歌名、曲風樂器、聲音的數字：直接叫 omni 的函式（給 omni-venv 的 Python）、結果轉繁體、只開給她的資料夾、出錯照實說', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-'));
  const song = path.join(dir, 'song.mp3');
  fs.writeFileSync(song, 'x');
  const seen = [];
  const fake = {
    songOf: async (config, req) => { seen.push([config.pythonPath, req]); return { ok: true }; }, formatSong: () => '# 晴天\n- 歌手：周杰伦',
    tagAudio: async () => { throw new Error('模型没下载'); }, formatTags: () => '',
    analyseAudio: async () => ({ ok: true }), formatAnalysis: () => '响度',
  };
  const tools = omniTools([dir], { python: 'py.exe', load: async () => fake });
  assert.deepEqual(tools.map((t) => t.name), ['audio_song', 'audio_tags', 'audio_analyze']);
  const got = await tools[0].execute({ path: song, from: 30 });
  assert.deepEqual(got, { ok: true, text: '# 晴天\n- 歌手：周杰倫' });
  assert.deepEqual(seen, [['py.exe', { input: fs.realpathSync(song), from: 30 }]]);
  assert.deepEqual(await tools[1].execute({ path: song }), { ok: false, text: '聽不了：模型没下载' });
  assert.equal((await tools[2].execute({ path: song })).text, '響度');
  assert.equal((await tools[0].execute({ path: 'C:/Windows/win.ini' })).ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：她的程式私訊、群組都接上官方 Gemini 轉字、聽音樂和認歌，不問 DSH', () => {
  const src = fs.readFileSync(new URL('../src/her.js', import.meta.url), 'utf8');
  assert.equal(src.split('...MUSIC_TOOLS, withViews(').length - 1, 2, '私訊、群組兩份');
  assert.equal(src.split('senseTools([').length - 1, 2);
  assert.match(src, /const MUSIC_TOOLS = \[\.\.\.listeningTools\(\), \.\.\.probes\]/);
  assert.doesNotMatch(src, /omniTools\(|audioTool\(EAR_DIRS/);
  assert.ok(!/audioTool\([^)]*dsh:/.test(src), '她的 audio_text 不再問 DSH');
  assert.match(src, /const EAR_DIRS = \[PIC_DIR, BILI_SHOT_DIR, HER_WORK_DIR\]/);
});
