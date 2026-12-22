





const COLOR_IDS = ['red', 'blue', 'green', 'pink', 'orange', 'yellow', 'black', 'white', 'purple', 'brown', 'cyan', 'lime', 'maroon', 'rose', 'banana', 'gray', 'tan', 'coral'];
const SAY_COLOR = { red: 'red', blue: 'blue', db: 'blue', green: 'green', dg: 'green', pink: 'pink', orange: 'orange', yellow: 'yellow', yel: 'yellow',
  black: 'black', blk: 'black', white: 'white', purple: 'purple', purp: 'purple', brown: 'brown', cyan: 'cyan', lb: 'cyan', lime: 'lime', lg: 'lime',
  maroon: 'maroon', rose: 'rose', banana: 'banana', gray: 'gray', grey: 'gray', tan: 'tan', coral: 'coral' };

const LIKE = { pink: ['rose'], rose: ['pink'], green: ['lime'], lime: ['green'], blue: ['cyan'], cyan: ['blue'], yellow: ['banana'], banana: ['yellow'],
  red: ['coral', 'maroon'], maroon: ['red'], coral: ['red'], black: ['gray'], gray: ['black'], brown: ['tan'], tan: ['brown'] };
const words = (list) => new Set(list.split(' '));
const ACCUSE = words('sus sussy ss sr self vent vented venting vents kill killed kills killer killing imp impo impostor imposter fake faking faked lie lying liar lied '
  + 'vote votes voted kick eject weird wierd quiet follow following hiding hide sabotage sabo its maybe think about first next then bye goodbye '
  + 'viper phantom shapeshifter shifter');
const DEFEND = words('safe clear cleared clean innocent vouch trust confirm confirmed legit good fine scan scanned visual vis');
const NEGATE = words('not isnt didnt dont wasnt aint never no nah');
const ASK = words('who which where what whats why how wya wyd when');
const IMP_ROLE = words('viper phantom shapeshifter shifter ss shifted shapeshifted poofed');
const CREW_ROLE = words('eng engi engineer sci scientist tracker detective noisemaker sheriff sherif');
const SELF = words('i im am my me soy ive got');
const PLACE = words('caf cafe cafeteria weapons o2 nav navigation shields comms comm coms communications storage admin elec electric electrical engine engines '
  + 'security sec cams reactor med medbay hallway lab laboratory office dropship specimen decontam boiler launchpad locker balcony greenhouse cockpit brig vault '
  + 'armory kitchen records lounge showers cargo medical dorm jungle lookout mining beach highlands lower upper');
const TASK = words('task tasks scan scanned trash asteroids asteroid swipe card wires download upload fuel garbage chute align divert calibrate samples sample '
  + 'manifolds simon keys vitals');


export const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/[l1]/g, 'i').replace(/0/g, 'o');

const SAY = Object.entries(SAY_COLOR).map(([k, v]) => [norm(k), v]); 
const LIGHT = { [norm('blue')]: 'cyan', [norm('green')]: 'lime', [norm('pink')]: 'rose' }; 
const COMMON = new Set('the and you not did was who why what its him her she they his vote skip sus kill body self where saw see with yes yeah idk lol bro guys just think'.split(' ').map(norm));
const DEATH = new Set('dead died die killed kill body rip murdered found ded'.split(' ').map(norm));
const any = (set, list) => list.some((w) => set.has(w));


function edit(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}




