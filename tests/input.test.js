// tests/input.test.js —— 输入链路:微信触摸与浏览器指针都应换算成正确的画布逻辑坐标,
// 且一次点击只被处理一次(旧版在微信端一次点击触发两次处理,其中一次坐标还除以了 pixelRatio)。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameApp } from '../js/app.js';
import { installFakeWx } from '../scripts/fake-wx.mjs';
import { CONFIG } from '../js/config.js';

function center(app, i) {
  const p = app.renderer.layout.positions[i];
  return { x: p.x + app.renderer.layout.tw / 2, y: p.y + app.renderer.layout.th / 2 };
}

test('微信端:一次触摸 = 一次处理,点瓶选中、再点取消', () => {
  const env = installFakeWx();
  const app = new GameApp({ parent: null });
  env.step(3);
  assert.equal((env.listeners.touchstart || []).length, 1, '画布上只能有一个 touchstart 监听');
  const c = center(app, 0);
  env.tap(c.x, c.y);
  env.step(2);
  assert.equal(app.game.selected, 0);
  env.tap(c.x, c.y);
  env.step(2);
  assert.equal(app.game.selected, null);
  app.destroy();
});

test('微信端:坐标不做任何缩放(pixelRatio=3 时点击位置依然准确)', () => {
  const env = installFakeWx({ width: 390, height: 844, dpr: 3 });
  const app = new GameApp({ parent: null });
  env.step(3);
  const R = app.renderer;
  const c = center(app, 2);
  // 画布物理尺寸 = 逻辑尺寸 × 3,但触摸坐标仍是逻辑像素
  assert.equal(R.canvas.width, 390 * 3);
  env.tap(c.x, c.y);
  env.step(2);
  assert.equal(app.game.selected, 2, '应准确命中第 2 号瓶');
  app.destroy();
});

test('微信端:拖到另一瓶上松手 = 倒水', () => {
  const env = installFakeWx();
  const app = new GameApp({ parent: null });
  env.step(3);
  const a = center(app, 0);
  const emptyIdx = app.game.state.bottles.findIndex((b) => b.length === 0);
  const b = center(app, emptyIdx);
  env.touch('touchstart', a.x, a.y);
  env.step(2);
  env.touch('touchmove', (a.x + b.x) / 2, (a.y + b.y) / 2);
  env.touch('touchmove', b.x, b.y);
  env.step(2);
  env.touch('touchend', b.x, b.y);
  assert.equal(app.game.state.moves, 1, '拖拽松手后应完成一次倒水');
  assert.equal(app.game.inputLocked, true, '倒水动画期间锁定输入');
  app.destroy();
});

test('微信端:倒水动画期间忽略点按,动画结束后解锁', () => {
  const env = installFakeWx();
  const app = new GameApp({ parent: null });
  env.step(3);
  const a = center(app, 0);
  const emptyIdx = app.game.state.bottles.findIndex((b) => b.length === 0);
  const b = center(app, emptyIdx);
  env.tap(a.x, a.y);
  env.tap(b.x, b.y);
  env.tap(b.x, b.y); // 动画中再点
  env.step(2);
  assert.equal(app.game.state.moves, 1);
  assert.equal(app.game.selected, null, '动画期间的点按不应选中任何瓶子');
  env.step(90);
  assert.equal(app.game.inputLocked, false);
  app.destroy();
});

test('微信端:前期零广告模式撤销按钮免费不限次,不弹广告也不扣额度', () => {
  const env = installFakeWx();
  const app = new GameApp({ parent: null });
  env.step(3);
  const a = center(app, 0);
  const emptyIdx = app.game.state.bottles.findIndex((b) => b.length === 0);
  const b = center(app, emptyIdx);
  env.tap(a.x, a.y);
  env.tap(b.x, b.y);
  env.step(90);
  assert.equal(app.game.state.moves, 1);
  const undoBtn = app.renderer.buttons.filter((x) => x.id === 'undo')[0];
  env.tap(undoBtn.x + undoBtn.w / 2, undoBtn.y + undoBtn.h / 2);
  env.step(2);
  assert.equal(app.game.state.moves, 0, '点击撤销后回到上一步');
  assert.equal(app.game.undoUnlimited, true);
  assert.equal(app.game.undoRemaining, CONFIG.freeUndosPerLevel, '不限次模式不扣免费计数');
  assert.deepEqual(env.toasts, [], '全程不应出现广告相关提示');
  app.destroy();
});

// ---- 浏览器端的指针坐标换算 ----

test('浏览器端:画布被 CSS 缩放时,点击坐标按比例换算回逻辑坐标', async () => {
  delete globalThis.wx; // 前面的用例装了模拟微信环境,这里要切回浏览器分支
  assert.equal(typeof globalThis.wx, 'undefined', '此用例应在非微信环境下运行');
  const { bindPointer } = await import('../js/adapter.js');
  const handlers = { down: null, move: null, up: null };
  const rec = {};
  const map = {};
  const canvas = {
    addEventListener(type, fn) { map[type] = fn; },
    removeEventListener() {},
    setPointerCapture() {},
    // 画布逻辑尺寸 400×800,但在页面上只显示为 200×400,且位于 (100, 50)
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 400 })
  };
  bindPointer(canvas, {
    down: (p) => { rec.down = p; },
    move: (p) => { rec.move = p; },
    up: (p) => { rec.up = p; }
  }, () => ({ width: 400, height: 800 }));
  const ev = (x, y) => ({ clientX: x, clientY: y, pointerId: 1, preventDefault() {} });
  map.pointerdown(ev(200, 250));
  map.pointermove(ev(300, 450));
  map.pointerup(ev(300, 450));
  assert.deepEqual(rec.down, { x: 200, y: 400 }, '显示尺寸的一半处 = 逻辑尺寸的一半处');
  assert.deepEqual(rec.move, { x: 400, y: 800 });
  assert.deepEqual(rec.up, { x: 400, y: 800 });
});
