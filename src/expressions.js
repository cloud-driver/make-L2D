// 表情：一組參數的變化，疊在鏡頭追蹤／滑鼠的結果上面，所以做表情時還是能轉頭、說話。
//
// params：參數: [方式, 值]
//   set = 直接改成這個值    add = 加上去    max = 至少這麼大    mul = 乘上去
// fx：要顯示的漫畫符號；hold：幾秒後自動結束（沒寫 = 再按一次才結束）；speed：切換要幾秒
export const EXPRESSIONS = [
  {
    id: 'winkL', key: '1', name: 'Wink ▶', title: '眨畫面右邊的眼睛', hold: 1.6, speed: 0.1, fx: 'starL',
    params: { earL: ['set', 0.35], eyeLOpen: ['set', 0], eyeROpen: ['max', 0.95], eyeSmile: ['set', 0.75], mouthForm: ['max', 1], browL: ['add', -0.15], browR: ['add', 0.4], angleZ: ['add', 6] },
  },
  {
    id: 'winkR', key: '2', name: '◀ Wink', title: '眨畫面左邊的眼睛', hold: 1.6, speed: 0.1, fx: 'starR',
    params: { earR: ['set', 0.35], eyeROpen: ['set', 0], eyeLOpen: ['max', 0.95], eyeSmile: ['set', 0.75], mouthForm: ['max', 1], browR: ['add', -0.15], browL: ['add', 0.4], angleZ: ['add', -6] },
  },
  {
    id: 'happy', key: '3', name: '開心', speed: 0.18,
    params: { earL: ['set', -0.5], earR: ['set', -0.5], eyeLOpen: ['set', 0], eyeROpen: ['set', 0], eyeSmile: ['set', 1], mouthOpen: ['max', 0.9], mouthForm: ['set', 1], browL: ['add', 0.35], browR: ['add', 0.35], blush: ['max', 0.45], angleY: ['add', 3] },
  },
  {
    id: 'smirk', key: '4', name: '壞笑', speed: 0.22,
    params: { earL: ['set', -0.6], earR: ['set', 0.3], eyeLOpen: ['mul', 0.72], eyeROpen: ['mul', 0.72], mouthForm: ['set', 0], mouthSkew: ['set', 1], browL: ['add', 0.55], browR: ['add', -0.35], browAngle: ['add', 0.4], angleZ: ['add', -4] },
  },
  {
    id: 'shy', key: '5', name: '害羞', speed: 0.3,
    params: { earL: ['set', 0.7], earR: ['set', 0.7], eyeLOpen: ['mul', 0.78], eyeROpen: ['mul', 0.78], blush: ['set', 1], browAngle: ['add', -0.65], browL: ['add', 0.15], browR: ['add', 0.15], mouthForm: ['set', -0.35], eyeBallX: ['add', 0.55], eyeBallY: ['add', -0.35], angleY: ['add', -6], angleZ: ['add', 4] },
  },
  {
    id: 'surprise', key: '6', name: '驚訝', speed: 0.1,
    params: { earL: ['set', -1], earR: ['set', -1], eyeLOpen: ['set', 1], eyeROpen: ['set', 1], eyeWide: ['set', 1], irisScale: ['set', 0.78], browL: ['set', 1], browR: ['set', 1], browAngle: ['set', -0.3], mouthOpen: ['max', 0.5], mouthForm: ['set', 0], angleY: ['add', 3] },
  },
  {
    id: 'angry', key: '7', name: '生氣', speed: 0.18, fx: 'anger',
    params: { earL: ['set', 0.75], earR: ['set', 0.75], eyeLOpen: ['mul', 0.85], eyeROpen: ['mul', 0.85], browAngle: ['set', 1], browL: ['set', -0.65], browR: ['set', -0.65], mouthForm: ['set', -0.8], irisScale: ['set', 0.93], angleY: ['add', -5] },
  },
  {
    id: 'sad', key: '8', name: '難過', speed: 0.3,
    params: { earL: ['set', 1], earR: ['set', 1], eyeLOpen: ['mul', 0.7], eyeROpen: ['mul', 0.7], browAngle: ['set', -1], browL: ['set', 0.2], browR: ['set', 0.2], mouthForm: ['set', -1], eyeBallY: ['add', -0.4], angleY: ['add', -8], angleZ: ['add', 3] },
  },
  {
    id: 'deadpan', key: '9', name: '無言', speed: 0.22, fx: 'sweat',
    params: { earL: ['set', 0.1], earR: ['set', 0.6], eyeLOpen: ['mul', 0.5], eyeROpen: ['mul', 0.5], browL: ['set', -0.35], browR: ['set', -0.35], mouthForm: ['set', -0.4], eyeBallX: ['add', 0.45], angleZ: ['add', 3] },
  },
];

