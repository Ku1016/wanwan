

import { failsWithoutMoving } from '../skills/index.js';


const NO_QUEUE = new Set(['chat', 'look_around', 'get_recipe', 'eat']);


export function validateInput(schema, input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return '參數要是一個物件';
  for (const key of schema.required ?? []) if (input[key] === undefined) return `缺少參數 ${key}`;
  for (const [key, value] of Object.entries(input)) {
    const spec = schema.properties?.[key];
    if (!spec) return `沒有 ${key} 這個參數${Object.keys(schema.properties ?? {}).length ? `（有的是 ${Object.keys(schema.properties).join('、')}）` : '（這個動作不用參數）'}`;
    if (spec.type === 'integer' && !Number.isInteger(value)) return `${key} 要是整數`;
    if (spec.type === 'number' && typeof value !== 'number') return `${key} 要是數字`;
    if (spec.type === 'string' && typeof value !== 'string') return `${key} 要是字串`;
    if (spec.enum && !spec.enum.includes(value)) return `${key} 要是 ${spec.enum.join('／')} 其中之一`;
    if (spec.minimum !== undefined && value < spec.minimum) return `${key} 不能小於 ${spec.minimum}`;
    if (spec.maximum !== undefined && value > spec.maximum) return `${key} 不能大於 ${spec.maximum}`;
  }
  return null;
}


export const skillList = (skills) => Object.entries(skills).map(([name, s]) => ({ name, description: s.description, input_schema: s.input_schema ?? { type: 'object', properties: {} } }));


export async function runSkill({ bot, runner, skills, name, input = {}, timeoutMs = 90_000 }) {
  const skill = skills[name];
  if (!skill) return { ok: false, text: `沒有 ${name} 這個動作。` };
  const err = validateInput(skill.input_schema ?? {}, input);
  if (err) return { ok: false, text: `參數不對：${err}` };
  let quick = NO_QUEUE.has(name);
  
  if (!quick) { try { quick = failsWithoutMoving(bot, name, input); } catch { /* 公開版省略內部註記 */ } }
  if (quick) {
    try { return { ok: true, text: String(await skill.run(input) ?? '完成') }; } catch (e) { return { ok: false, text: `沒做成：${e?.message ?? e}` }; }
  }
  return runner.run(name, (signal) => skill.run(input, signal), skill.timeoutMs ?? timeoutMs);
}
