import { Renderer } from './renderer.js';
import { Rig } from './rig.js';
import { measureLids } from './lids.js';
import { PARAM_DEFS, defaultParams, prepareModel, ROLE_DEFAULTS, PHYSICS_DEFAULTS } from './modelPrep.js';
import { buildDemoModel } from './demoModel.js';
import { FaceTracker, FaceMapper, MAPPER_DEFAULTS } from './tracker.js';
import { buildMorph, mirrorModel, mirrorLids } from './morph.js';
import { EXPRESSIONS, Expressions, addExpressionLayers } from './expressions.js';
import { Ears, measureEars, mirrorEars } from './ears.js';
import { MouseLook } from './mouseLook.js';
import { clamp, smoothstep } from './math.js';

const $ = (s) => document.querySelector(s);
const glCanvas = $('#gl'), overlay = $('#overlay'), video = $('#cam'), hud = $('#hud'), panel = $('#panel');
const octx = overlay.getContext('2d');
const query = new URLSearchParams(location.search);
const OBS = query.has('obs');
if (OBS) document.body.classList.add('obs');

// ---------- 設定（存在瀏覽器裡） ----------
const BGS = {
  dark: ['深灰', [0.086, 0.086, 0.11, 1]],
  green: ['綠幕', [0, 1, 0, 1]],
  blue: ['藍幕', [0, 0, 1, 1]],
  white: ['白色', [1, 1, 1, 1]],
  clear: ['透明（OBS 用）', [0, 0, 0, 0]],
};
const saved = JSON.parse(localStorage.getItem('l2d-settings') || '{}');
const settings = {
  bg: OBS ? 'clear' : 'dark',
  idle: true,
  fx: true, // 表情的漫畫符號
  ears: true, // 獸耳自己動
  earGain: 1, // 耳朵動的幅度
  side: true, // 有側臉圖時，轉頭換成側臉
  look: 'head', // 看向滑鼠：off / eyes / head
  showCam: true,
  showMesh: false,
  showGuides: false,
  cameraId: '',
  model: 'demo',
  ...saved,
  mapper: { ...MAPPER_DEFAULTS, ...(saved.mapper || {}) },
};
if (OBS) settings.bg = 'clear';
if (query.get('bg') && BGS[query.get('bg')]) settings.bg = query.get('bg');
if (query.get('model')) settings.model = query.get('model');
const saveSettings = () => localStorage.setItem('l2d-settings', JSON.stringify(settings));

// ---------- 核心物件 ----------
const renderer = new Renderer(glCanvas);
const tracker = new FaceTracker(video);
const mapper = new FaceMapper(settings.mapper);
const mouseLook = new MouseLook();
const expr = new Expressions();
const ears = new Ears();
const LOOKS = {
  off: '關閉',
  head: '頭和眼睛（開鏡頭時暫停）',
  eyes: '只有眼睛（開鏡頭也能用）',
};
if (!LOOKS[settings.look]) settings.look = 'head';
let rig = null, handles = [], current = null;
let side = null; // 四分之三側臉：{ rigs: { '-1', '1' }, handles, dir, on, mix }
let selectedLayer = -1;
const manual = defaultParams(); // 手動滑桿的值
let params = defaultParams(); // 這一幀實際用的值
let lastRaw = null, lastFaceAt = 0, lastDetectAt = 0;
let view = { scale: 1, x: 0, y: 0 }, viewFitted = true;

// ---------- 模型載入 ----------
async function loadServerModel(name) {
  const base = `/models/${encodeURIComponent(name)}/`;
  const res = await fetch(base + 'model.json', { cache: 'no-store' });
  if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) {
    throw new Error(`找不到模型 ${name}（public/models/${name}/model.json）`);
  }
  const model = await res.json();
  const images = await Promise.all(
    model.layers.map(
      (l) =>
        new Promise((ok, fail) => {
          const im = new Image();
          im.onload = () => ok(im);
          im.onerror = () => fail(new Error('讀不到圖片 ' + l.src));
          im.src = base + l.src;
        }),
    ),
  );
  return { model, images };
}

