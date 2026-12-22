


import fs from 'node:fs';
import path from 'node:path';

const MAX_PER_KIND = 12; 
export const DROP_LIFETIME_MS = 5 * 60_000; 
export const WORLD_KINDS = { crafting_table: '工作台', furnace: '熔爐', chest: '箱子', bed: '床' };
export const RESOURCE_KINDS = { diamond_ore: '鑽石礦', iron_ore: '鐵礦', gold_ore: '金礦', coal_ore: '煤礦', redstone_ore: '紅石礦', lapis_ore: '青金石礦', obsidian: '黑曜石' };

const P = (pos) => ({ x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const fmt = (p) => `(${p.x}, ${p.y}, ${p.z})`;
const empty = () => ({ places: {}, world: {}, resources: {}, chests: {}, lastDeath: null });

export class Atlas {
  
  constructor(file = null, { now = () => Date.now() } = {}) {
    this.file = file;
    this.now = now;
    this.dirty = false;
    let saved = {};
    try { if (file) saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 公開版省略內部註記 */ }
    this.data = { ...empty(), ...saved };
  }

  
  save() {
    this.dirty = false;
    if (!this.file) return;
    try { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.writeFileSync(this.file, `${JSON.stringify(this.data)}\n`); } catch { /* 公開版省略內部註記 */ }
  }

  
  setPlace(name, pos) {
    this.data.places[String(name)] = P(pos);
    this.save();
  }

  
  remember(group, kind, pos) {
    const list = (this.data[group][kind] ??= []);
    const p = P(pos);
    if (list.some((q) => dist(q, p) < 3)) return;
    list.push(p);
    if (list.length > MAX_PER_KIND) list.shift();
    this.dirty = true;
  }

  
  forget(group, kind, pos) {
    const list = this.data[group][kind] ?? [];
    const p = P(pos);
    const i = list.findIndex((q) => dist(q, p) < 1);
    if (i >= 0) { list.splice(i, 1); this.dirty = true; }
  }

  
  nearest(group, kind, from, maxDist = Infinity) {
    return (this.data[group][kind] ?? []).map((p) => ({ p, d: dist(p, from) })).filter((x) => x.d <= maxDist).sort((a, b) => a.d - b.d).map((x) => x.p);
  }

  
  updateFromWorld(bot, scan, radius) {
    const me = bot.entity.position;
    const check = (group, kinds) => {
      for (const kind of Object.keys(kinds)) {
        const hit = scan[kind];
        if (hit) this.remember(group, kind, hit.nearest.pos);
        for (const p of [...(this.data[group][kind] ?? [])]) {
          if (dist(p, me) > radius - 2) continue;
          const b = bot.blockAt(p);
          if (b && !b.name.endsWith(kind)) this.forget(group, kind, p);
        }
      }
    };
    check('world', WORLD_KINDS);
    check('resources', RESOURCE_KINDS);
    if (this.dirty) this.save();
  }

  
  setLastDeath(pos, items) {
    this.data.lastDeath = { ...P(pos), items, time: this.now() };
    this.save();
  }

  
  recoverableDeath() {
    const d = this.data.lastDeath;
    if (!d || this.now() - d.time > DROP_LIFETIME_MS) return null;
    return { ...d, secondsLeft: Math.round((DROP_LIFETIME_MS - (this.now() - d.time)) / 1000) };
  }

  
  clearLastDeath() {
    this.data.lastDeath = null;
    this.save();
  }

  
  setChest(pos, items) {
    const p = P(pos);
    const key = `${p.x},${p.y},${p.z}`;
    if (!items) delete this.data.chests[key];
    else this.data.chests[key] = { ...p, items, at: this.now() };
    this.save();
  }

  
  chestWith(name, from) {
    return Object.values(this.data.chests).filter((c) => (c.items[name] ?? 0) > 0).sort((a, b) => (from ? dist(a, from) - dist(b, from) : 0));
  }

  
  text(from = null) {
    const d = this.data;
    const places = Object.entries(d.places).map(([k, p]) => `${k} ${fmt(p)}`);
    const known = (group, kinds) => Object.entries(kinds).flatMap(([kind, label]) => {
      const list = (from ? this.nearest(group, kind, from) : d[group][kind] ?? []).slice(0, 3);
      return list.length ? [`${label} ${list.map(fmt).join('、')}`] : [];
    });
    const chests = Object.values(d.chests).sort((a, b) => (from ? dist(a, from) - dist(b, from) : b.at - a.at)).slice(0, 4)
      .map((c) => `${fmt(c)} ${Object.entries(c.items).map(([n, k]) => `${n}×${k}`).join('、') || '空的'}`);
    const death = this.recoverableDeath();
    return [
      death ? `剛死掉：東西（${death.items}）掉在 ${fmt(death)}，還有 ${death.secondsLeft} 秒會消失` : '',
      places.length ? `你取過名字的地點：${places.join('；')}` : '',
      [...known('world', WORLD_KINDS), ...known('resources', RESOURCE_KINDS)].length ? `記得的位置：${[...known('world', WORLD_KINDS), ...known('resources', RESOURCE_KINDS)].join('；')}` : '',
      chests.length ? `箱子裡有：${chests.join('；')}` : '',
    ].filter(Boolean).join('\n');
  }
}
