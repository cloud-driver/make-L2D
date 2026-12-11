// 連續變形的嘴巴。
//
// 每張嘴型圖先量出嘴唇的輪廓（沿著嘴唇一圈的點）。說話時算出「現在應該是什麼形狀」，
// 把圖變形到那個形狀再畫，所以嘴巴是連續開合的；需要換到下一張圖時，兩張的嘴唇已經重疊，
// 只有裡面的牙齒、舌頭慢慢混過去，看不出在換圖。
//
// 每次載入模型時自動計算，不會存進 model.json。量不出來的模型，會用原本「挑最接近的一張」的做法。
import { clamp, lerp, smoothstep } from './math.js';

const K = 20; // 上唇、下唇從左嘴角到右嘴角各切成幾段
const N = K * 2; // 一圈的點：0 = 左嘴角、K = 右嘴角，先走上唇再走下唇回來
const EDGE = 14; // 圖片邊緣這麼多像素內漸漸不動，才會跟底下的臉接得起來

// ---------- 量輪廓（載入時） ----------
function pixels(img) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return { w, h, d: g.getImageData(0, 0, w, h).data };
}
const luma = (d, i) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;

// 皮膚的顏色：不透明像素的中位數
function skinColor({ w, h, d }) {
  const ch = [[], [], []];
  for (let i = 0; i < w * h * 4; i += 4) if (d[i + 3] > 250) for (let c = 0; c < 3; c++) ch[c].push(d[i + c]);
  return ch.map((a) => a.sort((x, y) => x - y)[a.length >> 1]);
}

// mask 裡得分最高的一塊。回傳每一欄的 [上緣, 下緣]（沒有的話是 null）
function bestBlob(w, h, mask, score) {
  const label = new Int32Array(w * h), stack = [];
  let best = 0, bestScore = 0, n = 0;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || label[s]) continue;
    n++;
    let sum = 0;
    label[s] = n;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop(), x = p % w;
      sum += score[p];
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < w * h && mask[q] && !label[q]) {
          label[q] = n;
          stack.push(q);
        }
      }
    }
    if (sum > bestScore) (bestScore = sum), (best = n);
  }
  if (!best) return null;
  const cols = [];
  for (let x = 0; x < w; x++) {
    let t = -1, b = -1;
    for (let y = 0; y < h; y++) if (label[y * w + x] === best) {
      if (t < 0) t = y;
      b = y + 1;
    }
    cols.push(t < 0 ? null : [t, b]);
  }
  return cols;
}

// 每一欄的 [上緣, 下緣] → 沿著嘴唇一圈的點 [x0, y0, x1, y1, …]（座標加上圖層的位置）
function toContour(cols, ox, oy) {
  const xs = cols.map((c, x) => (c ? x : -1)).filter((x) => x >= 0);
  if (xs.length < 8) return null;
  const x0 = xs[0], x1 = xs[xs.length - 1];
  const full = (x) => {
    let a = x, b = x;
    while (!cols[a]) a--; // 線條中間斷掉的地方，用兩邊補
    while (!cols[b]) b++;
    const t = a === b ? 0 : (x - a) / (b - a);
    return [lerp(cols[a][0], cols[b][0], t), lerp(cols[a][1], cols[b][1], t)];
  };
  // 上緣由左到右，再沿下緣由右到左
  const ring = [];
  for (let x = x0; x <= x1; x++) ring.push([x === x0 ? x : x === x1 ? x + 1 : x + 0.5, full(x)[0]]);
  for (let x = x1; x >= x0; x--) ring.push([x === x0 ? x : x === x1 ? x + 1 : x + 0.5, full(x)[1]]);
  const dense = walk([...ring, ring[0]], Math.round(pathLength([...ring, ring[0]]))).slice(0, -1);
  const n = dense.length, pts = dense.map((_, i) => {
    const q = [-2, -1, 0, 1, 2].map((o) => dense[(i + o + n) % n]);
    return [q.reduce((a, v) => a + v[0], 0) / 5, q.reduce((a, v) => a + v[1], 0) / 5];
  });
  // 嘴角：左右兩端的中間高度（嘴巴張很大時兩側是直的，不能只看最左、最右的那一點）
  const inset = Math.round((x1 - x0) * 0.08);
  const corner = (x, col) => {
    const [t, b] = full(col), y = (t + b) / 2;
    let best = 0;
    pts.forEach((p, i) => Math.hypot(p[0] - x, p[1] - y) < Math.hypot(pts[best][0] - x, pts[best][1] - y) && (best = i));
    return best;
  };
  const L = corner(x0, x0 + inset), R = corner(x1 + 1, x1 - inset);
  const span = (a, b) => Array.from({ length: ((b - a + n) % n) + 1 }, (_, i) => pts[(a + i) % n]);
  if ((R - L + n) % n < 4 || (L - R + n) % n < 4) return null;
  const all = [...walk(span(L, R), K).slice(0, K), ...walk(span(R, L), K).slice(0, K)];
  return Float32Array.from(all.flatMap(([x, y]) => [ox + x, oy + y]));
}
const pathLength = (path) => path.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
// 沿著折線等距離取 n + 1 個點
function walk(path, n) {
  const step = pathLength(path) / n, out = [path[0]];
  let i = 1, at = 0;
  for (let k = 1; k < n; k++) {
    for (;;) {
      const a = path[i - 1], b = path[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (at + l >= k * step || i === path.length - 1) {
        const t = l ? clamp((k * step - at) / l, 0, 1) : 0;
        out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
        break;
      }
      at += l;
      i++;
    }
  }
  return [...out, path[path.length - 1]];
}
// 輪廓的範圍
function box(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    x0 = Math.min(x0, pts[i]);
    x1 = Math.max(x1, pts[i]);
    y0 = Math.min(y0, pts[i + 1]);
    y1 = Math.max(y1, pts[i + 1]);
  }
  return { x0, y0, x1, y1 };
}