// 有 <模型名稱>_side 這個模型，就當作它的四分之三側臉（面向畫面左；向右轉時程式自動左右翻轉）
async function loadSide(name) {
  const data = await loadServerModel(name + '_side').catch(() => null);
  if (!data) return null;
  const res = await fetch(`/models/${encodeURIComponent(name)}_side/morph.json`, { cache: 'no-store' }).catch(() => null);
  if (res?.ok && (res.headers.get('content-type') || '').includes('json')) data.pairs = await res.json();
  return data;
}
const sizesOf = (images) => images.map((im) => ({ w: im.naturalWidth || im.width, h: im.naturalHeight || im.height }));
function setupSide(data) {
  const m = data.model;
  prepareModel(m, sizesOf(data.images));
  addExpressionLayers(m, data.images, false);
  const sizes = sizesOf(data.images);
  const lids = measureLids(m, data.images);
  // 頭、身體的設定跟正面共用（滑桿一起生效），只有眼睛的位置用側臉自己的
  const front = rig.model.rig;
  const eyes = Object.values(front.eyes || {}).map((e) => (e.box[0] + e.box[2]) / 2);
  const mx = eyes.length === 2 ? (eyes[0] + eyes[1]) / 2 : front.head.center[0]; // 左右翻轉的中心線
  const left = { ...m, rig: { ...front, eyes: m.rig.eyes } };
  const rigs = {
    '-1': new Rig(left, sizes, lids),
    1: new Rig(mirrorModel(left, sizes, mx), sizes, mirrorLids(lids, mx), true),
  };
  const E = measureEars(left, data.images);
  E.forEach((e, i) => (rigs[-1].layers[i].ear = e));
  mirrorEars(E, sizes).forEach((e, i) => (rigs[1].layers[i].ear = e));
  for (const r of Object.values(rigs)) r.hairShell = rig.hairShell; // 兩組用同樣的殼，抬低頭時才會完全重疊
  buildMorph(rig, rigs, data.pairs, mx);
  return { rigs, handles: rigs[-1].layers.map((L, i) => renderer.createLayer(data.images[i], L.mesh)), dir: -1, turn: 0, on: false, mix: 0, hair: 0, behind: !!data.pairs?.hairSideBehind };
}

async function openModel(name) {
  setStatus('modelStatus', '載入中…');
  try {
    const data = name === 'demo' ? buildDemoModel() : await loadServerModel(name);
    const sideData = name === 'demo' ? null : await loadSide(name);
    renderer.destroyAll();
    side = null;
    prepareModel(data.model, sizesOf(data.images));
    const count = data.model.layers.length;
    addExpressionLayers(data.model, data.images, true);
    const sizes = sizesOf(data.images);
    rig = new Rig(data.model, sizes, measureLids(data.model, data.images));
    measureEars(data.model, data.images).forEach((e, i) => (rig.layers[i].ear = e));
    handles = rig.layers.map((L, i) => renderer.createLayer(data.images[i], L.mesh));
    current = { name, model: data.model };
    if (sideData) {
      try {
        side = setupSide(sideData);
      } catch (e) {
        console.error('側臉載入失敗，只用正面', e);
      }
    }
    selectedLayer = -1;
    settings.model = name;
    saveSettings();
    viewFitted = true;
    buildRigUI();
    setStatus('modelStatus', `${data.model.name || name}：${count} 個圖層${side ? '＋四分之三側臉' : ''}`);
  } catch (e) {
    console.error(e);
    setStatus('modelStatus', '載入失敗：' + e.message, true);
    if (name !== 'demo' && !rig) openModel('demo');
  }
}

// ---------- 畫面縮放、平移 ----------
function fitView() {
  if (!current) return;
  const [W, H] = current.model.canvas;
  const w = glCanvas.width, h = glCanvas.height;
  const s = Math.min(w / W, h / H) * 0.94;
  view = { scale: s, x: (w - W * s) / 2, y: (h - H * s) / 2 };
}
glCanvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const dpr = glCanvas.width / glCanvas.clientWidth;
  const mx = e.offsetX * dpr, my = e.offsetY * dpr;
  const k = Math.exp(-e.deltaY * 0.0015);
  view.x = mx - (mx - view.x) * k;
  view.y = my - (my - view.y) * k;
  view.scale *= k;
  viewFitted = false;
}, { passive: false });
let drag = null;
glCanvas.addEventListener('pointerdown', (e) => {
  drag = { x: e.clientX, y: e.clientY };
  glCanvas.setPointerCapture(e.pointerId);
});
glCanvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dpr = glCanvas.width / glCanvas.clientWidth;
  view.x += (e.clientX - drag.x) * dpr;
  view.y += (e.clientY - drag.y) * dpr;
  drag = { x: e.clientX, y: e.clientY };
  viewFitted = false;
});
glCanvas.addEventListener('pointerup', () => (drag = null));
glCanvas.addEventListener('dblclick', () => {
  viewFitted = true;
});

// ---------- 待機動作（沒開鏡頭時讓角色有生命感） ----------
const idle = { nextBlink: 1.5, blinkStart: -1 };
function applyIdle(p, t, sway = 1) {
  p.angleX += (Math.sin(t * 0.45) * 6 + Math.sin(t * 1.13) * 1.5) * sway;
  p.angleY += Math.sin(t * 0.61 + 1) * 3.5 * sway;
  p.angleZ += Math.sin(t * 0.37 + 2) * 4 * sway;
  p.bodyX += Math.sin(t * 0.45 - 0.6) * 2.5 * sway;
  p.bodyZ += Math.sin(t * 0.37 + 1.4) * 1.5 * sway;
  p.eyeBallX += Math.sin(t * 0.3) * 0.25 * sway;
  if (t > idle.nextBlink) {
    idle.blinkStart = t;
    idle.nextBlink = t + 2 + Math.random() * 3.5;
  }
  const bt = t - idle.blinkStart;
  if (bt >= 0 && bt < 0.22) {
    const o = bt < 0.08 ? 1 - bt / 0.08 : (bt - 0.08) / 0.14;
    p.eyeLOpen = Math.min(p.eyeLOpen, o);
    p.eyeROpen = Math.min(p.eyeROpen, o);
  }
}

