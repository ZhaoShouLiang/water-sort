// scripts/fake-wx.mjs —— 最小化的"微信小游戏运行环境"模拟(不做真实渲染)。
// 用途:
//   1. 构建后对打包产物 wxbuild/game.bundle.js 做冒烟测试(走的就是 game.js 那条加载路径);
//   2. 单元测试里验证微信入口的输入链路;
//   3. scripts/snapshot.mjs 录制每帧的绘制指令,回放到浏览器里生成预览图。
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// 生成一个"记录型" 2D 上下文:任何方法调用都记录到 ops,任何属性赋值也记录到 ops。
// 不记录(record 为空)时就是一个只记录不报错的空实现。
function makeCtx(ops) {
  const state = {};
  const fns = new Map();
  return new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop !== 'string') return undefined;
      if (!fns.has(prop)) {
        fns.set(prop, (...args) => {
          if (ops) ops.push({ m: prop, a: args });
          if (prop === 'measureText') {
            const s = String(args[0]);
            const fontStr = String(target.font || '16px sans-serif');
            const m = fontStr.match(/(\d+(?:\.\d+)?)px/);
            const size = m ? parseFloat(m[1]) : 16;
            let w = 0;
            for (const ch of s) w += ch.charCodeAt(0) > 255 ? size : size * 0.56;
            return { width: w };
          }
          if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
            const g = { __g: prop, args, stops: [] };
            g.addColorStop = (offset, color) => {
              g.stops.push([offset, color]);
            };
            return g;
          }
          return undefined;
        });
      }
      return fns.get(prop);
    },
    set(target, prop, value) {
      if (ops) ops.push({ s: prop, v: value });
      target[prop] = value;
      return true;
    }
  });
}

// 创建模拟环境。返回 {wx, canvas, ops, listeners, toasts, store, step, touch, tap}
export function createFakeWx({ width = 375, height = 667, dpr = 2, record = false } = {}) {
  const ops = [];
  const listeners = {};
  const rafQueue = [];
  const toasts = [];
  const store = new Map();
  const shareMenuCalls = [];
  const shareCalls = [];
  const shareHandlers = [];
  const launchState = { query: {} };
  const ctx = makeCtx(record ? ops : null);
  let now = 1000;

  const canvas = {
    width: 0,
    height: 0,
    style: {},
    getContext: () => ctx,
    addEventListener(type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    }
  };

  const wx = {
    createCanvas: () => canvas,
    getSystemInfoSync: () => ({
      windowWidth: width,
      windowHeight: height,
      pixelRatio: dpr,
      screenHeight: height,
      safeArea: { top: 0, bottom: height }
    }),
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => store.set(k, v),
    showToast: (o) => toasts.push(o.title),
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    vibrateShort: () => {},
    onWindowResize: () => {},
    showShareMenu: (o) => { shareMenuCalls.push(o); },
    onShareAppMessage: (fn) => { shareHandlers.push(fn); },
    offShareAppMessage: (fn) => {
      const i = shareHandlers.indexOf(fn);
      if (i >= 0) shareHandlers.splice(i, 1);
    },
    shareAppMessage: (o) => { shareCalls.push(o); },
    getLaunchOptionsSync: () => ({ query: Object.assign({}, launchState.query) })
  };

  // 推进 frames 帧,每帧 ms 毫秒(执行所有挂起的 requestAnimationFrame 回调)
  function step(frames, ms) {
    const dt = ms || 16;
    for (let i = 0; i < (frames || 1); i++) {
      const q = rafQueue.splice(0);
      now += dt;
      for (let j = 0; j < q.length; j++) q[j](now);
    }
  }

  // 派发一次触摸事件(坐标为逻辑像素,与微信真机一致)
  function touch(type, x, y) {
    const t = { clientX: x, clientY: y, identifier: 1 };
    const e = { changedTouches: [t], touches: type === 'touchend' || type === 'touchcancel' ? [] : [t], preventDefault() {} };
    const list = listeners[type] || [];
    for (let i = 0; i < list.length; i++) list[i](e);
  }

  // 完整地点一下
  function tap(x, y) {
    touch('touchstart', x, y);
    touch('touchend', x, y);
  }

  return { wx, canvas, ctx, ops, listeners, toasts, store, step, touch, tap, shareMenuCalls, shareCalls, shareHandlers, launchState };
}

