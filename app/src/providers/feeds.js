

import { CHROME_PATHS } from '../world/vision.js';
import fs from 'node:fs';

export const FEEDS = {
  ig: { name: 'IG', url: 'https://www.instagram.com/' },
  fb: { name: 'FB', url: 'https://www.facebook.com/' },
  threads: { name: 'Threads', url: 'https://www.threads.net/' },
};
const BATCH = 3; 
const MAX_SCREENS = 240; 
const NO_NEW_END = 5; 
const TEXT_MAX = 6000;
const WALL = /\/(login|checkpoint|challenge|two_step_verification|two_factor|recover|suspended|disabled)(\/|\?|$|\.)/i;


export function blockedBy({ url = '', hasPassword = false, hasCaptcha = false } = {}) {
  if (hasCaptcha || /checkpoint|challenge|suspended|disabled/i.test(url)) return '要驗證或帳號有狀況';
  if (hasPassword || WALL.test(url)) return '要登入';
  return null;
}


export function createFeeds({ profileDir, launch = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random } = {}) {
  const open = launch ?? (async () => {
    const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p));
    if (!executablePath) throw new Error('找不到 Chrome');
    const puppeteer = (await import('puppeteer-core')).default;
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    return puppeteer.launch({ executablePath, headless: true, userDataDir: profileDir, defaultViewport: { width: 430, height: 900 } });
  });
  return {
    async look(site, { keepGoing = async () => false } = {}) {
      const feed = FEEDS[site];
      if (!feed) throw new Error(`不認得 ${site}`);
      const browser = await open();
      try {
        const page = await browser.newPage();
        await page.goto(feed.url, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await sleep(5000 + random() * 3000);
        const facts = () => page.evaluate(() => ({ url: location.href, hasPassword: Boolean(document.querySelector('input[type=password]')), hasCaptcha: Boolean(document.querySelector('iframe[src*="captcha"]')) }));
        const first = blockedBy(await facts());
        if (first) return { blocked: first, screens: 0 };
        const seen = new Set(); 
        let [shots, fresh, screens, dry] = [[], [], 0, 0];
        for (;;) {
          shots.push(Buffer.from(await page.screenshot({ type: 'jpeg', quality: 60 })));
          const before = seen.size;
          for (const l of String(await page.evaluate(() => document.body.innerText)).split('\n')) if (l.trim() && !seen.has(l.trim())) { seen.add(l.trim()); fresh.push(l.trim()); }
          screens++;
          dry = seen.size === before ? dry + 1 : 0;
          if (dry >= NO_NEW_END) return { screens, end: '滑到底了' };
          if (screens >= MAX_SCREENS) return { screens, end: '滑太久了' };
          if (screens % BATCH === 0) {
            if (!await keepGoing({ shots, text: fresh.join('\n').slice(0, TEXT_MAX), screens })) return { screens };
            shots = [];
            fresh = [];
          }
          await page.mouse.wheel({ deltaY: 650 + random() * 200 });
          await sleep(6000 + random() * 8000); 
          const mid = blockedBy(await facts());
          if (mid) return { blocked: mid, screens };
        }
      } finally {
        await browser.close().catch(() => {});
      }
    },
  };
}
