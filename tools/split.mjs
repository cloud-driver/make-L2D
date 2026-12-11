// 自動拆圖層：把 AI 生成的圖變成可以綁骨的圖層，再自動匯入成模型。
//
// 用法：npm run split -- <資料夾> <模型名稱> [--force] [--no-snap]
//
// 資料夾裡放：
//   master.png            原圖（整個角色，灰色背景）
//   部位圖                 只有那個部位、純綠色背景，例如 hair_back.png、face.png、iris.png
//                         成對的部位（眼睛、眉毛、耳朵、側髮…）可以兩邊畫在同一張，會自動切成 _L / _R
//   變化圖                 原圖只改一個地方：mouth_open.png、mouth_half.png、mouth_smile.png、
//                         mouth_smile_open.png、eye_closed.png
// 檔名規則見 docs/AI 生圖與拆圖層完整步驟.md
//
// 對每張圖做的事：
//   部位圖：去掉綠背景 → 自動對齊原圖（找縮放和位移）→ 看得到的地方換成原圖的像素（顏色一致）
//   變化圖：整張對齊原圖 → 找出跟原圖不同的地方（嘴巴、眼睛）→ 切出邊緣柔和的一塊
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import sharp from 'sharp';
import { inferRole } from '../src/modelPrep.js';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const [dirArg, name] = args.filter((a) => !a.startsWith('--'));
if (!dirArg || !name) {
  console.log('用法：npm run split -- <資料夾> <模型名稱> [--force] [--no-snap]');
  process.exit(1);
}
const dir = path.resolve(dirArg);
const SNAP = !flags.has('--no-snap');
const IMG = /\.(png|jpe?g|webp)$/i;
const log = (...a) => console.log(...a);
const warnings = [];

// ---------------- 小工具 ----------------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

async function loadImage(file, W, H) {
  let s = sharp(file).rotate().ensureAlpha();
  const meta = await sharp(file).metadata();
  if (W && (meta.width !== W || meta.height !== H)) {
    const ar1 = meta.width / meta.height, ar2 = W / H;
    if (Math.abs(ar1 / ar2 - 1) > 0.03) {
      warnings.push(`${path.basename(file)} 的比例（${meta.width}x${meta.height}）跟原圖不同，已強制拉成原圖比例，可能對不準`);
    }
    s = s.resize(W, H, { fit: 'fill' });
  }
  const { data, info } = await s.raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, d: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

function saveImage(img, file) {
  return sharp(Buffer.from(img.d.buffer, img.d.byteOffset, img.d.byteLength), {
    raw: { width: img.w, height: img.h, channels: 4 },
  })
    .png()
    .toFile(file);
}

const blank = (w, h) => ({ w, h, d: new Uint8ClampedArray(w * h * 4) });

// 背景色：取四周邊框像素的中位數
function borderColor(img) {
  const { w, h, d } = img;
  const rs = [], gs = [], bs = [];
  const take = (x, y) => {
    const i = (y * w + x) * 4;
    rs.push(d[i]);
    gs.push(d[i + 1]);
    bs.push(d[i + 2]);
  };
  const step = Math.max(1, Math.floor((w + h) / 800));
  for (let x = 0; x < w; x += step) {
    take(x, 0);
    take(x, h - 1);
  }
  for (let y = 0; y < h; y += step) {
    take(0, y);
    take(w - 1, y);
  }
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return [med(rs), med(gs), med(bs)];
}

// 去背：離背景色越遠越不透明；半透明的邊緣把背景色「減掉」，避免綠邊
function keyOut(img, bg, t0 = 45, t1 = 100) {
  const { w, h, d } = img;
  const out = blank(w, h);
  const o = out.d;
  // 背景是鮮豔的顏色（綠幕）時，邊緣要「去溢色」：把背景主色壓到不超過另外兩個顏色
  const dom = bg.indexOf(Math.max(...bg));
  const vivid = Math.max(...bg) - Math.min(...bg) > 80;
  const others = [0, 1, 2].filter((c) => c !== dom);
  for (let i = 0; i < w * h * 4; i += 4) {
    const dr = d[i] - bg[0], dg = d[i + 1] - bg[1], db = d[i + 2] - bg[2];
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    let a;
    if (vivid) {
      // 綠幕：看「綠色比其他顏色多出多少」決定透明度，半混合的邊緣才會是半透明
      const bgSpill = bg[dom] - Math.max(bg[others[0]], bg[others[1]]);
      const spill = d[i + dom] - Math.max(d[i + others[0]], d[i + others[1]]);
      a = clamp((1 - spill / bgSpill - 0.06) / 0.88, 0, 1);
    } else a = smooth(t0, t1, dist);
    a *= d[i + 3] / 255;
    if (a <= 0.004) continue;
    for (let c = 0; c < 3; c++) o[i + c] = clamp((d[i + c] - (1 - a) * bg[c]) / a, 0, 255);
    if (vivid && dist < t1 * 2.2) {
      const cap = Math.max(o[i + others[0]], o[i + others[1]]);
      if (o[i + dom] > cap) o[i + dom] = cap;
    }
    o[i + 3] = a * 255;
  }
  if (vivid) decontaminate(out);
  return out;
}

// 半透明的邊緣像素顏色不可靠（混到背景色），改用旁邊不透明像素的顏色。
// 細線（睫毛、眼線）幾乎都是邊緣，不處理的話會帶一圈綠色或黃綠色。
function decontaminate(img) {
  const { w, h, d } = img;
  const core = new Float32Array(w * h);
  const rgb = [new Float32Array(w * h), new Float32Array(w * h), new Float32Array(w * h)];
  for (let p = 0; p < w * h; p++) {
    if (d[p * 4 + 3] > 235) {
      core[p] = 1;
      for (let c = 0; c < 3; c++) rgb[c][p] = d[p * 4 + c];
    }
  }
  const r = Math.max(2, Math.round(Math.max(w, h) / 700));
  const cb = blur(core, w, h, r, 2);
  const rb = rgb.map((ch) => blur(ch, w, h, r, 2));
  for (let p = 0; p < w * h; p++) {
    const k = p * 4, a = d[k + 3];
    if (a === 0 || a > 235 || cb[p] < 0.02) continue;
    const t = 1 - a / 235; // 越透明越相信旁邊的顏色
    for (let c = 0; c < 3; c++) d[k + c] += (rb[c][p] / cb[p] - d[k + c]) * t;
  }
}

// 4 連通的區塊標記：回傳 { labels, areas, boxes }
function components(mask, w, h) {
  const labels = new Int32Array(w * h).fill(-1);
  const areas = [], boxes = [];
  const stack = new Int32Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || labels[s] >= 0) continue;
    const id = areas.length;
    let n = 0, top = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    stack[top++] = s;
    labels[s] = id;
    while (top) {
      const p = stack[--top];
      n++;
      const x = p % w, y = (p / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) {
        if (q >= 0 && mask[q] && labels[q] < 0) {
          labels[q] = id;
          stack[top++] = q;
        }
      }
    }
    areas.push(n);
    boxes.push([x0, y0, x1, y1]);
  }
  return { labels, areas, boxes };
}

// 去掉小碎點
function despeckle(img, thr = 128) {
  const { w, h, d } = img;
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) mask[p] = d[p * 4 + 3] > thr ? 1 : 0;
  const { labels, areas } = components(mask, w, h);
  if (!areas.length) return img;
  const biggest = Math.max(...areas);
  const minArea = Math.max(40, biggest * 0.004);
  // 半透明像素歸屬到附近的區塊：簡單起見，只清掉「小區塊」本身
  for (let p = 0; p < w * h; p++) {
    const l = labels[p];
    if (l >= 0 && areas[l] < minArea) d[p * 4 + 3] = 0;
  }
  return img;
}

