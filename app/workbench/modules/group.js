

import fs from 'node:fs';
import path from 'node:path';
import { GROUP_DICE, GROUP_WAKE_LIMIT, readInterests, wakeSummary, wakeSettings, wakeProblem } from '../../dsh-bridge/lib/group.js';
import { HOME_DIR, isRoom } from '../../dsh-bridge/lib/paths.js';
import { roomDirectory } from '../../dsh-bridge/lib/rooms.js';
import { BRIDGES, bridgeView } from './bridges.js';
import { groupTurns } from './status.js';
import { LEARN_BRIDGE, noLearn, setLearn } from '../../src/providers/bridges.js';

import { askHer, restAction, startRestAction, restControls } from '../rest.js';


export async function setGroupWake(ctx, values, post) {
  if (typeof values?.people !== 'string') return { ok: false, note: '缺少白名單。' };
  const people = [...new Set(values.people.split(/\r?\n/).map(p => p.trim().toLowerCase()).filter(Boolean))];
  const input = { people, chance: values.chance, per_hour: values.per_hour };
  const note = wakeProblem(input);
  return note ? { ok: false, note } : askHer(ctx, 'group-wake', input, post);
}


export function groupWakeForm(wake) {
  const { people, chance, per_hour } = wakeSettings(wake);
  return {
    type: 'form', title: 'some · 白名單與喚起機率', action: 'group-wake', submit: '儲存叫醒設定',
    fields: [
      { key: 'people', type: 'lines', label: '白名單', value: people.join('\n'),
        note: `每行一個名字，最多 ${GROUP_WAKE_LIMIT.people} 人，每個名字最多 ${GROUP_WAKE_LIMIT.chars} 字。暱稱含有這些字就算，留空可清空名單。` },
      { key: 'chance', label: '閒聊與關鍵字喚起機率（%）', value: chance, min: 0, max: GROUP_DICE.maxChance * 100, def: GROUP_DICE.chance * 100,
        note: '每則各抽一次。填 0 關閉隨機喚起，點名與白名單不受影響。' },
      { key: 'per_hour', label: '每小時隨機喚起上限（次）', value: per_hour, min: 1, max: GROUP_DICE.perHourMax, step: 1, def: GROUP_DICE.perHour,
        note: '文字群共用最近一小時的次數。她也能調整設定，語音共用參數，仍會因關鍵字喚起。' },
    ],
  };
}


export async function setGroupMode(ctx, mode, post) {
  if (!['all', 'some'].includes(mode)) return { ok: false, note: '模式只有 all 和 some。' };
  return askHer(ctx, 'group-mode', { mode }, post);
}


export const resetGroupTurns = (ctx, post) => askHer(ctx, 'group-turns', {}, post);


export function turnsItem({ n, max, calledMax }) {
  return { name: '群組今天給她看了', on: n < max, state: `${n}／${max} 輪`,
    note: `${n >= max ? `到上限了：之後只給叫到她的（@、回覆、叫名字），到 ${calledMax} 輪為止。` : `到 ${max} 輪之後只給叫到她的。`}按「歸零」從 0 重算（每輪問一次模型）；半夜 0 點也會自己重算`,
    button: { label: '歸零', action: 'group-turns' } };
}


export function groupModeItem(wake) {
  const mode = wake?.mode === 'all' ? 'all' : wake?.mode === 'some' ? 'some' : '';
  const other = mode === 'all' ? 'some' : 'all';
  return { name: '群組叫醒的模式', state: mode || '沒設', on: mode === 'all', switch: true,
    note: 'all 每批都叫她。some 文字群在直接叫她或白名單成員發言時喚起，其餘訊息含關鍵字都按機率抽選。喚起後她可以不回。',
    button: { label: `改成 ${other}`, action: 'group-mode', args: { mode: other } } };
}


export function roomList(g, dir, now = Date.now()) {
  const bridges = Object.fromEntries((dir ? BRIDGES : []).map(b => [b.id, bridgeView(b, dir)]));
  const { rooms } = roomDirectory({ places: g.places, bridges, now });
  const known = new Set(Object.values(g.places ?? {}));
  return [...rooms.values()].filter(r => !r.left && (known.has(r.room) || r.selected)).map(r => [r.label, r.room]);
}


const entries = places => Array.isArray(places) ? places : roomList({places}, null);



