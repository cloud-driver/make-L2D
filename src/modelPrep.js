// 模型格式的共用規則：瀏覽器和匯入工具（Node）都用這個檔案。
//
// 圖層命名規則（英文、不分大小寫）決定每一層怎麼動。
// L / R 指「角色自己的」左右，L 在畫面右邊（和 Live2D 一樣）。

export const PARAM_DEFS = [
  // [id, 中文名稱, 最小, 最大, 預設]
  ['angleX', '轉頭（左右）', -30, 30, 0],
  ['angleY', '抬頭／低頭', -30, 30, 0],
  ['angleZ', '歪頭', -30, 30, 0],
  ['bodyX', '身體轉向', -10, 10, 0],
  ['bodyY', '身體前後', -10, 10, 0],
  ['bodyZ', '身體傾斜', -10, 10, 0],
  ['eyeLOpen', '左眼張開', 0, 1, 1],
  ['eyeROpen', '右眼張開', 0, 1, 1],
  ['eyeBallX', '眼珠左右', -1, 1, 0],
  ['eyeBallY', '眼珠上下', -1, 1, 0],
  ['browL', '左眉高低', -1, 1, 0],
  ['browR', '右眉高低', -1, 1, 0],
  ['mouthOpen', '嘴巴開合', 0, 1, 0],
  ['mouthForm', '嘴型（笑↔不開心）', -1, 1, 0],
  ['browAngle', '眉毛角度（難過↔生氣）', -1, 1, 0],
  ['eyeWide', '眼睛睜大', 0, 1, 0],
  ['eyeSmile', '笑眼（閉眼時彎起來）', 0, 1, 0],
  ['irisScale', '眼珠大小', 0.5, 1.3, 1],
  ['mouthSkew', '單邊嘴角上揚', -1, 1, 0],
  ['blush', '臉紅', 0, 1, 0],
  ['earL', '右邊的耳朵（豎起↔垂下）', -1, 1, 0],
  ['earR', '左邊的耳朵（豎起↔垂下）', -1, 1, 0],
  ['breath', '呼吸', 0, 1, 0],
];

export function defaultParams() {
  const p = {};
  for (const [id, , , , def] of PARAM_DEFS) p[id] = def;
  return p;
}

// [規則, 角色]：依名稱前綴判斷圖層用途
const ROLE_RULES = [
  [/^(hair_?back|back_?hair)/, 'hairBack'],
  [/^(hair_?side|side_?hair)/, 'hairSide'],
  [/^(hair_?front_?base|bangs_?base)/, 'hairFrontBase'],
  [/^(hair_?front|front_?hair|bangs)/, 'hairFront'],
  [/^ahoge/, 'ahoge'],
  [/^ear/, 'ear'],
  [/^(face|skin_?face|head_?skin)/, 'face'],
  [/^eye_?white/, 'eyeWhite'],
  [/^(iris|pupil)/, 'iris'],
  [/^(highlight|eye_?hl)/, 'highlight'],
  [/^(lash_?upper|eyelash_?upper|eye_?line_?upper|upper_?lash)/, 'lashUpper'],
  [/^(lash_?lower|eyelash_?lower|eye_?line_?lower|lower_?lash)/, 'lashLower'],
  [/^eye_?closed/, 'eyeClosed'],
  [/^eye_?open/, 'eyeOpen'],
  [/^(brow|eyebrow)/, 'brow'],
  [/^nose/, 'nose'],
  [/^(blush|cheek)/, 'blush'],
  [/^mouth/, 'mouth'],
  [/^neck/, 'neck'],
  [/^(ribbon|tie|phys_)/, 'bodyPhysics'],
  [/^(body|cloth|shirt|arm|hand|torso|chest|collar|acc|skirt|dress|jacket)/, 'body'],
];

