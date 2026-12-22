




import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createBili } from '../src/providers/bili.js';
import { CHROME_PATHS } from '../src/world/vision.js';

const DATA = path.join(import.meta.dirname, '..', 'data');
const PASSPORT = 'https://passport.bilibili.com/x/passport-login/web/qrcode';
const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36', referer: 'https://www.bilibili.com/' };
const KEEP = /^(SESSDATA|bili_jct|DedeUserID)$/; 
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


function drawQr(url, file) {
  const swift = `import CoreImage; import AppKit
let f = CIFilter(name: "CIQRCodeGenerator")!; f.setValue(CommandLine.arguments[1].data(using: .utf8)!, forKey: "inputMessage")
let i = f.outputImage!.transformed(by: CGAffineTransform(scaleX: 10, y: 10))
let r = NSBitmapImageRep(ciImage: i); try! r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[2]))`;
  const src = path.join(DATA, 'bili-qr.swift');
  fs.writeFileSync(src, swift);
  try { execFileSync('swift', [src, url, file], { stdio: 'ignore' }); } finally { fs.rmSync(src, { force: true }); }
}


async function save(cookie) {
  const file = path.join(DATA, 'bili.json');
  fs.writeFileSync(file, JSON.stringify({ cookie }), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  console.log(`✅ 登入成功：${await createBili({ cookie }).whoami()}（登入資料只存在這台電腦的 data/bili.json）`);
}


async function loginWithQr() {
  const { data } = await (await fetch(`${PASSPORT}/generate`, { headers: UA })).json();
  const png = path.join(DATA, 'bili-qr.png');
  drawQr(data.url, png);
  execFileSync('open', [png]);
  console.log('用手機 B 站掃剛跳出來的 QR Code，然後在手機上按確認（3 分鐘內）…');
  try {
    for (;;) {
      await sleep(2000);
      const res = await fetch(`${PASSPORT}/poll?qrcode_key=${encodeURIComponent(data.qrcode_key)}`, { headers: UA });
      const { code } = (await res.json()).data;
      if (code === 86038) { console.log('QR Code 過期了，再點一次「登入B站.command」'); process.exit(1); }
      if (code !== 0) continue; 
      await save(res.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => KEEP.test(c.split('=')[0])).join('; '));
      break;
    }
  } finally {
    fs.rmSync(png, { force: true });
  }
}


async function loginWithChrome() {
  const executablePath = CHROME_PATHS.find((p) => fs.existsSync(p));
  if (!executablePath) { console.log('找不到 Chrome'); process.exit(1); }
  const puppeteer = (await import('puppeteer-core')).default;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bili-login-'));
  const browser = await puppeteer.launch({ executablePath, headless: false, userDataDir: profile, defaultViewport: null });
  try {
    const [page] = await browser.pages();
    await page.goto('https://passport.bilibili.com/login', { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => {});
    console.log('在跳出來的 Chrome 視窗裡，用手機 B 站掃頁面上的 QR Code，然後在手機上按確認（3 分鐘內）…');
    for (let i = 0; i < 90; i++) {
      await sleep(2000);
      if (!browser.connected) { console.log('Chrome 視窗被關掉了，沒有登入'); process.exitCode = 1; return; }
      const got = (await page.cookies('https://www.bilibili.com', 'https://passport.bilibili.com').catch(() => [])).filter((c) => KEEP.test(c.name) && c.value);
      if (new Set(got.map((c) => c.name)).size < 3) continue;
      await save([...new Map(got.map((c) => [c.name, `${c.name}=${c.value}`])).values()].join('; '));
      return;
    }
    console.log('等了 3 分鐘還沒登入，再點一次「登入B站.bat」');
    process.exitCode = 1;
  } finally {
    await browser.close().catch(() => {});
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
}

fs.mkdirSync(DATA, { recursive: true });
await (process.platform === 'win32' ? loginWithChrome() : loginWithQr());