// 角色雙眼中間（沒轉動時）在視窗裡的位置
function lookOrigin() {
  const R = current.model.rig, r = glCanvas.getBoundingClientRect();
  const s = (r.width / glCanvas.width) || 1;
  const E = Object.values(R.eyes || {});
  const ey = E.length ? E.reduce((a, e) => a + (e.box[1] + e.box[3]) / 2, 0) / E.length : R.head.center[1];
  return {
    x: r.left + (view.x + R.head.center[0] * view.scale) * s,
    y: r.top + (view.y + ey * view.scale) * s,
    reach: Math.max(60, R.head.radius[1] * 2 * view.scale * s),
  };
}

// ---------- 主迴圈 ----------
let lastT = performance.now(), fpsAcc = 0, fpsN = 0, fps = 0, uiTick = 0;
function frame(now) {
  const dt = clamp((now - lastT) / 1000, 0.001, 0.05);
  lastT = now;
  const t = now / 1000;
  fpsAcc += dt;
  fpsN++;
  if (fpsAcc > 0.5) {
    fps = fpsN / fpsAcc;
    fpsAcc = fpsN = 0;
  }

  // 追蹤
  let tracked = null;
  if (tracker.running) {
    const raw = tracker.poll(now);
    if (raw) {
      const ddt = lastDetectAt ? (now - lastDetectAt) / 1000 : 1 / 30;
      lastDetectAt = now;
      if (raw.face) {
        lastRaw = raw;
        lastFaceAt = now;
        mapper.map(raw, clamp(ddt, 0.001, 0.2));
      }
    }
    if (mapper.out && now - lastFaceAt < 600) tracked = mapper.out;
  }

  // 組合參數
  const target = tracked ? { ...manual, ...tracked } : { ...manual };
  const lookHead = settings.look === 'head' && !tracker.running;
  const lookEyes = lookHead || settings.look === 'eyes';
  // 看向滑鼠時，待機晃動縮小，才不會蓋過「正在看」的感覺
  if (!tracked && settings.idle && !tracker.running) applyIdle(target, t, lookHead && mouseLook.pos ? 0.3 : 1);
  if (rig) {
    const o = lookOrigin();
    mouseLook.update(dt, o, o.reach, lookHead, lookEyes);
    mouseLook.apply(target);
  }
  // 鏡頭：挑眉時耳朵豎起來、皺眉時往下垂
  if (tracked && settings.ears) for (const s of ['L', 'R']) target['ear' + s] -= target['brow' + s] * 0.6;
  expr.apply(target, dt);
  for (const [id, , min, max] of PARAM_DEFS) if (id in target) target[id] = clamp(target[id], min, max);
  target.breath = (Math.sin((t * Math.PI * 2) / 3.6) + 1) / 2;
  const lost = tracker.running && !tracked;
  const k = lost ? 1 - Math.exp(-dt * 3) : 1; // 臉不見時慢慢回到正面
  for (const key in target) params[key] += (target[key] - params[key]) * k;
  params.ears = ears.update(dt, params, { auto: settings.ears, gain: settings.earGain, expression: expr.active });
  params.fx = settings.fx ? expr.fx : null;

  if (rig) {
    updateRigs(dt);
    checkEarHover();
    if (viewFitted) {
      renderer.resize();
      fitView();
    }
    const bg = BGS[settings.bg]?.[1] || BGS.dark[1];
    renderer.begin(bg, view);
    drawRigs();
    if (settings.showMesh) {
      rig.layers.forEach((L, i) => {
        if (L.alpha <= 0.001) return;
        const sel = i === selectedLayer;
        if (selectedLayer >= 0 && !sel) return;
        renderer.drawWire(handles[i], sel ? [0.9, 0.7, 0.15, 0.9] : [0.15, 0.32, 0.4, 0.4]);
      });
    }
    drawOverlay();
  }

  // 介面更新（每秒約 12 次）
  if ((uiTick += dt) > 0.08) {
    uiTick = 0;
    updateHud(tracked, lost);
    if (tracked || settings.idle || lookEyes) syncParamSliders();
  }
  requestAnimationFrame(frame);
}

// 滑鼠碰到耳朵 → 抖一下（碰一次抖一次，要移開再碰才會再抖）
const earHover = {};
function checkEarHover() {
  const pos = settings.ears && mouseLook.pos;
  const r = glCanvas.getBoundingClientRect(), dpr = glCanvas.width / r.width;
  const R = side && settings.side && side.hair > 0.5 ? side.rigs[side.dir] : rig;
  for (const L of R.layers) {
    if (!L.ear) continue;
    const k = L.ear.out > 0 ? 'L' : 'R';
    let hit = false;
    if (pos && pos.x < r.right) {
      const px = ((pos.x - r.left) * dpr - view.x) / view.scale, py = ((pos.y - r.top) * dpr - view.y) / view.scale;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < L.out.length; i += 2) {
        x0 = Math.min(x0, L.out[i]); x1 = Math.max(x1, L.out[i]);
        y0 = Math.min(y0, L.out[i + 1]); y1 = Math.max(y1, L.out[i + 1]);
      }
      const mx = (x1 - x0) * 0.12, my = (y1 - y0) * 0.1;
      hit = px > x0 + mx && px < x1 - mx && py > y0 + my && py < y1 - my;
    }
    if (hit && !earHover[k]) ears.twitch(k);
    earHover[k] = hit;
  }
}

