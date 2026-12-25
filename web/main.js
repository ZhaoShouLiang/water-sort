// web/main.js —— 浏览器入口:装配 GameApp,提供 toast 与运行时错误显示。
import { GameApp } from '../js/app.js';

// 运行时错误显示在屏幕底部,方便定位问题(正常情况下不可见)
window.addEventListener('error', (e) => showError(e.message || (e.error && e.error.message) || String(e)));
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason;
  showError((r && r.message) || String(r));
});

function showError(msg) {
  let el = document.getElementById('error');
  if (!el) {
    el = document.createElement('div');
    el.id = 'error';
    document.body.appendChild(el);
  }
  el.textContent = String(msg).slice(0, 300);
}

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
}
window.__wsToast = toast;

window.addEventListener('DOMContentLoaded', () => {
  const stage = document.getElementById('stage');
  // 挂到 window 上方便调试:__wsApp.game / __wsApp.renderer
  window.__wsApp = new GameApp({ parent: stage });
});
