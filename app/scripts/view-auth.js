



import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';

const MAX_FAILS = 5; 
const MAX_FAILS_ALL = 30; 
const LOCK_MS = 15 * 60_000;
const SESSION_MS = 30 * 24 * 3600_000;
const sha = (s) => createHash('sha256').update(String(s)).digest();


export const isLocal = (req) => !req.headers['cf-connecting-ip'] && !req.headers['x-forwarded-for'] && /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(String(req.headers.host ?? ''));


export const viewerNotice = ({ url, password }) => [`（系統通知）記憶庫的網址和密碼，分開傳：\n${url}`, password];


export const loginLink = (url, password) => `${String(url).replace(/\/+$/, '')}/k/${password}`;


export const benchNotice = ({ url, password }) => [`（系統通知）手機看汀晚工作台：點了直接進，不用打密碼（這個網址開著的期間，這支手機會記住）。連結裡有通行碼，不要轉給別人：\n<${loginLink(url, password)}>`];


export function ensurePassword(file) {
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const pw = randomBytes(18).toString('base64url');
  fs.writeFileSync(file, `${pw}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return pw;
}

const LOGIN_PAGE = (msg = '') => `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>登入</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#070912;color:#e8ebff;font:16px -apple-system,"PingFang TC",sans-serif}form{display:flex;flex-direction:column;gap:12px;width:min(320px,86vw)}input,button{font:inherit;padding:12px;border-radius:10px;border:1px solid #262c47;background:#0f1221;color:inherit}button{background:#1d1a3a;cursor:pointer}p{margin:0;color:#ff8fa0;font-size:14px}</style></head>
<body><form method="post" action="/login"><input type="password" name="password" placeholder="密碼" autocomplete="current-password" autofocus required aria-label="密碼">${msg ? `<p>${msg}</p>` : ''}<button>進入</button></form></body></html>`;


const GO_PAGE = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="refresh" content="0;url=/bench/"><title>進入工作台</title></head>
<body style="font:16px -apple-system,'PingFang TC',sans-serif;padding:24px"><a href="/bench/">進入工作台</a></body></html>`;


export function createAuth({ passwordOf, now = () => Date.now() }) {
  const sessions = new Map();
  const fails = new Map();
  let allFails = [];
  const recent = (list) => (list ?? []).filter((t) => now() - t < LOCK_MS);
  const send = (res, code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers }); res.end(body); };
  const cookieOf = (req) => /(?:^|;\s*)mv=([\w-]+)/.exec(String(req.headers.cookie ?? ''))?.[1];
  const loggedIn = (req) => { const t = cookieOf(req); const until = t && sessions.get(sha(t).toString('hex')); return Boolean(until && until > now()); };
  return async function guard(req, res) {
    if (isLocal(req)) return true;
    res.setHeader('x-robots-tag', 'noindex, nofollow');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('x-content-type-options', 'nosniff');
    const route = String(req.url).split('?')[0];
    const ip = String(req.headers['cf-connecting-ip'] ?? req.socket?.remoteAddress ?? '?');
    const locked = () => recent(fails.get(ip)).length >= MAX_FAILS || (allFails = recent(allFails)).length >= MAX_FAILS_ALL;
    
    const attempt = (given) => {
      const pw = passwordOf();
      if (pw && timingSafeEqual(sha(given), sha(pw))) {
        const token = randomBytes(32).toString('base64url');
        sessions.set(sha(token).toString('hex'), now() + SESSION_MS);
        fails.delete(ip);
        return `mv=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`;
      }
      fails.set(ip, [...recent(fails.get(ip)), now()]);
      allFails.push(now());
      return '';
    };
    
    if (route.startsWith('/k/')) {
      if (locked()) { send(res, 429, LOGIN_PAGE('錯太多次了，15 分鐘後再試')); return false; }
      const cookie = attempt(route.slice(3, 300));
      if (cookie) send(res, 200, GO_PAGE, { 'set-cookie': cookie });
      else send(res, 401, LOGIN_PAGE('連結不對，用 Discord 最新那則，或打密碼'));
      return false;
    }
    if (loggedIn(req)) return true;
    if (route.endsWith('/login') && req.method === 'POST') {
      if (locked()) { send(res, 429, LOGIN_PAGE('錯太多次了，15 分鐘後再試')); return false; }
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 1024) { send(res, 413, LOGIN_PAGE('太長了')); return false; } }
      const cookie = attempt(new URLSearchParams(body).get('password') ?? '');
      if (cookie) send(res, 303, '', { location: '/bench/', 'set-cookie': cookie }); 
      else send(res, 401, LOGIN_PAGE('密碼不對'));
      return false;
    }
    if (route === '/') send(res, 200, LOGIN_PAGE());
    else send(res, 401, '要先登入');
    return false;
  };
}