// 這一幀的變形和側臉切換
function updateRigs(dt) {
  if (!side || !settings.side) {
    rig.update(params, dt);
    return;
  }
  // 轉頭程度：0 = 正面、1 = 四分之三側臉（轉頭幅度滑桿 0.7 = 標準）
  const want = clamp((params.angleX / 30) * (rig.model.rig.turn.yaw / 0.7), -1, 1);
  // 換圖的那一瞬間轉慢一點，兩張圖才會重疊得準（平常不會感覺到）
  const max = dt * (side.mix > 0 && side.mix < 1 ? 2.2 : 9);
  side.turn += clamp(want - side.turn, -max, max);
  const turn = side.turn;
  const dir = turn < 0 ? -1 : 1;
  if (dir !== side.dir && side.mix === 0 && side.hair === 0) side.dir = dir;
  // 換邊時，等原本那側淡出完才換
  const k = dir === side.dir ? Math.min(1, Math.abs(turn)) : 0;
  side.on = side.on ? k > 0.22 : k > 0.32; // 有一段緩衝，停在中間也不會來回閃
  side.mix = clamp(side.mix + (side.on ? dt : -dt) / 0.2, 0, 1);
  // 頭髮跟著角度慢慢混過去（不是一瞬間換掉），看不出在哪裡換的
  side.hair = smoothstep(0.1, 0.75, k);
  rig.update(params, dt, { morph: { dir: side.dir, k, turn: side.dir * k } });
  side.rigs[side.dir].update(params, dt, { morph: { dir: side.dir, k: 1 - k, turn: side.dir * k, side: true }, skip: side.mix === 0 && side.hair === 0 });
}

function drawLayers(R, hs, pick) {
  R.layers.forEach((L, i) => {
    if (L.alpha <= 0.001 || !pick(L.def, i)) return;
    if (L.clipIndex >= 0) renderer.setMask(hs[L.clipIndex], hs[L.clipIndex]);
    else renderer.clearMask();
    renderer.draw(hs[i], L.alpha);
  });
  renderer.clearMask();
}
const HAIR_TOP = new Set(['hairSide', 'hairFront', 'hairFrontBase', 'ahoge', 'ear']);
function drawRigs() {
  const upload = (R, hs) => R.layers.forEach((L, i) => L.alpha > 0.001 && renderer.updatePositions(hs[i], L.out));
  upload(rig, handles);
  const on = side && settings.side;
  // 鬢髮畫在臉後面的話，畫的順序不一樣，正面也要走同一條路，不然切換時會跳
  if (!on || (side.mix === 0 && side.hair === 0 && !side.behind)) return drawLayers(rig, handles, () => true);
  const S = side.rigs[side.dir];
  upload(S, side.handles);
  const isHead = (d) => d.part === 'head';
  const isHair = (d) => HAIR_TOP.has(d.role);
  const isBehind = (d) => side.behind && d.role === 'hairSide'; // 鬢髮
  const firstBody = rig.layers.findIndex((L) => L.def.part !== 'head');
  // 這一組圖層在正面和側臉之間混合，k = 側臉的比例
  const both = (k, pickA, pickB) => {
    const a = () => drawLayers(rig, handles, pickA), b = () => drawLayers(S, side.handles, pickB);
    if (k <= 0) a();
    else if (k >= 1) b();
    else renderer.blend(a, b, k);
  };
  // 由後到前：後髮（一直用正面那張，只變形不換圖）→ 身體、脖子 →（鬢髮）→ 臉 → 前髮、側髮、耳朵
  drawLayers(rig, handles, (d, i) => isHead(d) && i < firstBody);
  drawLayers(rig, handles, (d) => !isHead(d));
  if (side.behind) {
    // 遠側那束一直用正面的：側臉圖上它被下巴切掉一塊，抬頭時會看到切口
    const far = side.dir < 0 ? 'R' : 'L';
    drawLayers(rig, handles, (d) => isBehind(d) && d.side === far);
    both(side.hair, (d) => isBehind(d) && d.side !== far, (d) => isBehind(d) && d.side !== far);
  }
  both(side.mix, (d, i) => isHead(d) && i > firstBody && !isHair(d) && !d.overlay, (d) => isHead(d) && d.role !== 'hairBack' && !isHair(d));
  both(side.hair, (d, i) => i > firstBody && isHair(d) && !isBehind(d), (d) => isHair(d) && !isBehind(d));
  drawLayers(rig, handles, (d) => d.overlay);
}