export class Expressions {
  constructor() {
    this.active = null;
    this.left = Infinity; // 還剩幾秒自動結束
    this.weight = {};
    this.fx = {};
    this.onchange = null;
  }

  // 同一個再按一次 = 取消。keep = 不要自動結束
  set(id, keep = false) {
    const e = EXPRESSIONS.find((x) => x.id === id) || null;
    this.active = e ? e.id : null;
    this.left = e?.hold && !keep ? e.hold : Infinity;
    this.onchange?.();
  }
  toggle(id) {
    this.set(this.active === id ? null : id);
  }

  apply(p, dt) {
    this.left -= dt;
    if (this.active && this.left <= 0) this.set(null);
    this.fx = {};
    for (const e of EXPRESSIONS) {
      const goal = this.active === e.id ? 1 : 0;
      let w = this.weight[e.id] || 0;
      if (!w && !goal) continue;
      const step = dt / e.speed;
      w = goal ? Math.min(1, w + step) : Math.max(0, w - step);
      this.weight[e.id] = w;
      const k = w * w * (3 - 2 * w);
      for (const [key, [mode, v]] of Object.entries(e.params)) {
        const cur = p[key];
        const to = mode === 'add' ? cur + v : mode === 'max' ? Math.max(cur, v) : mode === 'mul' ? cur * v : v;
        p[key] = cur + (to - cur) * k;
      }
      if (e.fx && k) this.fx[e.fx] = Math.max(this.fx[e.fx] || 0, k);
    }
  }
}

// ---------- 用程式畫的圖：臉紅、漫畫符號 ----------
function canvas(w, h, draw) {
  const c = document.createElement('canvas');
  const s = 2; // 畫大一點再縮，邊緣才細緻
  c.width = Math.ceil(w * s);
  c.height = Math.ceil(h * s);
  const g = c.getContext('2d');
  g.scale(s, s);
  g.lineJoin = g.lineCap = 'round';
  draw(g, w, h);
  const out = document.createElement('canvas');
  out.width = Math.ceil(w);
  out.height = Math.ceil(h);
  const o = out.getContext('2d');
  o.imageSmoothingQuality = 'high';
  o.drawImage(c, 0, 0, out.width, out.height);
  return out;
}
function drawBlush(g, w, h) {
  g.save();
  g.translate(w / 2, h / 2);
  g.scale(1, h / w);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, w / 2);
  gr.addColorStop(0, 'rgba(236,92,96,0.38)');
  gr.addColorStop(0.45, 'rgba(236,92,96,0.23)');
  gr.addColorStop(1, 'rgba(236,92,96,0)');
  g.fillStyle = gr;
  g.fillRect(-w / 2, -w / 2, w, w);
  g.restore();
  g.strokeStyle = 'rgba(196,62,72,0.42)';
  g.lineWidth = w * 0.022;
  for (let i = -1; i <= 1; i++) {
    const x = w / 2 + i * w * 0.14;
    g.beginPath();
    g.moveTo(x + w * 0.04, h * 0.38);
    g.lineTo(x - w * 0.04, h * 0.62);
    g.stroke();
  }
}
function drawStar(g, w, h) {
  const R = w * 0.4, r = R * 0.5;
  g.translate(w / 2, h / 2);
  g.rotate(0.2);
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2, d = i % 2 ? r : R;
    g.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  g.closePath();
  g.lineWidth = w * 0.12;
  g.strokeStyle = '#3a2d33';
  g.stroke();
  g.lineWidth = w * 0.04;
  g.strokeStyle = g.fillStyle = '#ffd95e';
  g.fill();
  g.stroke();
}
function drawAnger(g, w, h) {
  g.translate(w / 2, h / 2);
  g.rotate(0.15);
  for (const [color, lw] of [['#3a2028', 0.2], ['#d8344c', 0.11]]) {
    g.strokeStyle = color;
    g.lineWidth = w * lw;
    for (let i = 0; i < 4; i++) {
      g.save();
      g.rotate((i * Math.PI) / 2);
      g.beginPath();
      g.moveTo(w * 0.1, -w * 0.36);
      g.quadraticCurveTo(w * 0.12, -w * 0.12, w * 0.36, -w * 0.1);
      g.stroke();
      g.restore();
    }
  }
}
function drawSweat(g, w, h) {
  g.beginPath();
  g.moveTo(w * 0.5, h * 0.07);
  g.bezierCurveTo(w * 0.62, h * 0.35, w * 0.9, h * 0.5, w * 0.9, h * 0.68);
  g.bezierCurveTo(w * 0.9, h * 0.85, w * 0.72, h * 0.94, w * 0.5, h * 0.94);
  g.bezierCurveTo(w * 0.28, h * 0.94, w * 0.1, h * 0.85, w * 0.1, h * 0.68);
  g.bezierCurveTo(w * 0.1, h * 0.5, w * 0.38, h * 0.35, w * 0.5, h * 0.07);
  g.fillStyle = '#bfe4f7';
  g.fill();
  g.lineWidth = w * 0.09;
  g.strokeStyle = '#3d5568';
  g.stroke();
  g.beginPath();
  g.ellipse(w * 0.34, h * 0.68, w * 0.07, h * 0.1, 0.3, 0, Math.PI * 2);
  g.fillStyle = '#fff';
  g.fill();
}

