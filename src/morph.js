// 正面 ↔ 四分之三側臉的變形。
//
// 正面和側臉是兩組圖。兩組的五官、髮尾…都有「對應點」，
// 轉頭時正面那組往側臉的位置變形、側臉那組往正面的位置變形，中途換圖，所以不會跳一下。
//
// 對應點寫在側臉模型資料夾的 morph.json：{ "face": [[正面x, 正面y, 側面x, 側面y], …], "hairFront": … }
// 沒有的話用圖層的範圍和眼睛的位置自動估計（比較粗略）。

const FACE_ROLES = new Set([
  'face', 'eyeWhite', 'iris', 'highlight', 'lashUpper', 'lashLower', 'eyeClosed', 'eyeOpen', 'brow', 'nose', 'blush', 'mouth', 'other',
]);

// 這個圖層用哪一組對應點（null = 不變形，例如身體、脖子）
export function morphGroup(def) {
  if (def.part !== 'head') return null;
  if (def.group) return def.group;
  if (FACE_ROLES.has(def.role)) return 'face';
  if (def.role === 'ear' || def.role === 'hairSide') return def.side ? `${def.role}_${def.side}` : def.role;
  if (def.role === 'ahoge' || def.role === 'hairFrontBase') return 'hairFront';
  return def.role;
}
const swapGroup = (g) => g && g.replace(/_(L|R)$/, (_, s) => (s === 'L' ? '_R' : '_L'));

// 薄板樣條（thin plate spline）：通過所有對應點、中間平滑的變形。回傳 (x, y) → [dx, dy]
function tps(src, dst) {
  const n = src.length, N = n + 3, S = 400;
  const u = (r2) => (r2 > 1e-12 ? r2 * Math.log(r2) : 0);
  const A = Array.from({ length: N }, () => new Float64Array(N + 2));
  const px = src.map((p) => p[0] / S), py = src.map((p) => p[1] / S);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) A[i][j] = u((px[i] - px[j]) ** 2 + (py[i] - py[j]) ** 2);
    A[i][i] += 2e-4; // 一點點放鬆，避免相近的點互相拉扯
    A[i][n] = A[n][i] = 1;
    A[i][n + 1] = A[n + 1][i] = px[i];
    A[i][n + 2] = A[n + 2][i] = py[i];
    A[i][N] = dst[i][0] - src[i][0];
    A[i][N + 1] = dst[i][1] - src[i][1];
  }
  for (let c = 0; c < N; c++) {
    let piv = c;
    for (let r = c + 1; r < N; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) < 1e-12) return () => [0, 0];
    [A[c], A[piv]] = [A[piv], A[c]];
    for (let r = 0; r < N; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      if (f) for (let k = c; k < N + 2; k++) A[r][k] -= f * A[c][k];
    }
  }
  const wx = A.map((row, i) => row[N] / row[i]), wy = A.map((row, i) => row[N + 1] / row[i]);
  return (x, y) => {
    const X = x / S, Y = y / S;
    let dx = wx[n] + wx[n + 1] * X + wx[n + 2] * Y, dy = wy[n] + wy[n + 1] * X + wy[n + 2] * Y;
    for (let i = 0; i < n; i++) {
      const k = u((X - px[i]) ** 2 + (Y - py[i]) ** 2);
      dx += wx[i] * k;
      dy += wy[i] * k;
    }
    return [dx, dy];
  };
}

// 沒有 morph.json 時：用圖層範圍的九個點估計
function autoPairs(front, side) {
  const out = {};
  const box = (L) => [L.def.x, L.def.y, L.def.x + L.w, L.def.y + L.h];
  const grid = (a, b) => {
    const r = [];
    for (const u of [0, 0.5, 1]) for (const v of [0, 0.5, 1]) r.push([a[0] + (a[2] - a[0]) * u, a[1] + (a[3] - a[1]) * v, b[0] + (b[2] - b[0]) * u, b[1] + (b[3] - b[1]) * v]);
    return r;
  };
  for (const F of front.layers) {
    const g = morphGroup(F.def);
    if (!g || g === 'face' || out[g]) continue;
    const S = side.layers.find((l) => morphGroup(l.def) === g);
    if (S) out[g] = grid(box(F), box(S));
  }
  const face = [];
  for (const s of ['L', 'R']) {
    const a = front.model.rig.eyes?.[s], b = side.model.rig.eyes?.[s];
    if (a && b) face.push(...grid(a.box, b.box));
  }
  for (const role of ['face', 'mouth']) {
    const F = front.layers.find((l) => l.def.role === role), S = side.layers.find((l) => l.def.role === role);
    if (F && S) face.push(...grid(box(F), box(S)).filter((_, i) => role === 'face' || i === 4));
  }
  out.face = face;
  return out;
}