function drawOverlay() {
  const w = glCanvas.width, h = glCanvas.height;
  if (overlay.width !== w || overlay.height !== h) {
    overlay.width = w;
    overlay.height = h;
  }
  octx.clearRect(0, 0, w, h);
  if (!settings.showGuides || !rig) return;
  const R = current.model.rig;
  const S = (p) => [view.x + p[0] * view.scale, view.y + p[1] * view.scale];
  const dpr = w / glCanvas.clientWidth;
  octx.lineWidth = 1.5 * dpr;
  // 頭部橢圓（深度 0 的輪廓）
  octx.strokeStyle = 'rgba(255,200,60,0.9)';
  octx.beginPath();
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const p = rig.project(params, R.head.center[0] + Math.cos(a) * R.head.radius[0], R.head.center[1] + Math.sin(a) * R.head.radius[1], 0, 0, 1);
    const [x, y] = S(p);
    i ? octx.lineTo(x, y) : octx.moveTo(x, y);
  }
  octx.stroke();
  // 臉的正中心（在曲面上）
  const dot = (p, color, r = 5) => {
    const [x, y] = S(p);
    octx.fillStyle = color;
    octx.beginPath();
    octx.arc(x, y, r * dpr, 0, Math.PI * 2);
    octx.fill();
  };
  dot(rig.project(params, R.head.center[0], R.head.center[1], 0, 1, 1), 'rgba(255,200,60,1)');
  dot(rig.project(params, R.head.pivot[0], R.head.pivot[1], 0, 0, 1), 'rgba(255,90,90,1)');
  dot(rig.project(params, R.body.pivot[0], R.body.pivot[1] - 4, 0, 0, 0), 'rgba(255,90,90,1)');
  // 眼睛範圍
  octx.strokeStyle = 'rgba(90,220,255,0.9)';
  for (const side of ['L', 'R']) {
    const E = R.eyes?.[side];
    if (!E) continue;
    const [x0, y0, x1, y1] = E.box;
    octx.beginPath();
    [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].forEach((c, i) => {
      const [x, y] = S(rig.project(params, c[0], c[1], 0.03, 1, 1));
      i ? octx.lineTo(x, y) : octx.moveTo(x, y);
    });
    octx.stroke();
  }
  // 物理根部
  for (const L of rig.layers) {
    if (!L.def.physics || L.alpha <= 0) continue;
    const r = rig.physRoot(L);
    const hw = L.def.part === 'head' ? 1 : 0;
    dot(rig.project(params, r[0], r[1], L.def.z, L.def.curve, hw), 'rgba(120,255,140,0.95)', 4);
  }
}

function updateHud(tracked, lost) {
  let s = `${fps.toFixed(0)} fps`;
  if (!tracker.running) s += '｜鏡頭未開啟';
  else if (lost) s += '｜⚠ 沒有偵測到臉';
  else if (tracked && lastRaw) {
    s += `｜追蹤中  轉 ${lastRaw.yaw.toFixed(0)}° 仰 ${lastRaw.pitch.toFixed(0)}° 歪 ${lastRaw.roll.toFixed(0)}°`;
  }
  hud.textContent = s;
}

// ---------- 介面 ----------
const ui = {};
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e) e[k] = v;
    else e.setAttribute(k, v);
  }
  for (const c of kids) if (c != null) e.append(c);
  return e;
}
function setStatus(key, text, err = false) {
  const s = ui[key];
  if (!s) return;
  s.textContent = text;
  s.classList.toggle('err', err);
}
function slider(label, min, max, step, get, set, fmt = (v) => v.toFixed(2)) {
  const val = el('span', { class: 'val' });
  const input = el('input', { type: 'range', min, max, step, value: get() });
  const update = () => (val.textContent = fmt(+input.value));
  input.addEventListener('input', () => {
    set(+input.value);
    update();
  });
  update();
  const row = el('div', { class: 'row' }, el('label', { textContent: label }), input, val);
  row.refresh = () => {
    input.value = get();
    update();
  };
  return row;
}
function check(label, get, set) {
  const input = el('input', { type: 'checkbox', checked: get() });
  input.addEventListener('change', () => set(input.checked));
  return el('label', {}, input, label);
}

const paramRows = [];
function syncParamSliders() {
  for (const r of paramRows) r.refresh();
}

