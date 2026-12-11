// 視訊臉部追蹤：MediaPipe Face Landmarker → 頭部角度＋52 種表情數值 → 模型參數
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { OneEuro, clamp, smoothstep } from './math.js';

const RAD = 180 / Math.PI;

// 從 4x4 轉換矩陣取出 yaw / pitch / roll（度）。
// 資料可能是行優先或列優先：看位移（z 很大）放在哪裡自動判斷。
function matrixToEuler(d) {
  const colMajor = Math.abs(d[14]) >= Math.abs(d[11]);
  const r = (i, j) => (colMajor ? d[j * 4 + i] : d[i * 4 + j]);
  const pitch = Math.asin(clamp(-r(1, 2), -1, 1));
  const yaw = Math.atan2(r(0, 2), r(2, 2));
  const roll = Math.atan2(r(1, 0), r(1, 1));
  return { yaw: yaw * RAD, pitch: pitch * RAD, roll: roll * RAD };
}

export class FaceTracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.stream = null;
    this.lastVideoTime = -1;
    this.loading = null;
  }

  load() {
    this.loading ||= (async () => {
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: '/mediapipe/face_landmarker.task', delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      try {
        this.landmarker = await FaceLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch {
        this.landmarker = await FaceLandmarker.createFromOptions(fileset, opts('CPU'));
      }
    })();
    return this.loading;
  }

  static async listCameras() {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'videoinput');
  }

  get running() {
    return !!this.stream;
  }

  async start(deviceId) {
    await this.load();
    this.stop();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        facingMode: deviceId ? undefined : 'user', // 手機預設用前鏡頭
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 60 },
      },
    });
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  stop() {
    if (this.stream) for (const tr of this.stream.getTracks()) tr.stop();
    this.stream = null;
    this.video.srcObject = null;
    this.lastVideoTime = -1;
  }

  // 有新畫面才偵測；回傳 null 表示沒有新資料
  poll(nowMs) {
    if (!this.running || !this.landmarker || this.video.readyState < 2) return null;
    if (this.video.currentTime === this.lastVideoTime) return null;
    this.lastVideoTime = this.video.currentTime;
    const res = this.landmarker.detectForVideo(this.video, nowMs);
    if (!res.faceLandmarks?.length || !res.faceBlendshapes?.length) return { face: false };
    const bs = {};
    for (const c of res.faceBlendshapes[0].categories) bs[c.categoryName] = c.score;
    const m = res.facialTransformationMatrixes?.[0]?.data;
    const angles = m ? matrixToEuler(m) : { yaw: 0, pitch: 0, roll: 0 };
    return { face: true, ...angles, bs, landmarks: res.faceLandmarks[0] };
  }
}

export const MAPPER_DEFAULTS = {
  mirror: true, // 像照鏡子一樣
  sensitivity: 1.2, // 頭部角度倍率
  smoothing: 0.5, // 0 = 最靈敏，1 = 最平滑
  bodyFollow: 0.35, // 身體跟著頭動的比例
  eyeSync: true, // 兩眼差不多時一起眨，避免誤判成眨單眼
  invertX: false,
  invertY: false,
  invertZ: false,
  swapEyes: false,
};

// 把追蹤結果轉成模型參數（含校正、平滑）
export class FaceMapper {
  constructor(settings) {
    this.s = settings;
    this.calib = { yaw: 0, pitch: 0, roll: 0, blinkL: 0.05, blinkR: 0.05, jaw: 0.02 };
    this.filters = {};
    this.out = null;
  }

  f(name, minCutoff, beta) {
    let fl = this.filters[name];
    if (!fl) fl = this.filters[name] = new OneEuro(minCutoff, beta);
    fl.minCutoff = minCutoff;
    fl.beta = beta;
    return fl;
  }

  calibrate(raw) {
    if (!raw?.face) return false;
    const bs = raw.bs;
    this.calib = {
      yaw: raw.yaw,
      pitch: raw.pitch,
      roll: raw.roll,
      blinkL: bs.eyeBlinkLeft ?? 0.05,
      blinkR: bs.eyeBlinkRight ?? 0.05,
      jaw: bs.jawOpen ?? 0.02,
    };
    return true;
  }

  reset() {
    for (const f of Object.values(this.filters)) f.reset();
  }