export const ROLE_DEFAULTS = {
  hairBack: { part: 'head', z: -0.22, curve: 0, physics: { stiffness: 45, damping: 6, gain: 0.7, rootFrac: 0.3, tip: 0.6 } },
  hairSide: { part: 'head', z: 0.08, curve: 0.45, physics: { stiffness: 55, damping: 6, gain: 1, rootFrac: 0.04 } },
  hairFrontBase: { part: 'head', z: 0.06, curve: 0.95 },
  hairFront: { part: 'head', z: 0.08, curve: 0.95, physics: { stiffness: 90, damping: 8, gain: 0.6, gravity: 0.3, rootFrac: 0.05, tip: 0.6 } },
  ahoge: { part: 'head', z: 0, curve: 0.3, physics: { stiffness: 70, damping: 4, gain: 0.8, gravity: 0.15, dir: 'up', rootFrac: 0.95 } },
  ear: { part: 'head', z: -0.05, curve: 0.3 },
  face: { part: 'head', z: 0, curve: 1 },
  eyeWhite: { part: 'head', z: 0.03, curve: 1 },
  iris: { part: 'head', z: 0.03, curve: 1 },
  highlight: { part: 'head', z: 0.04, curve: 1 },
  lashUpper: { part: 'head', z: 0.04, curve: 1 },
  lashLower: { part: 'head', z: 0.04, curve: 1 },
  eyeClosed: { part: 'head', z: 0.04, curve: 1 },
  eyeOpen: { part: 'head', z: 0.04, curve: 1 }, // 簡易版：整塊睜開的眼睛（不能轉眼珠）
  brow: { part: 'head', z: 0.05, curve: 1 },
  nose: { part: 'head', z: 0.06, curve: 1 },
  blush: { part: 'head', z: 0.03, curve: 1 },
  mouth: { part: 'head', z: 0.04, curve: 1 },
  neck: { part: 'neck', z: 0, curve: 0 },
  body: { part: 'body', z: 0, curve: 0 },
  bodyPhysics: { part: 'body', z: 0, curve: 0, physics: { stiffness: 50, damping: 5, gain: 1, rootFrac: 0.1 } },
  other: { part: 'head', z: 0.05, curve: 0.8 },
};

export const PHYSICS_DEFAULTS = {
  stiffness: 60, // 越大越硬、回彈越快
  damping: 6, // 越大越快停下來
  gain: 1, // 擺動幅度倍率
  gravity: 0.6, // 歪頭時頭髮保持往下垂的程度（0~1）
  dir: 'down', // 'down' 往下垂；'up' 往上翹（呆毛）
  maxAngle: 0.7, // 最大擺動角度（弧度）
  tip: 1, // 髮尾甩動：下半段比上半段慢半拍（0 = 整片一起擺）
};

export function inferRole(id) {
  const n = String(id).toLowerCase();
  let role = 'other';
  for (const [re, r] of ROLE_RULES) {
    if (re.test(n)) {
      role = r;
      break;
    }
  }
  let side = null;
  if (/(_l|_left|\.l)(_\d+)?$/.test(n)) side = 'L';
  else if (/(_r|_right|\.r)(_\d+)?$/.test(n)) side = 'R';
  return { role, side };
}

export function mouthState(id) {
  const n = String(id).toLowerCase();
  const open = /open/.test(n) ? 1 : /half/.test(n) ? 0.5 : 0;
  const form = /smile|happy/.test(n) ? 1 : /frown|sad/.test(n) ? -1 : 0;
  return { open, form };
}

const EYE_ROLES = new Set(['eyeWhite', 'iris', 'highlight', 'lashUpper', 'lashLower', 'eyeClosed', 'eyeOpen', 'brow']);

// 補齊圖層預設值（只補沒寫的欄位，不覆蓋你調過的值）
export function fillLayerDefaults(def) {
  if (!def.role) {
    const r = inferRole(def.id);
    def.role = r.role;
    if (!def.side && r.side) def.side = r.side;
  }
  const d = ROLE_DEFAULTS[def.role] || ROLE_DEFAULTS.other;
  if (def.part == null) def.part = d.part;
  if (def.z == null) def.z = d.z;
  if (def.curve == null) def.curve = d.curve;
  if (def.physics === undefined && d.physics) def.physics = { ...d.physics };
  if (def.physics) {
    for (const [k, v] of Object.entries(PHYSICS_DEFAULTS)) if (def.physics[k] == null) def.physics[k] = d.physics?.[k] ?? v;
  }
  if (def.role === 'mouth' && !def.state) def.state = mouthState(def.id);
  if (EYE_ROLES.has(def.role) && !def.side) def.side = 'L';
  return def;
}

function unionBox(boxes) {
  if (!boxes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b[0]);
    y0 = Math.min(y0, b[1]);
    x1 = Math.max(x1, b[2]);
    y1 = Math.max(y1, b[3]);
  }
  return [x0, y0, x1, y1];
}

