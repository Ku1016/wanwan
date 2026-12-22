
import { execFile } from 'node:child_process';
import fs from 'node:fs';

const FAKE_RUN = 3; 


export function parseWhisper(json) {
  const lines = (json?.transcription ?? []).map((s) => ({ t: (s.offsets?.from ?? 0) / 1000, to: (s.offsets?.to ?? 0) / 1000, text: String(s.text ?? '').trim() }))
    .filter((s) => s.text && !/^[[(（【♪].*[\])）】♪]$/.test(s.text));
  const runLength = (i) => { let n = 1; while (lines[i + n]?.text === lines[i].text) n++; return n; };
  const out = [];
  for (let i = 0, n; i < lines.length; i += n) { n = runLength(i); if (n < FAKE_RUN) out.push(...lines.slice(i, i + n)); }
  return out;
}


export function createStt({ bin = 'whisper-cli', model, language = 'zh', timeoutMs = 30 * 60_000 } = {}) {
  return {
    available: () => Boolean(model) && fs.existsSync(model),
    transcribe: (wav) => new Promise((resolve, reject) => {
      const base = wav.replace(/\.wav$/, '');
      execFile(bin, ['-m', model, '-f', wav, '-l', language, '-mc', '0', '-oj', '-of', base, '-np'], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (e) => {
        if (e) { reject(new Error(`語音轉文字失敗：${e.message.slice(0, 120)}`)); return; }
        try {
          const out = parseWhisper(JSON.parse(fs.readFileSync(`${base}.json`, 'utf8')));
          fs.rmSync(`${base}.json`, { force: true });
          resolve(out);
        } catch (err) { reject(err); }
      });
    }),
  };
}