// 把這些圖加進模型（只在執行時，不會存進 model.json）。model 要先跑過 prepareModel。
// overlay = 也加漫畫符號（側臉那組不用，符號固定跟著正面那組走）
export function addExpressionLayers(model, images, overlay) {
  const { eyes = {}, head } = model.rig;
  const put = (index, def, img) => {
    model.layers.splice(index, 0, { part: 'head', runtime: true, ...def });
    images.splice(index, 0, img);
  };
  const add = (id, fx, cx, cy, w, h, draw, extra, index = model.layers.length) =>
    put(index, { id, fx, x: cx - w / 2, y: cy - h / 2, ...extra }, canvas(w, h, draw));

  const face = model.layers.find((l) => l.role === 'face');
  const FACE = new Set(['face', 'mouth', 'nose', 'eyeWhite', 'iris', 'highlight', 'lashUpper', 'lashLower', 'eyeClosed', 'eyeOpen', 'brow']);
  let at = -1;
  model.layers.forEach((l, i) => FACE.has(l.role) && (at = i));
  if (face && !model.layers.some((l) => l.role === 'blush')) {
    for (const s of ['R', 'L']) {
      if (!eyes[s]) continue;
      const [x0, y0, x1, y1] = eyes[s].box, w = x1 - x0, h = y1 - y0;
      const out = s === 'L' ? 1 : -1;
      add(`blush_${s}`, 'blush', (x0 + x1) / 2 + out * w * 0.04, y1 + h * 0.42, w * 1.15, h * 0.95, drawBlush,
        { role: 'blush', z: 0.03, curve: 1, clip: face.id }, at + 1);
    }
  }
  if (!overlay || !eyes.L || !eyes.R) return;
  const ew = eyes.L.box[2] - eyes.L.box[0];
  const ov = { role: 'other', z: 0.1, curve: 0.9, overlay: true, group: 'hairFront' };
  const [cx, cy] = head.center, [rx, ry] = head.radius;
  for (const s of ['L', 'R']) {
    const b = eyes[s].box;
    add(`fx_star_${s}`, 'star' + s, s === 'L' ? b[2] + ew * 0.22 : b[0] - ew * 0.22, b[1] - ew * 0.28, ew * 0.62, ew * 0.62, drawStar, ov);
  }
  add('fx_anger', 'anger', cx + rx * 0.62, cy - ry * 0.62, ew * 0.85, ew * 0.85, drawAnger, ov);
  add('fx_sweat', 'sweat', cx - rx * 0.78, cy - ry * 0.42, ew * 0.4, ew * 0.58, drawSweat, ov);
}
