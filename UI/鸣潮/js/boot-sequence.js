'use strict';

/* 鸣潮官网风格开场：播放官方 opening video（纯黑 · 细线 → 鸣潮 logo），
   播放结束 / 点击 SKIP 后用黑色横向擦幕进入工作台。
   仅「鸣潮」主题使用，与其它主题的计数式开屏互不影响。 */
const BootSequence = {
  _finished: false,

  async init() {
    const root = document.getElementById('bootSequence');
    const video = document.getElementById('bootVideo');
    const wipe = document.getElementById('bootYellowWipe');
    if (!root || !wipe) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.body.classList.add('booting');

    const skipBtn = document.getElementById('bootSkip');
    const done = () => { if (!this._finished) { this._finished = true; this.leave(root, wipe, reduced); } };

    if (skipBtn) skipBtn.addEventListener('click', done);

    if (!video) { done(); return; }

    video.muted = true;
    const timer = setTimeout(done, 6500);   // 兜底：约 4s 视频，留足余量
    const clear = () => clearTimeout(timer);
    video.addEventListener('ended', () => { clear(); done(); }, { once: true });
    video.addEventListener('error', () => { clear(); done(); }, { once: true });

    try {
      await video.play();
    } catch (e) {
      /* 自动播放被拦截或解码失败时直接进入 */
      clear();
      done();
    }
  },

  async leave(root, wipe, reduced) {
    try {
      const wipeIn = wipe.animate([
        { transform: 'scaleX(0)' },
        { transform: 'scaleX(1)' }
      ], { duration: reduced ? 220 : 640, easing: 'cubic-bezier(.72,0,.18,1)', fill: 'both' });
      await wipeIn.finished;

      root.classList.add('reveal-ready');
      root.style.background = 'transparent';
      const wipeOut = wipe.animate([
        { transform: 'scaleX(1)', opacity: 1 },
        { transform: 'scaleX(1)', opacity: 0 }
      ], { duration: reduced ? 180 : 620, delay: reduced ? 10 : 90, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'both' });
      await wipeOut.finished;
    } catch (error) {
      console.warn('开屏动画已安全跳过：', error && error.message);
    } finally {
      root.remove();
      document.body.classList.remove('booting');
    }
  }
};

window.BootSequence = BootSequence;

/* 兜底：视频或动画异常时 7 秒强制移除覆盖层，防止拦截点击。 */
setTimeout(() => {
  const root = document.getElementById('bootSequence');
  if (root) {
    root.remove();
    document.body.classList.remove('booting');
  }
}, 7000);

document.addEventListener('DOMContentLoaded', () => BootSequence.init());
