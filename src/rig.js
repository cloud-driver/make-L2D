// 程式綁骨的核心：每一幀根據參數，算出每個圖層網格的頂點位置。
//
// 頭部用「維持輪廓的 2.5D 投影」：
//   每個頂點依照它在頭上的位置得到一個凸出程度 s（正面 = 1、輪廓邊緣 = 0），
//   再加上圖層自己的前後深度 z，然後依轉動角度移動。
//   球轉動時輪廓不會變，所以邊緣幾乎不動、正面的東西往轉的方向滑過去；
//   中間被拉開的部分由頭髮、皮膚的貼圖自己延展補滿，不會露出破洞。
//   臉和頭髮用兩個不同大小的殼：頭髮的殼比臉大一圈。
import { DEG, clamp, smoothstep } from './math.js';
import { lidWarp } from './lids.js';
import { bendEar } from './ears.js';
import { mouthPose, mouthWarp, mouthWeights, mouthCorners, sampleGrid } from './mouth.js';

export function buildMesh(w, h, divisions = 20) {
  const long = Math.max(w, h);
  const cols = Math.max(2, Math.round((divisions * w) / long));
  const rows = Math.max(2, Math.round((divisions * h) / long));
  const vc = (cols + 1) * (rows + 1);
  const local = new Float32Array(vc * 2);
  const uvs = new Float32Array(vc * 2);
  let k = 0;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols, v = j / rows;
      local[k] = u * w;
      local[k + 1] = v * h;
      uvs[k] = u;
      uvs[k + 1] = v;
      k += 2;
    }
  }
  const indices = new Uint16Array(cols * rows * 6);
  const lines = new Uint16Array((cols * (rows + 1) + rows * (cols + 1)) * 2);
  let t = 0, l = 0;
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const a = j * (cols + 1) + i;
      if (i < cols && j < rows) {
        const b = a + 1, c = a + cols + 1, d = c + 1;
        indices.set([a, b, c, b, d, c], t);
        t += 6;
      }
      if (i < cols) {
        lines[l++] = a;
        lines[l++] = a + 1;
      }
      if (j < rows) {
        lines[l++] = a;
        lines[l++] = a + cols + 1;
      }
    }
  }
  return { cols, rows, w, h, vertexCount: vc, local, uvs, indices, lines };
}

// 頭部的凸出程度：u、v = 離頭中心的距離（1 = 輪廓）。正面大片接近 1，到輪廓邊緣平滑地降到 0。
// 下巴（v = 1）仍然凸出，所以轉頭時下巴會跟著嘴巴一起轉，臉不會歪掉。
function bulge(u, v) {
  const a = u / 1.1, a4 = a * a * a * a;
  if (a4 >= 1) return 0;
  const pu = (1 - a4) * Math.sqrt(1 - a4);
  let pv;
  if (v < 0) {
    const b = v / 1.2, b4 = b * b * b * b;
    pv = b4 < 1 ? (1 - b4) * Math.sqrt(1 - b4) : 0;
  } else if (v <= 1) pv = 1 - 0.3 * v * v;
  else pv = 0.7 * (1 - smoothstep(1, 2, v));
  return pu * pv;
}

// 頭髮分兩段擺動：上半段跟著頭甩，下半段掛在上半段的尾端，慢半拍才跟上、停下時再多甩一下
const JOINT = 0.4; // 兩段的交界（0 = 髮根、1 = 髮尾）
const TIP_MAX = 0.4; // 下半段最多比上半段多彎幾弧度

const HAIR_SHELL = new Set(['hairBack', 'hairSide', 'hairFront', 'hairFrontBase', 'ahoge', 'ear']);