// 可分離的方框模糊（多做幾次近似高斯）
function blur(arr, w, h, r, passes = 2) {
  if (r < 1) return arr;
  let a = Float32Array.from(arr);
  const tmp = new Float32Array(w * h);
  for (let k = 0; k < passes; k++) {
    for (let y = 0; y < h; y++) {
      let acc = 0;
      const row = y * w;
      for (let x = -r; x <= r; x++) acc += a[row + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) {
        tmp[row + x] = acc / (2 * r + 1);
        acc += a[row + clamp(x + r + 1, 0, w - 1)] - a[row + clamp(x - r, 0, w - 1)];
      }
    }
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let y = -r; y <= r; y++) acc += tmp[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        a[y * w + x] = acc / (2 * r + 1);
        acc += tmp[clamp(y + r + 1, 0, h - 1) * w + x] - tmp[clamp(y - r, 0, h - 1) * w + x];
      }
    }
  }
  return a;
}

// 縮小（平均），給對齊用
function shrink(img, f) {
  const W = Math.max(1, Math.floor(img.w / f)), H = Math.max(1, Math.floor(img.h / f));
  const rgb = new Float32Array(W * H * 3), a = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0, al = 0;
      for (let j = 0; j < f; j++) {
        const row = ((y * f + j) * img.w + x * f) * 4;
        for (let i = 0; i < f; i++) {
          const k = row + i * 4, aa = img.d[k + 3] / 255;
          r += img.d[k] * aa;
          g += img.d[k + 1] * aa;
          b += img.d[k + 2] * aa;
          al += aa;
        }
      }
      const p = y * W + x;
      a[p] = al / (f * f);
      if (al > 0) {
        rgb[p * 3] = r / al;
        rgb[p * 3 + 1] = g / al;
        rgb[p * 3 + 2] = b / al;
      }
    }
  }
  return { w: W, h: H, rgb, a };
}

// 偽亂數（結果每次都一樣）
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// ---------------- 對齊 ----------------
// 亮度邊緣圖（線條、輪廓的位置）。部位圖用「預乘 alpha 的亮度」，所以部位的外輪廓也算邊緣。
function edgeMap(S, premul) {
  const { w, h, rgb, a } = S;
  const L = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const l = 0.3 * rgb[p * 3] + 0.59 * rgb[p * 3 + 1] + 0.11 * rgb[p * 3 + 2];
    L[p] = premul ? l * a[p] : l;
  }
  const E = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x;
      const e = Math.abs(L[p + 1] - L[p - 1]) + Math.abs(L[p + w] - L[p - w]);
      E[p] = e / (e + 40); // 壓到 0~1，避免單一強邊主導
    }
  }
  return E;
}

// 找 s, tx, ty：部位圖上的點 p 對應到原圖的 c + s*(p-c) + t（c = 畫布中心）
// 分數 = 邊緣重疊（主要）＋ 顏色吻合。被遮住的地方顏色對不上，但看得到的輪廓、線條會對上。
function align(part, master, opts = {}) {
  const W = master.w, H = master.h;
  const cx = W / 2, cy = H / 2;
  const maxDim = Math.max(W, H);
  const top = 2 ** Math.max(0, Math.round(Math.log2(maxDim / 250)));
  const levels = [];
  for (let f = top; f >= 1; f = f / 2) levels.push(f);
  const range = opts.range ?? 0.1;
  const sRange = opts.scaleRange ?? 0.12;
  let best = null;
  for (const f of levels) {
    const P = shrink(part, f), M = shrink(master, f);
    const EP = edgeMap(P, true);
    const EM = blur(edgeMap(M, false), M.w, M.h, 1, 1);
    const rand = rng(1234 + f);
    const pick = (pred, n) => {
      const pts = [];
      for (let p = 0; p < P.w * P.h; p++) if (pred(p)) pts.push(p);
      if (pts.length <= n) return pts;
      const out = [];
      for (let i = 0; i < n; i++) out.push(pts[(rand() * pts.length) | 0]);
      return out;
    };
    const maxN = f === 1 ? 5000 : 2500;
    const ePts = pick((p) => EP[p] > 0.35, maxN);
    const cPts = pick((p) => P.a[p] > 0.9, maxN >> 1);
    if (ePts.length < 30 && !best) continue; // 太小看不清楚，換更細的層級再開始
    const ex = Float32Array.from(ePts, (p) => p % P.w), ey = Float32Array.from(ePts, (p) => (p / P.w) | 0);
    const ev = Float32Array.from(ePts, (p) => EP[p]);
    let eSum = 0;
    for (const v of ev) eSum += v;
    const kx = Float32Array.from(cPts, (p) => p % P.w), ky = Float32Array.from(cPts, (p) => (p / P.w) | 0);
    const kc = new Float32Array(cPts.length * 3);
    cPts.forEach((p, i) => kc.set([P.rgb[p * 3], P.rgb[p * 3 + 1], P.rgb[p * 3 + 2]], i * 3));
    const lcx = cx / f, lcy = cy / f;
    const score = (s, tx, ty) => {
      const ox = lcx * (1 - s) + tx / f, oy = lcy * (1 - s) + ty / f;
      let es = 0;
      for (let i = 0; i < ex.length; i++) {
        const qx = Math.round(ex[i] * s + ox), qy = Math.round(ey[i] * s + oy);
        if (qx < 0 || qy < 0 || qx >= M.w || qy >= M.h) continue;
        const m = EM[qy * M.w + qx];
        es += m < ev[i] ? m : ev[i];
      }
      let cs = 0;
      for (let i = 0; i < kx.length; i++) {
        const qx = Math.round(kx[i] * s + ox), qy = Math.round(ky[i] * s + oy);
        if (qx < 0 || qy < 0 || qx >= M.w || qy >= M.h) continue;
        const q = (qy * M.w + qx) * 3;
        const diff = Math.abs(M.rgb[q] - kc[i * 3]) + Math.abs(M.rgb[q + 1] - kc[i * 3 + 1]) + Math.abs(M.rgb[q + 2] - kc[i * 3 + 2]);
        if (diff < 70) cs += 1 - diff / 70;
      }
      return 0.7 * (eSum ? es / eSum : 0) + 0.3 * (kx.length ? cs / kx.length : 0);
    };
    let sList, tR, base;
    if (!best) {
      sList = [];
      for (let s = 1 - sRange; s <= 1 + sRange + 1e-9; s += 0.01) sList.push(s);
      tR = Math.ceil((range * maxDim) / f);
      base = { tx: 0, ty: 0 };
    } else {
      const ds = Math.max(0.0015, 0.004 * f / 2);
      sList = [-2, -1, 0, 1, 2].map((k) => best.s + k * ds);
      tR = 2;
      base = best;
    }
    let lv = { s: 1, tx: 0, ty: 0, score: -1 };
    for (const s of sList) {
      for (let j = -tR; j <= tR; j++) {
        for (let i = -tR; i <= tR; i++) {
          const tx = base.tx + i * f, ty = base.ty + j * f;
          const sc = score(s, tx, ty);
          if (sc > lv.score) lv = { s, tx, ty, score: sc };
        }
      }
    }
    best = lv;
    if (f === 1) {
      // Gemini 常常完全保持原圖位置：不移動的分數差不多時，就不要移動（被遮住多的部位容易誤判）
      const id = score(1, 0, 0);
      if (id >= best.score - (opts.identityMargin ?? 0.06)) best = { s: 1, tx: 0, ty: 0, score: id, identity: true };
    }
  }
  return best || { s: 1, tx: 0, ty: 0, score: 0 };
}