function buildPanel() {
  panel.innerHTML = '';

  // 模型
  const modelSel = el('select', { onchange: () => openModel(modelSel.value) });
  modelSel.append(el('option', { value: 'demo', textContent: '測試角色（內建）' }));
  fetch('/__models')
    .then((r) => (r.ok ? r.json() : []))
    .then((names) => {
      for (const n of names) modelSel.append(el('option', { value: n, textContent: n }));
      modelSel.value = names.includes(settings.model) ? settings.model : 'demo';
    })
    .catch(() => {});
  ui.modelStatus = el('div', { class: 'status' });
  panel.append(el('h2', { textContent: '模型' }), el('div', { class: 'row' }, el('label', { textContent: '選擇模型' }), modelSel), ui.modelStatus);

  // 視訊追蹤
  const M = settings.mapper;
  const camSel = el('select', {
    onchange: () => {
      settings.cameraId = camSel.value;
      saveSettings();
      if (tracker.running) startTracking();
    },
  });
  const refreshCams = async () => {
    try {
      const cams = await FaceTracker.listCameras();
      camSel.innerHTML = '';
      camSel.append(el('option', { value: '', textContent: '預設鏡頭' }));
      cams.forEach((c, i) => camSel.append(el('option', { value: c.deviceId, textContent: c.label || `鏡頭 ${i + 1}` })));
      camSel.value = settings.cameraId;
    } catch {}
  };
  refreshCams();
  ui.camBtn = el('button', { class: 'primary', textContent: '開啟鏡頭', onclick: () => (tracker.running ? stopTracking() : startTracking()) });
  ui.calibBtn = el('button', { textContent: '校正（C）', disabled: true, onclick: calibrate });
  ui.trackStatus = el('div', { class: 'status' });
  ui.refreshCams = refreshCams;
  const saveM = () => saveSettings();
  panel.append(
    el('h2', { textContent: '視訊追蹤' }),
    el('div', { class: 'btns' }, ui.camBtn, ui.calibBtn),
    el('div', { class: 'row' }, el('label', { textContent: '鏡頭' }), camSel),
    ui.trackStatus,
    el('div', { class: 'note', textContent: '開啟後，看著鏡頭、表情放鬆，按「校正」把現在的姿勢設成正面。' }),
    slider('頭部靈敏度', 0.5, 2.5, 0.05, () => M.sensitivity, (v) => ((M.sensitivity = v), saveM())),
    slider('平滑程度', 0, 1, 0.05, () => M.smoothing, (v) => ((M.smoothing = v), saveM())),
    slider('身體跟隨', 0, 1, 0.05, () => M.bodyFollow, (v) => ((M.bodyFollow = v), saveM())),
    el('div', { class: 'checks' },
      check('鏡像（M）', () => M.mirror, (v) => ((M.mirror = v), saveM(), syncCamFlip())),
      check('兩眼同步眨眼', () => M.eyeSync, (v) => ((M.eyeSync = v), saveM())),
      check('顯示鏡頭畫面', () => settings.showCam, (v) => ((settings.showCam = v), saveM(), syncCamFlip())),
    ),
    el('details', {},
      el('summary', { textContent: '方向不對時：反轉軸向' }),
      el('div', { class: 'checks' },
        check('反轉左右轉', () => M.invertX, (v) => ((M.invertX = v), saveM())),
        check('反轉抬低頭', () => M.invertY, (v) => ((M.invertY = v), saveM())),
        check('反轉歪頭', () => M.invertZ, (v) => ((M.invertZ = v), saveM())),
        check('左右眼互換', () => M.swapEyes, (v) => ((M.swapEyes = v), saveM())),
      ),
    ),
  );

  // 看向滑鼠
  const lookSel = (ui.lookSel = el('select', { onchange: () => ((settings.look = lookSel.value), saveSettings()) }));
  for (const [k, name] of Object.entries(LOOKS)) lookSel.append(el('option', { value: k, textContent: name }));
  lookSel.value = settings.look;
  panel.append(
    el('h2', { textContent: '看向滑鼠' }),
    el('div', { class: 'row' }, el('label', { textContent: '跟著滑鼠（L）' }), lookSel),
  );

  // 表情
  const exprBtns = new Map();
  const exprBox = el('div', { class: 'btns' });
  for (const e of EXPRESSIONS) {
    const b = el('button', { textContent: `${e.key} ${e.name}`, title: e.title || '', onclick: () => expr.toggle(e.id) });
    exprBtns.set(e.id, b);
    exprBox.append(b);
  }
  exprBox.append(el('button', { textContent: '0 取消', onclick: () => expr.set(null) }));
  expr.onchange = () => exprBtns.forEach((b, id) => b.classList.toggle('primary', id === expr.active));
  expr.onchange();
  panel.append(
    el('h2', { textContent: '表情' }),
    exprBox,
    el('div', { class: 'checks' }, check('顯示漫畫符號（星星、怒氣、汗）', () => settings.fx, (v) => ((settings.fx = v), saveSettings()))),
    el('div', { class: 'note', textContent: '也可以按鍵盤 1～9，再按一次或按 0 取消。Wink 會自己結束。做表情時照樣可以轉頭、說話。' }),
  );

  // 耳朵
  panel.append(
    el('h2', { textContent: '獸耳' }),
    el('div', { class: 'btns' }, el('button', { textContent: '抖一下（E）', onclick: () => ears.twitch() })),
    el('div', { class: 'checks' }, check('耳朵自己動（偶爾抖、跟著頭晃）', () => settings.ears, (v) => ((settings.ears = v), saveSettings()))),
    slider('耳朵動的幅度', 0, 2, 0.05, () => settings.earGain, (v) => ((settings.earGain = v), saveSettings())),
    el('div', { class: 'note', textContent: '滑鼠碰到耳朵會抖一下。開鏡頭時，挑眉會豎起來、皺眉會垂下。' }),
  );

  // 參數
  paramRows.length = 0;
  for (const [id, label, min, max] of PARAM_DEFS) {
    if (id === 'breath') continue;
    paramRows.push(slider(label, min, max, (max - min) / 200, () => params[id], (v) => (manual[id] = v)));
  }
  panel.append(
    el('h2', { textContent: '參數（手動測試）' }),
    el('div', { class: 'checks' }, check('待機動作（沒開鏡頭時）', () => settings.idle, (v) => ((settings.idle = v), saveSettings()))),
    el('div', { class: 'note', textContent: '想用滑桿手動測試，先關掉待機動作和看向滑鼠。開鏡頭時滑桿會顯示追蹤到的值。' }),
    ...paramRows,
    el('div', { class: 'btns' }, el('button', { textContent: '全部歸零', onclick: () => { Object.assign(manual, defaultParams()); } })),
  );

  // 顯示
  const bgSel = el('select', { onchange: () => ((settings.bg = bgSel.value), saveSettings()) });
  for (const [k, [name]] of Object.entries(BGS)) bgSel.append(el('option', { value: k, textContent: name }));
  bgSel.value = settings.bg;
  panel.append(
    el('h2', { textContent: '顯示' }),
    el('div', { class: 'row' }, el('label', { textContent: '背景' }), bgSel),
    el('div', { class: 'checks' },
      check('網格', () => settings.showMesh, (v) => ((settings.showMesh = v), saveSettings())),
      check('轉頭換成側臉', () => settings.side, (v) => ((settings.side = v), saveSettings())),
      check('綁骨輔助線', () => settings.showGuides, (v) => ((settings.showGuides = v), saveSettings())),
    ),
    el('div', { class: 'note', textContent: '滾輪縮放、拖曳移動、雙擊置中。H 隱藏面板、L 切換看向滑鼠。網址加上 ?obs 只顯示角色（透明背景）。' }),
  );

  ui.rigBox = el('div');
  panel.append(ui.rigBox);
  syncCamFlip();
}

