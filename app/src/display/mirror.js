




import mc from 'minecraft-protocol';
import prismarineItem from 'prismarine-item';
import { toNotchianYaw, toNotchianPitch } from 'mineflayer/lib/conversions.js';

const { states } = mc;
const DIG_ID = 0x7ff00000; 


export function startMirror({ port, version, log = () => {}, reconnect = () => {} }) {
  let viewer = null; 
  let stream = null; 
  let current = null; 
  let pending = []; 
  let tp = 0;

  const server = mc.createServer({ host: '127.0.0.1', port, version, 'online-mode': false, keepAlive: false, motd: '汀晚的畫面', maxPlayers: 1, hideErrors: true, enforceSecureProfile: false });
  server.on('error', (e) => log(`🖥️ 她畫面的埠 ${port} 開不起來：${e.message}`));
  server.on('listening', () => log(`🖥️ 她的畫面：用真的 Minecraft 視窗連 127.0.0.1:${port} 就看得到她在玩`));

  
  const canSend = (state) => viewer && (state === 'configuration' ? viewer.state === states.CONFIGURATION : viewer.state === states.PLAY && viewer.ready);
  
  function pump() {
    while (pending.length && canSend(pending[0].state)) viewer.writeRaw(pending.shift().buffer);
  }
  
  const send = (bot, name, data) => {
    if (bot !== stream || !viewer?.ready || viewer.state !== states.PLAY || pending.length) return;
    try { viewer.write(name, data); } catch { /* 公開版省略內部註記 */ }
  };
  
  function begin(bot) {
    stream = bot;
    pending = [];
    if (viewer?.state === states.PLAY) { viewer.ready = false; try { viewer.write('start_configuration', {}); } catch {} }
  }

  server.on('login', (client) => {
    if (viewer) { client.end('已經有一個她的畫面開著了'); return; }
    viewer = client;
    client.ready = false;
    
    client.removeAllListeners('login_acknowledged');
    client.once('login_acknowledged', () => {
      client.state = states.CONFIGURATION;
      server.emit('viewerReady');
      if (stream) { pump(); return; } 
      if (current && !current._client.ended) {
        log('🖥️ 她的畫面連上了，讓她重新連線一次（畫面要從登入開始接）');
        reconnect(current);
      } else log('🖥️ 她的畫面連上了，等她連上伺服器');
    });
    client.on('configuration_acknowledged', () => { client.state = states.CONFIGURATION; pump(); });
    client.on('finish_configuration', () => { client.state = states.PLAY; client.ready = true; pump(); });
    client.on('end', () => {
      if (viewer !== client) return;
      viewer = null;
      stream = null;
      pending = [];
      log('🖥️ 她的畫面關掉了');
    });
    client.on('error', () => {});
  });

  
  function attach(bot) {
    try { hook(bot); } catch (e) { log(`🖥️ 她的畫面接不上這條連線（不影響她）：${e.message}`); }
  }

  
  function hook(bot) {
    current = bot;
    if (viewer) begin(bot); 
    const Item = prismarineItem(version);
    bot._client.on('raw', (buffer, meta) => {
      if (bot !== stream || !viewer || (meta.state !== 'configuration' && meta.state !== 'play')) return;
      pending.push({ state: meta.state, buffer });
      pump();
    });

    
    let digging = null;
    const write = bot._client.write.bind(bot._client);
    bot._client.write = (name, data) => {
      try {
        if (name === 'arm_animation') send(bot, 'animation', { entityId: bot.entity?.id ?? 0, animation: data.hand === 1 ? 3 : 0 });
        else if (name === 'held_item_slot') send(bot, 'held_item_slot', { slot: data.slotId });
        else if (name === 'close_window') send(bot, 'close_window', { windowId: data.windowId });
        else if (name === 'block_dig' && data.status === 0) {
          const block = bot.blockAt?.(data.location);
          digging = { location: data.location, start: Date.now(), ms: Math.max(50, block ? bot.digTime(block) : 1000) };
        } else if (name === 'block_dig' && (data.status === 1 || data.status === 2) && digging) {
          send(bot, 'block_break_animation', { entityId: DIG_ID, location: digging.location, destroyStage: -1 });
          digging = null;
        }
      } catch { /* 公開版省略內部註記 */ }
      return write(name, data);
    };
    
    const slotSync = (windowId) => (slot, _old, item) => {
      try { send(bot, 'set_slot', { windowId, stateId: 0, slot, item: Item.toNotch(item) }); } catch {}
    };
    
    bot.once('spawn', () => { try { bot.inventory?.on('updateSlot', slotSync(0)); } catch {} });
    bot.on('windowOpen', (win) => win.on('updateSlot', slotSync(win.id)));
    
    bot.on('physicsTick', () => {
      const e = bot.entity;
      if (!e?.position || !e.velocity || bot !== stream) return;
      send(bot, 'position', {
        teleportId: ++tp, x: e.position.x, y: e.position.y, z: e.position.z, dx: e.velocity.x, dy: e.velocity.y, dz: e.velocity.z,
        yaw: toNotchianYaw(e.yaw), pitch: toNotchianPitch(e.pitch), flags: {},
      });
      if (digging) send(bot, 'block_break_animation', { entityId: DIG_ID, location: digging.location, destroyStage: Math.min(9, Math.floor(((Date.now() - digging.start) / digging.ms) * 10)) });
    });
  }

  return { attach, server, close: () => server.close(), get viewer() { return viewer; } };
}
