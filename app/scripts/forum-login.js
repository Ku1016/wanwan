

import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { CHROME_PATHS } from '../src/world/vision.js';
import { FORUM_START } from '../src/providers/forums.js';

const DATA = path.join(import.meta.dirname, '..', 'data');
const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p));
if (!executablePath) { console.log('找不到 Chrome'); process.exit(1); }
const puppeteer = (await import('puppeteer-core')).default;
const profile = path.join(DATA, 'forum-chrome');
fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
const browser = await puppeteer.launch({ executablePath, headless: false, userDataDir: profile, defaultViewport: null });
const [first] = await browser.pages();
for (const [i, url] of FORUM_START.entries()) {
  const page = i === 0 ? first : await browser.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
}
console.log('在跳出來的 Chrome 視窗裡登入百度貼吧和知乎（建議用分身帳號：自動瀏覽可能違反網站的條款，帳號可能被限制）。跳出安全驗證的話也在這裡手動過一次。');
const rl = createInterface({ input: process.stdin, output: process.stdout });
await rl.question('都登入好了就回來這裡按 Enter…');
rl.close();
await browser.close();
console.log('好了。她之後用 forum 讀貼吧和知乎時會用這份登入。');
