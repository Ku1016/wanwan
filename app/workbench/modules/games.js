


import { listProcs, procsOf, serviceItem, SERVICES } from '../procs.js';



export const GAMES = [
  { service: 'mc', name: 'Minecraft', kind: '1.21.4', parts: [['她的身體', 'main', 'src/mc.js'], ['Minecraft 伺服器', 'also', 'Paper 1.21.4']] },
  { service: 'au', name: 'Among Us', kind: '太空狼人殺', parts: [['她的身體', 'main', 'src/au.js'], ['走路的神經網路', 'also', 'play_wanwan.py']], link: { label: '看數值', page: 'au' } },
];

export default {
  id: 'games', title: '遊戲管理：她會玩的遊戲，一個一張卡', order: 13,
  
  async data(ctx, { procs = listProcs } = {}) {
    const now = ctx.now();
    const list = await procs().catch(() => []);
    const on = (def) => Boolean(def) && procsOf(list, def).length > 0;
    return { blocks: [{ type: 'providers', empty: '還沒有遊戲。', items: GAMES.filter((g) => SERVICES[g.service]).map((g) => {
      const s = SERVICES[g.service], it = serviceItem(g.service, list, now), main = on(s);
      return {
        name: g.name, kind: g.kind, count: `${g.parts.length} 個部分`, on: it.on, tone: main ? 'ok' : it.on ? 'warn' : 'off',
        state: it.note?.startsWith('正在開') ? '正在開' : main ? '開著' : it.on ? '只剩一半' : '沒開',
        
        note: it.note ?? (it.on ? `停掉的話：${s.stopNote}` : `開起來會開：${s.name.replace(/^[^（]*（|）$/g, '')}。`),
        ...(it.button ? { switch: true, button: { ...it.button, m: 'status' } } : {}),
        ...(g.link ? { link: g.link } : {}),
        rows: g.parts.map(([name, half, tag]) => { const up = on(half === 'main' ? s : s.also); return { name, tags: [tag], state: up ? '開著' : '沒開', tone: up ? 'ok' : 'off' }; }),
      };
    }) }] };
  },
};
