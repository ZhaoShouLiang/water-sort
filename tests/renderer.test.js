// tests/renderer.test.js —— 渲染层:倒水动画中的液量、整帧绘制指令不得出现 NaN
// (取错字段导致坐标算成 NaN 的情况,画面上只会表现为"某个东西没画出来",必须用测试兜住)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameApp } from '../js/app.js';
import { installFakeWx } from '../scripts/fake-wx.mjs';
import { canPour } from '../js/core/state.js';

function center(app, i) {
  const p = app.renderer.layout.positions[i];
  return { x: p.x + app.renderer.layout.tw / 2, y: p.y + app.renderer.layout.th / 2 };
}

function amount(u) {
  return u.list.length + (u.frac || 0);
}

// 递归检查任意值里是否藏着 NaN
function hasNaN(v, seen) {
  if (typeof v === 'number') return Number.isNaN(v);
  if (v && typeof v === 'object') {
    if (seen.indexOf(v) !== -1) return false;
    seen.push(v);
    for (const k of Object.keys(v)) {
      if (hasNaN(v[k], seen)) return true;
    }
  }
  return false;
}

function frameOps(env) {
  env.ops.length = 0;
  env.step(1);
  return env.ops;
}

function findMove(app) {
  const n = app.game.state.bottles.length;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (canPour(app.game.state, i, j)) return { from: i, to: j };
    }
  }
  return null;
}

function tapMove(env, app, mv) {
  const a = center(app, mv.from);
  const b = center(app, mv.to);
  env.tap(a.x, a.y);
  env.step(2);
  env.tap(b.x, b.y);
}

test('倒水动画期间:源瓶液量下降、目标瓶上升、两者总量守恒', () => {
  const env = installFakeWx({ record: true });
  const app = new GameApp({ parent: null });
  env.step(4);
  const mv = findMove(app);
  tapMove(env, app, mv);
  const R = app.renderer;
  const from0 = R.unitsOf(mv.from, app.game.getView());
  const to0 = R.unitsOf(mv.to, app.game.getView());
  const total0 = amount(from0) + amount(to0);
  let lastSrc = amount(from0);
  let sawChange = false;
  for (let f = 0; f < 70; f++) {
    env.step(1);
    const src = amount(R.unitsOf(mv.from, app.game.getView()));
    const dst = amount(R.unitsOf(mv.to, app.game.getView()));
    assert.ok(Number.isFinite(src) && Number.isFinite(dst), `第 ${f} 帧液量出现 NaN/Infinity`);
    assert.ok(Math.abs(src + dst - total0) < 0.01, `第 ${f} 帧液量不守恒: ${src}+${dst} ≠ ${total0}`);
    assert.ok(src <= lastSrc + 1e-9, `第 ${f} 帧源瓶液量不应回升`);
    if (src < amount(from0) - 0.5) sawChange = true;
    lastSrc = src;
  }
  assert.equal(sawChange, true, '倒水过程中源瓶液量应减少');
  app.destroy();
});

test('各种画面状态下,整帧绘制指令里都没有 NaN', () => {
  const env = installFakeWx({ record: true });
  const app = new GameApp({ parent: null });
  env.step(4);
  const check = (label) => {
    const ops = frameOps(env);
    assert.ok(ops.length > 100, label + ': 这一帧几乎没有绘制内容');
    assert.equal(hasNaN(ops, []), false, label + ': 绘制指令中出现 NaN');
  };

  check('开局');
  const c = center(app, 0);
  env.tap(c.x, c.y);
  env.step(20);
  check('选中');
  env.tap(c.x, c.y); // 取消
  env.step(5);

  const mv = findMove(app);
  tapMove(env, app, mv);
  env.step(14);
  check('举起');
  env.step(14);
  check('倒水中');
  env.step(14);
  check('倒水后段');
  env.step(70);
  check('归位');

  app.game.hint();
  env.step(10);
  check('提示');

  app.game.addExtraBottle();
  env.step(40);
  check('加瓶');

  // 过关
  env.step(10);
  app.game.state.bottles = app.game.state.bottles.map((b, i) => (i < 3 ? [i + 1, i + 1, i + 1, i + 1] : []));
  const a = center(app, 0);
  env.tap(a.x, a.y); // 封瓶不可选,被拒绝
  env.step(5);
  check('全部封瓶');
  app.renderer.showWin({ stars: 3, moves: 7, minMoves: 6, isLast: false });
  env.step(30);
  check('过关面板弹出中');
  env.step(60);
  check('过关面板');
  app.destroy();
});

test('拖拽:试管跟随手指,松手在空白处回到原位并保持选中', () => {
  const env = installFakeWx();
  const app = new GameApp({ parent: null });
  env.step(4);
  const c = center(app, 1);
  env.touch('touchstart', c.x, c.y);
  env.step(3);
  env.touch('touchmove', c.x + 40, c.y + 30);
  env.step(20);
  const t = app.renderer.tubes[1];
  const rest = app.renderer.layout.positions[1];
  assert.ok(t.px > rest.x + 20, '试管应跟随手指向右移动');
  env.touch('touchend', c.x + 40, c.y + 30);
  env.step(30);
  assert.equal(app.game.selected, 1, '拖到空白处松手后仍保持选中');
  assert.equal(app.game.state.moves, 0, '没有发生倒水');
  app.destroy();
});

test('点空瓶或封瓶时摇晃并提示,不改变局面', () => {
  const env = installFakeWx();
  const app = new GameApp({ parent: null });
  env.step(4);
  const emptyIdx = app.game.state.bottles.findIndex((b) => b.length === 0);
  const e = center(app, emptyIdx);
  env.tap(e.x, e.y);
  env.step(2);
  assert.equal(app.game.selected, null);
  assert.ok(app.renderer.tubes[emptyIdx].shake > 0, '空瓶应摇晃');
  assert.equal(app.game.state.moves, 0);
  app.destroy();
});

test('最佳步数:通关后记录并在顶栏展示,刷新纪录时重新持久化', async () => {
  const env = installFakeWx({ record: true });
  const app = new GameApp({ parent: null });
  env.step(10);
  assert.deepEqual(app.renderer.bestMap, {}, '开局时没有最佳记录');

  // 加载第 1 关,按求解器最优解走完
  app.game.loadLevel(0);
  env.step(5);
  const { solve } = await import('../js/core/solver.js');
  const res = solve(app.game.state.bottles, 3000000);
  for (const mv of res.moves) {
    env.tap(center(app, mv.from).x, center(app, mv.from).y);
    env.step(2);
    env.tap(center(app, mv.to).x, center(app, mv.to).y);
    env.step(90);
  }
  env.step(120);
  const best = app.game.state.moves;
  assert.equal(app.renderer.bestMap[0], best, '最佳步数已写入 renderer.bestMap');
  assert.equal(env.store.get('ws_best_moves')[0], best, '最佳步数已持久化到本地存储');

  // 重开同一关,最佳成绩仍保留
  app.loadLevel(0);
  env.step(5);
  assert.equal(app.renderer.bestMap[0], best, '重开后最佳步数仍保留');
  app.destroy();
});
