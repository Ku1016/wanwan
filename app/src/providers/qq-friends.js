
import fs from 'node:fs';
import path from 'node:path';
import { BRIDGE_DIR, cleanName } from '../../dsh-bridge/lib/paths.js';
import { friendKey, isOwner, picked, qqNumber } from './bridges.js';
import { fetchQQMedia, outgoing, parseMessage, qqMediaOf } from './onebot.js';
import { MEDIA_MAX_BYTES } from './discord-media.js';
import { burstGap } from './fish-bridge.js';


export async function postFriend(input, dir = BRIDGE_DIR, fetchFn = fetch) {
  const url = fs.readFileSync(path.join(dir, 'url'), 'utf8').trim();
  if (!/\/say$/.test(url)) throw Error('找不到好友對話入口');
  const token = fs.readFileSync(path.join(dir, 'token'), 'utf8').trim();
  const res = await fetchFn(url.replace(/\/say$/, '/qq-friend'), {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: JSON.stringify(input), signal: AbortSignal.timeout(300_000),
  });
  if (!res.ok) throw Error('好友對話未完成');
  return res.json();
}


export function qqFriend(ev, me, owner) {
  const id = String(ev?.user_id ?? '');
  if (ev?.post_type !== 'message' || ev.message_type !== 'private' || String(ev.self_id) !== me ||
      ev.sub_type !== 'friend' || ev.group_id != null || !qqNumber(me) || !qqNumber(id) || isOwner(id, owner) || id === me) return '';
  return id;
}


export function createFriendBridge({ bot, owner, dir = BRIDGE_DIR, request = postFriend, fetchFn = fetch,
  publish = () => {}, log = () => {}, now = Date.now, typing = () => {},
  pause = (ms = 1000) => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const file = path.join(dir, 'bridges.json');
  let current;
  
  function login(me) {
    current = { me, people: new Map(), at: 0, jobs: new Map(), seen: new Set(), serial: 0, applied: 0 };
    publish();
  }
  
  function status() {
    return { friends: [...(current?.people.values() ?? [])], friendsAt: current?.at ?? 0 };
  }
  
  function remove(id) {
    const c = current;
    if (!c) return;
    c.people.delete(String(id));
    c.applied = ++c.serial;
    publish();
  }
  
  async function refresh() {
    const c = current;
    if (!c || !qqNumber(c.me) || !bot.ready()) return false;
    const n = ++c.serial;
    try {
      const list = await bot.call('get_friend_list', { no_cache: true });
      if (current !== c || !Array.isArray(list)) return false;
      if (n < c.applied) return true;
      const people = new Map();
      const owners = typeof owner === 'function' ? owner() : owner;
      for (const item of list) {
        const id = String(item?.user_id ?? '');
        if (!qqNumber(id) || id === c.me || isOwner(id, owners)) continue;
        const name = cleanName(item.remark || item.nickname).trim().slice(0, 60) || 'QQ 好友';
        people.set(id, { id, name });
      }
      c.people = people;
      c.at = now();
      c.applied = n;
      publish();
      return true;
    } catch { return false; }
  }
  
  const enabled = (c, id) => c === current && bot.ready() && !isOwner(id, owner) && picked('qq', friendKey(c.me), [], file).includes(id);
  const allowed = (c, id) => enabled(c, id) && c.people.has(id) && now() - c.at < 180_000;

  
  function show(c, id) {
    if (!allowed(c, id)) return false;
    try { Promise.resolve(typing(id)).catch(() => {}); } catch { /* 公開版省略內部註記 */ }
    return true;
  }

  
  function startTyping(c, id) {
    if (!show(c, id)) return () => {};
    let beats = 0;
    const beat = setInterval(() => {
      if (!show(c, id) || ++beats >= 37) clearInterval(beat);
    }, 8000);
    return () => clearInterval(beat);
  }

  
  async function receive(c, id, ev, at, job) {
    if (!enabled(c, id)) return false;
    if (!allowed(c, id) && !await refresh()) return false;
    if (!allowed(c, id)) return false;
    const raw = ev.message ?? ev.raw_message;
    const { text } = parseMessage(raw);
    const media = qqMediaOf(raw).filter(m => m.kind === 'image' || m.kind === 'audio');
    if ((!text && !media.length) || /^#[a-z]\w*(\s|$)/i.test(text)) return false;
    const images = (await fetchQQMedia(media, bot.call, fetchFn)).filter(m => Buffer.byteLength(m.data, 'base64') <= MEDIA_MAX_BYTES);
    if (!allowed(c, id)) return false;
    const result = await request({ action: 'receive', me: c.me, id, at, messageId: String(ev.message_id ?? ''),
      reportHold: true, text: text || '[附件]', images, missed: media.length - images.length });
    
    if (result.ok && result.held) {
      job.again = false;
      job.held = true;
      job.stopTyping?.();
    }
    return result.ok && result.ready;
  }

  
  async function reply(c, id, job) {
    if (!allowed(c, id)) return;
    const draft = await request({ action: 'reply', me: c.me, id });
    
    job.stopTyping();
    if (!draft.ok || !draft.ticket) return;
    
    if (!draft.lines.length) {
      let seen;
      do { seen = job.inbox; await seen; } while (seen !== job.inbox);
      await request({ action: 'sent', me: c.me, id, ticket: draft.ticket, count: 0, uncertain: false });
      return;
    }
    let count = 0, uncertain = false;
    try {
      if (!enabled(c, id) || !await refresh()) return;
      for (const line of draft.lines) {
        
        if (count) {
          if (job.held || !show(c, id)) break;
          await pause(burstGap({ at:draft.ticket, text:line }, draft.ticket));
          if (!allowed(c, id)) break;
        }
        
        
        let seen, permission;
        do {
          seen = job.inbox;
          await seen;
          permission = await request({ action: 'canSend', me: c.me, id, ticket: draft.ticket });
        } while (seen !== job.inbox);
        
        if (!permission.ok || !allowed(c, id)) break;
        try {
          await bot.call('send_private_msg', { user_id: Number(id), message: outgoing(line) });
          count++;
        } catch (err) {
          uncertain = /沒有回應|斷線|逾時|timeout/i.test(String(err?.message));
          log('好友私訊未確認送出');
          break;
        }
      }
    } finally {
      await request({ action: 'sent', me: c.me, id, ticket: draft.ticket, count, uncertain });
    }
  }

  
  async function handle(ev) {
    const c = current;
    const id = qqFriend(ev, c?.me, owner);
    if (!id || !enabled(c, id)) return;
    const key = id + ':' + ev.message_id;
    if (ev.message_id != null) {
      if (c.seen.has(key)) return;
      c.seen.add(key);
      if (c.seen.size > 1000) c.seen.delete(c.seen.values().next().value);
    }
    const job = c.jobs.get(id) ?? { inbox: Promise.resolve(), again: false };
    c.jobs.set(id, job);
    const at = now();
    job.inbox = job.inbox.then(async () => {
      if (await receive(c, id, ev, at, job)) job.again = true;
    }).catch(() => log('好友私訊未交到汀晚'));
    await job.inbox;
    if (!job.busy && job.again) {
      job.busy = (async () => {
        try {
          while (job.again && current === c) {
            job.held = false;
            job.stopTyping = startTyping(c, id);
            try {
              await pause();
              await job.inbox;
              if (job.held) continue;
              job.again = false;
              try { await reply(c, id, job); } catch { log('好友對話未完成'); }
            } finally { job.stopTyping(); job.stopTyping = null; }
          }
        } finally { job.busy = null; }
      })();
    }
    await job.busy;
  }
  return { login, refresh, remove, status, handle };
}