export class Rig {
  // model 已經過 prepareModel；sizes[i] = { w, h }；lids = measureLids() 量出的眼皮弧度（可省略）
  // mirror = 貼圖左右翻轉（model 要先用 mirrorModel 翻轉過）
  constructor(model, sizes, lids = {}, mirror = false) {
    this.model = model;
    this.lids = lids;
    this.layers = model.layers.map((def, index) => {
      const { w, h } = sizes[index];
      // 嘴唇的線很細，格子要密一點才變形得準
      const mesh = buildMesh(w, h, def.mesh || (def.role === 'mouth' ? 60 : 28));
      mesh.mirror = mirror;
      if (mirror) for (let i = 0; i < mesh.local.length; i += 2) mesh.local[i] = w - mesh.local[i];
      return {
        def,
        index,
        w,
        h,
        mesh,
        out: new Float32Array(mesh.vertexCount * 2),
        alpha: 1,
        clipIndex: -1,
        phys: null,
      };
    });
    this.resolveClips();
    this.hairShell = this.measureHairShell();
    this.mouthCurrent = null;
    this.time = 0;
  }

  // 嘴型的輪廓（見 mouth.js）；null = 量不出來，用挑最接近一張的做法
  setMouths(shapes) {
    this.layers.forEach((L, i) => {
      L.mouth = shapes?.[i] || null;
      if (!L.mouth) return;
      L.mouthBind = mouthWeights(L.mouth, L.def, L.mesh);
      L.mouthMove = new Float32Array(L.mesh.vertexCount * 2);
    });
  }

  resolveClips() {
    const byId = new Map(this.layers.map((L) => [L.def.id, L.index]));
    for (const L of this.layers) L.clipIndex = L.def.clip && byId.has(L.def.clip) ? byId.get(L.def.clip) : -1;
  }

  // 頭髮外殼的大小（從前髮、側髮的範圍量出來）
  measureHairShell() {
    const Hd = this.model.rig.head;
    let rx = 0, top = Infinity;
    for (const L of this.layers) {
      if (!['hairFront', 'hairFrontBase'].includes(L.def.role)) continue;
      rx = Math.max(rx, Hd.center[0] - L.def.x, L.def.x + L.w - Hd.center[0]);
      top = Math.min(top, L.def.y);
    }
    const lim = (v, r) => clamp(v || 0, r * 1.05, r * 1.6);
    return { rx: lim(rx, Hd.radius[0]), ry: lim(top < Infinity ? Hd.center[1] - top : 0, Hd.radius[1]) };
  }

  // 物理擺動的根部（模型座標）
  physRoot(L) {
    const p = L.def.physics;
    if (p.root) return p.root;
    const up = p.dir === 'up';
    const frac = p.rootFrac ?? (up ? 0.95 : 0.05);
    return [L.def.x + L.w / 2, L.def.y + L.h * frac];
  }

  physLength(L, root) {
    const p = L.def.physics;
    if (p.length) return p.length;
    const up = p.dir === 'up';
    return Math.max(20, up ? root[1] - L.def.y : L.def.y + L.h - root[1]);
  }

