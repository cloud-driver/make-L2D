// 手機版介面：角色全螢幕、底部一排大按鈕，設定面板改成從底下拉出來。
// 電腦版完全不受影響（判斷條件在 QUERY）。
const QUERY = '(max-width: 700px), (max-width: 950px) and (max-height: 480px)';
const mq = window.matchMedia(QUERY), land = window.matchMedia('(orientation: landscape)');

export const compact = () => mq.matches;
// 用手指操作的裝置（文字說明不一樣）
export const TOUCH = window.matchMedia('(pointer: coarse)').matches;

const body = document.body;
const syncLayout = () => {
  body.classList.toggle('compact', mq.matches);
  body.classList.toggle('land', mq.matches && land.matches);
};
mq.addEventListener('change', syncLayout);
land.addEventListener('change', syncLayout);
syncLayout();

const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONS = {
  cam: icon('M3 7h11a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H3zM16 11l5-3v8l-5-3'),
  calib: icon('M12 3v4M12 17v4M3 12h4M17 12h4M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6'),
  mic: icon('M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5 11a7 7 0 0 0 14 0M12 18v3'),
  expr: icon('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M8.5 10v.5M15.5 10v.5M8 14.5c2 3 6 3 8 0'),
  view: icon('M12 4a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M5 20c0-4 3-6 7-6s7 2 7 6'),
  set: icon('M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4'),
};

export class MobileUI {
  // act = { cam, calib, mic, view, expression(id), cancel }；expressions = [{ id, name, title }]
  constructor({ el, panel, dock, strip, toast, expressions, act }) {
    this.el = el;
    this.panel = panel;
    this.toastBox = toast;
    this.btn = {};
    this.wake = null;
    const add = (key, label, onclick) => {
      const b = (this.btn[key] = el('button', { onclick }));
      b.innerHTML = ICONS[key];
      b.append(el('span', { textContent: label }));
      dock.append(b);
    };
    add('cam', '鏡頭', act.cam);
    add('calib', '校正', act.calib);
    add('mic', '麥克風', act.mic);
    add('expr', '表情', () => this.open('exprs'));
    add('view', '全身', act.view);
    add('set', '設定', () => this.open('sheet'));

    this.chips = new Map();
    for (const e of expressions) {
      const b = el('button', { textContent: e.name, title: e.title || '', onclick: () => act.expression(e.id) });
      this.chips.set(e.id, b);
      strip.append(b);
    }
    strip.append(el('button', { textContent: '取消', onclick: act.cancel }));
    // 面板最上面那一列：跳到各區塊、關閉
    this.nav = el('div', { class: 'sheet-nav' });
    this.head = el('div', { class: 'sheet-head' }, this.nav, el('button', { class: 'close', textContent: '✕', 'aria-label': '關閉設定', onclick: () => this.open('sheet') }));
  }

  // 開關設定面板（sheet）或表情列（exprs），兩個不會同時開
  open(which) {
    const on = !body.classList.contains(which);
    body.classList.remove('sheet', 'exprs');
    if (!on) return;
    body.classList.add(which);
    if (which === 'sheet') {
      this.toast('');
      this.nav.replaceChildren(...[...this.panel.querySelectorAll('h2')].map((h) =>
        this.el('button', { textContent: h.textContent.replace(/（.*/, ''), onclick: () => this.panel.scrollTo({ top: h.offsetTop - this.head.offsetHeight - 6, behavior: 'smooth' }) })));
    }
  }

  // 設定面板沒開的時候，用浮動文字顯示狀態和錯誤
  toast(text, err = false) {
    clearTimeout(this.timer);
    const show = !!text && compact() && !body.classList.contains('sheet');
    this.toastBox.classList.toggle('show', show);
    if (!show) return;
    this.toastBox.textContent = text;
    this.toastBox.classList.toggle('err', err);
    if (!text.endsWith('…')) this.timer = setTimeout(() => this.toastBox.classList.remove('show'), err ? 6000 : 3000); // 「載入中…」會留到下一個訊息
  }

  // 每秒約 12 次：按鈕的狀態
  update({ cam, camBusy, mic, micBusy, expression, full }) {
    const b = this.btn;
    b.cam.classList.toggle('on', cam);
    b.mic.classList.toggle('on', mic);
    b.cam.disabled = camBusy;
    b.mic.disabled = micBusy;
    b.calib.disabled = !cam;
    b.expr.classList.toggle('on', body.classList.contains('exprs'));
    b.set.classList.toggle('on', body.classList.contains('sheet'));
    const label = full ? '半身' : '全身';
    if (b.view.lastChild.textContent !== label) b.view.lastChild.textContent = label;
    this.chips.forEach((c, id) => c.classList.toggle('primary', id === expression));
    this.keepAwake(compact() && (cam || mic));
  }

  // 用鏡頭、麥克風的時候不要自動關螢幕
  async keepAwake(on) {
    if (!on) {
      this.wake?.release?.().catch(() => {});
      this.wake = null;
      return;
    }
    if (this.wake || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
    this.wake = {}; // 申請中
    try {
      const lock = (this.wake = await navigator.wakeLock.request('screen'));
      lock.addEventListener('release', () => this.wake === lock && (this.wake = null)); // 切到別的 App 再回來，會重新申請
    } catch {
      // 省電模式會拒絕；不重試，不影響使用
    }
  }
}
