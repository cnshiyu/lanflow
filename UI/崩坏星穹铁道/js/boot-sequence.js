'use strict';

/* Industrial opening sequence: vertical load, yellow wipe, workbench reveal. */
const BootSequence = {
  async init() {
    const root = document.getElementById('bootSequence');
    const fill = document.getElementById('bootLoaderFill');
    const value = document.getElementById('bootLoaderValue');
    const number = value && value.querySelector('b');
    const loader = root && root.querySelector('.boot-loader-track');
    const elements = root && root.querySelectorAll('.boot-elem');
    const progressFill = document.getElementById('bootProgressFill');
    const progressGlow = root && root.querySelector('.boot-progress-glow');
    const hsrLogo = root && root.querySelector('.boot-hsr-logo');
    const projectLogoBottom = root && root.querySelector('.boot-project-logo-bottom');
    const contours = root && root.querySelector('.boot-contours');
    const status = document.getElementById('bootStatusCopy');
    const wipe = document.getElementById('bootYellowWipe');
    if (!root || !value || !number || !wipe) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const loadDelay = reduced ? 40 : 180;
    const loadDuration = reduced ? 520 : 2700;
    document.body.classList.add('booting');

    try {
      if (hsrLogo) hsrLogo.animate([
        { transform: 'translate3d(0,-18px,0) scale(.94)', opacity: 0 },
        { transform: 'translate3d(0,0,0) scale(1)', opacity: 1 }
      ], { duration: reduced ? 180 : 720, delay: reduced ? 0 : 140, easing: 'cubic-bezier(.16,.78,.18,1)', fill: 'both' });
      if (projectLogoBottom) projectLogoBottom.animate([
        { transform: 'translate3d(0,18px,0)', opacity: 0 },
        { transform: 'translate3d(0,0,0)', opacity: 1 }
      ], { duration: reduced ? 180 : 680, delay: reduced ? 0 : 310, easing: 'cubic-bezier(.18,.76,.2,1)', fill: 'both' });
      if (contours) contours.animate([
        { transform: 'translate3d(12px,-8px,0) scale(1.025)', opacity: .32 },
        { transform: 'translate3d(0,0,0) scale(1)', opacity: .72 }
      ], { duration: loadDuration + loadDelay, easing: 'cubic-bezier(.2,.65,.2,1)', fill: 'both' });

      await this.driveCounter({ elements, value, number, status, progressFill, progressGlow, delay: loadDelay, duration: loadDuration });
      number.textContent = '100';
      status.innerHTML = '<span>READY</span><b>工作台加载完成</b>';

      await this.pause(reduced ? 35 : 150);
      const wipeIn = wipe.animate([
        { transform: 'scaleX(0)' },
        { transform: 'scaleX(1)' }
      ], { duration: reduced ? 250 : 720, easing: 'cubic-bezier(.72,0,.18,1)', fill: 'both' });
      await wipeIn.finished;

      root.classList.add('reveal-ready');
      root.style.background = 'transparent';
      const wipeOut = wipe.animate([
        { transform: 'scaleX(1)', opacity: 1 },
        { transform: 'scaleX(1)', opacity: 0 }
      ], { duration: reduced ? 200 : 760, delay: reduced ? 20 : 110, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'both' });
      await wipeOut.finished;
    } catch (error) {
      console.warn('开屏动画已安全跳过：', error.message);
    } finally {
      root.remove();
      document.body.classList.remove('booting');
    }
  },

  driveCounter({ elements, value, number, status, progressFill, progressGlow, delay, duration }) {
    return new Promise((resolve) => {
      const started = performance.now() + delay;
      let last = -1;
      const total = elements ? elements.length : 7;
      const tick = (now) => {
        const raw = Math.max(0, Math.min(1, (now - started) / duration));
        const eased = 1 - Math.pow(1 - raw, 3.25);
        const percent = Math.min(100, Math.round(eased * 100));
        if (percent !== last) {
          last = percent;
          number.textContent = String(percent).padStart(3, '0');
          // 更新进度条宽度
          if (progressFill) progressFill.style.width = percent + '%';
          if (progressGlow) {
            progressGlow.style.right = (100 - percent) + '%';
            progressGlow.style.width = '18px';
            progressGlow.style.height = '18px';
          }
          // 兼容：如果有命途标签也同步点亮
          const litCount = Math.min(total, Math.floor((percent / 100) * total + 0.001));
          if (elements) {
            elements.forEach((el, i) => {
              el.classList.toggle('lit', i < litCount);
            });
          }
          if (percent >= 72) status.innerHTML = '<span>VERIFYING</span><b>校验本地服务与工作模块</b>';
          else if (percent >= 34) status.innerHTML = '<span>LOADING</span><b>载入研究数据与视觉系统</b>';
        }
        if (raw < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  },

  pause(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
};

window.BootSequence = BootSequence;

/*
 * 兜底保护：若开屏动画异常（如 Web Animations finished 未 resolve、
 * 页面在后台 rAF 挂起）导致开屏层未移除，将在 5 秒后强制移除，
 * 防止全屏覆盖层拦截点击导致导航无响应。
 */
setTimeout(() => {
  const root = document.getElementById('bootSequence');
  if (root) {
    root.remove();
    document.body.classList.remove('booting');
  }
}, 5000);

document.addEventListener('DOMContentLoaded', () => BootSequence.init());