  // 依照目前參數，準備好「點 → 最終位置」的轉換函式
  // yawDeg：頭部殼的左右轉角度。有側臉圖時左右轉改由 morph 變形負責，傳 0 進來
  // turn：用側臉圖轉了多少（-1~1），點頭的方向要跟著臉一起轉
  makeTransform(P, yawDeg = P.angleX, turn = 0) {
    const R = this.model.rig;
    const Hd = R.head, Bd = R.body, T = R.turn;

    // ---- 頭部常數 ----
    const hcx = Hd.center[0], hcy = Hd.center[1];
    const hrx = Hd.radius[0], hry = Hd.radius[1];
    const hRz = Hd.depth * hrx;
    const F = T.persp * hrx;
    const yaw = yawDeg * DEG * T.yaw, pitch = P.angleY * DEG * T.pitch, roll = P.angleZ * DEG;
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const nod = turn * Math.sin(35 * DEG) * 0.5;
    const hpx = Hd.pivot[0], hpy = Hd.pivot[1];

    // ---- 身體常數 ----
    const bcx = Bd.center[0], bcy = Bd.center[1], brx = Bd.radius[0];
    const bRz = Bd.depth * brx;
    const byaw = P.bodyX * DEG, bpitch = P.bodyY * DEG, broll = P.bodyZ * DEG;
    const sbp = Math.sin(bpitch), cbp1 = Math.cos(bpitch) - 1;
    const cbr = Math.cos(broll), sbr = Math.sin(broll);
    const bpx = Bd.pivot[0], bpy = Bd.pivot[1];
    const breathTop = Bd.breathTop, breathLift = P.breath * Bd.breathAmp;
    const neckTop = R.neck.top, neckBottom = R.neck.bottom;

    const hair = this.hairShell;
    const out = [0, 0];
    // 把一個模型座標的點轉換到最終位置（結果寫在 out）。inHair = 用頭髮的殼
    // qx、qy = 這個點在「正面」時的位置。凸出程度要看它在頭上的哪裡，不能看轉頭後在畫面的哪裡，
    // 不然側臉時整張臉會被當成球的邊緣，一低頭遠側的眼睛和下巴就被斜著拉開
    const xform = (x, y, z, curve, hw, inHair = false, qx = x, qy = y) => {
      let X = x, Y = y;
      if (hw > 0) {
        const dx = x - hcx, dy = y - hcy;
        const v = (qy - hcy) / (inHair ? hair.ry : hry);
        const s = bulge((qx - hcx) / (inHair ? hair.rx : hrx), v);
        // 後髮的頭頂跟前髮連在一起動，越往下才越往後退（不然低頭時頭頂會冒出一撮後髮）
        const zz = inHair && z < 0 ? 0.08 + (z - 0.08) * smoothstep(-0.8, 0.2, v) : z;
        const pz = hRz * (curve * s + zz);
        // 轉動造成的縮短只作用在正面；輪廓邊緣幾乎不縮（球的輪廓不會因為轉動變窄）
        const inner = 0.2 + 0.6 * s;
        const x1 = dx * (1 - (1 - cy) * inner) + pz * sy + dy * sp * nod;
        const y2 = dy * (1 - (1 - cp) * inner) - pz * sp + dx * sy * sp;
        const f = F / (F - (dy * sp - dx * sy) * 0.5); // 透視：轉向鏡頭的一側變大
        let hx = hcx + x1 * f, hy = hcy + y2 * f;
        const rx = hx - hpx, ry = hy - hpy; // 歪頭：繞脖子轉
        hx = hpx + rx * cr - ry * sr;
        hy = hpy + rx * sr + ry * cr;
        X = x + (hx - x) * hw;
        Y = y + (hy - y) * hw;
      }
      // 身體：呼吸 + 圓柱轉動 + 前後 + 傾斜（越上面動越多）
      const wb = clamp((bpy - Y) / (bpy - breathTop), 0, 1);
      Y -= breathLift * wb;
      const by = byaw * wb, cby = Math.cos(by), sby = Math.sin(by);
      const dx = X - bcx, dy = Y - bcy;
      const u = clamp(dx / brx, -1, 1);
      const pz = bRz * Math.sqrt(1 - u * u);
      const x1 = dx * cby + pz * sby;
      const z1 = -dx * sby + pz * cby;
      const y2 = dy + (dy * cbp1 - z1 * sbp) * wb;
      const rx = bcx + x1 - bpx, ry = bcy + y2 - bpy;
      out[0] = bpx + rx * cbr - ry * sbr;
      out[1] = bpy + rx * sbr + ry * cbr;
    };
    const headWeight = (def, y) => {
      if (def.hw != null) return def.hw;
      if (def.part === 'head') return 1;
      if (def.part === 'neck') return clamp((neckBottom - y) / (neckBottom - neckTop || 1), 0, 1);
      return 0;
    };
    return { xform, out, headWeight, roll, broll };
  }

