// 把分好圖層的角色圖匯入成模型。
//
// 用法：
//   npm run import -- 角色.psd 模型名稱
//   npm run import -- 圖層資料夾 模型名稱
//
// 輸入可以是：
//   1. PSD 檔：每個圖層（群組會展開）變成一個部位，順序跟 PSD 一樣（下面的先畫）。
//   2. 資料夾：裡面每張 PNG 都是「同樣大小的整張畫布」，只有該部位有顏色、其他透明。
//      用檔名前面的數字決定前後順序，例如 01_hair_back.png、02_body.png…（數字會被去掉）。
// 圖層名稱請照 docs/圖層命名規則.md 的規則取，程式會自動判斷每一層怎麼動。
import fs from 'node:fs';
import path from 'node:path';
import { readPsd, getLayerImageData, initializeCanvas } from 'ag-psd';
import { PNG } from 'pngjs';
import { prepareModel } from '../src/modelPrep.js';

const root = path.resolve(import.meta.dirname, '..');

// Node 沒有 canvas：只需要「建立空白像素資料」這個功能就能讀 PSD
initializeCanvas(
  () => {
    throw new Error('不需要 canvas');
  },
  (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
);
const [input, nameArg, ...rest] = process.argv.slice(2);
const force = rest.includes('--force');

if (!input || !nameArg) {
  console.log('用法：npm run import -- <PSD 檔或 PNG 資料夾> <模型名稱> [--force]');
  process.exit(1);
}
const name = nameArg.trim();
if (!/^[\w-]+$/.test(name)) {
  console.error('模型名稱只能用英文、數字、底線、減號，例如 my_girl');
  process.exit(1);
}
const outDir = path.join(root, 'public/models', name);
if (fs.existsSync(path.join(outDir, 'model.json')) && !force) {
  console.error(`已經有模型 ${name}。要覆蓋（會蓋掉你調過的綁骨設定）請加上 --force`);
  process.exit(1);
}

const warnings = [];

// 找出不透明像素的範圍，裁掉透明邊
function crop(width, height, data) {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width * 4;
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] > 2) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  // 留 2px 透明邊，貼圖縮小時邊緣才不會被裁到
  x0 = Math.max(0, x0 - 2);
  y0 = Math.max(0, y0 - 2);
  x1 = Math.min(width - 1, x1 + 2);
  y1 = Math.min(height - 1, y1 + 2);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const src = ((y + y0) * width + x0) * 4;
    data.copy ? data.copy(out, y * w * 4, src, src + w * 4) : out.set(data.subarray(src, src + w * 4), y * w * 4);
  }
  return { x: x0, y: y0, w, h, data: out };
}

const usedIds = new Set();
function makeId(raw) {
  let id = String(raw).trim().replace(/\s+/g, '_').replace(/[^\w-]/g, '');
  if (!id) id = 'layer';
  let u = id, i = 2;
  while (usedIds.has(u.toLowerCase())) u = `${id}_${i++}`;
  usedIds.add(u.toLowerCase());
  if (u !== String(raw).trim()) warnings.push(`圖層「${raw}」改名為「${u}」（只能用英文、數字、底線）`);
  return u;
}

// parts: [{ id, x, y, w, h, data, opacity }]
const parts = [];
let canvas;