  map(raw, dt) {
    const s = this.s, c = this.calib, bs = raw.bs;
    const g = (k) => bs[k] ?? 0;
    const sens = s.sensitivity;
    const mir = s.mirror ? -1 : 1;

    // 頭部角度（模型的 angleX > 0 = 臉轉向畫面右邊）
    let angleX = (raw.yaw - c.yaw) * sens * mir * (s.invertX ? -1 : 1);
    let angleY = -(raw.pitch - c.pitch) * sens * (s.invertY ? -1 : 1);
    let angleZ = (raw.roll - c.roll) * sens * -mir * (s.invertZ ? -1 : 1);

    // 眼睛：鏡像時，你的右眼 → 畫面右邊 → 模型的左眼
    let userL = 1 - smoothstep(c.blinkL + 0.1, c.blinkL + 0.48, g('eyeBlinkLeft'));
    let userR = 1 - smoothstep(c.blinkR + 0.1, c.blinkR + 0.48, g('eyeBlinkRight'));
    let eyeL = s.mirror ? userR : userL;
    let eyeR = s.mirror ? userL : userR;
    if (s.swapEyes) [eyeL, eyeR] = [eyeR, eyeL];
    if (s.eyeSync && Math.abs(eyeL - eyeR) < 0.35) eyeL = eyeR = (eyeL + eyeR) / 2;

    // 視線：看向「你自己的左邊」
    const gazeSubjectLeft = (g('eyeLookOutLeft') + g('eyeLookInRight') - g('eyeLookInLeft') - g('eyeLookOutRight')) / 2;
    // 鏡像時「你的左邊」在畫面左邊；eyeBallX > 0 = 看向畫面右邊
    const eyeBallX = clamp(gazeSubjectLeft * 2.2 * mir, -1, 1);
    const eyeBallY = clamp(((g('eyeLookUpLeft') + g('eyeLookUpRight')) - (g('eyeLookDownLeft') + g('eyeLookDownRight'))) * 1.4, -1, 1);

    const mouthOpen = clamp((g('jawOpen') - c.jaw) / 0.38, 0, 1);
    const smile = (g('mouthSmileLeft') + g('mouthSmileRight')) / 2;
    const frown = (g('mouthFrownLeft') + g('mouthFrownRight')) / 2;
    const mouthForm = clamp((smile - frown) * 2.2 - 0.05, -1, 1);

    const browUser = (side) =>
      clamp((g('browInnerUp') * 0.5 + g(`browOuterUp${side}`) * 0.7 - g(`browDown${side}`) * 0.9) * 1.8, -1, 1);
    let browL = s.mirror ? browUser('Right') : browUser('Left');
    let browR = s.mirror ? browUser('Left') : browUser('Right');

    // 平滑
    const sm = s.smoothing;
    const aCut = 3.5 - sm * 3.1, aBeta = 0.06 - sm * 0.05;
    angleX = this.f('ax', aCut, aBeta).filter(clamp(angleX, -30, 30), dt);
    angleY = this.f('ay', aCut, aBeta).filter(clamp(angleY, -30, 30), dt);
    angleZ = this.f('az', aCut, aBeta).filter(clamp(angleZ, -30, 30), dt);
    const eCut = 8 - sm * 4;
    eyeL = this.f('el', eCut, 0.2).filter(eyeL, dt);
    eyeR = this.f('er', eCut, 0.2).filter(eyeR, dt);
    const gCut = 4 - sm * 2.5;
    const ebx = this.f('ebx', gCut, 0.5).filter(eyeBallX, dt);
    const eby = this.f('eby', gCut, 0.5).filter(eyeBallY, dt);
    const mCut = 7 - sm * 4;
    const mo = this.f('mo', mCut, 0.5).filter(mouthOpen, dt);
    const mf = this.f('mf', mCut * 0.6, 0.2).filter(mouthForm, dt);
    browL = this.f('bl', gCut, 0.3).filter(browL, dt);
    browR = this.f('br', gCut, 0.3).filter(browR, dt);

    const bf = s.bodyFollow;
    this.out = {
      angleX,
      angleY,
      angleZ,
      bodyX: clamp(angleX * bf, -10, 10),
      bodyY: clamp(angleY * bf * 0.5, -10, 10),
      bodyZ: clamp(angleZ * bf * 0.6, -10, 10),
      eyeLOpen: clamp(eyeL, 0, 1),
      eyeROpen: clamp(eyeR, 0, 1),
      eyeBallX: ebx,
      eyeBallY: eby,
      browL,
      browR,
      mouthOpen: clamp(mo, 0, 1),
      mouthForm: clamp(mf, -1, 1),
    };
    return this.out;
  }
}
