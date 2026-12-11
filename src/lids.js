// 從眼白的形狀量出「上眼皮」和「下眼皮」的弧度，眨眼時睫毛、眼線就照這個弧度變形。
// 每次載入模型時自動計算，不會存進 model.json。

// alphaAt(x, y) → 0–255。回傳 { x0, top: [每一欄的上緣 y], bottom: [每一欄的下緣 y] }（模型座標）
export function measureLid(w, h, alphaAt, ox, oy) {
  let top = [], bottom = [], first = -1;
  for (let x = 0; x < w; x++) {
    let t = -1, b = -1;
    for (let y = 0; y < h; y++) {
      if (alphaAt(x, y) > 110) {
        if (t < 0) t = y;
        b = y;
      }
    }
    if (t < 0) {
      if (first >= 0) break; // 只取第一段連續的範圍
      continue;
    }
    if (first < 0) first = x;
    top.push(oy + t);
    bottom.push(oy + b + 1);
  }
  if (top.length < 6) return null;
  // 平滑一下，弧線才不會有鋸齒
  const r = Math.max(1, Math.round(top.length * 0.04));
  const smooth = (a) =>
    a.map((_, i) => {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - r); k <= Math.min(a.length - 1, i + r); k++) {
        s += a[k];
        n++;
      }
      return s / n;
    });
  return { x0: ox + first, top: smooth(top), bottom: smooth(bottom) };
}

export function measureLids(model, images) {
  const lids = {};
  model.layers.forEach((l, i) => {
    if (l.role !== 'eyeWhite' || !l.side || l.hidden) return;
    const im = images[i];
    const w = im.naturalWidth || im.width, h = im.naturalHeight || im.height;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(im, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    const lid = measureLid(w, h, (x, y) => d[(y * w + x) * 4 + 3], l.x, l.y);
    if (lid) lids[l.side] = lid;
  });
  return lids;
}

// 眼睛張開程度 o（1 = 全開、0 = 全閉）時，點 (x, y) 的新 y。cY = 閉眼線的高度。
//   上眼皮以上：跟著上眼皮往下移（保持睫毛粗細）
//   兩條眼皮之間：往閉眼線壓扁
//   下眼皮以下：跟著下眼皮往閉眼線移
export function lidWarp(lid, x, y, o, cY) {
  const f = Math.max(0, Math.min(lid.top.length - 1, x - lid.x0));
  const i = Math.floor(f), j = Math.min(i + 1, lid.top.length - 1), t = f - i;
  const top = lid.top[i] + (lid.top[j] - lid.top[i]) * t;
  const bottom = lid.bottom[i] + (lid.bottom[j] - lid.bottom[i]) * t;
  if (y <= top) return y + (cY - top) * (1 - o);
  if (y >= bottom) return y + (cY - bottom) * (1 - o);
  return cY + (y - cY) * o;
}