// 依對齊結果把圖搬到原圖的位置（雙線性取樣、預乘 alpha）
function warp(img, T) {
  const { w, h, d } = img;
  const out = blank(w, h), o = out.d;
  const cx = w / 2, cy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = cx + (x - cx - T.tx) / T.s, py = cy + (y - cy - T.ty) / T.s;
      const x0 = Math.floor(px), y0 = Math.floor(py);
      const fx = px - x0, fy = py - y0;
      let r = 0, g = 0, b = 0, a = 0;
      for (let j = 0; j < 2; j++) {
        for (let i = 0; i < 2; i++) {
          const xx = x0 + i, yy = y0 + j;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const wgt = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
          const k = (yy * w + xx) * 4, aa = (d[k + 3] / 255) * wgt;
          r += d[k] * aa;
          g += d[k + 1] * aa;
          b += d[k + 2] * aa;
          a += aa;
        }
      }
      if (a <= 0.002) continue;
      const k = (y * w + x) * 4;
      o[k] = r / a;
      o[k + 1] = g / a;
      o[k + 2] = b / a;
      o[k + 3] = a * 255;
    }
  }
  return out;
}

// 看得到的地方換成原圖像素：AI 每次生圖顏色會有點偏，這樣接縫才不明顯
function snapToMaster(part, master) {
  const { w, h } = part;
  const wt = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const k = p * 4;
    if (part.d[k + 3] < 128) continue;
    const diff = Math.abs(part.d[k] - master.d[k]) + Math.abs(part.d[k + 1] - master.d[k + 1]) + Math.abs(part.d[k + 2] - master.d[k + 2]);
    // 只有「幾乎一樣」的像素才換：顏色相近但其實是別的東西（銀髮 vs 皮膚）時不能換
    wt[p] = 1 - smooth(9, 26, diff);
  }
  const r = Math.max(2, Math.round(Math.max(w, h) / 600));
  const sw = blur(wt, w, h, r);
  let used = 0, total = 0;
  for (let p = 0; p < w * h; p++) {
    const k = p * 4;
    if (part.d[k + 3] === 0) continue;
    total++;
    // 自己和附近都要跟原圖接近才換（避免斑點）；模糊讓交界處漸變
    const t = Math.min(sw[p], wt[p]);
    if (t <= 0.01) continue;
    used++;
    for (let c = 0; c < 3; c++) part.d[k + c] = part.d[k + c] + (master.d[k + c] - part.d[k + c]) * t;
  }
  return total ? used / total : 0;
}

function alphaBox(img, thr = 128) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (img.d[(y * img.w + x) * 4 + 3] > thr) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}

// 依 x 切成角色的左（畫面右）和右（畫面左）
function splitSides(img, cx) {
  const L = blank(img.w, img.h), R = blank(img.w, img.h);
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      const k = (y * img.w + x) * 4;
      if (!img.d[k + 3]) continue;
      const dst = x >= cx ? L : R;
      dst.d.set(img.d.subarray(k, k + 4), k);
    }
  }
  return { L, R };
}

// 兩張對齊好的圖哪裡不一樣（模糊後的差異遮罩）
function diffMask(a, b, thr = 45) {
  const { w, h } = a;
  const dd = new Float32Array(w * h);
  for (let p = 0; p < w * h; p++) {
    const k = p * 4;
    dd[p] = Math.abs(a.d[k] - b.d[k]) + Math.abs(a.d[k + 1] - b.d[k + 1]) + Math.abs(a.d[k + 2] - b.d[k + 2]);
  }
  const sm = blur(dd, w, h, Math.max(1, Math.round(Math.max(w, h) / 400)));
  const m = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) m[p] = sm[p] > thr ? 1 : 0;
  return m;
}

// 邊緣柔和的橢圓區塊
function patch(src, box, w, h, grow) {
  const [x0, y0, x1, y1] = box;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rx = ((x1 - x0) / 2) * grow + 4, ry = ((y1 - y0) / 2) * grow + 4;
  const out = blank(w, h);
  for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(h, Math.ceil(cy + ry)); y++) {
    for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(w, Math.ceil(cx + rx)); x++) {
      const u = (x - cx) / rx, v = (y - cy) / ry;
      const r = Math.sqrt(u * u + v * v);
      const a = 1 - smooth(0.72, 1, r);
      if (a <= 0) continue;
      const k = (y * w + x) * 4;
      out.d[k] = src.d[k];
      out.d[k + 1] = src.d[k + 1];
      out.d[k + 2] = src.d[k + 2];
      out.d[k + 3] = a * (src.d[k + 3] / 255) * 255;
    }
  }
  return out;
}

const unionBox = (a, b) => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

// ---------------- 主流程 ----------------
const ORDER = [
  // 脖子在身體前面：AI 畫「沒有頭的身體」時，常會把衣領內側畫出來，會蓋住脖子
  'hairBack', 'body', 'bodyPhysics', 'neck', 'ear', 'face', 'blush', 'nose', 'mouth',
  'eyeOpen', 'eyeWhite', 'iris', 'highlight', 'lashLower', 'lashUpper', 'eyeClosed', 'brow',
  'other', 'ahoge', 'hairSide', 'hairFrontBase', 'hairFront',
];
const PAIRED = new Set(['eyeWhite', 'iris', 'highlight', 'lashUpper', 'lashLower', 'eyeClosed', 'eyeOpen', 'brow', 'ear', 'hairSide', 'blush']);
const MOUTH_ORDER = ['mouth_closed', 'mouth_half', 'mouth_open', 'mouth_smile', 'mouth_smile_half', 'mouth_smile_open', 'mouth_frown'];

const files = fs.readdirSync(dir).filter((f) => IMG.test(f) && !f.startsWith('_'));
const masterFile = files.find((f) => /^master\./i.test(f));
if (!masterFile) {
  console.error('資料夾裡找不到 master.png（原圖）');
  process.exit(1);
}
const t0 = Date.now();
const master = await loadImage(path.join(dir, masterFile));
const W = master.w, H = master.h;
log(`原圖 ${masterFile}：${W}x${H}`);
const masterBg = borderColor(master);
const masterKeyed = keyOut(master, masterBg, 25, 60); // 原圖的角色範圍（對齊變化圖用）

const layers = []; // { id, role, img }
let faceBox = null;

const entries = files
  .filter((f) => f !== masterFile)
  .map((f) => {
    const base = f.replace(IMG, '').toLowerCase().replace(/\s+/g, '_');
    const { role, side } = inferRole(base);
    return { file: f, base, role, side };
  });
const partEntries = entries.filter((e) => e.role !== 'mouth' && e.role !== 'eyeClosed');
const variantEntries = entries.filter((e) => e.role === 'mouth' || e.role === 'eyeClosed');
// face 先做，後面要用它的位置
partEntries.sort((a, b) => (a.role === 'face' ? -1 : b.role === 'face' ? 1 : 0));