  // opt.morph = { dir: -1 | 1, k }：往另一個角度變形的程度（0~1）；opt.skip = 只算物理、不算頂點
  update(P, dt, opt = {}) {
    this.time += dt;
    const t = this.time;
    const R = this.model.rig;
    const { xform, out: TT, headWeight, roll, broll } = this.makeTransform(P, opt.morph ? 0 : P.angleX, opt.morph?.turn || 0);

    // ---- 嘴型：連續變形（見 mouth.js）；量不出輪廓的模型，選最接近的那張，再用縮放補足中間值 ----
    const mouths = this.layers.filter((L) => L.def.role === 'mouth' && !L.def.hidden);
    const lips = mouthPose(mouths, P.mouthOpen, P.mouthForm, opt.morph);
    const lipsBend = mouths.some((L) => L.def.state.form < 0); // 有專門的不開心嘴型圖，就不用再彎
    let mouthPick = null;
    if (mouths.length && !lips) {
      const dist = (L) => {
        const s = L.def.state;
        return (P.mouthOpen - s.open) ** 2 + 0.5 * (P.mouthForm - s.form) ** 2;
      };
      let best = mouths[0];
      for (const L of mouths) if (dist(L) < dist(best)) best = L;
      const cur = mouths.find((L) => L === this.mouthCurrent);
      mouthPick = cur && dist(cur) < dist(best) + 0.03 ? cur : best;
      this.mouthCurrent = mouthPick;
    }

    const eyes = R.eyes || {};
    const hasClosed = {
      L: this.layers.some((L) => L.def.role === 'eyeClosed' && L.def.side === 'L' && !L.def.hidden),
      R: this.layers.some((L) => L.def.role === 'eyeClosed' && L.def.side === 'R' && !L.def.hidden),
    };
    const physGain = R.physicsGain ?? 1;

    // 耳朵的根部要黏在頭髮上（跟前髮同樣的深度），耳尖才用耳朵自己的深度；不然抬頭、低頭時中間會裂開
    const hairF = this.layers.find((L) => L.def.role === 'hairFront')?.def;

    for (const L of this.layers) {
      const def = L.def;
      const local = L.mesh.local;
      const out = L.out;
      const n = L.mesh.vertexCount;
      const ox = def.x, oy = def.y;
      const z = def.z, curve = def.curve, inHair = HAIR_SHELL.has(def.role) || !!def.overlay;
      let alpha = def.opacity ?? 1;
      if (def.hidden) alpha = 0;
      // 臉紅、漫畫符號（見 expressions.js）
      if (def.fx) alpha *= def.fx === 'blush' ? P.blush : P.fx?.[def.fx] || 0;

      // ---- 眼睛、眉毛 ----
      const side = def.side;
      const E = side && eyes[side];
      let eye = null;
      if (E) {
        const [x0, y0, x1, y1] = E.box;
        const eh = y1 - y0, ew = x1 - x0;
        const o = clamp(side === 'L' ? P.eyeLOpen : P.eyeROpen, 0, 1);
        const cY = y0 + eh * (E.close ?? 0.62);
        const brow = side === 'L' ? P.browL : P.browR;
        // g = 眼睛張開的形狀（睜大時會超過 1）
        eye = { x0, y0, x1, y1, eh, ew, o, g: o * (1 + 0.2 * P.eyeWide), cY, brow, lid: this.lids[side] };
        const openA = hasClosed[side] ? smoothstep(0.02, 0.06, o) : smoothstep(0.03, 0.14, o);
        switch (def.role) {
          case 'eyeWhite':
          case 'iris':
          case 'highlight':
            alpha *= openA;
            break;
          case 'lashUpper':
          case 'lashLower':
          case 'eyeOpen':
            // 閉眼圖會疊在上面淡入，這裡保持不透明，等完全蓋住才消失（兩張都半透明的話睫毛會變淡）
            if (hasClosed[side]) alpha *= openA;
            break;
          case 'eyeClosed':
            alpha *= 1 - smoothstep(0.06, 0.2, o);
            break;
        }
      }

      // ---- 嘴巴 ----
      let mouthScale = null;
      if (def.role === 'mouth') {
        if (lips) alpha *= lips.alpha.get(L) || 0;
        else if (L !== mouthPick) alpha = 0;
        else {
          const s = def.state;
          const sx = 1 + (P.mouthForm - s.form) * 0.08;
          const syy = clamp(1 + (P.mouthOpen - s.open) * 0.9, 0.6, 1.45);
          mouthScale = { bend: s.form > 0 ? 0 : Math.max(0, -P.mouthForm), sx, sy: syy, cx: ox + L.w / 2, cy: oy + L.h * 0.4 };
        }
      }

      L.alpha = alpha;
      if (alpha <= 0.001) continue;

      // ---- 物理擺動 ----
      let ph = null;
      if (L.follow) {
        const { src, root, len } = L.follow;
        if (src.def.physics && src.phys) ph = { rx: root[0], ry: root[1], len, ds: src.def.physics.dir === 'up' ? -1 : 1, angle: src.phys.angle, tip: src.phys.tip };
      } else if (def.physics) {
        const pd = def.physics;
        const root = this.physRoot(L);
        const len = this.physLength(L, root);
        const ds = pd.dir === 'up' ? -1 : 1;
        const hwRoot = headWeight(def, root[1]);
        xform(root[0], root[1], z, curve, hwRoot, inHair);
        // 像 Live2D 一樣，頭和身體的角度也直接推動頭髮（只靠根部位移的話，轉頭時擺動太小）
        const push = ((P.angleX + P.angleZ * 0.6) * hwRoot * 0.009 + (P.bodyX + P.bodyZ) * 0.006) * len;
        const sx = TT[0] + push, sy2 = TT[1];
        const rollTotal = roll * hwRoot + broll;
        const wind = Math.sin(t * 1.3 + L.index * 1.7) * 0.012 + Math.sin(t * 0.37 + L.index) * 0.01;
        const restAngle = rollTotal * (1 - pd.gravity) + wind;
        const dirx = -ds * Math.sin(restAngle), diry = ds * Math.cos(restAngle);
        const restX = sx + dirx * len, restY = sy2 + diry * len;
        let st = L.phys;
        if (!st || st.len !== len) {
          st = L.phys = { tipX: restX, tipY: restY, vx: 0, vy: 0, len, angle: 0, t2: null, w2: 0, tip: 0 };
        }
        const k = pd.stiffness, c = pd.damping;
        const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
        const h = dt / steps;
        for (let i = 0; i < steps; i++) {
          const ax = k * (restX - st.tipX) - c * st.vx;
          const ay = k * (restY - st.tipY) - c * st.vy;
          st.vx += ax * h;
          st.vy += ay * h;
          st.tipX += st.vx * h;
          st.tipY += st.vy * h;
        }
        const vx = st.tipX - sx, vy = st.tipY - sy2;
        const screenAngle = Math.atan2(-vx * ds, vy * ds);
        let dyn = screenAngle - restAngle;
        dyn = Math.atan2(Math.sin(dyn), Math.cos(dyn));
        dyn = clamp(dyn * pd.gain * physGain, -pd.maxAngle, pd.maxAngle);
        st.angle = restAngle + dyn - rollTotal;
        // 下半段：一個追著上半段角度跑的彈簧，比較軟、比較晚停
        if (st.t2 === null) st.t2 = st.angle;
        const k2 = k * 0.8, c2 = Math.sqrt(k2) * 0.75;
        for (let i = 0; i < steps; i++) {
          st.w2 += (k2 * (st.angle - st.t2) - c2 * st.w2) * h;
          st.t2 += st.w2 * h;
        }
        // 用 tanh 慢慢碰到上限，不會突然卡住
        st.tip = TIP_MAX * Math.tanh(((st.t2 - st.angle) * pd.tip * (R.tipGain ?? 1) * 1.6) / TIP_MAX);
        ph = { rx: root[0], ry: root[1], len, ds, angle: st.angle, tip: st.tip };
      }

      const icx = ox + L.w / 2, icy = oy + L.h / 2; // 圖層中心
      const ear = L.ear && P.ears?.[def.side || (L.ear.out > 0 ? 'L' : 'R')]; // 獸耳，見 ears.js
      // ---- 每個頂點 ----
      if (opt.skip) continue;
      const mk = opt.morph && L.morph ? opt.morph.k : 0;
      const toFront = opt.morph?.side && L.morph ? L.morph[opt.morph.dir] : null; // 側臉圖 → 正面的位移
      const D = mk ? L.morph[opt.morph.dir] : null;
      const lip = lips && L.mouth ? mouthCorners(lips.contour) : null;
      if (lip) mouthWarp(L, lips.contour, L.mouthMove);
      for (let i = 0; i < n; i++) {
        let x = local[i * 2] + ox, y = local[i * 2 + 1] + oy;

        if (eye) {
          switch (def.role) {
            case 'eyeWhite':
              y = eye.cY + (y - eye.cY) * Math.max(eye.g, 0.001);
              break;
            case 'iris':
              x = icx + (x - icx) * P.irisScale;
              y = icy + (y - icy) * P.irisScale;
              x += P.eyeBallX * eye.ew * 0.16;
              y -= P.eyeBallY * eye.eh * 0.14;
              break;
            case 'highlight':
              x = icx + (x - icx) * P.irisScale;
              y = icy + (y - icy) * P.irisScale;
              x += P.eyeBallX * eye.ew * 0.13;
              y -= P.eyeBallY * eye.eh * 0.11;
              break;
            case 'lashUpper':
              if (eye.lid) y = lidWarp(eye.lid, x, y, eye.g, eye.cY);
              else y += (eye.cY - eye.y0) * (1 - eye.o) * 0.92;
              break;
            case 'lashLower':
              if (eye.lid) y = lidWarp(eye.lid, x, y, eye.g, eye.cY);
              else y -= (eye.y1 - eye.cY) * (1 - eye.o) * 0.4;
              break;
            case 'brow': {
              // 眉毛角度：正 = 眉頭往下（生氣）、負 = 眉頭往上（難過）
              const u = ((x - icx) / (L.w / 2)) * (side === 'L' ? -1 : 1);
              y += -eye.brow * eye.eh * 0.22 + (1 - eye.o) * eye.eh * 0.06 + P.browAngle * u * eye.eh * 0.25;
              break;
            }
            case 'eyeClosed':
              // 笑眼：閉眼的線原本往下彎，中間往上推、兩端往下壓，變成往上彎
              if (P.eyeSmile > 0) {
                const u = (x - (eye.x0 + eye.x1) / 2) / (eye.ew / 2);
                const wgt = (1 - smoothstep(0.25, 0.75, Math.abs(y - eye.cY) / eye.eh)) * (1 - smoothstep(1, 1.6, Math.abs(u)));
                y -= P.eyeSmile * eye.eh * 0.3 * (1 - 1.4 * Math.min(u * u, 1.6)) * wgt;
              }
              break;
          }
        }
        if (lip) {
          x += L.mouthMove[i * 2];
          y += L.mouthMove[i * 2 + 1];
          if (P.mouthForm < 0 || P.mouthSkew) {
            // 嘴角往下（不開心）、單邊嘴角往上（壞笑）
            const W = lip.xr - lip.xl, du = x - (lip.xl + lip.xr) / 2, u = du / (W * 0.8);
            const bend = lipsBend ? 0 : Math.max(0, -P.mouthForm);
            const wgt = W * 0.13 * (1 - smoothstep(1, 1.35, Math.abs(du) / W)) * (1 - smoothstep(0.25, 0.75, Math.abs(y - lip.y) / W));
            y += (bend * (Math.min(u * u, 1.5) - 0.35) - 1.5 * Math.max(0, u * Math.sign(P.mouthSkew)) ** 1.6 * Math.abs(P.mouthSkew)) * wgt;
          }
        }
        if (mouthScale) {
          x = mouthScale.cx + (x - mouthScale.cx) * mouthScale.sx;
          y = mouthScale.cy + (y - mouthScale.cy) * mouthScale.sy;
          if (mouthScale.bend || P.mouthSkew) {
            // 嘴角往下（不開心）、單邊嘴角往上（壞笑）
            const u = (x - icx) / (L.w * 0.31);
            const wgt = L.w * 0.05 * (1 - smoothstep(0.75, 1, (Math.abs(x - icx) / L.w) * 2)) * (1 - smoothstep(0.2, 0.55, (Math.abs(y - icy) / L.h) * 2));
            y += (mouthScale.bend * (Math.min(u * u, 1.5) - 0.35) - 1.5 * Math.max(0, u * Math.sign(P.mouthSkew)) ** 1.6 * Math.abs(P.mouthSkew)) * wgt;
          }
        }
        if (def.fx && def.overlay) {
          // 漫畫符號：彈出來、輕輕晃
          const k = 0.5 + 0.5 * alpha + 0.06 * Math.sin(t * 7);
          x = icx + (x - icx) * k;
          y = icy + (y - icy) * k;
        }
        if (ear) {
          const [ex, ey] = bendEar(L.ear, x - ox, y - oy, ear);
          x = ex + ox;
          y = ey + oy;
        }
        if (ph) {
          const rx = x - ph.rx, ry = y - ph.ry;
          const d = ry * ph.ds;
          if (d > 0) {
            const nn = Math.min(d / ph.len, 1.5);
            let lx = rx, ly = ry;
            if (ph.tip && nn > JOINT) {
              // 先彎下半段（繞交界），再彎整束（繞髮根）
              const u = Math.min((nn - JOINT) / (1 - JOINT), 1.3);
              const b = ph.tip * Math.pow(u, 1.3), jy = JOINT * ph.len * ph.ds;
              const cb = Math.cos(b), sb = Math.sin(b);
              lx = rx * cb - (ry - jy) * sb;
              ly = jy + rx * sb + (ry - jy) * cb;
            }
            const a = ph.angle * Math.pow(nn, 1.3);
            const ca = Math.cos(a), sa = Math.sin(a);
            x = ph.rx + lx * ca - ly * sa;
            y = ph.ry + lx * sa + ly * ca;
          }
        }
        const hw = headWeight(def, y);
        let bx = x, by = y;
        if (lip) {
          // 嘴唇已經移動了，位移要看移動後的位置
          const gx = L.mesh.mirror ? L.w - (x - ox) : x - ox, gy = y - oy;
          if (toFront) {
            const [dx, dy] = sampleGrid(L.mesh, toFront, gx, gy);
            bx += dx;
            by += dy;
          }
          if (D) {
            const [dx, dy] = sampleGrid(L.mesh, D, gx, gy);
            x += dx * mk;
            y += dy * mk;
          }
        } else if (toFront) {
          bx += toFront[i * 2];
          by += toFront[i * 2 + 1];
        }
        if (D && !lip) {
          x += D[i * 2] * mk;
          y += D[i * 2 + 1] * mk;
        }
        let zv = z, cv = curve;
        if (hairF && def.role === 'ear') {
          const b = smoothstep(0.15, 0.55, local[i * 2 + 1] / L.h);
          zv += (hairF.z - z) * b;
          cv += (hairF.curve - curve) * b;
        }
        xform(x, y, zv, cv, hw, inHair, bx, by);
        out[i * 2] = TT[0];
        out[i * 2 + 1] = TT[1];
      }
    }
  }

  // 模型座標的一個點，在目前姿勢下的位置（畫輔助線用）
  project(P, x, y, z = 0, curve = 0, hw = 1) {
    const { xform, out } = this.makeTransform(P);
    xform(x, y, z, curve, hw);
    return [out[0], out[1]];
  }
}
