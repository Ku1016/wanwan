
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { allowedAudio, audioTool, toWav16k } from '../dsh-bridge/lib/hear.js';
import { gifStrip, seeTool } from '../dsh-bridge/lib/see.js';


const fakeRun = ({ bytes = Buffer.alloc(44 + 32000 * 3), probe = '12' } = {}) => {
  const calls = [];
  const run = (cmd, args, _opts, cb) => { calls.push({ cmd, args }); if (cmd === 'ffmpeg') fs.writeFileSync(args.at(-1), bytes); cb(null, cmd === 'ffprobe' ? probe : '', ''); };
  return { run, calls };
};
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } })();

test('FR-28：音檔轉字只開橋存檔的資料夾、只開音檔；轉成 16 kHz 單聲道交給語音服務聽寫，照實寫幾秒、可能有同音錯字', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hear-'));
  const ok = path.join(dir, 'pics'), out = path.join(dir, 'secret');
  fs.mkdirSync(ok); fs.mkdirSync(out);
  for (const f of [path.join(ok, 'a.ogg'), path.join(ok, 'a.txt'), path.join(out, 'b.mp3')]) fs.writeFileSync(f, 'x');
  assert.equal(allowedAudio(path.join(ok, 'a.ogg'), [ok]), fs.realpathSync(path.join(ok, 'a.ogg')));
  assert.equal(allowedAudio(path.join(ok, 'a.txt'), [ok]), '', '不是音檔不開');
  assert.equal(allowedAudio(path.join(out, 'b.mp3'), [ok]), '', '別的資料夾不開');
  assert.equal(allowedAudio(path.join(ok, '..', 'secret', 'b.mp3'), [ok]), '', '繞出去也不開');
  const { run, calls } = fakeRun();
  let sent;
  const tool = audioTool([ok], { run, fetchFn: async (url, opt) => { sent = { url, type: opt.headers['content-type'], n: opt.body.length }; return { ok: true, json: async () => ({ ok: true, text: '（開心）晚晚（音同：晚晚）你在嗎' }) }; } });
  const r = await tool.execute({ path: path.join(ok, 'a.ogg') });
  assert.equal(r.ok, true);
  assert.match(r.note, /^a\.ogg：3 秒。下面是程式聽寫的字，可能有同音錯字/);
  assert.equal(r.text, '（開心）晚晚（音同：晚晚）你在嗎');
  assert.match(sent.url, /\/listen$/);
  assert.equal(sent.type, 'audio/wav');
  assert.deepEqual(calls[0].args.slice(6, 11), ['600', '-ac', '1', '-ar', '16000'], '最多聽 10 分鐘、16 kHz 單聲道');
  assert.match((await tool.execute({ path: path.join(out, 'b.mp3') })).note, /不是給你的音檔/);
  const down = audioTool([ok], { run, fetchFn: async () => { throw new Error('ECONNREFUSED'); } });
  assert.match((await down.execute({ path: path.join(ok, 'a.ogg') })).note, /語音服務沒開/, '語音服務沒開說得出原因');
  const quiet = audioTool([ok], { run, fetchFn: async () => ({ ok: true, json: async () => ({ ok: true, text: '' }) }) });
  assert.match((await quiet.execute({ path: path.join(ok, 'a.ogg') })).note, /聽不出有人在講話/);
  const noFfmpeg = audioTool([ok], { run: (_c, _a, _o, cb) => cb(Object.assign(new Error('spawn'), { code: 'ENOENT' })) });
  assert.match((await noFfmpeg.execute({ path: path.join(ok, 'a.ogg') })).note, /找不到 ffmpeg/);
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：看 GIF：照順序挑最多 6 格拼成一張 PNG 給她，照實說共幾格、挑了幾格；只有一格就照實說', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gif-'));
  const gif = path.join(dir, 'a.gif');
  fs.writeFileSync(gif, 'GIF89a');
  const { run, calls } = fakeRun({ bytes: Buffer.from('PNG'), probe: '12\n' });
  const g = await gifStrip(gif, run);
  assert.deepEqual([g.frames, g.picked, g.png.toString()], [12, 6, 'PNG']);
  assert.match(calls[1].args.join(' '), /select='not\(mod\(n\\,2\)\)',scale=360:-2,tile=3x2/, '每 2 格挑 1 格，排成 3×2');
  const saved = [];
  const tool = seeTool({ get: () => ({ saveImage: async (x) => { saved.push(x); return { attachmentId: 'x' }; } }) }, [dir], { run });
  const r = await tool.execute({ path: gif });
  assert.equal(r.ok, true);
  assert.match(r.note, /GIF 動圖，共 12 格，程式照順序挑了 6 格拼成一張/);
  assert.equal(saved[0].mediaType, 'image/png');
  const one = await seeTool({ get: () => ({ saveImage: async () => ({}) }) }, [dir], { run: fakeRun({ bytes: Buffer.from('PNG'), probe: '1' }).run }).execute({ path: gif });
  assert.match(one.note, /GIF（只有一格）/);
  fs.rmSync(dir, { recursive: true });
});