// 一個點、一個方向的位移，預先算給每個頂點。mirror = 用左右翻轉的對應（轉向另一邊）
function displace(L, field, mx, mirror) {
  const n = L.mesh.vertexCount, D = new Float32Array(n * 2);
  if (!field) return D;
  for (let i = 0; i < n; i++) {
    // 漫畫符號整個一起移動，不要被拉歪
    const x = L.def.x + (L.def.overlay ? L.w / 2 : L.mesh.local[i * 2]), y = L.def.y + (L.def.overlay ? L.h / 2 : L.mesh.local[i * 2 + 1]);
    const [dx, dy] = field(mirror ? 2 * mx - x : x, y);
    D[i * 2] = mirror ? -dx : dx;
    D[i * 2 + 1] = dy;
  }
  return D;
}

// front：正面的 Rig；sides：{ '-1': 面向畫面左的 Rig, '1': 翻轉後面向畫面右的 Rig }；mx = 翻轉的中心線
export function buildMorph(front, sides, pairs, mx) {
  pairs = pairs || autoPairs(front, sides[-1]);
  const to = {}, from = {};
  for (const [g, list] of Object.entries(pairs)) {
    if (!Array.isArray(list) || list.length < 3) continue;
    to[g] = tps(list.map((p) => [p[0], p[1]]), list.map((p) => [p[2], p[3]]));
    // xxx_side：只有側臉圖上才有的東西（例如近側多出來的後髮），回到正面時要收到哪裡
    const all = [...list, ...(pairs[g + '_side'] || [])];
    from[g] = tps(all.map((p) => [p[2], p[3]]), all.map((p) => [p[0], p[1]]));
  }
  for (const L of front.layers) {
    const g = morphGroup(L.def);
    L.morph = g && { '-1': displace(L, to[g], mx, false), 1: displace(L, to[swapGroup(g)], mx, true) };
  }
  for (const d of [-1, 1]) {
    for (const L of sides[d].layers) {
      const g = morphGroup(L.def);
      // 翻轉過的那組，左右已經對調，要換回原本的名字才找得到對應點
      const D = g && displace(L, from[d > 0 ? swapGroup(g) : g], mx, d > 0);
      L.morph = g && { '-1': D, 1: D };
      // 頭髮擺動直接照抄正面那組（同樣的角度、對應的根部），不然換圖時兩組頭髮飄的位置不同，會看到跳動
      const F = front.layers.find((l) => l.def.role === L.def.role && l.def.side === L.def.side);
      if (F && F.def.physics) {
        const src = front.physRoot(F), fld = to[d > 0 ? swapGroup(g) : g];
        const [dx, dy] = fld ? fld(d > 0 ? 2 * mx - src[0] : src[0], src[1]) : [0, 0];
        L.follow = { src: F, root: [src[0] + (d > 0 ? -dx : dx), src[1] + dy], len: front.physLength(F, src) };
      }
    }
  }
}

// 左右翻轉一整組模型定義（搭配 Rig 的 mirror 選項）
export function mirrorModel(model, sizes, mx) {
  const other = (s) => (s === 'L' ? 'R' : s === 'R' ? 'L' : s);
  const eyes = {};
  for (const [s, e] of Object.entries(model.rig.eyes || {})) {
    const [x0, y0, x1, y1] = e.box;
    eyes[other(s)] = { ...e, box: [2 * mx - x1, y0, 2 * mx - x0, y1] };
  }
  return {
    ...model,
    rig: { ...model.rig, eyes },
    layers: model.layers.map((l, i) => {
      const physics = l.physics && { ...l.physics };
      if (physics?.root) physics.root = [2 * mx - physics.root[0], physics.root[1]];
      return { ...l, physics, x: 2 * mx - l.x - sizes[i].w, side: other(l.side) };
    }),
  };
}
export function mirrorLids(lids, mx) {
  const out = {};
  for (const [s, l] of Object.entries(lids)) {
    out[s === 'L' ? 'R' : 'L'] = { x0: 2 * mx - (l.x0 + l.top.length - 1), top: [...l.top].reverse(), bottom: [...l.bottom].reverse() };
  }
  return out;
}
