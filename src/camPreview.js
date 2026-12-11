// 隱私預覽：只畫臉部的特徵線，不畫鏡頭拍到的畫面。
// 看得出有沒有抓到臉、抓得準不準，又不怕直播或截圖時露臉。
import { FaceLandmarker } from '@mediapipe/tasks-vision';

const WIDTH = 440; // 畫布的實際寬度（畫面上是 220，畫兩倍大才清楚）
const DIM = 'rgba(150,150,175,0.55)', EYE = '#78dcff', BROW = '#b9a8ff', LIP = '#ff9aa8';
const LINES = [
  [FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, DIM],
  [FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, EYE],
  [FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, EYE],
  [FaceLandmarker.FACE_LANDMARKS_LEFT_IRIS, EYE],
  [FaceLandmarker.FACE_LANDMARKS_RIGHT_IRIS, EYE],
  [FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW, BROW],
  [FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW, BROW],
  [FaceLandmarker.FACE_LANDMARKS_LIPS, LIP],
];

export class CamPreview {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
  }

  // raw = tracker.poll() 的結果；null = 還沒有資料
  draw(raw, video, mirror) {
    const { canvas: c, ctx: g } = this;
    const h = Math.round((WIDTH * (video.videoHeight || 3)) / (video.videoWidth || 4));
    if (c.width !== WIDTH || c.height !== h) {
      c.width = WIDTH;
      c.height = h;
    }
    g.fillStyle = '#101016';
    g.fillRect(0, 0, WIDTH, h);
    if (!raw?.face) {
      g.fillStyle = '#9a9aab';
      g.font = '26px system-ui, "Microsoft JhengHei", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(raw ? '沒有偵測到臉' : '準備中…', WIDTH / 2, h / 2);
      return;
    }
    const P = raw.landmarks;
    const X = (p) => (mirror ? 1 - p.x : p.x) * WIDTH;
    g.lineWidth = 2;
    g.lineCap = 'round';
    for (const [lines, color] of LINES) {
      g.strokeStyle = color;
      g.beginPath();
      for (const { start, end } of lines) {
        g.moveTo(X(P[start]), P[start].y * h);
        g.lineTo(X(P[end]), P[end].y * h);
      }
      g.stroke();
    }
    // 鼻子：只點幾個點，看得出臉朝哪邊
    g.fillStyle = DIM;
    for (const i of [168, 6, 197, 195, 5, 4, 1]) {
      g.beginPath();
      g.arc(X(P[i]), P[i].y * h, 2.5, 0, Math.PI * 2);
      g.fill();
    }
  }
}
