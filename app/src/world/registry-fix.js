









export function patchRegistry(bot) {
  const materials = bot.registry?.materials;
  if (!materials?.['mineable/pickaxe'] || materials.__patched) return;
  for (const name of Object.keys(materials)) {
    if (name.startsWith('incorrect_for_')) materials[name] = { ...materials['mineable/pickaxe'], ...materials[name] };
  }
  materials.__patched = true;
}


export function toolTypeFor(material = '') {
  if (material.startsWith('incorrect_for_')) return 'pickaxe';
  return ['pickaxe', 'axe', 'shovel'].find((t) => material.includes(`/${t}`)) ?? null;
}





export function enableTickEnd(bot) {
  if (bot.tickEndEnabled) return;
  
  const hasPacket = (() => {
    try { return !!bot.registry?.protocol?.play?.toServer?.types?.packet_tick_end; } catch { return false; }
  })();
  if (!hasPacket) return;
  bot.tickEndEnabled = true;
  
  
  const MOVE = new Set(['position', 'position_look']);
  const write = bot._client.write.bind(bot._client);
  let moved = false;
  bot._client.write = (name, params) => {
    if (MOVE.has(name)) {
      if (moved) write('tick_end', {});
      moved = true;
    } else if (name === 'tick_end') moved = false;
    return write(name, params);
  };
  bot.on('physicsTick', () => queueMicrotask(() => {
    if (bot._client?.state === 'play' && !bot._client.ended) bot._client.write('tick_end', {});
  }));
}




export function enableSlowClicks(bot, ms = 150) {
  if (bot.slowClicks) return;
  bot.slowClicks = true;
  const click = bot.clickWindow.bind(bot);
  bot.clickWindow = async (...args) => {
    const r = await click(...args);
    await new Promise((resolve) => setTimeout(resolve, ms));
    
    const w = bot.currentWindow ?? bot.inventory;
    if (process.env.SYNC_EACH_CLICK !== '0' && bot._syncWindow) await Promise.race([bot._syncWindow(w), new Promise((resolve) => setTimeout(resolve, 1000))]).catch(() => {});
    return r;
  };
  
  
  
  
  bot.activateEntity = (entity, ...rest) => bot.activateEntityAt(entity, entity.position.offset(0, (entity.height ?? 1) * 0.6, 0), ...rest);
  const putAway = bot.putAway.bind(bot);
  bot.putAway = async (slot) => {
    const w = bot.currentWindow ?? bot.inventory;
    if (slot === 0 && bot._syncWindow) await bot._syncWindow(w).catch(() => {});
    return putAway(slot);
  };
}




const BODY_HALF = 0.3;
const BODY_HEIGHT = 1.8;
const TOUCH = 1e-7; 




export function wallTouch(pos, blockAt) {
  const lo = { x: pos.x - BODY_HALF, y: pos.y, z: pos.z - BODY_HALF };
  const hi = { x: pos.x + BODY_HALF, y: pos.y + BODY_HEIGHT, z: pos.z + BODY_HALF };
  
  const cells = (a) => {
    const out = [];
    
    for (let i = Math.floor(lo[a] + TOUCH) - (a === 'y' ? 1 : 0); i <= Math.floor(hi[a] - TOUCH); i++) out.push(i);
    return out;
  };
  
  const touches = (axis, dir) => {
    const face = dir > 0 ? hi[axis] : lo[axis];
    const [a, b] = ['x', 'y', 'z'].filter((k) => k !== axis);
    const along = [...new Set([Math.floor(face - TOUCH), Math.floor(face + TOUCH)])];
    for (const i of along) for (const j of cells(a)) for (const k of cells(b)) {
      const c = { [axis]: i, [a]: j, [b]: k };
      const block = blockAt(c.x, c.y, c.z);
      if (!block || block.boundingBox !== 'block') continue;
      for (const s of block.shapes ?? [[0, 0, 0, 1, 1, 1]]) {
        const min = { x: c.x + s[0], y: c.y + s[1], z: c.z + s[2] };
        const max = { x: c.x + s[3], y: c.y + s[4], z: c.z + s[5] };
        const flush = dir > 0 ? Math.abs(min[axis] - face) < TOUCH : Math.abs(max[axis] - face) < TOUCH;
        
        const overlap = [a, b].every((o) => min[o] < hi[o] - TOUCH && max[o] > lo[o] + TOUCH);
        if (flush && overlap) return true;
      }
    }
    return false;
  };
  
  const side = (axis) => (touches(axis, 1) ? -1 : touches(axis, -1) ? 1 : 0);
  return { x: side('x'), z: side('z'), y: touches('y', 1) ? -1 : 0 }; 
}


export function enableWallGap(bot, gap = 1e-4) {
  if (bot.wallGap) return;
  bot.wallGap = true;
  const Vec3 = bot.entity.position.constructor;
  
  const blockAt = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
  bot.on('physicsTick', () => {
    const p = bot.entity?.position;
    if (!p) return;
    const t = wallTouch(p, blockAt);
    p.x += t.x * gap;
    p.y += t.y * gap;
    p.z += t.z * gap;
  });
}