// 每個像素離圖片的透明邊緣多遠 → 可以變形的程度 0~1
function freedom({ w, h, d }) {
  const f = new Float32Array(w * h);
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : f[y * w + x]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++)
    f[y * w + x] = d[(y * w + x) * 4 + 3] > 245 ? Math.min(at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.4, at(x + 1, y - 1) + 1.4) : 0;
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--)
    f[y * w + x] = Math.min(f[y * w + x], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.4, at(x - 1, y + 1) + 1.4);
  return f.map((v) => smoothstep(0, EDGE, v));
}

// 回傳 [每個圖層的輪廓｜null]；有任何一張嘴量不出來就回傳 null
export function measureMouths(model, images) {
  const list = model.layers.map((def, i) => ({ def, i })).filter(({ def }) => def.role === 'mouth');
  const closed = list.find(({ def }) => def.state.open === 0 && def.state.form === 0);
  if (!closed || list.length < 2) return null;
  for (const m of list) m.px = pixels(images[m.i]);
  const C = closed.px;
  let opaque = 0;
  for (let i = 3; i < C.d.length; i += 4) if (C.d[i] > 245) opaque++;
  // 兩種畫法：連同周圍的皮膚一起切下來的（AI 生的圖），或只有嘴巴、其他透明的
  const patch = opaque > C.w * C.h * 0.15;
  const skin = patch && skinColor(C), skinY = patch && skin[0] * 0.299 + skin[1] * 0.587 + skin[2] * 0.114;
  const out = model.layers.map(() => null);

  // 先量張開的嘴
  let ref = null;
  for (const m of list) {
    if (!m.def.state.open) continue;
    const { w, h, d } = m.px;
    const same = w === C.w && h === C.h && m.def.x === closed.def.x && m.def.y === closed.def.y;
    if (patch && !same) return null;
    const mask = new Uint8Array(w * h), score = new Float32Array(w * h);
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      if (patch) {
        mask[p] = d[i + 3] > 200 && Math.hypot(d[i] - skin[0], d[i + 1] - skin[1], d[i + 2] - skin[2]) > 34 ? 1 : 0;
        // 跟閉嘴那張不一樣的地方才是嘴（鼻子、頭髮兩張都有）
        score[p] = Math.hypot(d[i] - C.d[i], d[i + 1] - C.d[i + 1], d[i + 2] - C.d[i + 2]) > 34 ? 1 : 0;
      } else mask[p] = score[p] = d[i + 3] > 100 ? 1 : 0;
    }
    const cols = bestBlob(w, h, mask, score);
    const c = cols && toContour(cols, m.def.x, m.def.y);
    if (!c) return null;
    out[m.i] = { pts: c };
    if (!ref || m.def.state.open < ref.open) ref = { open: m.def.state.open, c };
  }
  if (!ref) return null;

  // 再量閉著的嘴：在張開的嘴附近找深色的線
  const { x0: rx0, x1: rx1, y0: ry0, y1: ry1 } = box(ref.c), rw = rx1 - rx0, rh = ry1 - ry0;
  for (const m of list) {
    if (m.def.state.open) continue;
    const { w, h, d } = m.px;
    const line = (minDark) => {
      const cols = [];
      for (let x = 0; x < w; x++) {
        let s = 0, n = 0;
        if (x + m.def.x > rx0 - rw * 0.4 && x + m.def.x < rx1 + rw * 0.4) {
          for (let y = 0; y < h; y++) {
            const Y = y + m.def.y, i = (y * w + x) * 4;
            if (patch && (Y < ry0 - rh * 0.4 || Y > ry1 + rh * 0.4)) continue;
            const k = patch ? clamp(skinY - luma(d, i) - minDark, 0, 60) * (d[i + 3] > 200) : d[i + 3] > 100 ? 1 : 0;
            s += k * (y + 0.5);
            n += k;
          }
        }
        cols.push(n ? [s / n - 1.5, s / n + 1.5] : null);
      }
      const k = toContour(cols, m.def.x, m.def.y);
      return k && box(k).x1 - box(k).x0 > rw * 0.4 ? k : null;
    };
    // 先只認很深的線，才不會把下唇的陰影也當成嘴；線畫得很淡的角色再放寬
    const k = line(90) || line(60) || line(40);
    if (!k) return null;
    out[m.i] = { pts: k };
  }
  for (const m of list) {
    const f = patch ? freedom(m.px) : null, { w, h } = m.px, { x: ox, y: oy } = m.def;
    const free = (x, y) => (f ? f[clamp(Math.round(y - oy), 0, h - 1) * w + clamp(Math.round(x - ox), 0, w - 1)] : 1);
    Object.assign(out[m.i], { patch, free });
  }
  return out;
}

