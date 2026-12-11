// 看向滑鼠：把游標位置換成頭的角度和眼珠方向。
// 眼睛反應快、頭反應慢一點，看起來比較像真的在看東西。

export class MouseLook {
  constructor() {
    this.pos = null; // 游標在視窗裡的位置（CSS 像素）；null = 不在視窗裡
    this.leftAt = -1e9;
    this.head = { x: 0, y: 0 };
    this.eye = { x: 0, y: 0 };
    // 手指：只有按在角色畫面上才看過去（滑面板、兩指縮放時不看）
    const look = (e) => {
      if (e.pointerType === 'touch' && !(e.isPrimary && e.target.id === 'gl')) return;
      this.pos = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('pointermove', look);
    window.addEventListener('pointerdown', look);
    const leave = () => {
      if (this.pos) this.leftAt = performance.now();
      this.pos = null;
    };
    document.documentElement.addEventListener('pointerleave', leave);
    for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, (e) => e.pointerType === 'touch' && e.isPrimary && leave());
    window.addEventListener('blur', leave);
  }

  // origin = 角色雙眼中間在視窗裡的位置；reach = 大約一個頭的高度（CSS 像素）
  update(dt, origin, reach, useHead, useEyes) {
    let tx = 0, ty = 0, ex = 0, ey = 0;
    let hold = false;
    if (this.pos) {
      // 用 atan：靠近臉時反應靈敏，離很遠時慢慢趨近最大角度
      const dx = this.pos.x - origin.x, dy = origin.y - this.pos.y; // 上 = 正
      const x = (Math.atan(dx / reach) * 2) / Math.PI, y = (Math.atan(dy / reach) * 2) / Math.PI;
      tx = x;
      ty = y;
      ex = Math.max(-1, Math.min(1, x * 1.6));
      ey = Math.max(-1, Math.min(1, y * 1.6));
    } else if (performance.now() - this.leftAt < 800) {
      hold = true; // 游標剛離開視窗：先停在原本的方向，再慢慢回正
    }
    const go = (o, x, y, tau) => {
      const k = 1 - Math.exp(-dt / tau);
      o.x += (x - o.x) * k;
      o.y += (y - o.y) * k;
    };
    if (!hold || !useHead) go(this.head, useHead ? tx : 0, useHead ? ty : 0, this.pos ? 0.16 : 0.4);
    if (!hold || !useEyes) go(this.eye, useEyes ? ex : 0, useEyes ? ey : 0, this.pos ? 0.06 : 0.3);
  }

  apply(p) {
    const c = (v, m) => Math.max(-m, Math.min(m, v));
    p.angleX = c(p.angleX + this.head.x * 45, 30);
    p.angleY = c(p.angleY + this.head.y * 30, 30);
    p.bodyX = c(p.bodyX + this.head.x * 6, 10);
    p.eyeBallX = c(p.eyeBallX * (1 - Math.min(1, Math.abs(this.eye.x))) + this.eye.x, 1);
    p.eyeBallY = c(p.eyeBallY * (1 - Math.min(1, Math.abs(this.eye.y))) + this.eye.y, 1);
  }
}