for (const e of partEntries) {
  const img = await loadImage(path.join(dir, e.file), W, H);
  const bg = borderColor(img);
  const keyed = despeckle(keyOut(img, bg));
  const T = align(keyed, master);
  // 睫毛、眼白的邊緣容易殘留黃綠色：綠色背景時，把綠色壓到紅藍的平均
  if (['lashUpper', 'lashLower', 'eyeWhite'].includes(e.role) && bg[1] > 150 && bg[1] > bg[0] + 80 && bg[1] > bg[2] + 80) {
    for (let k = 0; k < keyed.d.length; k += 4) keyed.d[k + 1] = Math.min(keyed.d[k + 1], (keyed.d[k] + keyed.d[k + 2]) / 2 + 2);
  }
  // 其他部位：只處理靠近邊緣、明顯偏綠（綠 ≥ 紅）的像素，金色、棕色不受影響
  else if (e.role !== 'iris' && bg[1] > 150 && bg[1] > bg[0] + 80 && bg[1] > bg[2] + 80) {
    const open = new Float32Array(W * H);
    for (let p = 0; p < W * H; p++) open[p] = 1 - keyed.d[p * 4 + 3] / 255;
    const edge = blur(open, W, H, Math.max(2, Math.round(Math.max(W, H) / 800)), 2);
    for (let p = 0; p < W * H; p++) {
      const k = p * 4, avg = (keyed.d[k] + keyed.d[k + 2]) / 2;
      if (edge[p] > 0.02 && keyed.d[k + 1] >= keyed.d[k] - 6 && keyed.d[k + 1] > avg) keyed.d[k + 1] = avg;
    }
  }
  let placed = warp(keyed, T);
  let snapped = 0;
  // 臉不在這裡換：五官、髮尾的邊緣會留下淡淡的鬼影，轉頭時露出來。膚色由後面的步驟處理
  if (SNAP && e.role !== 'face') snapped = snapToMaster(placed, master);
  const msg = `  ${e.file.padEnd(22)} 縮放 ${T.s.toFixed(3)}  位移 (${T.tx.toFixed(0)}, ${T.ty.toFixed(0)})  吻合度 ${(T.score * 100).toFixed(0)}%  用原圖像素 ${(snapped * 100).toFixed(0)}%`;
  log(msg);
  if (T.score < 0.25) warnings.push(`${e.file} 對齊吻合度很低（${(T.score * 100).toFixed(0)}%），可能沒對準：檢查這張圖是不是同一個角色、同樣構圖`);
  const sat = Math.max(...bg) - Math.min(...bg);
  if (sat < 60) warnings.push(`${e.file} 的背景不是純色（偵測到 rgb(${bg.join(',')})），去背可能不乾淨：請 AI 用純綠色 #00FF00 背景`);
  layers.push({ id: e.base, role: e.role, side: e.side, img: placed, keyed, T });
}

// 眼白在原圖裡幾乎都被眼珠和睫毛蓋住，對齊容易偏。
// 第二輪：讓眼白的形狀和原圖裡「眼睛內部」（看得到的眼白＋眼珠）最吻合。
{
  const white = layers.find((l) => l.role === 'eyeWhite' && !l.side);
  const iris = layers.find((l) => l.role === 'iris');
  if (white && iris) {
    const T = refineEyeWhite(white, iris.img);
    if (T && T.score >= 0.45 && T.score > T.startScore + 0.05) {
      white.img = warp(white.keyed, T);
      if (SNAP) snapToMaster(white.img, master);
      log(`  eye_white 第二輪對齊   縮放 ${T.s.toFixed(3)}  位移 (${T.tx.toFixed(0)}, ${T.ty.toFixed(0)})  吻合度 ${(T.score * 100).toFixed(0)}%`);
    }
  }
}
// 大部分部位都「沒移動」時，代表這個 AI 會保持原圖位置：沒把握的部位也不要移動
{
  const isId = (T) => Math.abs(T.s - 1) < 0.006 && Math.abs(T.tx) < 4 && Math.abs(T.ty) < 4;
  const ids = layers.filter((l) => l.T && isId(l.T)).length;
  if (ids >= layers.length * 0.6) {
    for (const l of layers) {
      if (!l.T || isId(l.T) || l.T.score >= 0.6) continue;
      l.T = { s: 1, tx: 0, ty: 0, score: l.T.score };
      l.img = warp(l.keyed, l.T);
      if (SNAP) snapToMaster(l.img, master);
      log(`  ${l.id.padEnd(22)} 對齊沒把握，改用原圖位置（其他圖都沒移動）`);
    }
  }
}

// 臉的圖裡如果也畫了耳朵（獸耳、人耳），又另外有耳朵圖：把耳朵從臉上拿掉
{
  const face = layers.find((l) => l.role === 'face');
  const ears = layers.filter((l) => l.role === 'ear');
  if (face && ears.length) {
    const ea = new Float32Array(W * H);
    for (const e of ears) for (let p = 0; p < W * H; p++) ea[p] = Math.max(ea[p], e.img.d[p * 4 + 3] / 255);
    // 臉上畫的耳朵跟耳朵圖不會完全一樣，所以範圍要放大一點
    const r = Math.max(3, Math.round(Math.max(W, H) * 0.006));
    const grown = blur(ea, W, H, r, 2);
    let removed = 0;
    for (let p = 0; p < W * H; p++) {
      const k = p * 4 + 3;
      if (grown[p] > 0.01 && face.img.d[k]) {
        const before = face.img.d[k];
        face.img.d[k] *= 1 - smooth(0.01, 0.12, grown[p]);
        if (before > 128 && face.img.d[k] <= 128) removed++;
      }
    }
    if (removed) log(`  face：拿掉跟耳朵重疊的 ${removed} 個像素`);
  }
  // 臉上原圖看得到皮膚的地方，用原圖的膚色（AI 常常自己加腮紅、陰影）
  if (face && SNAP) {
    const cols = [];
    for (let p = 0; p < W * H; p += 5) if (face.img.d[p * 4 + 3] > 250) cols.push(p);
    if (cols.length > 50) {
      const med = (c) => cols.map((p) => face.img.d[p * 4 + c]).sort((a, b) => a - b)[cols.length >> 1];
      const skin = [med(0), med(1), med(2)];
      const fd = face.img.d;
      const dist = (d, k, c) => Math.abs(d[k] - c[0]) + Math.abs(d[k + 1] - c[1]) + Math.abs(d[k + 2] - c[2]);
      const isSkin = new Float32Array(W * H);
      for (let p = 0; p < W * H; p++) {
        const k = p * 4;
        if (fd[k + 3] >= 128 && dist(master.d, k, skin) < 32 && dist(fd, k, [master.d[k], master.d[k + 1], master.d[k + 2]]) < 110) isSkin[p] = 1;
      }
      // solid = 四周也都是皮膚（離五官、頭髮有一段距離），這裡直接用原圖
      const near = blur(isSkin, W, H, Math.max(3, Math.round(Math.max(W, H) / 400)), 1);
      const solid = near.map((v) => smooth(0.85, 0.99, v));
      // 其他皮膚（被頭髮蓋住、AI 加了腮紅的地方）：用附近乾淨皮膚的顏色補
      const R = Math.round(Math.max(W, H) / 60);
      const wb = blur(solid, W, H, R, 2);
      const fill = [0, 1, 2].map((c) => {
        const m = new Float32Array(W * H);
        for (let p = 0; p < W * H; p++) m[p] = solid[p] ? master.d[p * 4 + c] * solid[p] : 0;
        return blur(m, W, H, R, 2);
      });
      for (let p = 0; p < W * H; p++) {
        const k = p * 4;
        if (!fd[k + 3]) continue;
        const fs0 = dist(fd, k, skin);
        const q = 1 - smooth(100, 160, fs0); // 深色的輪廓線不動
        // 臉圖和原圖都有的細節（鼻子的陰影）：用原圖
        const same = (1 - smooth(50, 100, dist(fd, k, [master.d[k], master.d[k + 1], master.d[k + 2]]))) * smooth(18, 32, fs0) *
          // 色相也要一樣，不然銀髮之類的淺色頭髮會被當成皮膚的陰影
          (1 - smooth(14, 26, Math.abs(master.d[k] - master.d[k + 1] - fd[k] + fd[k + 1]) + Math.abs(master.d[k + 1] - master.d[k + 2] - fd[k + 1] + fd[k + 2])));
        const useM = Math.max(solid[p], same);
        const t = Math.max(useM, q);
        if (t <= 0.01) continue;
        for (let c = 0; c < 3; c++) {
          const f = wb[p] > 0.002 ? fill[c][p] / wb[p] : skin[c];
          const target = f + (master.d[k + c] - f) * useM;
          fd[k + c] += (target - fd[k + c]) * t;
        }
      }
    }
  }
  if (face) {
    // 只取最大的一塊（去掉耳朵後可能剩下小碎片）
    despeckle(face.img, 10);
    for (let p = 0; p < W * H; p++) if (face.img.d[p * 4 + 3] < 12) face.img.d[p * 4 + 3] = 0;
    faceBox = alphaBox(face.img);
  }
}
// 有獸耳的角色：臉圖上多畫的人耳拿掉（轉頭時會從頭髮縫露出來）。
// 判斷方式：從外往內掃，先碰到膚色、再碰到深色的臉部輪廓線 → 輪廓線以外的就是耳朵。
{
  const face = layers.find((l) => l.role === 'face');
  const eb = layers.filter((l) => l.role === 'ear').map((l) => alphaBox(l.img)).filter(Boolean);
  const animal = faceBox && eb.length && eb.every((b) => (b[1] + b[3]) / 2 < faceBox[1] + (faceBox[3] - faceBox[1]) * 0.3);
  if (face && animal) {
    const d = face.img.d, fw0 = faceBox[2] - faceBox[0];
    const lum = (k) => 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
    let removed = 0;
    for (const dir of [1, -1]) {
      const cuts = [];
      for (let y = faceBox[1]; y <= faceBox[3]; y++) {
        let x = dir > 0 ? faceBox[0] : faceBox[2];
        const lim = fw0 * 0.25;
        let start = -1, cut = -1, n = 0;
        for (; n < lim; n++, x += dir) {
          const k = (y * W + x) * 4;
          if (d[k + 3] < 128) continue;
          if (start < 0) start = x;
          if (Math.abs(x - start) > fw0 * 0.025 && lum(k) < 125) {
            cut = x;
            break;
          }
        }
        cuts.push(cut);
      }
      // 連續很多列都找到，才算耳朵
      let run = [];
      const flush = () => {
        if (run.length > (faceBox[3] - faceBox[1]) * 0.08) {
          let last = cuts[run[0]];
          for (let i = Math.max(0, run[0] - 4); i <= Math.min(cuts.length - 1, run[run.length - 1] + 4); i++) {
            const y = faceBox[1] + i;
            if (cuts[i] >= 0) last = cuts[i];
            for (let x = dir > 0 ? faceBox[0] : faceBox[2]; x !== last; x += dir) {
              const k = (y * W + x) * 4 + 3;
              if (d[k]) removed++;
              d[k] = 0;
            }
          }
        }
        run = [];
      };
      let gap = 0;
      cuts.forEach((c, i) => {
        if (c >= 0) {
          run.push(i);
          gap = 0;
        } else if (++gap > 4) flush();
      });
      flush();
    }
    if (removed) {
      despeckle(face.img, 10);
      faceBox = alphaBox(face.img);
      log(`  face：拿掉多畫的人耳（${removed} 個像素）`);
    }
  }
}

