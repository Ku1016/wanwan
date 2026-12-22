




import fs from 'node:fs'
import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { BRIDGE_DIR } from './paths.js'




export const CLAUDE = { model: 'claude-sonnet-5-5', url: 'https://api.anthropic.com', effort: 'low', betas: ['server-side-fallback-2026-07-01'] }



export const CLAUDE_MODELS = { sonnet: { model: CLAUDE.model, name: 'Claude Sonnet 5.5', fallback: true, off: 'between_tools' }, haiku: { model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', fallback: false, off: 'disabled' } }


const claudeOf = (model) => Object.values(CLAUDE_MODELS).find((m) => m.model === model)

const idOf = (id) => String(id ?? '').replace(/[^\w-]/g, '_') || 'call'

const argsOf = (s) => { try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} } }

const blocksOf = (content) => (Array.isArray(content) ? content : [{ type: 'text', text: content }]).flatMap((p) => {
  if (p?.type === 'image_url') {
    const url = String(p.image_url?.url ?? ''), m = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(url)
    return [{ type: 'image', source: m ? { type: 'base64', media_type: m[1], data: m[2] } : { type: 'url', url } }]
  }
  const text = String(p?.text ?? '')
  return text.trim() ? [{ type: 'text', text }] : []
})










export function toClaude({ messages = [], tools = [], max_tokens: max = 0, thinking } = {}, { model = CLAUDE.model, minTokens = 4000 } = {}) {
  const system = [], out = []
  const add = (role, content) => { if (!content.length) return; const last = out.at(-1); if (last?.role === role) last.content.push(...content); else out.push({ role, content }) }
  for (const m of messages) {
    if (m.role === 'system' && !out.length) system.push(String(m.content ?? ''))
    else if (m.role === 'assistant') add('assistant', [...blocksOf(m.content).filter((b) => b.type === 'text'), ...(m.tool_calls ?? []).map((c) => ({ type: 'tool_use', id: idOf(c.id), name: String(c.function?.name ?? ''), input: argsOf(c.function?.arguments) }))])
    else if (m.role === 'tool') add('user', [{ type: 'tool_result', tool_use_id: idOf(m.tool_call_id), ...(String(m.content ?? '').trim() ? { content: String(m.content) } : {}) }])
    else add('user', blocksOf(m.role === 'system' ? `（系統）${m.content ?? ''}` : m.content))
  }
  if (out[0]?.role !== 'user' || out.at(-1)?.role !== 'user') throw new Error('Claude 要第一則和最後一則都是對它說的話（它不收預填充）')
  const sys = system.join('\n\n')
  return {
    model, max_tokens: Math.max(Number(max) || 0, minTokens),
    ...(sys.trim() ? { system: [{ type: 'text', text: sys, cache_control: { type: 'ephemeral' } }] } : {}),
    messages: out,
    ...(tools.length ? { tools: tools.map((t) => { const f = t.function ?? t; return { name: f.name, ...(f.description ? { description: f.description } : {}), input_schema: { type: 'object', ...(f.parameters ?? {}) } } }) } : {}),
    output_config: { effort: CLAUDE.effort },
    ...(thinking?.type === 'enabled' ? {} : { thinking: { type: claudeOf(model)?.off ?? 'disabled' } }),
    ...(claudeOf(model)?.fallback ? { betas: CLAUDE.betas, fallbacks: 'default' } : {}),
  }
}


export function fromClaude(res, model = CLAUDE.model) {
  const blocks = res?.content ?? [], u = res?.usage ?? {}, n = (x) => Number(x) || 0
  const calls = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }))
  const miss = n(u.input_tokens) + n(u.cache_creation_input_tokens), hit = n(u.cache_read_input_tokens)
  return {
    ...(res?.stop_reason && { finish: res.stop_reason }),
    message: { role: 'assistant', content: blocks.filter((b) => b.type === 'text').map((b) => b.text).join(''), ...(calls.length ? { tool_calls: calls } : {}) },
    usage: { prompt_tokens: miss + hit, prompt_cache_hit_tokens: hit, prompt_cache_miss_tokens: miss, completion_tokens: n(u.output_tokens), model: res?.model || model },
  }
}





export const CLAUDE_LEDGER = path.join(BRIDGE_DIR, 'claude-usage.jsonl')
export function noteClaude(u = {}, model = CLAUDE.model, { file = CLAUDE_LEDGER, now = Date.now() } = {}) {
  if (!file || (process.env.NODE_TEST_CONTEXT && file === CLAUDE_LEDGER)) return
  const n = (x) => Number(x) || 0
  try { fs.appendFileSync(file, `${JSON.stringify({ at: now, model, in: n(u?.input_tokens), write: n(u?.cache_creation_input_tokens), write1h: n(u?.cache_creation?.ephemeral_1h_input_tokens), cached: n(u?.cache_read_input_tokens), out: n(u?.output_tokens) })}\n`) } catch { /* 公開版省略內部註記 */ }
}




export async function askClaude(body, { cfg, model = CLAUDE.model, onText = null, timeoutMs = 120_000, minTokens = 4000, fetchFn, ledger = CLAUDE_LEDGER, rawJSON = false } = {}) {
  if (!cfg?.key) throw new Error('沒有 Claude 的金鑰（.env 的 CLAUDE_API_KEY）')
  const client = new Anthropic({ apiKey: cfg.key, authToken: null, baseURL: cfg.url, maxRetries: 0, timeout: timeoutMs, ...(fetchFn ? { fetch: fetchFn } : {}) })
  const params = toClaude(body, { model, minTokens })
  let res
  if (onText) {
    let said = ''
    const s = client.beta.messages.stream(params)
    s.on('text', (d) => { said += d; try { onText(said) } catch { /* 公開版省略內部註記 */ } })
    res = await s.finalMessage()
  } else res = await client.beta.messages.create(params)
  noteClaude(res.usage, res.model || model, { file: ledger })
  if (res.stop_reason === 'refusal') throw new Error(`Claude 這次拒答（${res.stop_details?.category ?? '沒說類別'}）`)
  const out = fromClaude(res, model)
  if (res.stop_reason === 'max_tokens' && out.message.tool_calls) throw Object.assign(new Error('Claude 寫到字數上限，工具的參數可能沒寫完'), { observation: { finish: res.stop_reason, kinds: ['truncated'] } })
  
  if (!rawJSON && body?.response_format?.type === 'json_object') out.message.content = /\{[\s\S]*\}/.exec(out.message.content)?.[0] ?? out.message.content
  return out
}