export function mentioned(text, people) {
  const ws = (String(text).match(/[A-Za-z0-9|]+/g) ?? []).map(norm);
  const unknown = people.flatMap((p, k) => (p.color ? [] : [k]));
  const guess = !ws.some((w) => DEATH.has(w));
  const out = new Set();
  ws.forEach((w, i) => {
    const nxt = ws[i + 1] ?? '';
    let say = w === norm('light') && LIGHT[nxt] ? LIGHT[nxt] : SAY.find(([s]) => s === w)?.[1];
    
    say ??= SAY.find(([s]) => s.length >= 5 && w.length >= s.length && (w.startsWith(s) || edit(w.slice(0, s.length), s) <= 1))?.[1];
    if (say) {
      const exact = people.flatMap((p, k) => (p.color === say ? [k] : []));
      const like = people.flatMap((p, k) => (p.color && (LIKE[say] ?? []).includes(p.color) ? [k] : []));
      const hit = exact.length ? exact : !guess ? [] : like.length ? like : unknown.length === 1 ? unknown : [];
      for (const k of hit) out.add(k);
    }
    if (w.length >= 3 && !COMMON.has(w)) {
      people.forEach((p, k) => {
        if (p.names.some((v) => v.length >= 3 && !COMMON.has(v) && (w.length === 3 ? v.startsWith(w) : v.includes(w.slice(0, 4)) || (w.length >= 5 && v.length >= 4 && edit(w.slice(0, 4), v.slice(0, 4)) <= 1)))) out.add(k);
      });
    }
  });
  return out;
}




export function stance(clause, names = new Set()) {
  const low = String(clause).toLowerCase().replaceAll("'", '');
  const nobody = /\bno ?one\b|\bnobody\b/.test(low);
  const ws = low.replace(/\bno ?one\b|\bnobody\b/g, ' ').match(/[a-z]+/g) ?? [];
  if (!ws.length) return 'neutral';
  const joined = ws.join(' ');
  if (nobody && (any(DEFEND, ws) || ws.includes('with'))) return 'accuse';
  if (any(DEFEND, ws) || joined.includes('with me') || joined.includes('was with') || any(NEGATE, ws)) return 'defend';
  if (any(ACCUSE, ws) || (ws.includes('it') && ['is', 'was', 'did'].some((w) => ws.includes(w)))) return 'accuse'; 
  if (clause.includes('?') || ASK.has(ws[0])) return 'neutral';
  return ws.every((w) => names.has(w) || ['or', 'and', 'x'].includes(w)) ? 'accuse' : 'neutral';
}


export function aboutSelf(msg) {
  const ws = String(msg).toLowerCase().replaceAll("'", '').replaceAll('1m', 'im').match(/[a-z0-9]+/g) ?? [];
  const role = ws.some((w, i) => CREW_ROLE.has(w) && !(w === 'eng' && i && ['lower', 'upper', 'near', 'in', 'by', 'at', 'to'].includes(ws[i - 1]))) && any(SELF, ws) && !String(msg).includes('?');
  return (role ? 'r' : '') + (any(PLACE, ws) || ws.includes('02') ? 'p' : '') + (any(TASK, ws) ? 't' : '');
}










const CJK = /[\u3400-\u9fff]/;
const ZH_COLORS = { pink: '粉紅 粉红 粉', maroon: '深紅 深红 紅褐 红褐 酒紅 酒红 暗紅 暗红', rose: '玫紅 玫红 玫瑰', coral: '珊瑚紅 珊瑚红 珊瑚', banana: '蕉黃 蕉黄 香蕉',
  lime: '黃綠 黄绿 萊姆 莱姆 淺綠 浅绿', cyan: '淺藍 浅蓝 水藍 水蓝 天藍 天蓝 青', tan: '茶色 褐', brown: '咖啡 棕', red: '紅 红', blue: '深藍 深蓝 藍 蓝', green: '深綠 深绿 綠 绿',
  orange: '橘子 橙子 橘 橙', yellow: '黃 黄', black: '黑', white: '白', purple: '紫', gray: '灰' };
const ZH_COLOR_OF = new Map(Object.entries(ZH_COLORS).flatMap(([en, list]) => list.split(' ').map((zh) => [zh, en])));

const ZH_COLOR_RE = new RegExp(`(${[...ZH_COLOR_OF.keys()].sort((a, b) => b.length - a.length).join('|')})色?`, 'g');

const ZH_WHO = String.raw`(?:\b(?!(?:not|safe|sus|quiet|zzx|nobody|with)\b)[a-z0-9]+|[\ue000-\ue00e])`;

