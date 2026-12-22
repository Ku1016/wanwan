

import { ACTIONS, addRule, readRules, removeRule, setRule } from '../../dsh-bridge/lib/triggers.js';
import { SWITCHES } from '../../dsh-bridge/lib/settings.js';


const TOOLS = [{ value: '*', label: '任何工具' }, ...Object.entries(SWITCHES).filter(([k]) => k.startsWith('tool:')).map(([k, s]) => ({ value: k.slice(5), label: s.label }))];
const toolName = (t) => TOOLS.find((x) => x.value === t)?.label ?? t;

export default {
  id: 'triggers', title: '觸發器：她用工具時自動做的事', order: 25, collapsed: true,
  async data(ctx) {
    const rules = readRules(ctx.triggersFile);
    return { blocks: [
      { type: 'services', title: '規則', items: rules.map((r) => ({
        name: `她用「${toolName(r.tool)}」${r.keyword ? `，而且裡面有「${r.keyword}」` : ''} → ${ACTIONS[r.do]}`, note: r.builtin ? '內建' : '你加的', on: r.on,
        buttons: [{ label: r.on ? '關掉' : '打開', action: 'set', args: { id: r.id, on: !r.on } }, ...(r.builtin ? [] : [{ label: '刪掉', action: 'remove', args: { id: r.id }, tone: 'danger' }])],
      })) },
      { type: 'form', title: '加一條規則', action: 'add', submit: '加上去', fields: [
        { key: 'tool', label: '她用了哪個工具', type: 'select', options: TOOLS, value: 'helper' },
        { key: 'keyword', label: '裡面要有這個字才算（可以不填）', type: 'text', value: '' },
        { key: 'do', label: '就自動做什麼', type: 'select', options: Object.entries(ACTIONS).map(([value, label]) => ({ value, label })), value: 'notify' },
      ] },
      { type: 'text', text: '不用另外設「即時看到」：她每用一次工具，「思考」頁的對話輪次馬上看得到。\n這些規則都不替她決定事情：翻回憶只是多給她看、提醒只講「還沒記下來」、通知是傳給你。' },
    ] };
  },
  actions: [
    { id: 'set', label: '開關規則', run: (ctx, args) => setRule(String(args.id ?? ''), args.on === true, ctx.triggersFile) },
    
    { id: 'remove', label: '刪規則', run: (ctx, args) => removeRule(String(args.id ?? ''), ctx.triggersFile) },
    { id: 'add', label: '加規則', run: (ctx, args) => addRule(args.values ?? {}, ctx.triggersFile) },
  ],
};
