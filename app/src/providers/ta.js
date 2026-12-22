





export const TA = { ma: [7, 25, 99], ema: [12, 26], rsi: 14, macd: [12, 26, 9], boll: [20, 2], vol: 20, need: 200 };


export function sma(xs, n) {
  const out = Array(xs.length).fill(null);
  let sum = 0;
  for (let i = 0; i < xs.length; i += 1) {
    sum += xs[i];
    if (i >= n) sum -= xs[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}


export function ema(xs, n) {
  const out = Array(xs.length).fill(null), a = 2 / (n + 1);
  const start = xs.findIndex((x) => x !== null && x !== undefined);
  if (start < 0 || xs.length - start < n) return out;
  let prev = xs.slice(start, start + n).reduce((s, x) => s + x, 0) / n;
  out[start + n - 1] = prev;
  for (let i = start + n; i < xs.length; i += 1) { prev = a * xs[i] + (1 - a) * prev; out[i] = prev; }
  return out;
}


export function rsi(closes, n = TA.rsi) {
  const out = Array(closes.length).fill(null);
  if (closes.length <= n) return out;
  let up = 0, down = 0;
  for (let i = 1; i <= n; i += 1) { const d = closes[i] - closes[i - 1]; if (d > 0) up += d; else down -= d; }
  up /= n; down /= n;
  const val = () => (down === 0 ? 100 : up === 0 ? 0 : 100 - 100 / (1 + up / down));
  out[n] = val();
  for (let i = n + 1; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    up = (up * (n - 1) + Math.max(d, 0)) / n;
    down = (down * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = val();
  }
  return out;
}


export function macd(closes, [fast, slow, signal] = TA.macd) {
  const f = ema(closes, fast), s = ema(closes, slow);
  const dif = closes.map((_, i) => (f[i] === null || s[i] === null ? null : f[i] - s[i]));
  const dea = ema(dif, signal);
  return { dif, dea, hist: dif.map((d, i) => (d === null || dea[i] === null ? null : d - dea[i])) };
}


export function boll(closes, [n, k] = TA.boll) {
  const mid = sma(closes, n);
  const sd = mid.map((m, i) => {
    if (m === null) return null;
    let v = 0;
    for (let j = i - n + 1; j <= i; j += 1) v += (closes[j] - m) ** 2;
    return Math.sqrt(v / n);
  });
  return { up: mid.map((m, i) => (m === null ? null : m + k * sd[i])), mid, low: mid.map((m, i) => (m === null ? null : m - k * sd[i])) };
}


export function volRatio(vols, n = TA.vol) {
  return vols.map((v, i) => {
    if (i < n) return null;
    let sum = 0;
    for (let j = i - n; j < i; j += 1) sum += vols[j];
    return sum ? v / (sum / n) : null;
  });
}






export const ICT = { swing: 2, fvgBars: 120, sweepBars: 60, range: 50, show: 3, atr: 14 };


export function atr(ks, n = ICT.atr) {
  const out = ks.map(() => null);
  if (ks.length < n) return out;
  const tr = ks.map((k, i) => (i ? Math.max(k.high - k.low, Math.abs(k.high - ks[i - 1].close), Math.abs(k.low - ks[i - 1].close)) : k.high - k.low));
  let a = tr.slice(0, n).reduce((s, x) => s + x, 0) / n;
  out[n - 1] = a;
  for (let i = n; i < ks.length; i += 1) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
  return out;
}


export function swings(ks, w = ICT.swing) {
  const out = [];
  for (let i = w; i < ks.length - 1 - w; i += 1) {
    const side = [...ks.slice(i - w, i), ...ks.slice(i + 1, i + w + 1)];
    if (side.every((k) => k.high < ks[i].high)) out.push({ i, at: ks[i].at, type: 'H', p: ks[i].high });
    if (side.every((k) => k.low > ks[i].low)) out.push({ i, at: ks[i].at, type: 'L', p: ks[i].low });
  }
  return out;
}


const lastSwings = (sw, i, w) => { const ok = sw.filter((s) => s.i + w < i); return { h: ok.findLast((s) => s.type === 'H'), l: ok.findLast((s) => s.type === 'L') }; };



export function breaks(ks, w = ICT.swing) {
  const sw = swings(ks, w), used = new Set(), out = [];
  let dir = 0;
  for (let i = 0; i < ks.length - 1; i += 1) {
    const { h, l } = lastSwings(sw, i, w);
    if (h && !used.has(h) && ks[i].close > h.p) { used.add(h); out.push({ i, at: ks[i].at, up: true, choch: dir === -1, p: h.p }); dir = 1; }
    if (l && !used.has(l) && ks[i].close < l.p) { used.add(l); out.push({ i, at: ks[i].at, up: false, choch: dir === 1, p: l.p }); dir = -1; }
  }
  return out;
}




export function fvgs(ks) {
  const out = [];
  for (let i = 2; i < ks.length - 1; i += 1) {
    if (ks[i].low > ks[i - 2].high) out.push({ i, at: ks[i - 1].at, up: true, lo: ks[i - 2].high, hi: ks[i].low });
    if (ks[i].high < ks[i - 2].low) out.push({ i, at: ks[i - 1].at, up: false, lo: ks[i].high, hi: ks[i - 2].low });
  }
  return out.filter((g) => !ks.slice(g.i + 1).some((k) => (g.up ? k.low <= g.lo : k.high >= g.hi)))
    .map((g) => ({ ...g, touched: ks.slice(g.i + 1).filter((k) => (g.up ? k.low < g.hi : k.high > g.lo)).length }));
}



export function sweeps(ks, w = ICT.swing) {
  const sw = swings(ks, w), gone = new Set(), out = [];
  for (let i = 0; i < ks.length - 1; i += 1) {
    const { h, l } = lastSwings(sw, i, w);
    if (h && !gone.has(h) && ks[i].high > h.p) { gone.add(h); if (ks[i].close < h.p) out.push({ i, at: ks[i].at, high: true, p: h.p, wick: ks[i].high, close: ks[i].close }); }
    if (l && !gone.has(l) && ks[i].low < l.p) { gone.add(l); if (ks[i].close > l.p) out.push({ i, at: ks[i].at, high: false, p: l.p, wick: ks[i].low, close: ks[i].close }); }
  }
  return out;
}
