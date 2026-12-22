
const builtIn = ['look', 'stop', 'help', 'keep', 'rest'];


export const gameTool = name => ['au', 'memory', 'my_files', 'wiki_open', 'remember'].includes(name);


export function actionSchema(skills) {
  const properties = Object.assign({}, ...skills.map(s => s.input_schema?.properties),
    { name: { type: 'string' }, task: { type: 'string', description: '任務編號或名字' }, out: { type: 'boolean' } });
  return { type: 'object', required: ['do'], properties: {
    do: { type: 'string', enum: [...builtIn, ...skills.map(s => s.name)] },
    args: { type: 'object', description: '只填這個動作需要的參數', properties },
  } };
}


export function actionInput({ do: name, args, ...flat }, skills, rooms = []) {
  if (args != null && (typeof args !== 'object' || Array.isArray(args))) return { error: 'args 要用物件填寫動作參數。' };
  const schema = skills.find(s => s.name === name)?.input_schema;
  const input = {};
  for (const [key, value] of [...Object.entries(flat), ...Object.entries(args ?? {})]) {
    if (value == null || (typeof value === 'string' && !value.trim())) continue;
    if (!Object.hasOwn(schema?.properties ?? {}, key) && !(name === 'vent' && key === 'out') && !(name === 'help' && key === 'name'))
      return { error: `${name} 不使用 ${key} 欄位。` };
    if (!['string', 'number', 'boolean'].includes(typeof value)) return { error: `${key} 不能填物件或清單。` };
    if (Object.hasOwn(input, key) && input[key] !== value) return { error: `${key} 和 args.${key} 的值衝突。` };
    input[key] = value;
  }
  const missing = schema?.required?.find(k => !Object.hasOwn(input, k));
  if (missing === 'room') return { error: '要給 room（房間名）。' + (rooms.length ? '這張地圖有：' + rooms.join('、') : '可以用 look 查看房間。') };
  if (name === 'vote' && missing === 'player') return { error: '要給 player（投誰的完整名字），或 skip 跳過。' };
  if (missing) return { error: `${name} 還缺 ${missing}。可用 help 查這個動作的參數。` };
  return { input };
}


export function localAction(content, skills) {
  const match = /^做[：:][ \t]*au[ \t]+([a-z_]+)(?:[ \t]+(.+))?$/.exec(String(content).trim());
  if (!match) return null;
  const [, name, value = ''] = match;
  if (!builtIn.includes(name) && !skills.some(s => s.name === name)) return null;
  if (!value && ['look','stop','keep','rest','tasks','task','group','wander','idle','stay','meeting','fix','report','ability','vent','fake_task'].includes(name))
    return { do: name, args: {} };
  if (name === 'plan') {
    const plan = /^(body|sabotage|idle) (cancel|fix|report|go)(?: ([\p{L}\d_]+))?$/u.exec(value);
    if (!plan || (plan[2] === 'go') !== Boolean(plan[3])) return null;
    const [, trigger, action, room] = plan;
    return { do: name, args: { trigger, action, ...(room ? { room } : {}) } };
  }
  if (!/^[\p{L}\d_]+(?: \d+)?$/u.test(value) || /或|還是|还是|然後|然后/.test(value)) return null;
  const field = { go:'room', help:'name', vote:'player', follow:'player', flee:'player', report:'player', ability:'player',
    task:'task', fake_task:'task', practice:'role', vent:'to', sabotage:'what', kill:'player' }[name];
  if (!field || typeof field !== 'string' || (field === 'player' && /^\d+$/.test(value))) return null;
  const args = { [field]: value };
  return actionInput({ do: name, args }, skills).input ? { do: name, args } : null;
}