// 左右翻轉的那組側臉
export const mirrorMouths = (mouths, mx) =>
  mouths && mouths.map((m) => m && {
    ...m,
    pts: m.pts.map((_, i) => {
      const j = (((K - (i >> 1) + N) % N) << 1) + (i & 1);
      return i & 1 ? m.pts[j] : 2 * mx - m.pts[j];
    }),
    free: (x, y) => m.free(2 * mx - x, y),
  });

// 每個頂點要跟著哪些輪廓點移動：回傳 { index: 會動的頂點, weight: 每個頂點 N 個權重 }
//   嘴唇裡面用 mean value coordinates（平滑地補滿）；外面跟著最近的嘴唇，越遠動越少
export function mouthWeights(m, def, mesh) {
  const { pts } = m, index = [], weight = [], b = box(pts), wide = b.x1 - b.x0;
  const r = new Float64Array(N), tan = new Float64Array(N), w = new Float64Array(N);
  for (let v = 0; v < mesh.vertexCount; v++) {
    const x = def.x + mesh.local[v * 2], y = def.y + mesh.local[v * 2 + 1];
    const free = m.free(x, y);
    if (free <= 0) continue;
    let inside = false, dist = Infinity, on = -1;
    for (let j = 0; j < N; j++) {
      const ax = pts[j * 2] - x, ay = pts[j * 2 + 1] - y, q = (j + 1) % N, bx = pts[q * 2] - x, by = pts[q * 2 + 1] - y;
      r[j] = Math.hypot(ax, ay);
      if (r[j] < 1e-3) on = j;
      if (ay > 0 !== by > 0 && ax - (ay * (bx - ax)) / (by - ay) > 0) inside = !inside;
      const ex = bx - ax, ey = by - ay, t = clamp(-(ax * ex + ay * ey) / (ex * ex + ey * ey || 1), 0, 1);
      dist = Math.min(dist, Math.hypot(ax + ex * t, ay + ey * t));
      tan[j] = Math.tan(Math.atan2(ax * by - ay * bx, ax * bx + ay * by) / 2);
    }
    // 往上的範圍小一點，才不會拉到鼻子
    const k = inside ? free : free * (1 - dist / (wide * (y < (pts[1] + pts[K * 2 + 1]) / 2 ? 0.35 : 0.75)));
    if (k <= 0) continue;
    let sum = 0;
    for (let j = 0; j < N; j++) {
      w[j] = on >= 0 ? +(j === on) : inside && dist > 0.05 ? (tan[(j + N - 1) % N] + tan[j]) / r[j] : 1 / (r[j] * r[j] + 0.01) ** 2;
      sum += w[j];
    }
    index.push(v);
    for (let j = 0; j < N; j++) weight.push((w[j] / sum) * k);
  }
  return { index: Uint32Array.from(index), weight: Float32Array.from(weight) };
}

// ---------- 正面和側臉的嘴對在一起 ----------
// 整張臉的變形對應點比較疏，嘴唇不會剛好重疊；這裡算出還差多少，轉頭時一起補上
export function linkMouths(front, sides) {
  const at = (L, D, x, y) => sampleGrid(L.mesh, D, L.mesh.mirror ? L.w - (x - L.def.x) : x - L.def.x, y - L.def.y);
  const residual = (A, D, B) => {
    const a = A.mouth.pts, b = B.mouth.pts, out = new Float32Array(N * 2);
    for (let i = 0; i < N * 2; i += 2) {
      const [dx, dy] = at(A, D, a[i], a[i + 1]);
      out[i] = b[i] - a[i] - dx;
      out[i + 1] = b[i + 1] - a[i + 1] - dy;
    }
    return out;
  };
  for (const F of front.layers) {
    if (!F.mouth || !F.morph) continue;
    F.mouthFix = {};
    for (const d of [-1, 1]) {
      const S = sides[d].layers.find((L) => L.def.id === F.def.id);
      if (!S?.mouth || !S.morph) continue;
      F.mouthFix[d] = residual(F, F.morph[d], S);
      S.mouthFix = { [d]: residual(S, S.morph[d], F) };
    }
  }
}