// 脖子圖的上緣常常連下巴一起畫：抬頭時會看到兩條下巴線。
// 找到脖子最細的地方，往上用同一列延伸，變成乾淨的圓柱（原本就被臉遮住的範圍才改）。
{
  const neck = layers.find((l) => l.role === 'neck');
  const b = neck && alphaBox(neck.img);
  if (b && faceBox) {
    const d = neck.img.d, hN = b[3] - b[1];
    const span = (y) => {
      let x0 = -1, x1 = -1;
      for (let x = b[0]; x <= b[2]; x++) if (d[(y * W + x) * 4 + 3] > 128) { if (x0 < 0) x0 = x; x1 = x; }
      return x0 < 0 ? 0 : x1 - x0;
    };
    let min = Infinity, top = 0;
    for (let y = b[1]; y < b[1] + hN * 0.7; y++) top = y < b[1] + hN * 0.3 ? Math.max(top, span(y)) : top;
    for (let y = Math.round(b[1] + hN * 0.2); y < b[1] + hN * 0.7; y++) min = Math.min(min, span(y));
    let y0 = Math.round(b[1] + hN * 0.2);
    while (span(y0) > min * 1.03) y0++;
    y0 = Math.min(faceBox[3] - 4, Math.round(y0 + hN * 0.05));
    if (top > min * 1.08 && y0 > b[1]) {
      // 取幾列平均，顏色比較穩定
      const row = new Float32Array(W * 4);
      for (let i = 0; i < 4; i++) for (let k = 0; k < W * 4; k++) row[k] += d[(y0 + i) * W * 4 + k] / 4;
      const ease = Math.max(4, Math.round(hN * 0.04));
      for (let y = 0; y < y0; y++) {
        for (let k = 0; k < W * 4; k++) {
          const i = y * W * 4 + k;
          d[i] = y < b[1] ? 0 : row[k];
        }
      }
      for (let y = y0; y < y0 + ease; y++) {
        const t = 1 - (y - y0) / ease;
        for (let k = 0; k < W * 4; k++) d[y * W * 4 + k] += (row[k] - d[y * W * 4 + k]) * t;
      }
      // 圓柱裡原本是下巴陰影的深色塊，延伸後會變成一條一條的；統一成旁邊的陰影色
      const xs = [];
      for (let x = b[0]; x <= b[2]; x++) if (row[x * 4 + 3] > 200) xs.push(x);
      const L0 = xs[0], wN = xs[xs.length - 1] - L0;
      const lum = (p) => d[p * 4] * 0.3 + d[p * 4 + 1] * 0.59 + d[p * 4 + 2] * 0.11;
      const tone = [0, 0, 0];
      let cnt = 0;
      for (const f of [0.07, 0.08, 0.09, 0.1, 0.9, 0.91, 0.92, 0.93]) {
        const p = (b[1] + 2) * W + Math.round(L0 + wN * f);
        for (let k = 0; k < 3; k++) tone[k] += d[p * 4 + k];
        cnt++;
      }
      for (let k = 0; k < 3; k++) tone[k] /= cnt;
      const tl = tone[0] * 0.3 + tone[1] * 0.59 + tone[2] * 0.11;
      const seen = new Uint8Array(W * H), st = [];
      const xa = Math.round(L0 + wN * 0.06), xb = Math.round(L0 + wN * 0.94), yb = Math.round(b[1] + hN * 0.66);
      const put = (x, y) => {
        const p = y * W + x;
        if (x < xa || x > xb || y < b[1] || y > yb || seen[p] || lum(p) > tl - 3) return;
        seen[p] = 1;
        st.push(p);
      };
      for (let x = xa; x <= xb; x++) for (let y = b[1]; y <= y0; y++) put(x, y);
      while (st.length) {
        const p = st.pop(), x = p % W, y = (p / W) | 0;
        put(x + 1, y); put(x - 1, y); put(x, y + 1); put(x, y - 1);
      }
      const soft = blur(Float32Array.from(seen), W, H, 3, 2);
      for (let y = b[1]; y <= yb + 8; y++) for (let x = xa - 8; x <= xb + 8; x++) {
        const p = y * W + x, t = Math.min(1, soft[p] * 1.8);
        if (t > 0) for (let k = 0; k < 3; k++) d[p * 4 + k] += (tone[k] - d[p * 4 + k]) * t;
      }
      log('  neck：把上緣的下巴改成乾淨的圓柱');
    }
  }
}