function buildRigUI() {
  const box = ui.rigBox;
  if (!box || !current) return;
  box.innerHTML = '';
  const R = current.model.rig;
  const rows = [
    slider('臉的立體深度', 0.2, 1.6, 0.01, () => R.head.depth, (v) => (R.head.depth = v)),
    slider('轉頭幅度', 0.2, 1.5, 0.01, () => R.turn.yaw, (v) => (R.turn.yaw = v)),
    slider('抬低頭幅度', 0.2, 1.5, 0.01, () => R.turn.pitch, (v) => (R.turn.pitch = v)),
    slider('透視強度（小=強）', 2, 20, 0.1, () => R.turn.persp, (v) => (R.turn.persp = v), (v) => v.toFixed(1)),
    slider('身體立體深度', 0, 1, 0.01, () => R.body.depth, (v) => (R.body.depth = v)),
    slider('呼吸幅度', 0, 15, 0.1, () => R.body.breathAmp, (v) => (R.body.breathAmp = v), (v) => v.toFixed(1)),
    slider('物理擺動總倍率', 0, 2.5, 0.01, () => R.physicsGain, (v) => (R.physicsGain = v)),
  ];

  // 圖層表
  const table = el('table', { class: 'layers' });
  table.append(el('tr', {},
    el('th', { textContent: '顯示' }), el('th', { textContent: '圖層' }),
    el('th', { textContent: '前後 z', title: '正數=在臉前面，負數=在臉後面（例：前髮 0.2、後髮 -0.9）' }),
    el('th', { textContent: '貼臉', title: '0~1：跟著臉的弧度凸出的程度（五官 1、頭髮 0.3）' }),
    el('th', { textContent: '物理' }),
  ));
  const trs = [];
  rig.layers.forEach((L, i) => {
    const def = L.def;
    if (def.runtime) return; // 程式加的（臉紅、漫畫符號）
    const num = (key, step) => {
      const inp = el('input', { type: 'number', step, value: def[key] });
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        if (!Number.isNaN(v)) def[key] = v;
      });
      return inp;
    };
    const phys = el('input', { type: 'checkbox', checked: !!def.physics });
    phys.addEventListener('change', () => {
      if (phys.checked) {
        def.physics = L.physBackup || { ...(ROLE_DEFAULTS[def.role]?.physics || {}) };
        for (const [k, v] of Object.entries(PHYSICS_DEFAULTS)) if (def.physics[k] == null) def.physics[k] = v;
      } else {
        L.physBackup = def.physics;
        def.physics = null;
      }
      L.phys = null;
    });
    const vis = el('input', { type: 'checkbox', checked: !def.hidden });
    vis.addEventListener('change', () => (def.hidden = !vis.checked));
    const name = el('td', { class: 'name', textContent: def.id, title: `${def.id}（${def.role}）` });
    name.addEventListener('click', () => {
      selectedLayer = selectedLayer === i ? -1 : i;
      trs.forEach((tr, j) => tr.classList.toggle('sel', j === selectedLayer));
    });
    const tr = el('tr', {}, el('td', {}, vis), name, el('td', {}, num('z', 0.05)), el('td', {}, num('curve', 0.1)), el('td', {}, phys));
    trs[i] = tr;
    table.append(tr);
  });

  const savedModel = () => ({ ...current.model, layers: current.model.layers.filter((l) => !l.runtime) });
  ui.saveStatus = el('div', { class: 'status' });
  const isDemo = current.name === 'demo';
  const saveBtn = el('button', {
    class: 'primary',
    textContent: '儲存到 model.json',
    disabled: isDemo,
    onclick: async () => {
      try {
        const res = await fetch('/__save-model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: current.name, model: savedModel() }),
        });
        if (!res.ok) throw new Error(await res.text());
        setStatus('saveStatus', '已儲存（舊的存成 model.backup.json）');
      } catch (e) {
        setStatus('saveStatus', '儲存失敗：' + e.message, true);
      }
    },
  });
  const exportBtn = el('button', {
    textContent: '下載設定檔',
    onclick: () => {
      const blob = new Blob([JSON.stringify(savedModel(), null, 2)], { type: 'application/json' });
      const a = el('a', { href: URL.createObjectURL(blob), download: 'model.json' });
      a.click();
      URL.revokeObjectURL(a.href);
    },
  });
  box.append(
    el('h2', { textContent: '綁骨調整' }),
    ...rows,
    el('div', { class: 'note', textContent: '點圖層名稱：只顯示那一層的網格（要先勾「網格」）。' }),
    el('details', { open: false }, el('summary', { textContent: `圖層（${rig.layers.filter((L) => !L.def.runtime).length}）` }), table),
    el('div', { class: 'btns' }, saveBtn, exportBtn),
    ...(isDemo ? [el('div', { class: 'note', textContent: '測試角色是程式畫的，不能儲存；匯入你自己的模型後就能儲存。' })] : []),
    ui.saveStatus,
  );
}

