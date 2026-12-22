











export const GEMINI_NATIVE = { url: 'https://generativelanguage.googleapis.com/v1beta', skipSig: 'skip_thought_signature_validator' }






const SCHEMA_KEYS = new Set(['type', 'format', 'title', 'description', 'nullable', 'enum', 'items', 'properties', 'required', 'minItems', 'maxItems', 'minProperties', 'maxProperties', 'minLength', 'maxLength', 'pattern', 'minimum', 'maximum', 'anyOf', 'default', 'example', 'propertyOrdering'])
export function schemaOf(s) {
  if (Array.isArray(s)) return s.map(schemaOf)
  if (!s || typeof s !== 'object') return s
  const out = {}
  for (const [k, v] of Object.entries(s)) {
    if (!SCHEMA_KEYS.has(k)) continue
    if (k === 'properties') { if (v && typeof v === 'object' && Object.keys(v).length) out.properties = Object.fromEntries(Object.entries(v).map(([n, x]) => [n, schemaOf(x)])) }
    else if (k === 'items' || k === 'anyOf') out[k] = schemaOf(v)
    else if (k === 'type' && Array.isArray(v)) { out.type = v.find((t) => t !== 'null') ?? 'string'; if (v.includes('null')) out.nullable = true }
    else out[k] = v
  }
  if (out.enum && out.type !== 'string') delete out.enum
  if (out.required && !out.properties) delete out.required
  return out
}


const argsOf = (s) => { try { const v = JSON.parse(s || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} } }

const sigOf = (c) => String(c?.extra_content?.google?.thought_signature ?? '')

function partsOf(content) {
  return (Array.isArray(content) ? content : [{ type: 'text', text: content }]).flatMap((p) => {
    if (p?.type === 'media') return [...(p.media?.label ? [{ text: p.media.label }] : []), { inlineData: { mimeType: p.media.mime, data: p.media.data } }]
    if (p?.type === 'image_url') {
      const url = String(p.image_url?.url ?? ''), m = /^data:([\w.+-]+\/[\w.+-]+);base64,(.+)$/s.exec(url)
      return [m ? { inlineData: { mimeType: m[1], data: m[2] } } : { text: `（圖：${url}）` }]
    }
    const text = String(p?.text ?? '')
    return text.trim() ? [{ text }] : []
  })
}


function videoFirst(content) {
  const att = Array.isArray(content) ? content.filter((p) => p?.type === 'media' || p?.type === 'image_url') : []
  if (att.length !== 1 || att[0].media?.kind !== 'video') return partsOf(content)
  return [...partsOf([att[0]]), ...partsOf(content.filter((p) => p !== att[0]))]
}




export function toGemini({ messages = [], tools = [], max_tokens: max = 0, thinking, reasoning_effort: effort, response_format: format } = {}, { least = 'minimal', minTokens = 4000 } = {}) {
  const system = [], contents = [], names = new Map()
  const add = (role, parts) => { if (!parts.length) return; const last = contents.at(-1); if (last?.role === role) last.parts.push(...parts); else contents.push({ role, parts }) }
  for (const m of messages) {
    if (m.role === 'system' && !contents.length) system.push(String(m.content ?? ''))
    else if (m.role === 'assistant') {
      const calls = m.tool_calls ?? [], signed = calls.some(sigOf)
      for (const c of calls) names.set(c.id, String(c.function?.name ?? ''))
      add('model', [...partsOf(m.content ?? '').filter((p) => p.text), ...calls.map((c, i) => ({
        functionCall: { ...(c.id ? { id: String(c.id) } : {}), name: String(c.function?.name ?? ''), args: argsOf(c.function?.arguments) },
        ...(sigOf(c) ? { thoughtSignature: sigOf(c) } : !signed && !i ? { thoughtSignature: GEMINI_NATIVE.skipSig } : {}),
      }))])
    } else if (m.role === 'tool') add('user', [{ functionResponse: { ...(m.tool_call_id ? { id: String(m.tool_call_id) } : {}), name: names.get(m.tool_call_id) || 'tool', response: { result: String(m.content ?? '') } } }])
    else add('user', videoFirst(m.role === 'system' ? `（系統）${m.content ?? ''}` : m.content))
  }
  if (contents.at(-1)?.role !== 'user') throw new Error('Gemini 要最後一則是對它說的話（它不收預填充）')
  const level = thinking?.type === 'disabled' ? least : ({ low: 'low', medium: 'medium', high: 'high', max: 'high' }[effort] ?? 'medium')
  const sys = system.join('\n\n')
  return {
    ...(sys.trim() ? { systemInstruction: { parts: [{ text: sys }] } } : {}),
    contents,
    ...(tools.length ? { tools: [{ functionDeclarations: tools.map((t) => { const f = t.function ?? t, p = schemaOf(f.parameters ?? {}); return { name: f.name, ...(f.description ? { description: f.description } : {}), ...(p.properties ? { parameters: p } : {}) } }) }] } : {}),
    generationConfig: { maxOutputTokens: Math.max(Number(max) || 0, minTokens), thinkingConfig: { thinkingLevel: level.toUpperCase() }, ...(format?.type === 'json_object' ? { responseMimeType: 'application/json' } : {}) },
    store: false,
  }
}