test('FR-28：真的 ffmpeg：做一個 8 格的 GIF 拼得出 PNG；做一段 2 秒的聲音轉得成 16 kHz 單聲道（這台沒 ffmpeg 就跳過）', { skip: !hasFfmpeg && '沒有 ffmpeg' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-'));
  const gif = path.join(dir, 't.gif'), wav = path.join(dir, 't.mp3');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=4:duration=2', gif], { windowsHide: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', wav], { windowsHide: true });
  const g = await gifStrip(gif);
  assert.equal(g.frames, 8);
  assert.equal(g.picked, 4);
  assert.equal(g.png.subarray(1, 4).toString(), 'PNG');
  const out = await toWav16k(wav);
  assert.equal(out.toString('latin1', 0, 4), 'RIFF');
  assert.ok(Math.abs((out.length - 44) / 32000 - 2) < 0.1, '約 2 秒、16 kHz 單聲道 16-bit');
  fs.rmSync(dir, { recursive: true });
});


test('FR-28：audio_text 先用 DSH 的語音轉字（dsh-better-ears 的 SenseVoice），轉不了才用語音服務；DSH 那邊只收允許的資料夾裡的音檔，模型還沒好照實回', async () => {
  const { audioText, dshTranscribe } = await import('../dsh-bridge/lib/hear.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ears-'));
  const file = path.join(dir, 'a.mp3');
  fs.writeFileSync(file, 'x');
  let fetched = 0;
  const fetchFn = async () => { fetched += 1; return { ok: true, json: async () => ({ ok: true, text: '語音服務聽到的' }) }; };
  const { run } = fakeRun();
  
  const a = await audioText(file, { run, fetchFn, dsh: async (b) => ({ ok: true, text: '你好 我是星夢', seconds: 3.2, truncated: false, file: b.file }) });
  assert.equal(a.ok, true);
  assert.match(a.note, /^a\.mp3：3 秒。下面是程式聽寫的字/);
  assert.equal(a.text, '你好 我是星夢');
  assert.equal(fetched, 0);
  
  const b = await audioText(file, { run, fetchFn, dsh: async () => ({ ok: false, note: '本地识别器尚未就绪（downloading）' }) });
  assert.equal(b.text, '語音服務聽到的');
  const c = await audioText(file, { run, fetchFn, dsh: async () => { throw new Error('DSH 沒開'); } });
  assert.equal(c.text, '語音服務聽到的');
  assert.equal(fetched, 2);
  
  const load = async () => ({ transcribeFile: async (f, o) => { assert.equal(o.prepare, false, '不在她等的時候下載模型'); return { text: ' 聽到了 ', vad: { totalSeconds: 5.4 }, truncated: false }; } });
  assert.deepEqual(await dshTranscribe({}, file, [dir], { load }), { ok: true, text: '聽到了', seconds: 5.4, truncated: false, note: '' });
  assert.equal((await dshTranscribe({}, path.join(os.tmpdir(), '別的.mp3'), [dir], { load })).ok, false, '不是允許的資料夾');
  const notReady = async () => ({ transcribeFile: async () => { throw new Error('本地识别器尚未就绪（downloading）'); } });
  assert.deepEqual(await dshTranscribe({}, file, [dir], { load: notReady }), { ok: false, note: '本地识别器尚未就绪（downloading）' });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('FR-28：開 DSH 時在背景準備 DSH 的語音轉字：dsh-better-ears 的服務還沒掛好就隔一段再看，掛好了叫它準備（第一次會下載模型）；一直沒有就照實記一行', async () => {
  const { prepareEars } = await import('../dsh-bridge/lib/hear.js');
  const logs = [];
  let looks = 0, prepared = 0;
  const service = {};
  const load = async () => ({ speechService: () => (++looks >= 3 ? service : null), ensureProvider: async (s) => { assert.equal(s, service); prepared += 1; return 'ears-sensevoice'; } });
  prepareEars({}, { log: (...a) => logs.push(a.join(' ')), load, tries: 5, gapMs: 5 });
  for (let i = 0; i < 40 && !prepared; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(prepared, 1, '服務掛好後叫它準備一次');
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(logs.some((l) => /DSH 的語音轉字準備好了（ears-sensevoice）/.test(l)));
  const none = [];
  prepareEars({}, { log: (...a) => none.push(a.join(' ')), load: async () => ({ speechService: () => null }), tries: 2, gapMs: 5 });
  for (let i = 0; i < 40 && !none.length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.match(none[0], /DSH 裡沒有語音轉字服務.*audio_text 照舊用語音服務/);
});

test('FR-28：audio_text 的 DSH 和語音服務都轉不了時，照實說兩邊各自的原因', async () => {
  
  const { audioText } = await import('../dsh-bridge/lib/hear.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ears2-'));
  const file = path.join(dir, 'a.mp3');
  fs.writeFileSync(file, 'x');
  const { run } = fakeRun();
  const down = async () => { throw new Error('ECONNREFUSED'); };
  const a = await audioText(file, { run, fetchFn: down, dsh: async () => ({ ok: false, note: 'no speech-to-text transport is available' }) });
  assert.equal(a.note, '語音服務沒開（要星夢開「啟動語音」）；DSH 的語音轉字也轉不了（no speech-to-text transport is available），轉不了字。');
  const b = await audioText(file, { run, fetchFn: async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: '模型沒載入' }) }), dsh: async () => { throw new Error('DSH 沒開'); } });
  assert.equal(b.note, '語音服務轉不了：模型沒載入；DSH 的語音轉字也轉不了（DSH 沒開）');
  assert.equal((await audioText(file, { run, fetchFn: down })).note, '語音服務沒開（要星夢開「啟動語音」），轉不了字。', '沒有問 DSH 的：照舊');
  fs.rmSync(dir, { recursive: true, force: true });
});
