
import { isRoom } from './paths.js';
export const LEARN_BRIDGE = { qq: 'qq', qqbot: 'qqbot', dc: 'discord' };


export function roomsReady(st, now = Date.now()) {
  return Boolean(st?.connected && st.roomsFor && (st.account ?? st.me) === st.roomsFor && st.roomsAt > 0 &&
    st.roomsAt <= now && now - st.roomsAt < 180_000 && Array.isArray(st.rooms));
}


export function leftRoom(bridge, st, id, now = Date.now()) {
  if (bridge === 'qqbot') return st?.rooms?.some(r => r.id === id && r.left === true) ?? false;
  if (!roomsReady(st, now) || st.rooms.some(r => String(r.id) === id)) return false;
  if (st.confirmed?.includes(id)) return true;
  return st.rooms.length > 0 && Array.isArray(st.previousIds) && st.previousIds.length > 0 && !st.previousIds.includes(id);
}


function currentName(bridge, name) {
  if (bridge === 'qq') return 'QQ・' + name;
  if (bridge === 'discord') return 'DC・' + name.replace('・#', ' #');
  return name;
}


export function roomDirectory({ places = {}, history = [], logs = [], bridges = {}, now = Date.now() } = {}) {
  const rooms = new Map(), aliases = new Map();
  
  function add(room, place, fallback = false) {
    if (!isRoom(room)) return;
    if (!rooms.has(room)) rooms.set(room, { room, name: room, selected: false, listed: false });
    const entry = rooms.get(room);
    if (place && place !== 'QQ' && place !== 'DC') {
      aliases.set(place, aliases.has(place) && aliases.get(place) !== room ? null : room);
      if (!fallback) entry.name = place;
    }
    return entry;
  }
  for (let i = history.length - 1; i >= 0; i--) add(history[i].room, history[i].place);
  for (const r of logs) add(r.room, r.place);
  for (const [name, room] of Object.entries(places)) add(room, name);
  for (const [prefix, bridge] of Object.entries(LEARN_BRIDGE)) {
    const st = bridges[bridge], selected = new Set(st?.picked?.map(String));
    for (const r of st?.rooms ?? []) {
      const id = String(r.id), name = String(r.name ?? '').trim();
      const entry = add(prefix + ':' + id, name && name !== id ? currentName(bridge, name) : '');
      if (!entry) continue;
      entry.listed = true;
      entry.selected = selected.has(id);
      if (entry.name === entry.room) entry.name = currentName(bridge, id);
    }
  }
  const counts = new Map();
  for (const entry of rooms.values()) {
    const [prefix, id] = entry.room.split(':'), bridge = LEARN_BRIDGE[prefix];
    entry.left = leftRoom(bridge, bridges[bridge], id, now);
    counts.set(entry.name, (counts.get(entry.name) ?? 0) + 1);
    if (prefix === 'qq') add(entry.room, 'QQ・' + id, true);
  }
  
  const reserved = new Set([...aliases.keys(), ...counts.keys()]);
  for (const [place, id] of aliases) if (id === null) reserved.add(place + '（群號不明）');
  for (const entry of rooms.values()) {
    entry.label = entry.name;
    if (counts.get(entry.name) > 1 || aliases.get(entry.name) === null) {
      do { entry.label += '（' + entry.room + '）'; } while (reserved.has(entry.label));
      reserved.add(entry.label);
    }
  }
  
  function left(room) {
    if (!isRoom(room)) return false;
    const [prefix, id] = room.split(':'), bridge = LEARN_BRIDGE[prefix];
    return leftRoom(bridge, bridges[bridge], id, now);
  }
  
  const find = (place, room) => rooms.get(room || aliases.get(place));
  
  function label(place, room) {
    const entry = find(place, room);
    if (entry) return entry.left ? null : entry.label;
    if (room && left(room)) return null;
    if (room && aliases.has(place) && aliases.get(place) !== room) return place + '（' + room + '）';
    return !room && aliases.get(place) === null ? place + '（群號不明）' : place;
  }
  
  const membership = ['qq','discord'].map(key => {
    const st = bridges[key];
    if (!roomsReady(st,now)) return null;
    return [[...(st.confirmed ?? [])].sort(), st.rooms.length && Array.isArray(st.previousIds) ? [...st.previousIds].sort() : []];
  });
  const version = JSON.stringify([[...rooms.values()].map(r => [r.room,r.label,r.left]).sort(), [...aliases].sort(), membership]);
  return { rooms, aliases, find, label, left, version };
}


export function batchRooms(sent) {
  const map = new Map();
  for (const {replyBatch:id,room} of sent) if (id && isRoom(room)) {
    map.set(id, map.has(id) && map.get(id) !== room ? null : room);
  }
  return map;
}
