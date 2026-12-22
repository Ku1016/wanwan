


import fs from 'node:fs';
import path from 'node:path';
import { BRIDGE_DIR } from '../../dsh-bridge/lib/paths.js';

export const BRIDGES_FILE = path.join(BRIDGE_DIR, 'bridges.json');

export const statusFile = (name, dir = BRIDGE_DIR) => path.join(dir, `bridge-${name}.json`);


export const readJsonFile = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

export function writeJsonFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
  fs.renameSync(tmp, file);
}


export function picked(name, key, fallback = [], file = BRIDGES_FILE) {
  const v = readJsonFile(file)?.[name]?.[key];
  return (Array.isArray(v) ? v : fallback).map(String);
}


export function setPicked(name, key, id, on, current = [], file = BRIDGES_FILE, rooms) {
  const all = readJsonFile(file) ?? {};
  const cfg = all[name] ?? {};
  const before = Array.isArray(cfg[key]) ? cfg[key] : current;
  const rest = before.map(String).filter((x) => x !== String(id));
  
  if (key === 'groups' && rooms) {
    const known = Array.isArray(cfg.known) ? cfg.known : [...before, ...rooms.map(r => r.id)];
    cfg.known = [...new Set([...known, id].map(String))];
  }
  const next = on ? [...rest, String(id)] : rest;
  writeJsonFile(file, { ...all, [name]: { ...cfg, [key]: next } });
  return next;
}







export function autoPick(name, ids, current = [], { file = BRIDGES_FILE, before = [] } = {}) {
  const all = readJsonFile(file) ?? {}, had = all[name]?.known
  const known = new Set((Array.isArray(had) ? had : [...picked(name, 'groups', current, file), ...before]).map(String))
  const seen = [...new Set((ids ?? []).map(String).filter(Boolean))], added = seen.filter((id) => !known.has(id))
  if (!added.length && Array.isArray(had)) return [] 
  const groups = [...new Set([...picked(name, 'groups', current, file), ...added])]
  const noLearnIds = [...new Set([...(all[name]?.noLearn ?? []).map(String), ...added])]
  writeJsonFile(file, { ...all, [name]: { ...all[name], groups, known: [...new Set([...known, ...seen])], noLearn: noLearnIds } })
  return added
}


import { LEARN_BRIDGE } from '../../dsh-bridge/lib/rooms.js';
export { LEARN_BRIDGE };



export function noLearn(room, file = BRIDGES_FILE) {
  const m = /^(qq|qqbot|dc):(.+)$/.exec(String(room ?? ''));
  return Boolean(m && (readJsonFile(file)?.[LEARN_BRIDGE[m[1]]]?.noLearn ?? []).map(String).includes(m[2]));
}


export const setLearn = (name, id, learn, file = BRIDGES_FILE) => setPicked(name, 'noLearn', String(id), !learn, [], file);


export const friendKey = me => 'friends:' + me;
export const qqNumber = id => typeof id === 'string' && /^[1-9]\d{4,11}$/.test(id);


function extraOwners(qq) {
  const ids = qq?.extraOwners;
  return Array.isArray(ids) ? ids.filter(qqNumber) : [];
}


export function ownerAccounts(primary, file = BRIDGES_FILE) {
  return qqNumber(primary) ? [...new Set([primary, ...extraOwners(readJsonFile(file)?.qq)])] : [];
}


export function isOwner(id, owner) {
  const ids = typeof owner === 'function' ? owner() : owner;
  return !!id && (Array.isArray(ids) ? ids.includes(String(id)) : String(id) === String(ids ?? ''));
}


export const friendsReady = (st, now = Date.now()) => Boolean(st?.connected && qqNumber(st.me) && Array.isArray(st.friends) &&
  st.friendsAt > 0 && st.friendsAt <= now && now - st.friendsAt < 180_000);


function friendOpen(me, id, dir) {
  if (!qqNumber(me) || !qqNumber(id) || id === me) return false;
  const qq = readJsonFile(path.join(dir, 'bridges.json'))?.qq;
  const ids = qq?.[friendKey(me)];
  return Array.isArray(ids) && ids.map(String).includes(id) && !extraOwners(qq).includes(id);
}


export function friendKept(me, id, dir = BRIDGE_DIR, now = Date.now()) {
  if (!friendOpen(me, id, dir)) return false;
  const st = readStatus('qq', dir);
  return st?.me !== me || !friendsReady(st, now) || st.friends.some(f => f?.id === id);
}


export function allowedFriend(me, id, dir = BRIDGE_DIR, now = Date.now()) {
  if (!friendOpen(me, id, dir)) return null;
  const st = readStatus('qq', dir);
  if (st?.me !== me || !friendsReady(st, now)) return null;
  return st.friends.find(f => f?.id === id) ?? null;
}


export function writeStatus(name, data, { dir = BRIDGE_DIR, now = Date.now } = {}) {
  try { writeJsonFile(statusFile(name, dir), { at: now(), ...data }); } catch { /* 公開版省略內部註記 */ }
}


export const readStatus = (name, dir = BRIDGE_DIR) => readJsonFile(statusFile(name, dir));


export function roomSnapshot(previous, me, rooms, now, removed = []) {
  const same = previous?.roomsFor === me && previous.roomsAt > 0 && previous.roomsAt <= now && now - previous.roomsAt < 180_000;
  const ids = new Set(rooms.map(r => r.id));
  const previousIds = same && previous.rooms.length ? previous.rooms.map(r => r.id) : null;
  const confirmed = [...new Set([...(same ? previous.confirmed : []), ...removed.map(String)])].filter(id => !ids.has(id));
  return { rooms, roomsAt: now, roomsFor: me, previousIds, confirmed };
}
