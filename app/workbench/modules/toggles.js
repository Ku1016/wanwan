

import { differs, isOn, PER_BRAIN, setSwitch, SWITCHES, waysOf } from '../../dsh-bridge/lib/settings.js';

export default {
  id: 'toggles', title: '開關：她的工具和機制', order: 20,
  async data(ctx) {
    const groups = [...new Set(Object.values(SWITCHES).map((s) => s.group))];
    
    
    
    
    const ways = waysOf(ctx.switchesFile), other = ways === 'DeepSeek' ? 'Gemini' : 'DeepSeek';
    const diff = PER_BRAIN.filter((k) => differs(k, ctx.switchesFile));
    const off = Object.keys(SWITCHES).filter((k) => k !== 'arch:classic' && k !== 'brain:nogpt' && k !== 'brain:deepseek' && k !== 'brain:gemini36' /* 公開版省略內部註記 */ && k !== 'brain:gemini' && k !== 'brain:sonnet' /* 公開版省略內部註記 */ && !isOn(k, ctx.switchesFile) && !(ways !== 'DeepSeek' && diff.includes(k)));
    const mai = !isOn('arch:classic', ctx.switchesFile);
    return {
      
      
      summary: [...(off.length ? [{ label: '關掉的', value: `${off.length} 個`, tone: 'warn' }] : []), { label: '架構', value: mai ? 'MaiBot 式' : '汀晚現在的', ...(mai ? { tone: 'warn' } : {}) },
        
        ...(ways !== 'DeepSeek' ? [{ label: '每個腦各記一份的', value: `${ways} 那一份（${diff.length} 個跟 DeepSeek 不一樣）`, tone: 'warn' }] : [])],
      blocks: groups.map((g) => ({ type: 'services', title: g, items: Object.entries(SWITCHES).filter(([, s]) => s.group === g).map(([key, s]) => {
        const on = isOn(key, ctx.switchesFile);
        const note = PER_BRAIN.includes(key) ? { note: `每個腦各記一份・現在是 ${ways} 那一份${diff.includes(key) ? `（${other} 那一份${on ? '關著' : '開著'}）` : ''}` } : {};
        return { name: s.label, ...note, on, switch: true, button: { label: on ? '關掉' : '打開', action: 'set', args: { key, on: !on }, ...(on ? { tone: 'danger' } : {}) } };
      }) })),
    };
  },
  actions: [{ id: 'set', label: '開關', run: (ctx, args) => setSwitch(String(args.key ?? ''), args.on === true, ctx.switchesFile) }],
};