// 後髮：AI 常常多畫原圖沒有的翹髮、髮量，轉頭時看起來像一束馬尾。
// 正面時後髮能露出來的，一定在原圖的輪廓裡；超出輪廓的就是多畫的，裁掉並補上描邊。
if (SNAP) {
  const isBg = new Uint8Array(W * H);
  const st = [];
  const like = (p) => Math.abs(master.d[p * 4] - masterBg[0]) + Math.abs(master.d[p * 4 + 1] - masterBg[1]) + Math.abs(master.d[p * 4 + 2] - masterBg[2]) < 20;
  const push = (p) => { if (!isBg[p] && like(p)) { isBg[p] = 1; st.push(p); } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (st.length) {
    const p = st.pop(), x = p % W;
    if (x > 0) push(p - 1);
    if (x < W - 1) push(p + 1);
    if (p >= W) push(p - W);
    if (p < W * (H - 1)) push(p + W);
  }
  const sil = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) sil[p] = isBg[p] ? 0 : 1;
  const soft = blur(sil, W, H, 1, 1);
  for (const L of layers.filter((l) => l.role === 'hairBack')) {
    const d = L.img.d, gone = new Float32Array(W * H);
    const darks = [];
    let total = 0, n = 0;
    for (let p = 0; p < W * H; p++) {
      const k = p * 4;
      if (d[k + 3] < 200) continue;
      total++;
      if (p % 5 === 0) darks.push([d[k] + d[k + 1] + d[k + 2], d[k], d[k + 1], d[k + 2]]);
      if (soft[p] < 0.5) { gone[p] = 1; n++; }
    }
    if (!total || n / total > 0.6) continue; // 對不上就不要動
    darks.sort((a, b) => a[0] - b[0]);
    const ink = darks[Math.floor(darks.length * 0.02)] || [0, 60, 60, 70];
    const lw = Math.max(2, Math.round(Math.max(W, H) / 800));
    const near = blur(gone, W, H, lw, 1);
    for (let p = 0; p < W * H; p++) {
      const k = p * 4;
      if (!d[k + 3]) continue;
      const t = smooth(0.02, 0.2, near[p]);
      for (let c = 0; c < 3; c++) d[k + c] += (ink[c + 1] - d[k + c]) * t;
      d[k + 3] *= soft[p];
    }
    // 頭頂中央：後髮縮到前髮頂端以下，低頭時才不會從頭頂冒出來（前髮本身就是頭頂的輪廓）
    const front = layers.find((l) => l.role === 'hairFront');
    const fb = front && alphaBox(front.img);
    if (fb) {
      const cx = (fb[0] + fb[2]) / 2, half = ((fb[2] - fb[0]) / 2) * 0.65, inset = Math.round((fb[3] - fb[1]) * 0.1);
      for (let x = Math.round(cx - half); x <= cx + half; x++) {
        let y = fb[1];
        while (y < fb[3] && front.img.d[(y * W + x) * 4 + 3] < 128) y++;
        for (let yy = 0; yy < y + inset; yy++) d[(yy * W + x) * 4 + 3] = 0;
      }
    }
    // 後髮圖上多畫的耳朵毛：耳朵四周、比前髮頂端高不了多少的範圍清掉（不然會在耳根旁邊露出一小撮白毛）
    const earA = new Float32Array(W * H);
    for (const e of layers.filter((l) => l.role === 'ear')) for (let p = 0; p < W * H; p++) earA[p] = Math.max(earA[p], e.img.d[p * 4 + 3] / 255);
    const around = blur(earA, W, H, Math.round(Math.max(W, H) * 0.007), 2);
    for (let p = 0; p < W * H; p++) if (around[p] > 0.01) d[p * 4 + 3] *= 1 - smooth(0.01, 0.08, around[p]);
    despeckle(L.img);
    log(`  ${L.id}：裁掉超出原圖輪廓的 ${((n / total) * 100).toFixed(0)}%（並補上描邊）`);
  }
}

// 眉毛：AI 常常畫成跟頭髮不同的顏色（例如銀髮配棕眉）。原圖看得到的眉毛顏色比較可信，換成原圖的色調、保留明暗。
{
  const face = layers.find((l) => l.role === 'face');
  let skin = null;
  if (face) {
    const px = [];
    for (let p = 0; p < W * H; p += 7) if (face.img.d[p * 4 + 3] > 250) px.push(p);
    if (px.length > 50) skin = [0, 1, 2].map((c) => px.map((p) => face.img.d[p * 4 + c]).sort((a, b) => a - b)[px.length >> 1]);
  }
  for (const b of layers.filter((l) => l.role === 'brow')) {
    const cand = [];
    for (let p = 0; p < W * H; p++) {
      const k = p * 4;
      if (b.img.d[k + 3] < 200) continue;
      const m = [master.d[k], master.d[k + 1], master.d[k + 2]];
      if (skin && Math.abs(m[0] - skin[0]) + Math.abs(m[1] - skin[1]) + Math.abs(m[2] - skin[2]) < 60) continue;
      cand.push(m);
    }
    if (cand.length < 20) continue;
    const lum = (r, g, bb) => 0.299 * r + 0.587 * g + 0.114 * bb;
    cand.sort((x, y) => lum(...x) - lum(...y));
    const tgt = cand[cand.length >> 1];
    let sum = 0, n = 0;
    for (let p = 0; p < W * H; p++) { const k = p * 4; if (b.img.d[k + 3] > 200) { sum += lum(b.img.d[k], b.img.d[k + 1], b.img.d[k + 2]); n++; } }
    const ml = sum / n, tl = Math.max(1, lum(...tgt));
    for (let p = 0; p < W * H; p++) {
      const k = p * 4;
      if (!b.img.d[k + 3]) continue;
      const f = lum(b.img.d[k], b.img.d[k + 1], b.img.d[k + 2]) / Math.max(1, ml);
      for (let c = 0; c < 3; c++) b.img.d[k + c] = Math.max(0, Math.min(255, tgt[c] * f));
    }
    log(`  ${b.id.padEnd(22)} 顏色改成原圖的眉色 (${tgt.join(',')})`);
  }
}
// 銀髮、白髮、黑髮這類沒什麼彩度的頭髮：混進來的臉部輪廓線（紅褐色的細線）改回頭髮的色調
for (const L of layers.filter((l) => ['hairFront', 'hairFrontBase', 'hairSide', 'hairBack'].includes(l.role))) {
  const d = L.img.d, px = [];
  for (let p = 0; p < W * H; p += 11) if (d[p * 4 + 3] > 250) px.push(p * 4);
  if (px.length < 50) continue;
  const med = (f) => px.map(f).sort((a, b) => a - b)[px.length >> 1];
  const rg = med((k) => d[k] - d[k + 1]), gb = med((k) => d[k + 1] - d[k + 2]);
  if (Math.abs(rg) > 18 || Math.abs(gb) > 18) continue; // 有顏色的頭髮不處理
  let n = 0;
  for (let k = 0; k < W * H * 4; k += 4) {
    if (!d[k + 3]) continue;
    const l = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
    const t = smooth(14, 26, d[k] - d[k + 1] - rg) * (1 - smooth(150, 190, l));
    if (t <= 0) continue;
    n++;
    const tg = [l + rg * 0.7, l - rg * 0.3, l - rg * 0.3 - gb];
    for (let c = 0; c < 3; c++) d[k + c] += (tg[c] - d[k + c]) * t;
  }
  if (n > 100) log(`  ${L.id}：清掉混到的臉部輪廓線（${n} 個像素）`);
}
for (const l of layers) delete l.keyed;

