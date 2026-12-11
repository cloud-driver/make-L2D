// 獸耳：底邊黏在頭髮上不動，越靠近耳尖彎得越多。
//
// 參數 earL／earR：-1 = 豎得很直、0 = 平常、1 = 往外垂下
import { clamp, smoothstep } from './math.js';

const DROOP = 0.82; // 完全垂下時耳尖轉的角度（弧度）
const PERK = 0.14;

// 從耳朵圖量出底邊在哪裡。回傳 [每個圖層的 { x, y, nx, ny, d0, len, out }｜null]，座標是圖層自己的
//   (nx, ny) = 從底邊往耳尖的方向；d0 以內不動；out = 往外是順時針（1）還是逆時針（-1）
export function measureEars(model, images) {
  const { center, radius } = model.rig.head;
  return model.layers.map((def, i) => {
    // 人的耳朵在頭的兩側，不會超過頭頂附近，不用動
    if (def.role !== 'ear' || def.y > center[1] - radius[1] * 0.7) return null;
    const img = images[i], w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const a = g.getImageData(0, 0, w, h).data;
    const top = [], bottom = [];
    for (let x = 0; x < w; x++) {
      top[x] = bottom[x] = -1;
      for (let y = 0; y < h; y++) if (a[(y * w + x) * 4 + 3] > 110) {
        if (top[x] < 0) top[x] = y;
        bottom[x] = y;
      }
    }
    const out = def.x + w / 2 > center[0] ? 1 : -1; // 在畫面右邊的耳朵，往外 = 往右
    const cols = [];
    for (let x = 0; x < w; x++) if (top[x] >= 0) cols.push(x);
    if (cols.length < 10) return null;
    if (out < 0) cols.reverse(); // 從靠頭頂那一側排到外側
    const inner = cols.slice(0, Math.max(3, Math.round(cols.length * 0.05))).reduce((m, x) => (bottom[x] > bottom[m] ? x : m), cols[0]);
    const outer = cols.slice(cols.length >> 1).reduce((m, x) => (bottom[x] > bottom[m] ? x : m), cols[cols.length >> 1]);
    const x1 = inner, y1 = bottom[inner], x2 = outer, y2 = bottom[outer];
    const l = Math.hypot(x2 - x1, y2 - y1) || 1;
    let nx = (y2 - y1) / l, ny = -(x2 - x1) / l;
    if (ny > 0) (nx = -nx), (ny = -ny);
    const dist = (x, y) => (x - x1) * nx + (y - y1) * ny;
    let d0 = 0, max = 0;
    for (const x of cols) {
      if ((x - x1) * (x - x2) < 0) d0 = Math.max(d0, dist(x, bottom[x]));
      max = Math.max(max, dist(x, top[x]));
    }
    if (max - d0 < 20) return null;
    return { x: (x1 + x2) / 2 + nx * d0, y: (y1 + y2) / 2 + ny * d0, nx, ny, len: max - d0, out };
  });
}
// 左右翻轉的那組側臉
export const mirrorEars = (ears, sizes) =>
  ears.map((e, i) => e && { ...e, x: sizes[i].w - e.x, nx: -e.nx, out: -e.out });

// 一個點（圖層座標）彎過之後的位置。ear = { droop, swing }（swing = 弧度，順時針為正）
export function bendEar(E, x, y, ear) {
  const rx = x - E.x, ry = y - E.y;
  const d = rx * E.nx + ry * E.ny; // 離底邊多遠
  if (d <= 0) return [x, y];
  const n = d / E.len, w = smoothstep(0, 1.1, n) * 0.6 + Math.min(n, 1.1) * 0.4 * smoothstep(0, 0.3, n);
  const a = (E.out * (ear.droop > 0 ? ear.droop * DROOP : ear.droop * PERK) + ear.swing) * w;
  const c = Math.cos(a), s = Math.sin(a);
  // 垂下時稍微變短、豎起時拉長一點
  const k = d * (ear.droop > 0 ? -0.12 * ear.droop : -0.05 * ear.droop) * w;
  const px = rx + E.nx * k, py = ry + E.ny * k;
  return [E.x + px * c - py * s, E.y + px * s + py * c];
}

const SIDES = ['L', 'R'];
export class Ears {
  constructor() {
    this.s = Object.fromEntries(SIDES.map((k) => [k, { droop: 0, dv: 0, swing: 0, sv: 0, t: 9, amp: 0, cool: 0 }]));
    this.next = 3;
    this.last = null;
    this.expr = null;
  }

  // 抖一下。side = 'L' | 'R'，不寫 = 兩隻
  twitch(side, amp = 1) {
    for (const k of SIDES) {
      const e = this.s[k];
      if ((side && side !== k) || e.cool > 0) continue;
      e.t = 0;
      e.amp = amp;
      e.cool = 0.45;
    }
  }

  // 回傳 { L: { droop, swing }, R: … }
  update(dt, p, { auto = true, gain = 1, expression = null } = {}) {
    const last = this.last || p;
    const rate = (key, m) => clamp((p[key] - last[key]) / dt, -m, m);
    const vx = auto ? rate('angleZ', 260) + rate('angleX', 260) * 0.5 : 0, vy = auto ? rate('angleY', 260) : 0;
    this.last = { angleX: p.angleX, angleY: p.angleY, angleZ: p.angleZ };

    // 有些表情一開始會抖一下耳朵
    if (expression !== this.expr) {
      this.expr = expression;
      if (['happy', 'surprise'].includes(expression)) this.twitch(null);
      if (expression === 'winkL' || expression === 'winkR') this.twitch(expression.slice(-1));
    }
    // 平常偶爾抖一下
    if (auto && (this.next -= dt) < 0) {
      const r = Math.random();
      this.twitch(r < 0.42 ? 'L' : r < 0.84 ? 'R' : null, 0.6 + Math.random() * 0.4);
      // 有時候會連抖兩次
      this.next = Math.random() < 0.25 ? 0.55 : 2.5 + Math.random() * 5;
    }

    const out = {};
    for (const k of SIDES) {
      const e = this.s[k], sign = k === 'L' ? 1 : -1; // L 在畫面右邊，往外 = 順時針
      const steps = Math.max(1, Math.ceil(dt * 240)), h = dt / steps;
      // 豎起、垂下：帶一點彈性；頭往上抬時耳朵往下壓
      const goal = clamp(p['ear' + k], -1, 1) + clamp(vy * 0.0022 * gain, -0.25, 0.35);
      const lag = clamp(-vx * 0.0011 * gain, -0.24, 0.24); // 頭甩過去時耳朵慢半拍
      for (let i = 0; i < steps; i++) {
        e.dv += ((goal - e.droop) * 190 - e.dv * 17) * h;
        e.droop += e.dv * h;
        e.sv += ((lag - e.swing) * 220 - e.sv * 13) * h;
        e.swing += e.sv * h;
      }
      e.t += dt;
      e.cool -= dt;
      const tw = e.t < 0.6 ? 0.3 * e.amp * gain * Math.sin(e.t * Math.PI * 2 * 5.5) * Math.exp(-e.t / 0.13) : 0;
      out[k] = { droop: clamp(e.droop, -1.2, 1.15), swing: e.swing + sign * tw };
    }
    return out;
  }
}
