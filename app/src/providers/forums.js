


import fs from 'node:fs';
import { CHROME_PATHS } from '../world/vision.js';


export const FORUM_HOSTS = { 'tieba.baidu.com': '貼吧', 'www.zhihu.com': '知乎', 'zhuanlan.zhihu.com': '知乎專欄' };
export const FORUM_START = ['https://tieba.baidu.com/', 'https://www.zhihu.com/hot']; 
const TEXT_MAX = 12_000;
const LINKS_MAX = 20;
const SCREENS_MAX = 6;


export function forumUrl(url) {
  try {
    const u = new URL(String(url ?? '').trim());
    return u.protocol === 'https:' && FORUM_HOSTS[u.hostname] ? u.href : '';
  } catch { return ''; }
}


export function walled({ url = '', title = '', text = '', hasPassword = false } = {}) {
  if (/安全验证|安全驗證|百度安全|请完成验证|請完成驗證|验证码|驗證碼|captcha/i.test(`${title}\n${text.slice(0, 300)}`) || /wappass\.baidu\.com|\/captcha|unhuman/i.test(url)) return '要過安全驗證';
  
  if (/请求存在异常|限制本次访问|請求存在異常|限制本次訪問/.test(text.slice(0, 300))) return '被網站限制了（它認出是程式在讀）';
  if (hasPassword || /passport\.baidu\.com|\/signin|\/login/i.test(url)) return '要登入';
  return null;
}


export function createForums({ profileDir, launch = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random } = {}) {
  const open = launch ?? (async () => {
    const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p));
    if (!executablePath) throw new Error('找不到 Chrome');
    const puppeteer = (await import('puppeteer-core')).default;
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    
    try { return await puppeteer.launch({ executablePath, headless: true, userDataDir: profileDir, defaultViewport: { width: 1100, height: 1000 } }); } catch (err) { throw new Error(`瀏覽器開不起來（這份登入同時只能給一個瀏覽器用：可能星夢登入貼吧知乎的那個 Chrome 視窗還開著，或另一邊正在讀貼吧或知乎）：${String(err?.message ?? err).split(String.fromCharCode(10))[0].slice(0, 100)}`); }
  });
  let busy = false;
  return {
    async read(url, { screens = 2 } = {}) {
      const target = forumUrl(url);
      if (!target) throw new Error(`只能開 ${Object.keys(FORUM_HOSTS).join('、')} 的 https 網址`);
      if (busy) throw new Error('上一頁還在讀，等它讀完');
      busy = true;
      let browser = null;
      try {
        
        browser = await open();
        const page = await browser.newPage();
        await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 45_000 });
        await sleep(3000 + random() * 2000);
        const facts = () => page.evaluate(() => ({ url: location.href, title: document.title, text: document.body?.innerText ?? '', hasPassword: Boolean(document.querySelector('input[type=password]')) }));
        const seen = new Set();
        const lines = [];
        let f = await facts();
        for (let i = 0; ; i += 1) {
          const wall = walled(f);
          if (wall) return { blocked: wall, title: f.title };
          for (const l of f.text.split('\n')) { const t = l.trim(); if (t && !seen.has(t)) { seen.add(t); lines.push(t); } }
          if (i + 1 >= Math.min(SCREENS_MAX, Math.max(1, Number(screens) || 1))) break;
          await page.mouse.wheel({ deltaY: 900 + random() * 300 });
          await sleep(2500 + random() * 2500); 
          f = await facts();
        }
        
        const links = await page.evaluate((max) => {
          const out = [], had = new Set();
          for (const a of document.querySelectorAll('a[href]')) {
            const href = a.href, text = (a.innerText || a.title || '').trim().replace(/\s+/g, ' ');
            if (!/tieba\.baidu\.com\/p\/\d+|zhihu\.com\/question\/\d+/.test(href) || text.length < 4) continue;
            const key = href.split(/[?#]/)[0];
            if (had.has(key)) continue;
            had.add(key);
            out.push({ text: text.slice(0, 60), url: key });
            if (out.length >= max) break;
          }
          return out;
        }, LINKS_MAX);
        return { title: f.title, text: lines.join('\n').slice(0, TEXT_MAX), links };
      } finally {
        busy = false;
        await browser?.close().catch(() => {});
      }
    },
  };
}