// 網格上每個頂點的位移 D，取任意一點的值（圖層座標）
export function sampleGrid(mesh, D, x, y) {
  const { cols, rows, w, h } = mesh;
  const fx = clamp(x / w, 0, 1) * cols, fy = clamp(y / h, 0, 1) * rows;
  const i = Math.min(cols - 1, Math.floor(fx)), j = Math.min(rows - 1, Math.floor(fy)), u = fx - i, v = fy - j;
  const a = (j * (cols + 1) + i) * 2, b = a + (cols + 1) * 2;
  const get = (o) => lerp(lerp(D[a + o], D[a + 2 + o], u), lerp(D[b + o], D[b + 2 + o], u), v);
  return [get(0), get(1)];
}

// ---------- 每一幀 ----------
// 同一種嘴型（普通、微笑…）裡，開合到 open 時的形狀和該畫哪幾張
function rowMix(row, open) {
  if (open <= row[0].def.state.open) return [[row[0], 1, 1]];
  for (let i = 1; i < row.length; i++) {
    const A = row[i - 1], B = row[i], a = A.def.state.open, b = B.def.state.open;
    if (open > b) continue;
    const t = (open - a) / (b - a);
    // 閉嘴那張只有一條線，拉開會變粗，所以嘴巴一開就換；張開的圖之間慢慢混
    const s = a === 0 ? smoothstep(0.02, 0.2, t) : smoothstep(0.3, 0.7, t);
    return [[A, 1 - t, 1 - s], [B, t, s]];
  }
  return [[row[row.length - 1], 1, 1]];
}

// 回傳 { contour: 現在的嘴唇輪廓, alpha: Map(圖層 → 不透明度) }；沒有輪廓資料時回傳 null
export function mouthPose(layers, open, form, morph) {
  if (!layers.length || layers.some((L) => !L.mouth)) return null;
  const rows = {};
  for (const L of layers) (rows[Math.sign(L.def.state.form)] ||= []).push(L);
  for (const r of Object.values(rows)) r.sort((a, b) => a.def.state.open - b.def.state.open);
  const base = rows[0] || Object.values(rows)[0];
  const tilt = rows[Math.sign(form)], f = tilt && tilt !== base ? Math.min(1, Math.abs(form)) : 0;
  const g = smoothstep(0.25, 0.75, f); // 形狀照比例，畫哪張圖則早點決定，不同的牙齒才不會一直疊在一起
  const parts = rowMix(base, open).map(([L, w, s]) => [L, w * (1 - f), s * (1 - g)]);
  if (f > 0) parts.push(...rowMix(tilt, open).map(([L, w, s]) => [L, w * f, s * g]));

  const c = new Float32Array(N * 2);
  const add = (pts, k) => {
    for (let i = 0; i < N * 2; i++) c[i] += pts[i] * k;
  };
  const show = new Map();
  for (const [L, w, s] of parts) {
    add(L.mouth.pts, w);
    const fix = morph && L.mouthFix?.[morph.dir];
    if (fix) add(fix, w * morph.k);
    show.set(L, (show.get(L) || 0) + s);
  }
  // 一張疊一張：下面那張不透明，上面的依比例蓋過去，加起來剛好是混合
  let sum = 0;
  const alpha = new Map();
  for (const L of layers) {
    const s = show.get(L) || 0;
    if (s < 0.004) continue;
    sum += s;
    alpha.set(L, L.mouth.patch ? s / sum : Math.min(1, s * 2));
  }
  return { contour: c, alpha };
}

// 把這張圖的嘴唇變形成 C（現在的輪廓）：寫出每個頂點的位移 out（先清成 0）
export function mouthWarp(L, C, out) {
  const { index, weight } = L.mouthBind, { pts } = L.mouth;
  out.fill(0);
  for (let i = 0, p = 0; i < index.length; i++) {
    let dx = 0, dy = 0;
    for (let j = 0; j < N; j++, p++) {
      dx += weight[p] * (C[j * 2] - pts[j * 2]);
      dy += weight[p] * (C[j * 2 + 1] - pts[j * 2 + 1]);
    }
    out[index[i] * 2] = dx;
    out[index[i] * 2 + 1] = dy;
  }
}

// 左右嘴角的位置
export const mouthCorners = (C) => ({ xl: C[0], xr: C[K * 2], y: (C[1] + C[K * 2 + 1]) / 2 });