const stat = fs.statSync(input);
if (stat.isDirectory()) {
  const files = fs
    .readdirSync(input)
    .filter((f) => /\.png$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!files.length) throw new Error('資料夾裡沒有 PNG');
  for (const f of files) {
    const png = PNG.sync.read(fs.readFileSync(path.join(input, f)));
    if (!canvas) canvas = [png.width, png.height];
    else if (png.width !== canvas[0] || png.height !== canvas[1]) {
      throw new Error(`${f} 的大小 ${png.width}x${png.height} 跟第一張 ${canvas[0]}x${canvas[1]} 不一樣；每張都要是同樣大小的整張畫布`);
    }
    const c = crop(png.width, png.height, png.data);
    const raw = f.replace(/\.png$/i, '').replace(/^\d+[_\-. ]*/, '');
    if (!c) {
      warnings.push(`${f} 是全透明的，跳過`);
      continue;
    }
    parts.push({ id: makeId(raw), ...c, opacity: 1 });
  }
} else {
  const psd = readPsd(fs.readFileSync(input), {
    useImageData: true,
    skipThumbnail: true,
    skipCompositeImageData: true,
  });
  canvas = [psd.width, psd.height];
  const walk = (layers, prefix = '') => {
    for (const layer of layers || []) {
      if (layer.hidden) {
        warnings.push(`隱藏的圖層「${layer.name}」沒有匯入`);
        continue;
      }
      if (layer.children) {
        walk(layer.children, prefix);
        continue;
      }
      const img = layer.imageData || getLayerImageData(layer); // 新版 ag-psd 要用到才解碼
      if (!img) continue;
      if (layer.blendMode && layer.blendMode !== 'normal') warnings.push(`「${layer.name}」用了混合模式 ${layer.blendMode}，匯入後會當成一般圖層`);
      if (layer.clipping) warnings.push(`「${layer.name}」是剪裁遮色片，請先在繪圖軟體合併到下面那層`);
      const { width, height, data } = img;
      const c = crop(width, height, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
      if (!c) continue;
      parts.push({
        id: makeId(layer.name),
        ...c,
        x: c.x + (layer.left || 0),
        y: c.y + (layer.top || 0),
        opacity: layer.opacity ?? 1,
      });
    }
  };
  walk(psd.children);
}

if (!parts.length) throw new Error('沒有找到任何有內容的圖層');

fs.mkdirSync(outDir, { recursive: true });
for (const p of parts) {
  fs.writeFileSync(path.join(outDir, `${p.id}.png`), PNG.sync.write({ width: p.w, height: p.h, data: p.data }));
}
const model = {
  version: 1,
  name,
  canvas,
  layers: parts.map((p) => {
    const l = { id: p.id, src: `${p.id}.png`, x: p.x, y: p.y };
    if (p.opacity < 1) l.opacity = Math.round(p.opacity * 100) / 100;
    return l;
  }),
};
prepareModel(model, parts.map((p) => ({ w: p.w, h: p.h })));
fs.writeFileSync(path.join(outDir, 'model.json'), JSON.stringify(model, null, 2));

// 報告
const roles = {};
for (const l of model.layers) (roles[l.role] ||= []).push(l.id);
console.log(`\n✓ 匯入完成：public/models/${name}/（${parts.length} 個圖層，畫布 ${canvas[0]}x${canvas[1]}）\n`);
for (const [r, ids] of Object.entries(roles)) console.log(`  ${r.padEnd(14)} ${ids.join(', ')}`);
const need = [
  ['face', '臉（face）'],
  ['eyeWhite', '眼白（eye_white_L / eye_white_R）'],
  ['iris', '眼珠（iris_L / iris_R）'],
  ['lashUpper', '上睫毛（lash_upper_L / lash_upper_R）'],
  ['mouth', '嘴巴（至少 mouth_closed 和 mouth_open）'],
  ['neck', '脖子（neck）'],
];
const simpleEyes = !!roles.eyeOpen; // 簡易版眼睛：整塊睜眼／閉眼，不需要眼白、眼珠
for (const [r, label] of need) {
  if (simpleEyes && ['eyeWhite', 'iris', 'lashUpper'].includes(r)) continue;
  if (!roles[r]) warnings.push(`缺少 ${label}，相關動作會不自然`);
}
if (simpleEyes) console.log('\n（簡易版眼睛：會眨眼，但眼珠不會轉動）');
if (roles.other) warnings.push(`這些圖層名稱沒有對應規則，會當成「臉上的東西」處理：${roles.other.join(', ')}`);
if (warnings.length) {
  console.log('\n注意：');
  for (const w of warnings) console.log('  - ' + w);
}
console.log('\n下一步：npm run dev，在「選擇模型」選 ' + name + '，然後打開「綁骨輔助線」檢查頭和眼睛的範圍。');
