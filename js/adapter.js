// js/adapter.js —— 平台适配层:游戏代码只碰这里,不直接碰 wx/window/DOM。
// 同一份代码在 微信小游戏(wx) 与 浏览器(web) 双端运行。
// —— web:用 window/document/localStorage/requestAnimationFrame
// —— wx :用 wx 全局对象(wx.createCanvas / wx.getWindowInfo / wx.createWebAudioContext 等)

// 平台判定:有小游戏画布创建 API 即微信环境。
// 注意:不能用「window 不存在」来判——微信开发者工具模拟器跑在 WebView 里,
// window 也存在;真机才没有 window。只有 wx.createCanvas 是真·小游戏独有 API。
export function isWechat() {
  return typeof wx !== 'undefined' && typeof wx.createCanvas === 'function';
}

// 安全区内边距(iPhone 刘海/底部指示条)
function safeInsets(info) {
  let top = 0;
  let bottom = 0;
  const safe = info && info.safeArea;
  if (safe && info.screenHeight) {
    top = Math.max(0, safe.top || 0);
    bottom = Math.max(0, info.screenHeight - safe.bottom);
  }
  return { top, bottom };
}

// 窗口尺寸(逻辑像素)
export function getWindowSize() {
  if (isWechat()) {
    let info = {};
    try {
      info = (wx.getWindowInfo ? wx.getWindowInfo() : null) || (wx.getSystemInfoSync ? wx.getSystemInfoSync() : {});
    } catch (e) {
      info = {};
    }
    const safe = safeInsets(info);
    return {
      width: info.windowWidth || 375,
      height: info.windowHeight || 667,
      dpr: info.pixelRatio || 1,
      safeTop: safe.top,
      safeBottom: safe.bottom
    };
  }
  if (typeof window !== 'undefined') {
    return { width: window.innerWidth || 375, height: window.innerHeight || 667, dpr: window.devicePixelRatio || 1, safeTop: 0, safeBottom: 0 };
  }
  // Node/测试环境兜底
  return { width: 375, height: 667, dpr: 1, safeTop: 0, safeBottom: 0 };
}

// 舞台尺寸:画布应当占用的逻辑宽高。
// 微信:整个窗口。web:优先取容器元素(parent)的实际尺寸,这样桌面浏览器里居中的窄舞台
// 也能和画布逻辑尺寸一一对应(否则画面被拉伸、点击位置错位)。
export function getStageSize(parent) {
  if (isWechat() || !parent) return getWindowSize();
  const win = getWindowSize();
  const w = parent.clientWidth || win.width;
  const h = parent.clientHeight || win.height;
  return { width: w, height: h, dpr: win.dpr, safeTop: 0, safeBottom: 0 };
}

// 轻提示
export function toast(msg) {
  if (isWechat()) {
    if (!wx.showToast) return;
    wx.showToast({ title: String(msg), icon: 'none', duration: 1600 });
    return;
  }
  // web:复用 main.js 注入的 __wsToast,兜底用自带
  if (typeof window !== 'undefined' && window.__wsToast) {
    window.__wsToast(msg);
    return;
  }
  try {
    const el = document.createElement('div');
    el.textContent = msg;
    if (document.body) document.body.appendChild(el);
    setTimeout(() => el.remove(), 1600);
  } catch (e) {}
}

// 存储适配(Node 环境用内存 map 兜底,便于测试)
const _memStore = new Map();
export const storage = {
  get(key, defVal) {
    try {
      if (isWechat()) {
        const v = wx.getStorageSync(key);
        return v === '' || v === null || v === undefined ? defVal : v;
      }
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        if (raw === null) return defVal;
        return JSON.parse(raw);
      }
      // Node 兜底
      return _memStore.has(key) ? _memStore.get(key) : defVal;
    } catch (e) {
      return defVal;
    }
  },
  set(key, val) {
    try {
      if (isWechat()) {
        wx.setStorageSync(key, val);
        return;
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(val));
        return;
      }
      _memStore.set(key, val);
    } catch (e) {}
  }
};