const ZH_STEPS = [
  [/(安息吧|嘿|不[錯错])，|，(?=你的造型)/g, '$1 '], 
  [/[，、：]/g, ','], [/。/g, '.'], [/；/g, ';'], [/！/g, '!'], [/？/g, '?'],
  [/是不是|有[沒没]有|[會会]不[會会]/g, ' ? '],
  [/([誰谁][和跟與与].{1,16}?)(?:在一起|一起)/g, '$1'], 
  [/不是(.{1,12}?)就是/g, '$1或'], 
  [/[沒没]有?[問问][題题]/g, ' safe '],
  [/不是(?:好人|船[員员])|不(?:[乾干][淨净]|清白|可信|[對对][勁劲]|安全|相信|信)|不能信|[別别]信|不要信|小心|注意|提防|[沒没]在?做任[務务]|不做任[務务]|假[掃扫]描|[沒没]有?[舉举]?[報报]告?(?:[屍尸][體体])?/g, ' sus '],
  [/安[靜静]|[不沒没][講讲說说][話话]|都不[講讲說说]/g, ' quiet '],
  
  [/明白|白[癡痴目天板]|坦白|空白|黑[暗幕鍋锅]|天黑|抹黑|[紅红]?[綠绿][燈灯]|[紅红][燈灯]|粉[絲丝]|灰[心塵尘]|青蛙|不知道|不[確确]定|不清楚|不[曉晓]得|[別别][人的]|[特分區区個个][別别]|保[護护安全證证]|鬼魂|幽[靈灵]|追[蹤踪]/g, ' zzx '],
  [/清白|好人|平民|船[員员]|[鐵铁]民|[乾干][淨净]|安全|可信|可以信|相信|我信|金水|[鐵铁]好|[實实][話话]|[誣诬]陷|冤枉/g, ' safe '],
  [ZH_COLOR_RE, (_, zh) => ` ${ZH_COLOR_OF.get(zh)} `],
  [/[沒没]有?人有?看[到過过見见](?=.*(?:通[風风]|[鑽钻]|管|洞|[殺杀]|刀))/g, ' not '], 
  [/[沒没]有?[和跟與与]任何人(?:在一起|一起)/g, ' nobody with '], 
  [/[沒没]有?(?:任何)?人/g, ' nobody '],
  [/不[會会]?是|不可能|[沒没]有?|不要|[別别]/g, ' not '],
  
  [new RegExp(String.raw`(追[殺杀]?|(?<!查)[殺杀]死?了?|[變变]形?成)\s*(?:safe\b|${ZH_WHO})`, 'gi'), '$1 zzx '],
  [new RegExp(String.raw`${ZH_WHO}\s*(?=(?:有|也|親眼|not\s*)?看[到過过見见]\s*(?:${ZH_WHO}|我|任何人))`, 'gi'), ' zzx '],
  [/才是|才有/g, ' its '],
  
  [/(?<![誰谁])是\s*(?=[a-z\ue000-\ue00e])/gi, ' its '], [/[出票]\s*(?=[a-z\ue000-\ue00e])/gi, ' vote '], [/保\s*(?=[a-z\ue000-\ue00e])/gi, ' safe '],
  [/可疑|有[問问][題题]|怪怪|[很好奇]怪|[有搞]鬼|[髒脏]|踩/g, ' sus '],
  [/[偽伪][裝装]者|冒充者|[內内]鬼|[兇凶]手|[殺杀]手|[壞坏]人|狼人?|鬼/g, ' imp '],
  [/自首|自爆|自刀|自[報报]|自我[舉举][報报]/g, ' self '],
  [/查[殺杀]|投票?[給给]?|[歸归]票/g, ' vote '],
  [/踢|[趕赶]出去|逐出|[驅驱]逐/g, ' kick '],
  [/[屍尸][體体]?/g, ' body '], [/死/g, ' dead '],
  [/追[殺杀]?|跟[蹤踪]|尾[隨随]|一直跟|跟[著着]/g, ' following '],
  [/被[殺杀刀]/g, ' dead '], 
  [/[殺杀]|刀/g, ' kill '],
  [/通[風风][口管]|管[道子]|[鑽钻跳爬進进][管洞]|下水道|洞口|[鑽钻]/g, ' vent '],
  [/[說说][謊谎]|撒[謊谎]|[騙骗]子?|假[裝装]|假任[務务]|[裝装]任[務务]/g, ' lying '],
  [/[變变][形身]/g, ' shifter '], [/魅影|幻象[師师]/g, ' phantom '], [/毒蛇/g, ' viper '], 
  [/一定|肯定|[絕绝][對对]|[應应][該该]|八成|大概|[覺觉]得|感[覺觉]|[懷怀]疑|猜/g, ' think '],
  [/可能|也[許许]|或[許许]/g, ' maybe '],
  [/在一起|一起|同行|一[組组路道塊块]/g, ' was with '],
  [/[跟和與与陪]我(?![來来說说講讲])|我[跟和與与陪]/g, ' with me '],
  [/或者?|[還还]是|二[選选]一/g, ' or '], [/[和與与跟]/g, ' and '],
  [/[掃扫]描|[視视][覺觉]性?任[務务]|可[視视]任[務务]/g, ' scan '],
  [/[誰谁]/g, ' who '], [/[為为]什[麼么]|[為为]何/g, ' why '], [/什[麼么]|[幹干][嘛麼]|啥/g, ' what '], [/哪[裡里兒儿]?/g, ' where '], [/[嗎吗]|呢/g, ' ? '],
  [/[吧啦啊阿喔哦噢耶欸誒嘛呀哇齁咧喇了的就也小老]/g, ''], 
  [/[\u3400-\u9fff]+/g, ' zzx '], 
];