function syncCamFlip() {
  video.classList.toggle('show', settings.showCam && tracker.running);
  video.classList.toggle('noflip', !settings.mapper.mirror);
}

async function startTracking() {
  ui.camBtn.disabled = true;
  setStatus('trackStatus', '載入臉部追蹤模型…');
  try {
    await tracker.start(settings.cameraId);
    mapper.reset();
    ui.camBtn.textContent = '關閉鏡頭';
    ui.calibBtn.disabled = false;
    setStatus('trackStatus', '追蹤中。看著鏡頭按「校正」效果最好。');
    ui.refreshCams();
    // 第一次開啟時自動校正
    setTimeout(() => {
      if (lastRaw && !mapper.calibratedOnce) {
        mapper.calibrate(lastRaw);
        mapper.calibratedOnce = true;
      }
    }, 1500);
  } catch (e) {
    console.error(e);
    tracker.stop();
    const msg = e.name === 'NotAllowedError' ? '鏡頭權限被拒絕，請在網址列允許使用鏡頭' : e.message;
    setStatus('trackStatus', '無法開啟：' + msg, true);
  }
  ui.camBtn.disabled = false;
  syncCamFlip();
}
function stopTracking() {
  tracker.stop();
  ui.camBtn.textContent = '開啟鏡頭';
  ui.calibBtn.disabled = true;
  setStatus('trackStatus', '');
  syncCamFlip();
}
function calibrate() {
  if (mapper.calibrate(lastRaw)) {
    mapper.reset();
    setStatus('trackStatus', '已校正：現在的姿勢 = 正面');
  } else setStatus('trackStatus', '還沒偵測到臉，無法校正', true);
}

window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && !['range', 'checkbox'].includes(e.target.type))) return;
  if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  const ex = EXPRESSIONS.find((x) => x.key === e.key);
  if (ex) return expr.toggle(ex.id);
  if (e.key === '0') return expr.set(null);
  if (e.key === 'h' || e.key === 'H') {
    panel.style.display = panel.style.display === 'none' ? '' : 'none';
    viewFitted = true;
  } else if (e.key === 'e' || e.key === 'E') ears.twitch();
  else if (e.key === 'c' || e.key === 'C') calibrate();
  else if (e.key === 'l' || e.key === 'L') {
    const keys = Object.keys(LOOKS);
    settings.look = keys[(keys.indexOf(settings.look) + 1) % keys.length];
    ui.lookSel.value = settings.look;
    saveSettings();
  } else if (e.key === 'm' || e.key === 'M') {
    settings.mapper.mirror = !settings.mapper.mirror;
    saveSettings();
    buildPanel();
    buildRigUI();
  }
});

// 給除錯用
window.l2d = { get rig() { return rig; }, get side() { return side; }, params, manual, settings, tracker, mapper, mouseLook, ears, setExpression: (id, keep) => expr.set(id, keep) };

buildPanel();
openModel(settings.model).then(() => {
  if (query.has('cam')) startTracking();
});
requestAnimationFrame(frame);
