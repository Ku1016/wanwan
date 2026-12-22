
import fs from 'node:fs';
import path from 'node:path';
import { clockStamp, restNow, WAKE } from '../dsh-bridge/lib/home.js';



export async function askHer(ctx, name, body, post = (url, opt) => fetch(url, opt).then(async (r) => ({ status: r.status, body: await r.json().catch(() => ({})) }))) {
  let url = '', token = '';
  try { url = fs.readFileSync(path.join(ctx.bridgeDir, 'url'), 'utf8').trim().replace(/say$/, name); token = fs.readFileSync(path.join(ctx.bridgeDir, 'token'), 'utf8').trim(); } catch { return { ok: false, note: '找不到她的程式的網址，可能還沒開過。' }; }
  try {
    const r = await post(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    return { ok: r.status === 200 && r.body?.ok !== false, note: String(r.body?.note ?? `她的程式回 ${r.status}`) };
  } catch { return { ok: false, note: '她的程式沒開或沒回應，改不了。' }; }
}


export function startBenchRest(ctx, args, post) {
  return askHer(ctx, 'rest-start', { minutes: args?.minutes }, post);
}

export const startRestAction = { id: 'rest-start', label: '開始強制休息', run: (ctx, args) => startBenchRest(ctx, args) };


export function endBenchRest(ctx, args, post) {
  return askHer(ctx, 'rest-end', { from: args?.from, until: args?.until }, post);
}

export const restAction = { id: 'rest-end', label: '強制結束休息', run: (ctx, args) => endBenchRest(ctx, args) };


export function restControls(ctx, home = ctx.readJson(path.join(ctx.bridgeDir, 'home.json'), {})) {
  const active = restNow(home, ctx.now());
  if (!active && home.rest) return [{ type: 'text', title: '休息已到點', text: '等汀晚的程式整理完這次休息的通知，就可以再設定。' }];
  if (!active) return [{ type: 'services', title: '休息', items: [{
    name: '強制休息', on: false, switch: true,
    minutes: { min: WAKE.alarmMinMs / 60000, max: WAKE.restMaxMs / 60000, def: 60 },
    note: '可選 10 分鐘至 24 小時。你的私訊和鬧鐘照常，群聊暫停，已開始的回覆可能會送出。好友留言等對方下次來訊再接續。',
    button: { label: startRestAction.label, action: startRestAction.id },
  }] }];
  const { from, until } = active;
  return [{ type: 'services', title: '本次休息', items: [{
    name: (active.forced ? '強制休息到 ' : '休息到 ') + clockStamp(new Date(until)), on: true, switch: true,
    note: (active.forced ? '你在工作台設定的休息。' : '她自己安排的休息。') + '關閉開關可提早結束。你仍能私訊，鬧鐘照常。',
    button: { label: restAction.label, action: restAction.id, args: { from, until } },
  }] }];
}