function refineEyeWhite(white, irisImg) {
  const box = alphaBox(white.img);
  if (!box) return null;
  // 眼白的代表顏色
  const cols = [];
  for (let p = 0; p < W * H; p += 7) if (white.keyed.d[p * 4 + 3] > 240) cols.push(p);
  if (cols.length < 20) return null;
  const med = (c) => cols.map((p) => white.keyed.d[p * 4 + c]).sort((a, b) => a - b)[cols.length >> 1];
  const wc = [med(0), med(1), med(2)];
  const pad = Math.round(Math.max(W, H) * 0.04);
  const x0 = Math.max(0, box[0] - pad), y0 = Math.max(0, box[1] - pad), x1 = Math.min(W - 1, box[2] + pad), y1 = Math.min(H - 1, box[3] + pad);
  const step = Math.max(1, Math.round(Math.max(W, H) / 1000));
  const near = (k, c) => Math.abs(master.d[k] - c[0]) + Math.abs(master.d[k + 1] - c[1]) + Math.abs(master.d[k + 2] - c[2]) < 60;
  const pts = [], inside = [];
  for (let y = y0; y <= y1; y += step) {
    for (let x = x0; x <= x1; x += step) {
      const k = (y * W + x) * 4;
      const isIris = irisImg.d[k + 3] > 128 && near(k, [irisImg.d[k], irisImg.d[k + 1], irisImg.d[k + 2]]);
      pts.push(x, y);
      inside.push(near(k, wc) || isIris ? 1 : 0);
    }
  }
  const cx = W / 2, cy = H / 2, K = white.keyed;
  const iou = (s, tx, ty) => {
    let inter = 0, uni = 0;
    for (let i = 0; i < inside.length; i++) {
      const px = Math.round(cx + (pts[i * 2] - cx - tx) / s), py = Math.round(cy + (pts[i * 2 + 1] - cy - ty) / s);
      const a = px >= 0 && py >= 0 && px < W && py < H && K.d[(py * W + px) * 4 + 3] > 128 ? 1 : 0;
      if (a && inside[i]) inter++;
      if (a || inside[i]) uni++;
    }
    return uni ? inter / uni : 0;
  };
  let best = { ...white.T, score: iou(white.T.s, white.T.tx, white.T.ty) };
  const startScore = best.score;
  const R = Math.round(Math.max(W, H) * 0.025);
  for (const [sr, ss, tr, ts] of [[0.04, 0.01, R, Math.max(2, step * 2)], [0.01, 0.0025, 4, 1]]) {
    const b0 = { ...best };
    for (let s = b0.s - sr; s <= b0.s + sr + 1e-9; s += ss) {
      for (let ty = -tr; ty <= tr; ty += ts) {
        for (let tx = -tr; tx <= tr; tx += ts) {
          const sc = iou(s, b0.tx + tx, b0.ty + ty);
          if (sc > best.score) best = { s, tx: b0.tx + tx, ty: b0.ty + ty, score: sc };
        }
      }
    }
  }
  return { ...best, startScore };
}

if (!faceBox) {
  warnings.push('沒有 face 圖，用原圖估計臉的位置');
  const b = alphaBox(masterKeyed);
  faceBox = b ? [b[0] + (b[2] - b[0]) * 0.3, b[1], b[0] + (b[2] - b[0]) * 0.7, b[1] + (b[3] - b[1]) * 0.35] : [W * 0.3, H * 0.1, W * 0.7, H * 0.4];
}
const faceCx = (faceBox[0] + faceBox[2]) / 2;
const fw = faceBox[2] - faceBox[0], fh = faceBox[3] - faceBox[1];

// 左右的分界：兩個部位中間最大的空隙（側臉時眼睛不在臉的正中央，不能用臉的中心切）
function gapCenter(img) {
  const has = new Uint8Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (img.d[(y * W + x) * 4 + 3] > 60) has[x] = 1;
  let first = has.indexOf(1), last = has.lastIndexOf(1), best = 0, at = faceCx, run = 0;
  if (first < 0) return faceCx;
  for (let x = first; x <= last; x++) {
    if (has[x]) run = 0;
    else if (++run > best) {
      best = run;
      at = x - run / 2;
    }
  }
  return best > (last - first) * 0.04 ? at : faceCx;
}
const eyeRef = layers.find((l) => ['eyeWhite', 'iris', 'lashUpper'].includes(l.role) && !l.side);
const eyeCx = eyeRef ? gapCenter(eyeRef.img) : faceCx;

// 近側的獸耳可能在頭髮前面：跟原圖比對，看重疊的地方到底是耳朵還是頭髮
const earOnTop = new Set();

// 成對的部位切左右
for (const L of [...layers]) {
  if (!PAIRED.has(L.role) || L.side) continue;
  const { L: left, R: right } = splitSides(L.img, gapCenter(L.img));
  layers.splice(layers.indexOf(L), 1);
  if (alphaBox(left)) layers.push({ id: `${L.id}_L`, role: L.role, side: 'L', img: left });
  if (alphaBox(right)) layers.push({ id: `${L.id}_R`, role: L.role, side: 'R', img: right });
}

{
  const front = layers.find((l) => l.role === 'hairFront');
  for (const E of layers.filter((l) => l.role === 'ear')) {
    if (!front) break;
    let ear = 0, hair = 0;
    const near = (d, k) => Math.abs(d[k] - master.d[k]) + Math.abs(d[k + 1] - master.d[k + 1]) + Math.abs(d[k + 2] - master.d[k + 2]);
    for (let p = 0; p < W * H; p++) {
      const k = p * 4;
      if (E.img.d[k + 3] < 200 || front.img.d[k + 3] < 200) continue;
      const a = near(E.img.d, k), b = near(front.img.d, k);
      if (a < b - 15) ear++;
      else if (b < a - 15) hair++;
    }
    log(`  ${E.id}：跟前髮重疊處，像耳朵 ${ear}、像頭髮 ${hair}`);
    if (ear + hair > 200 && ear > hair) earOnTop.add(E.id);
  }
}

// ---------------- 變化圖：嘴巴、閉眼 ----------------
const variants = [];
for (const e of variantEntries) {
  const img = await loadImage(path.join(dir, e.file), W, H);
  // 只用角色範圍對齊（背景是平的，沒有資訊）
  const mask = keyOut(img, borderColor(img), 25, 60);
  const forAlign = { w: W, h: H, d: new Uint8ClampedArray(img.d) };
  for (let p = 0; p < W * H; p++) forAlign.d[p * 4 + 3] = mask.d[p * 4 + 3];
  const T = align(forAlign, master, { range: 0.05, scaleRange: 0.06 });
  const placed = warp(img, T);
  log(`  ${e.file.padEnd(22)} 縮放 ${T.s.toFixed(3)}  位移 (${T.tx.toFixed(0)}, ${T.ty.toFixed(0)})  吻合度 ${(T.score * 100).toFixed(0)}%`);
  if (T.score < 0.4) warnings.push(`${e.file} 跟原圖差太多（吻合度 ${(T.score * 100).toFixed(0)}%）：變化圖應該只改嘴巴或眼睛，其他完全不變`);
  variants.push({ ...e, img: placed });
}

// 在臉的範圍內找出「不一樣」的區塊
function changedBlobs(img) {
  const m = diffMask(img, master);
  const fx0 = Math.max(0, Math.floor(faceBox[0] - fw * 0.1)), fx1 = Math.min(W - 1, Math.ceil(faceBox[2] + fw * 0.1));
  const fy0 = Math.max(0, Math.floor(faceBox[1])), fy1 = Math.min(H - 1, Math.ceil(faceBox[3] + fh * 0.05));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < fx0 || x > fx1 || y < fy0 || y > fy1) m[y * W + x] = 0;
  const { areas, boxes } = components(m, W, H);
  const minA = (Math.max(fw, fh) * 0.02) ** 2;
  return areas.map((a, i) => ({ a, box: boxes[i] })).filter((b) => b.a >= minA);
}
const centerOf = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