// 把模拟环境装到全局 wx 上(让 adapter 的 isWechat() 走微信分支)
export function installFakeWx(opts) {
  const env = createFakeWx(opts);
  globalThis.wx = env.wx;
  return env;
}

// 冒烟测试:像 game.js 那样加载打包产物,并在模拟环境里完整玩通一关。
// 返回统计信息;任何断言失败都会抛错。
export async function smokeTestBundle(bundlePath, { solve }) {
  const env = installFakeWx();
  const before = globalThis.GameApp;
  delete globalThis.GameApp;
  const req = createRequire(import.meta.url);
  req(bundlePath);

  const fail = (msg) => {
    throw new Error('[bundle smoke test] ' + msg);
  };
  const isDoneArray = (b) => b.length === 4 && b.every((x) => x === b[0]);
  if (typeof globalThis.GameApp !== 'function') fail('bundle 没有把 GameApp 挂到 globalThis');
  const app = new globalThis.GameApp({ parent: null });
  env.step(5);

  const R = app.renderer;
  const G = app.game;
  const center = (i) => {
    const p = R.layout.positions[i];
    return { x: p.x + R.layout.tw / 2, y: p.y + R.layout.th / 2 };
  };

  // 画布上只能有一个触摸监听 —— 旧版的 bug 就是这里被挂了多个
  const touchListeners = (env.listeners.touchstart || []).length;
  if (touchListeners !== 1) fail('canvas touchstart 监听数应为 1,实际 ' + touchListeners);

  // 点第一支试管 → 应当被选中
  const p0 = center(0);
  env.tap(p0.x, p0.y);
  env.step(3);
  if (G.selected !== 0) fail('点击试管 0 后未被选中,selected=' + G.selected);

  // 取消选择
  env.tap(p0.x, p0.y);
  env.step(2);
  if (G.selected !== null) fail('再次点击试管 0 后应取消选中');

  // 按求解器给出的解法,用"真实触摸"倒完每一滴
  const res = solve(G.state.bottles, 3000000);
  if (!res) fail('第 1 关无解?');
  let lastTo = -1;
  for (let i = 0; i < res.moves.length; i++) {
    const mv = res.moves[i];
    const a = center(mv.from);
    const b = center(mv.to);
    env.tap(a.x, a.y);
    env.step(2);
    env.tap(b.x, b.y);
    if (!G.inputLocked) fail('第 ' + (i + 1) + ' 步没有触发倒水(动画未启动)');
    env.step(90); // 动画约 0.8s,90 帧足够结束
    if (G.inputLocked) fail('第 ' + (i + 1) + ' 步后输入仍被锁住');
    lastTo = mv.to;
  }
  if (!G.won) fail('按解法走完后没有判胜');
  if (!isDoneArray(G.state.bottles[lastTo])) fail('最后被倒入的瓶子应当已装满同色');
  if (G.state.moves !== res.moves.length) fail('步数不符');
  const moves = G.state.moves;

  // 过关面板出现,点击"下一关"
  env.step(120);
  if (!R.win) fail('过关后没有出现过关面板');
  const next = R.buttons.filter((b) => b.id === 'next')[0];
  if (!next) fail('过关面板缺少"下一关"按钮');
  env.tap(next.x + next.w / 2, next.y + next.h / 2);
  env.step(3);
  if (G.levelIndex !== 1) fail('点击下一关后没有进入第 2 关,levelIndex=' + G.levelIndex);
  if (R.win) fail('进入新关卡后过关面板没有关闭');

  const summary = { moves, touchListeners, toasts: env.toasts.slice() };
  app.destroy();
  if (before === undefined) delete globalThis.GameApp;
  else globalThis.GameApp = before;
  return summary;
}

// 供脚本直接运行:node scripts/fake-wx.mjs <bundle>
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { solve } = await import('../js/core/solver.js');
  const out = await smokeTestBundle(process.argv[2], { solve });
  console.log('bundle smoke test passed', JSON.stringify(out));
}