function zhMessage(text, who, unmark) {
  let out = '', said = false;
  for (const piece of text.split(/\s+/).filter(Boolean)) {
    const p = unmark(ZH_STEPS.reduce((t, [re, to]) => t.replace(re, to), piece));
    const ws = p.match(/[a-z0-9]+/gi) ?? [];
    const hit = mentioned(p, who).size > 0;
    if (hit && said && !ws.every((w) => mentioned(w, who).size)) { out += ' ,'; said = false; }
    out += ` ${p}`;
    said ||= hit || (piece.includes('我') && (any(DEFEND, ws) || any(NEGATE, ws) || any(ACCUSE, ws)));
  }
  return out;
}


export function colorOf(p) {
  const name = String(p?.color ?? '').replace(/[()（）]/g, '').toLowerCase();
  return COLOR_IDS[p?.colorId] ?? (COLOR_IDS.includes(name) ? name : null);
}



const alias = (k) => `zq${'abcdefghjkmnprs'[k] ?? 'z'}`;
const mark = (k) => String.fromCharCode(0xe000 + k);
const unmark = (t) => t.replace(/[\ue000-\ue00e]/g, (ch) => ` ${alias(ch.charCodeAt(0) - 0xe000)} `);





export function chatTally(chat, people) {
  const odd = people.map((p) => /[^\x00-\x7f]/.test(p.name)); 
  const who = people.map((p, k) => ({ names: [norm(p.name), ...(odd[k] ? [alias(k)] : [])], color: p.color ?? null }));
  const out = { accused: people.map(() => 0), defended: people.map(() => 0), lines: [] };
  for (const c of chat ?? []) {
    const raw = people.reduce((t, p, k) => (odd[k] ? t.replaceAll(p.name, mark(k)) : t), String(c.text ?? ''));
    const msg = CJK.test(raw) ? zhMessage(raw, who, unmark) : unmark(raw);
    const acts = [];
    for (const clause of msg.split(/[,.;!]+|\bbut\b/i)) {
      const hit = mentioned(clause, who);
      if (!hit.size) continue;
      const names = new Set((clause.match(/[A-Za-z0-9|]+/g) ?? []).filter((w) => mentioned(w, who).size).map((w) => w.toLowerCase()));
      const kind = stance(clause, names);
      acts.push({ kind, targets: [...hit].sort((a, b) => a - b), impRole: any(IMP_ROLE, clause.toLowerCase().match(/[a-z]+/g) ?? []) });
      if (kind !== 'neutral') for (const k of hit) out[kind === 'accuse' ? 'accused' : 'defended'][k] += 1;
    }
    out.lines.push({ who: people.findIndex((p) => p.name === c.who), acts, about: aboutSelf(msg) });
  }
  return out;
}
