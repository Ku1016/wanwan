


import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

export const CHROME_PATHS = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);


export class Eyes {
  constructor({ url, width = 512, height = 288, log = () => {}, profileDir = 'data/eyes-chrome' }) {
    Object.assign(this, { url, width, height, log, profileDir });
    this.page = null;
    this.failed = false;
    this.starting = null;
  }

  
  async #start() {
    const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p));
    if (!executablePath) throw new Error('找不到 Chrome');
    const puppeteer = (await import('puppeteer-core')).default;
    
    const profile = path.resolve(this.profileDir);
    try { execSync(`pkill -f "user-data-dir=${profile}"`, { stdio: 'ignore' }); } catch {}
    fs.mkdirSync(profile, { recursive: true });
    this.browser = await puppeteer.launch({
      executablePath,
      headless: true,
      userDataDir: profile,
      args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--mute-audio', '--no-first-run', '--renderer-process-limit=1'],
    });
    this.page = await this.browser.newPage();
    
    await this.page.evaluateOnNewDocument(() => {
      window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 500);
    });
    await this.page.setViewport({ width: this.width, height: this.height });
    await this.page.goto(this.url, { waitUntil: 'load', timeout: 20_000 });
    await new Promise((r) => setTimeout(r, 4000)); 
    this.log(`👁 視覺：已開啟第一人稱畫面（${this.url}）`);
  }

  
  
  async snapshot({ wait = true } = {}) {
    if (this.failed) return null;
    try {
      if (!this.page) {
        this.starting ??= this.#start();
        if (!wait) { this.starting.catch(() => {}); return null; }
        await this.starting;
      }
      await new Promise((r) => setTimeout(r, 600)); 
      return await this.page.screenshot({ type: 'jpeg', quality: 60, encoding: 'base64' });
    } catch (e) {
      this.failed = true;
      this.log(`👁 視覺不能用，改回只用文字：${e.message}`);
      this.close();
      return null;
    }
  }

  
  close() {
    this.browser?.close().catch(() => {});
    
    try { execSync(`pkill -f "user-data-dir=${path.resolve(this.profileDir)}"`, { stdio: 'ignore' }); } catch {}
    this.browser = null;
    this.page = null;
  }
}
