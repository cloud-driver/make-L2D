// 準備臉部追蹤需要的檔案：
//  1. 把 MediaPipe 的 wasm 複製到 public/mediapipe/wasm
//  2. 下載臉部追蹤模型 face_landmarker.task（只下載一次）
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const wasmSrc = path.join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const outDir = path.join(root, 'public/mediapipe');
const wasmDst = path.join(outDir, 'wasm');
const modelFile = path.join(outDir, 'face_landmarker.task');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

fs.mkdirSync(wasmDst, { recursive: true });
for (const f of fs.readdirSync(wasmSrc)) {
  fs.copyFileSync(path.join(wasmSrc, f), path.join(wasmDst, f));
}
console.log('✓ 已複製 MediaPipe wasm');

if (fs.existsSync(modelFile) && fs.statSync(modelFile).size > 1e6) {
  console.log('✓ 臉部模型已存在');
} else {
  console.log('… 下載臉部模型', MODEL_URL);
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`下載失敗：HTTP ${res.status}`);
  fs.writeFileSync(modelFile, Buffer.from(await res.arrayBuffer()));
  console.log('✓ 已下載臉部模型', (fs.statSync(modelFile).size / 1e6).toFixed(1), 'MB');
}