// 舊版（version 1）的前後深度預設值。沒有手動改過的圖層，自動換成新版的值。
const OLD_DEPTH = {
  hairBack: [-0.9, 0],
  hairSide: [0.12, 0.3],
  hairFrontBase: [0.18, 0.7],
  hairFront: [0.22, 0.7],
  ahoge: [-0.1, 0.2],
  ear: [-0.15, 0],
};
function upgrade(model) {
  if ((model.version || 1) >= 2) return;
  for (const l of model.layers) {
    const old = OLD_DEPTH[l.role];
    if (old && l.z === old[0] && l.curve === old[1]) {
      delete l.z;
      delete l.curve;
    }
  }
  model.version = 2;
}

const r1 = (v) => Math.round(v * 10) / 10;

// 補齊預設值，並估計缺少的綁骨設定（頭的中心、半徑、眼睛位置…）
// sizes[i] = { w, h }：每張圖層圖片的寬高
export function prepareModel(model, sizes) {
  upgrade(model);
  model.layers.forEach(fillLayerDefaults);
  const boxOf = (i) => {
    const l = model.layers[i];
    return [l.x, l.y, l.x + sizes[i].w, l.y + sizes[i].h];
  };
  const boxesWhere = (pred) =>
    model.layers.map((l, i) => (pred(l) ? boxOf(i) : null)).filter(Boolean);

  const [W, H] = model.canvas;
  const rig = (model.rig ||= {});

  const faceBox = unionBox(boxesWhere((l) => l.role === 'face')) || [W * 0.3, H * 0.15, W * 0.7, H * 0.5];
  const neckBox = unionBox(boxesWhere((l) => l.role === 'neck'));
  const bodyBox = unionBox(boxesWhere((l) => l.part === 'body')) || [W * 0.15, faceBox[3], W * 0.85, H];

  if (!rig.head) {
    const cx = (faceBox[0] + faceBox[2]) / 2;
    const pivotY = neckBox ? neckBox[1] + (neckBox[3] - neckBox[1]) * 0.6 : faceBox[3] + 40;
    rig.head = {
      center: [r1(cx), r1(faceBox[1] + (faceBox[3] - faceBox[1]) * 0.5)],
      radius: [r1((faceBox[2] - faceBox[0]) / 2), r1((faceBox[3] - faceBox[1]) / 2)],
      depth: 0.9,
      pivot: [r1(cx), r1(pivotY)],
    };
  }
  if (!rig.neck) {
    rig.neck = neckBox
      ? { top: r1(neckBox[1]), bottom: r1(neckBox[3]) }
      : { top: r1(faceBox[3] - 10), bottom: r1(faceBox[3] + 10) };
  }
  if (!rig.body) {
    const bw = bodyBox[2] - bodyBox[0], bh = bodyBox[3] - bodyBox[1];
    rig.body = {
      center: [r1((bodyBox[0] + bodyBox[2]) / 2), r1(bodyBox[1] + bh * 0.5)],
      radius: [r1(bw / 2), r1(bh / 2)],
      depth: 0.35,
      pivot: [r1((bodyBox[0] + bodyBox[2]) / 2), r1(bodyBox[3])],
      breathTop: r1(bodyBox[1]),
      breathAmp: r1(Math.max(1.5, bh * 0.006)),
    };
  }
  rig.eyes ||= {};
  for (const side of ['L', 'R']) {
    if (rig.eyes[side]) continue;
    const b = unionBox(
      boxesWhere((l) => l.side === side && ['eyeWhite', 'lashUpper', 'lashLower', 'eyeOpen'].includes(l.role)),
    );
    if (b) rig.eyes[side] = { box: b.map(r1), close: 0.62 };
  }
  rig.turn ||= { yaw: 0.7, pitch: 0.75, persp: 5 };
  if (rig.physicsGain == null) rig.physicsGain = 1;
  if (rig.tipGain == null) rig.tipGain = 1;

  // 眼珠、高光預設裁切在同側的眼白裡
  const ids = new Set(model.layers.map((l) => l.id));
  for (const l of model.layers) {
    if ((l.role === 'iris' || l.role === 'highlight') && l.clip === undefined) {
      const white = model.layers.find((m) => m.role === 'eyeWhite' && m.side === l.side);
      if (white) l.clip = white.id;
    }
    if (l.clip && !ids.has(l.clip)) delete l.clip;
  }
  return model;
}