export function fromGemini(json) {
  const n = (x) => Number(x) || 0, u = json?.usageMetadata ?? {}
  const usage = { prompt_tokens: n(u.promptTokenCount) + n(u.toolUsePromptTokenCount), completion_tokens: n(u.candidatesTokenCount) + n(u.thoughtsTokenCount), total_tokens: n(u.totalTokenCount), prompt_tokens_details: { cached_tokens: n(u.cachedContentTokenCount) } }
  
  const media = Array.isArray(u.promptTokensDetails) && u.promptTokensDetails.filter(p =>
    ['IMAGE','AUDIO','VIDEO'].includes(p?.modality) && Number.isFinite(p.tokenCount) && p.tokenCount>=0)
  if (media?.length) usage.prompt_tokens_details.media_tokens = media.reduce((sum,p)=>sum+p.tokenCount,0)
  const cand = json?.candidates?.[0]
  
  const fail = (msg, empty = true) => {
    const finish = cand?.finishReason
    const kinds = [empty && 'empty', finish === 'MAX_TOKENS' && 'truncated'].filter(Boolean)
    return Object.assign(new Error(msg), { usage, observation: { finish, kinds } })
  }
  if (!cand) throw fail(`Gemini 沒有回覆${json?.promptFeedback?.blockReason ? `（擋下了：${json.promptFeedback.blockReason}）` : ''}`)
  const parts = cand.content?.parts ?? []
  const calls = parts.filter((p) => p.functionCall).map((p, i) => ({
    id: String(p.functionCall.id || `call_${i}_${Date.now().toString(36)}`), type: 'function', function: { name: String(p.functionCall.name ?? ''), arguments: JSON.stringify(p.functionCall.args ?? {}) },
    ...(p.thoughtSignature ? { extra_content: { google: { thought_signature: p.thoughtSignature } } } : {}),
  }))
  const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('')
  if (!calls.length && !text.trim()) throw fail(`Gemini 這次沒寫出東西（${cand.finishReason ?? '沒說原因'}）`)
  if (cand.finishReason === 'MAX_TOKENS' && calls.length) throw fail('Gemini 寫到字數上限，工具的參數可能沒寫完', false)
  return { message: { role: 'assistant', content: text, ...(calls.length ? { tool_calls: calls } : {}) }, usage, ...(cand.finishReason && { finish: cand.finishReason }) }
}


const wellFormed = (_k, v) => (typeof v === 'string' ? v.toWellFormed() : v)



export async function askGemini(body, { signal, cfg, model, least, minTokens, timeoutMs = 120_000, fetchFn = fetch, onText = null } = {}) {
  if (!cfg?.key) throw new Error('沒有 Gemini 的金鑰（.env 的 GEMINI_API_KEY）')
  const req = toGemini(body, { least, minTokens })
  const res = await fetchFn(`${GEMINI_NATIVE.url}/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': cfg.key }, body: JSON.stringify(req, wellFormed), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`Gemini（原本的接口）回 ${res.status}：${(await res.text()).slice(0, 200)}`)
  const out = fromGemini(await res.json())
  if (onText && out.message.content) { try { onText(out.message.content) } catch { /* 公開版省略內部註記 */ } }
  return out
}