// 嘴巴：所有嘴型共用同一個範圍，切換時才不會跳
let mouthBox = null;
for (const v of variants.filter((v) => v.role === 'mouth' && v.base !== 'mouth_closed')) {
  const blobs = changedBlobs(v.img).filter((b) => centerOf(b.box)[1] > faceBox[1] + fh * 0.55);
  if (!blobs.length) {
    warnings.push(`${v.file}：找不到嘴巴改變的地方`);
    continue;
  }
  blobs.sort((a, b) => b.a - a.a);
  mouthBox = unionBox(mouthBox, blobs[0].box);
}
if (mouthBox) {
  const mouths = [...variants.filter((v) => v.role === 'mouth')];
  if (!mouths.some((v) => v.base === 'mouth_closed')) mouths.unshift({ base: 'mouth_closed', role: 'mouth', img: master });
  mouths.sort((a, b) => (MOUTH_ORDER.indexOf(a.base) + 99) % 99 - (MOUTH_ORDER.indexOf(b.base) + 99) % 99);
  // 嘴巴那塊只留在臉的範圍裡（側臉時下巴旁邊就是脖子、衣領，不能一起切進來）
  const faceL = layers.find((l) => l.role === 'face');
  let inFace = null;
  if (faceL) {
    const fa = new Float32Array(W * H);
    for (let p = 0; p < W * H; p++) fa[p] = faceL.img.d[p * 4 + 3] / 255;
    // 離臉的輪廓線一段距離：輪廓線由臉的圖層畫，嘴型縮放時才不會出現兩條下巴線
    inFace = blur(fa, W, H, Math.max(3, Math.round(Math.max(W, H) * 0.0045)), 1).map((v) => smooth(0.86, 1, v));
  }
  for (const v of mouths) {
    const img = patch(v.img, mouthBox, W, H, 1.6);
    if (inFace) for (let p = 0; p < W * H; p++) img.d[p * 4 + 3] *= inFace[p];
    layers.push({ id: v.base, role: 'mouth', img });
  }
} else if (variants.some((v) => v.role === 'mouth')) {
  warnings.push('嘴型圖都找不到變化，嘴巴不會動');
}

// 閉眼：左右各找一塊
const closed = variants.find((v) => v.role === 'eyeClosed');
if (closed) {
  const blobs = changedBlobs(closed.img).filter((b) => {
    const [, cy] = centerOf(b.box);
    return cy > faceBox[1] + fh * 0.2 && cy < faceBox[1] + fh * 0.75;
  });
  const pick = (left) => blobs.filter((b) => (centerOf(b.box)[0] >= eyeCx) === left).sort((a, b) => b.a - a.a)[0];
  const hairs = layers.filter((l) => ['hairFront', 'hairFrontBase', 'hairSide'].includes(l.role));
  let hairCover = null;
  if (hairs.length) {
    const ha = new Float32Array(W * H);
    for (const h of hairs) for (let p = 0; p < W * H; p++) ha[p] = Math.max(ha[p], h.img.d[p * 4 + 3] / 255);
    const g = blur(ha, W, H, Math.max(2, Math.round(Math.max(W, H) * 0.0016)), 1); // 稍微放大範圍
    hairCover = g.map((v) => Math.min(1, v * 4));
  }
  const hasEyeParts = layers.some((l) => l.role === 'iris') && layers.some((l) => l.role === 'eyeWhite');
  for (const [side, b] of [['L', pick(true)], ['R', pick(false)]]) {
    if (!b) {
      warnings.push(`閉眼圖找不到${side === 'L' ? '畫面右邊' : '畫面左邊'}那隻眼睛的變化`);
      continue;
    }
    if (!hasEyeParts) layers.push({ id: `eye_open_${side}`, role: 'eyeOpen', side, img: patch(master, b.box, W, H, 1.45) });
    const cl = patch(closed.img, b.box, W, H, 1.45);
    // 有獨立眉毛圖層時，閉眼那塊不要包含眉毛（不然眉毛動的時候會看到兩條）
    for (const br of layers.filter((l) => l.role === 'brow')) {
      // 範圍放大一點，眉毛的描邊才會清乾淨
      const ba = new Float32Array(W * H);
      for (let p = 0; p < W * H; p++) ba[p] = br.img.d[p * 4 + 3] / 255;
      const bg = blur(ba, W, H, Math.max(2, Math.round(Math.max(W, H) * 0.0016)), 1);
      for (let p = 0; p < W * H; p++) cl.d[p * 4 + 3] *= 1 - Math.min(1, bg[p] * 4);
    }
    // 垂到眼睛附近的瀏海也不要切進來（不然轉頭時瀏海移開，會留下一截殘影）
    if (hairCover) for (let p = 0; p < W * H; p++) cl.d[p * 4 + 3] *= 1 - hairCover[p];
    layers.push({ id: `eye_closed_${side}`, role: 'eyeClosed', side, img: cl });
  }
}

// ---------------- 輸出 ----------------
layers.sort((a, b) => {
  const ra = earOnTop.has(a.id) ? 99 : ORDER.indexOf(a.role), rb = earOnTop.has(b.id) ? 99 : ORDER.indexOf(b.role);
  const d = (ra < 0 ? ORDER.indexOf('other') : ra) - (rb < 0 ? ORDER.indexOf('other') : rb);
  if (d) return d;
  // 同樣是身體類：主體 body 先畫，飾品、衣服配件在上面
  return (a.id === 'body' ? 0 : 1) - (b.id === 'body' ? 0 : 1);
});
const outDir = path.join(dir, '_layers');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const preview = blank(W, H);
for (let p = 0; p < W * H; p++) preview.d.set([masterBg[0], masterBg[1], masterBg[2], 255], p * 4);
for (let i = 0; i < layers.length; i++) {
  const L = layers[i];
  await saveImage(L.img, path.join(outDir, `${String(i + 1).padStart(2, '0')}_${L.id}.png`));
  // 預覽：嘴巴、閉眼只畫第一張
  if ((L.role === 'mouth' && L.id !== 'mouth_closed') || L.role === 'eyeClosed') continue;
  // 眼珠、高光在網頁裡會裁在眼白裡，預覽也照做
  const clip = (L.role === 'iris' || L.role === 'highlight') && layers.find((m) => m.role === 'eyeWhite' && m.side === L.side);
  for (let p = 0; p < W * H; p++) {
    const k = p * 4, a = (L.img.d[k + 3] / 255) * (clip ? (clip.img.d[k + 3] > 90 ? 1 : 0) : 1);
    if (!a) continue;
    for (let c = 0; c < 3; c++) preview.d[k + c] = preview.d[k + c] * (1 - a) + L.img.d[k + c] * a;
  }
}
await saveImage(preview, path.join(dir, '_preview.png'));
log(`\n✓ 拆出 ${layers.length} 個圖層 → ${path.relative(root, outDir)}（${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
log(`  組回去的樣子：${path.relative(root, path.join(dir, '_preview.png'))}（跟原圖比對看看有沒有缺）`);
if (warnings.length) {
  log('\n注意：');
  for (const w of warnings) log('  - ' + w);
}

log('\n匯入模型…');
execFileSync(process.execPath, [path.join(root, 'tools/import.mjs'), outDir, name, ...(flags.has('--force') ? ['--force'] : [])], {
  stdio: 'inherit',
});
