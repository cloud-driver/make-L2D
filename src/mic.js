// 麥克風嘴型：聽聲音的大小來開合嘴巴，不開鏡頭也能說話。
// 聲音只在瀏覽器裡分析，不會錄音、不會播出來、也不會上傳。
import { clamp } from './math.js';

const RANGE = 22; // 從嘴巴剛打開到全開，差幾分貝（說話時大約就是這個起伏）

export class MicMouth {
  constructor() {
    this.stream = null;
    this.onlost = null; // 麥克風被拔掉時呼叫
    this.reset();
    for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => this.ctx?.state === 'suspended' && this.ctx.resume());
  }

  get running() {
    return !!this.stream;
  }

  reset() {
    this.floor = -60; // 環境有多吵（分貝）
    this.peak = -30; // 最近說話有多大聲
    this.open = 0; // 嘴巴開合 0~1
    this.db = -100;
    this.warm = 0.5; // 剛開的前半秒先聽環境有多吵
  }

  static async list() {
    const devs = await navigator.mediaDevices.enumerateDevices();
    return devs.filter((d) => d.kind === 'audioinput');
  }

  async start(deviceId) {
    this.stop();
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: false };
    const get = (a) => navigator.mediaDevices.getUserMedia({ audio: a, video: false });
    let stream;
    try {
      stream = await get(deviceId ? { ...audio, deviceId: { exact: deviceId } } : audio);
    } catch (e) {
      if (!deviceId || e.name === 'NotAllowedError') throw e;
      stream = await get(audio); // 上次選的麥克風不在了，改用預設的
    }
    try {
      const ctx = (this.ctx = new AudioContext());
      ctx.resume().catch(() => {}); // 不等它：瀏覽器可能要等使用者點一下頁面才肯開始
      // 只聽人聲的頻率，避開冷氣的低頻、鍵盤的高頻
      const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 120 });
      const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 3500 });
      this.analyser = new AnalyserNode(ctx, { fftSize: 1024 });
      ctx.createMediaStreamSource(stream).connect(hp).connect(lp).connect(this.analyser); // 不接喇叭
    } catch (e) {
      for (const t of stream.getTracks()) t.stop();
      throw e;
    }
    this.buf = new Float32Array(this.analyser.fftSize);
    this.reset();
    this.stream = stream;
    stream.getAudioTracks()[0].addEventListener('ended', () => {
      if (this.stream !== stream) return;
      this.stop();
      this.onlost?.();
    });
  }

  stop() {
    if (this.stream) for (const t of this.stream.getTracks()) t.stop();
    this.ctx?.close().catch(() => {});
    this.stream = this.ctx = null;
    this.open = 0;
  }

  // 每一幀呼叫一次，回傳嘴巴開合 0~1
  update(dt, sensitivity = 1) {
    if (!this.running) return 0;
    this.analyser.getFloatTimeDomainData(this.buf);
    let sum = 0;
    for (const v of this.buf) sum += v * v;
    const db = (this.db = 10 * Math.log10(sum / this.buf.length + 1e-10));
    this.analyze(db, dt, sensitivity);
    return this.open;
  }

  analyze(db, dt, sensitivity) {
    // 環境音：變小聲馬上跟上，變大聲慢慢跟（說話時才不會被當成環境音）
    if (this.warm > 0) {
      this.warm -= dt;
      this.floor += (db - this.floor) * (1 - Math.exp(-dt * 8));
    } else this.floor += db < this.floor ? (db - this.floor) * (1 - Math.exp(-dt * 8)) : Math.min(db - this.floor, dt * 1.5);
    this.floor = clamp(this.floor, -75, -40);
    // 說話音量：大聲馬上跟上，小聲慢慢跟 → 講話大聲、小聲的人嘴巴都會張到差不多
    this.peak = db > this.peak ? this.peak + (db - this.peak) * (1 - Math.exp(-dt * 10)) : this.peak - dt * 1.5;
    this.peak = Math.max(this.peak, -42, this.floor + 18);
    const top = this.peak - 3 - 20 * Math.log10(sensitivity);
    const low = Math.max(top - RANGE, this.floor + 8); // 低於這個就閉嘴
    const want = clamp((db - low) / Math.max(top - low, 6), 0, 1);
    // 張嘴快、閉嘴稍慢，比較像真的在說話
    this.open += (want - this.open) * (1 - Math.exp(-dt / (want > this.open ? 0.035 : 0.07)));
    if (this.open < 0.01) this.open = 0;
  }
}