export function quietItems(places, quiet = {}) {
  return entries(places).map(([place, room]) => {
    const off = quiet[room];
    return { name: place, on: !off, switch: true, state: off ? '不能說話' : '可以說話',
      note: off ? `${off.at ? `${new Date(off.at).toLocaleString('zh-TW', { hour12: false })} ` : ''}關掉的：那個群不叫她、她發不到那裡，訊息照樣記下來` : '',
      button: { label: off ? '讓她說話' : '不讓她說話', action: 'group-quiet', args: { room, place, quiet: !off } } };
  });
}





export function learnItems(places, file) {
  return entries(places).filter(([, room]) => /^(qq|qqbot|dc):/.test(String(room))).map(([place, room]) => {
    const yes = !noLearn(room, file);
    return { name: place, on: yes, switch: true, state: yes ? '學' : '先不學', button: { label: yes ? '先不學' : '學', action: 'group-learn', args: { room, on: !yes } } };
  });
}


export function setLearnRoom(ctx, { room, on } = {}) {
  const m = /^(qq|qqbot|dc):([0-9A-Za-z_-]{1,80})$/.exec(String(room ?? ''));
  if (!m) return { ok: false, note: '只有 QQ 的群和 Discord 的頻道有這個開關。' };
  setLearn(LEARN_BRIDGE[m[1]], m[2], Boolean(on), path.join(ctx.bridgeDir, 'bridges.json'));
  return { ok: true, note: on ? '之後這個群的話會拿去學（說法、接話樣本），下一則就照新的。' : '之後這個群的話先不學，下一則就照新的。' };
}


export function setQuiet(ctx, { room, place, quiet } = {}) {
  if (!isRoom(room)) return { ok: false, note: '不是群的編號。' };
  const file = path.join(ctx.bridgeDir, 'group-quiet.json'), rooms = { ...(ctx.readJson(file, {})?.rooms ?? {}) };
  const name = String(place ?? '').slice(0, 80) || room;
  if (quiet) rooms[room] = { place: name, at: new Date(ctx.now()).toISOString() }; else delete rooms[room];
  fs.writeFileSync(file, JSON.stringify({ rooms }, null, 1));
  return { ok: true, note: quiet ? `${name} 不讓她說話了：那個群不叫她、她發不到那裡，訊息照樣記下來。` : `${name} 她可以說話了。` };
}

export default {
  id: 'group', title: '群組', order: 25,
  async data(ctx) {
    const g = ctx.readJson(path.join(ctx.bridgeDir, 'group.json'), {}), wake = g.wake;
    const quiet = ctx.readJson(path.join(ctx.bridgeDir, 'group-quiet.json'), {})?.rooms ?? {};
    const rooms = roomList(g, ctx.bridgeDir, ctx.now());
    const learn = learnItems(rooms, path.join(ctx.bridgeDir, 'bridges.json')); 
    return { blocks: [
      ...restControls(ctx),
      { type: 'services', title: '叫醒的模式', items: [groupModeItem(wake)] },
      groupWakeForm(wake),
      { type: 'services', title: '今天給她看的輪數', items: [turnsItem(groupTurns(g, ctx.now()))] },
      rooms.length ? { type: 'services', title: '她能在哪些群說話（關掉的群不叫她、她發不到那裡，訊息照樣記下來）', items: quietItems(rooms, quiet) } : { type: 'text', title: '她能在哪些群說話', text: '還沒有收訊的群。加入後會自動更新。' },
      ...(learn.length ? [{ type: 'services', title: '這些群、頻道的話拿不拿去學（開著＝她從這裡學說法、收接話樣本；她被拉進的新 QQ 群自動收進來時先不學；改了下一則就照新的）', items: learn }] : []),
      { type: 'text', title: '目前的叫醒條件（她用 group_wake 看到的設定）', text: wakeSummary(wake, readInterests(path.join(ctx.homeDir ?? HOME_DIR, 'notes', '在意的事.md')), ctx.now()) },
    ] };
  },
  actions: [
    restAction, startRestAction,
    
    { id: 'group-mode', label: '群組叫醒的模式', run: (ctx, args) => setGroupMode(ctx, String(args.mode ?? '')) },
    { id: 'group-wake', label: '儲存群組白名單與喚起機率', run: (ctx, args) => setGroupWake(ctx, args.values) },
    { id: 'group-quiet', label: '她能不能在這個群說話', run: (ctx, args) => setQuiet(ctx, args) },
    { id: 'group-learn', label: '這個群的話拿不拿去學', run: (ctx, args) => setLearnRoom(ctx, args) },
    { id: 'group-turns', label: '群組今天的輪數歸零', run: (ctx) => resetGroupTurns(ctx) },
  ],
};
