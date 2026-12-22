

import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { CHROME_PATHS } from '../src/world/vision.js';
import { FEEDS } from '../src/providers/feeds.js';

const DATA = path.join(import.meta.dirname, '..', 'data');
const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p));
if (!executablePath) { console.log('找不到 Chrome'); process.exit(1); }
const puppeteer = (await import('puppeteer-core')).default;
const profile = path.join(DATA, 'social-chrome');
fs.mkdirSync(profile, { recursive: true, mode: 0o700 });
const browser = await puppeteer.launch({ executablePath, headless: false, userDataDir: profile, defaultViewport: null });
const [first] = await browser.pages();
for (const [i, feed] of Object.values(FEEDS).entries()) {
  const page = i === 0 ? first : await browser.newPage();
  await page.goto(feed.url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
}
console.log('在跳出來的 Chrome 視窗裡登入 IG、FB、Threads（建議用分身帳號：自動瀏覽違反這些網站的條款，帳號可能被限制或封鎖）。');
const rl = createInterface({ input: process.stdin, output: process.stdout });
await rl.question('都登入好了就回來這裡按 Enter…');
rl.close();
await browser.close();
fs.writeFileSync(path.join(DATA, 'social-login-at'), String(Date.now())); 
console.log('好了。');