// 请求动画帧
let _tick = 0;
export function raf(cb) {
  if (isWechat()) {
    if (wx.requestAnimationFrame) {
      wx.requestAnimationFrame(cb);
      return _tick++;
    }
    setTimeout(() => cb(Date.now()), 16);
    return _tick++;
  }
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(cb);
  }
  return setTimeout(() => cb(Date.now()), 16);
}

// AudioContext 适配
export function getAudioContext() {
  try {
    if (isWechat()) {
      if (wx.createWebAudioContext) return wx.createWebAudioContext();
      return null; // 无 WebAudio 则音效静默降级,不影响游戏
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    return AC ? new AC() : null;
  } catch (e) {
    return null;
  }
}

// Canvas 适配:创建宽 w×高 h(逻辑像素)的 canvas,返回 {canvas, ctx, dpr}
// 物理像素 = 逻辑像素 × dpr,并把变换矩阵设为 dpr,之后所有绘制都用逻辑坐标。
export function createCanvas(parent, w, h) {
  let dpr = 1;
  try {
    if (isWechat()) {
      const c = wx.createCanvas(); // 首屏 canvas
      const info = wx.getSystemInfoSync ? wx.getSystemInfoSync() : {};
      dpr = info.pixelRatio || 1;
      applyCanvasSize(c, w, h, dpr);
      return { canvas: c, ctx: c.getContext('2d'), dpr };
    }
    if (typeof document === 'undefined') {
      // Node/无 DOM 兜底:返回占位对象
      return { canvas: null, ctx: null, dpr: 1 };
    }
    // web:复用页面里已有的 canvas(id=game),没有则新建
    let canvas = document.getElementById('game');
    if (!canvas) canvas = document.createElement('canvas');
    if (parent && typeof parent.appendChild === 'function' && canvas.parentNode !== parent) {
      parent.appendChild(canvas);
    }
    dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    applyCanvasSize(canvas, w, h, dpr);
    return { canvas, ctx: canvas.getContext('2d'), dpr };
  } catch (e) {
    return { canvas: null, ctx: null, dpr: 1 };
  }
}

function applyCanvasSize(canvas, w, h, dpr) {
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  if (canvas.style) {
    canvas.style.width = Math.floor(w) + 'px';
    canvas.style.height = Math.floor(h) + 'px';
  }
  const ctx = canvas.getContext('2d');
  if (ctx && ctx.setTransform) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// 尺寸变化时重设画布(保留已有 ctx)
export function resizeCanvas(canvas, ctx, w, h, dpr) {
  if (!canvas) return;
  applyCanvasSize(canvas, w, h, dpr || 1);
  if (ctx && ctx.setTransform) ctx.setTransform(dpr || 1, 0, 0, dpr || 1, 0, 0);
}

// ---- 指针输入 ----
// 双端统一的指针事件。回调收到的是"画布逻辑坐标",与绘制坐标同一坐标系。
// 这是唯一的输入入口:微信端不要再在 game.js 里另挂触摸监听(旧版正是因为
// game.js 和 app 各挂了一个,一次点击被处理两遍,且其中一个还错误地把坐标除以了 pixelRatio)。
export function bindPointer(canvas, handlers, getSize) {
  if (!canvas) return function () {};
  const down = handlers.down || function () {};
  const move = handlers.move || function () {};
  const up = handlers.up || function () {};

  if (isWechat()) {
    // 微信小游戏的 touch 坐标本身就是逻辑像素,不需要任何换算
    const pt = (t) => ({ x: t.clientX, y: t.clientY });
    const onStart = (e) => {
      const t = (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]);
      if (t) down(pt(t));
    };
    const onMove = (e) => {
      const t = e.touches && e.touches[0];
      if (t) move(pt(t));
    };
    const onEnd = (e) => {
      const t = e.changedTouches && e.changedTouches[0];
      if (t) up(pt(t));
    };
    const onCancel = (e) => onEnd(e);
    // 真机小游戏的 canvas 不支持 DOM 式 addEventListener('touchstart'),
    // 必须用全局触摸事件 wx.onTouchStart(真机/模拟器都支持,行为一致)。
    if (typeof wx.onTouchStart === 'function') {
      wx.onTouchStart(onStart);
      if (wx.onTouchMove) wx.onTouchMove(onMove);
      if (wx.onTouchEnd) wx.onTouchEnd(onEnd);
      if (wx.onTouchCancel) wx.onTouchCancel(onCancel);
      return function () {
        if (wx.offTouchStart) wx.offTouchStart(onStart);
        if (wx.offTouchMove) wx.offTouchMove(onMove);
        if (wx.offTouchEnd) wx.offTouchEnd(onEnd);
        if (wx.offTouchCancel) wx.offTouchCancel(onCancel);
      };
    }
    // 兜底:个别环境无全局触摸 API 时退回 canvas DOM 事件
    canvas.addEventListener('touchstart', onStart);
    canvas.addEventListener('touchmove', onMove);
    canvas.addEventListener('touchend', onEnd);
    canvas.addEventListener('touchcancel', onCancel);
    return function () {
      if (canvas.removeEventListener) {
        canvas.removeEventListener('touchstart', onStart);
        canvas.removeEventListener('touchmove', onMove);
        canvas.removeEventListener('touchend', onEnd);
        canvas.removeEventListener('touchcancel', onCancel);
      }
    };
  }

  // web:用 Pointer Events(鼠标/触摸/触控笔统一)。clientXY 是 CSS 像素,
  // 要按"画布逻辑尺寸 / 实际显示尺寸"换算,这样画布被 CSS 缩放过也能点准。
  const toLocal = (e) => {
    const size = getSize ? getSize() : getWindowSize();
    const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : { left: 0, top: 0, width: size.width, height: size.height };
    const rw = rect.width || size.width;
    const rh = rect.height || size.height;
    return { x: (e.clientX - rect.left) * size.width / rw, y: (e.clientY - rect.top) * size.height / rh };
  };
  const onDown = (e) => {
    if (e.preventDefault) e.preventDefault();
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    }
    down(toLocal(e));
  };
  const onMove = (e) => {
    move(toLocal(e));
  };
  const onUp = (e) => {
    up(toLocal(e));
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  return function () {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
  };
}

// 尺寸变化通知
export function onResize(cb) {
  if (isWechat()) {
    if (wx.onWindowResize) {
      try { wx.onWindowResize(cb); } catch (e) {}
    }
    return;
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('resize', cb);
    window.addEventListener('orientationchange', cb);
  }
}

// 轻震动(设备支持时)
export function vibrate() {
  try {
    if (isWechat()) {
      if (wx.vibrateShort) wx.vibrateShort({ type: 'light' });
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(8);
  } catch (e) {}
}

// 通用 HTTP 请求(上报统计用;微信用 wx.request,web 用 fetch)
export function httpRequest({ url, method = 'POST', data = {}, headers = {}, success, fail }) {
  const done = (ok, res) => (ok ? (success && success(res)) : (fail && fail(res)));
  try {
    if (isWechat()) {
      if (!wx.request) { done(false, { errMsg: 'no wx.request' }); return; }
      wx.request({
        url,
        method,
        data,
        header: Object.assign({ 'content-type': 'application/json' }, headers),
        success: (res) => done(true, res),
        fail: (err) => done(false, err)
      });
      return;
    }
    if (typeof fetch !== 'function') { done(false, { errMsg: 'no fetch' }); return; }
    fetch(url, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
      body: JSON.stringify(data)
    }).then((r) => done(true, { statusCode: r.status })).catch((e) => done(false, e));
  } catch (e) {
    done(false, e);
  }
}
