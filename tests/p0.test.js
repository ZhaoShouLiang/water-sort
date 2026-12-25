// tests/p0.test.js —— P0 功能测试:死局探测与预警 / 长按连退 / 新手引导 / 选关页与星级 / 液层顺序
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installFakeWx } from '../scripts/fake-wx.mjs';
import { GameApp } from '../js/app.js';
import { probeSolvable, solve } from '../js/core/solver.js';
import { canPour, pour } from '../js/core/state.js';
import { tubeGeom } from '../js/render/draw.js';
import { CONFIG } from '../js/config.js';

function boot() {
  const env = installFakeWx({ record: true, dpr: 2 });
  const app = new GameApp({ parent: null });
  env.step(20);
  return { env, app };
}

function center(app, i) {
  const p = app.renderer.layout.positions[i];
  return { x: p.x + app.renderer.layout.tw / 2, y: p.y + app.renderer.layout.th / 2 };
}

// 真实走棋走进一个死局,返回 { deadBottles, prevBottles }(prevBottles 倒进死局前的有解上一步)
function makeDeadlockWithPrev() {
  // 第 251 关(大师章 8 色)玩家随机走几步极易走进死局(实测 ~90%)
  const base = [[1,2,3,4],[5,6,7,8],[3,1,2,4],[8,7,6,5],[2,4,1,3],[6,8,5,7],[4,2,8,6],[7,5,3,1],[],[]];
  void base;
  for (let seed = 11; seed < 200; seed++) {
    let s = seed;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    // 用真实第 251 关初始局面
    const init = AppLevel251();
    const st = { bottles: init.map((b) => b.slice()), moves: 0 };
    let prev = st.bottles.map((b) => b.slice());
    for (let step = 0; step < 25; step++) {
      prev = st.bottles.map((b) => b.slice());
      const ms = [];
      for (let i = 0; i < st.bottles.length; i++) for (let j = 0; j < st.bottles.length; j++) if (canPour(st, i, j)) ms.push([i, j]);
      if (!ms.length) break;
      const [i, j] = ms[Math.floor(rnd() * ms.length)];
      pour(st, i, j);
      if (probeSolvable(st.bottles, { maxNodes: 80000, maxMs: 80 }) === false) {
        return { deadBottles: st.bottles.map((b) => b.slice()), prevBottles: prev };
      }
    }
  }
  throw new Error('未能生成测试死局');
}

let cachedL251 = null;
function AppLevel251() {
  if (!cachedL251) {
    const app = new GameApp({ parent: null });
    app.game.loadLevel(250);
    cachedL251 = app.game.state.bottles.map((b) => b.slice());
    app.destroy();
  }
  return cachedL251;
}

test('probeSolvable:可解局 true,死路 false,与 BFS 对照零误判', () => {
  assert.equal(probeSolvable([[1, 1, 1, 1], [2, 2, 2, 2], [], []]), true);
  assert.equal(probeSolvable([[1, 2, 3, 1], [2, 3, 1, 2], [3, 1, 2, 3]]), false, '无合法移动的混色满瓶局确认无解');
  const { deadBottles } = makeDeadlockWithPrev();
  assert.equal(probeSolvable(deadBottles), false);
  assert.equal(solve(deadBottles, 1000000), null, 'BFS 交叉验证:该局面确实无解');
});

test('死局预警:真实倒进死局落稳后弹出警告,撤销一步救回后警告消除;死局提示不扣免费次数', () => {
  const { env, app } = boot();
  const { deadBottles, prevBottles } = makeDeadlockWithPrev();

  app.loadLevel(250); // 在大师关自己的版面(瓶子数一致)里走
  env.step(5);
  app.game.state.bottles = prevBottles.map((b) => b.slice());
  app.game.history = [];
  app.game.undoRemaining = 3;

  let movePair = null;
  for (let i = 0; i < prevBottles.length; i++) {
    for (let j = 0; j < prevBottles.length; j++) {
      const copy = { bottles: prevBottles.map((b) => b.slice()), moves: 0 };
      if (!canPour(copy, i, j)) continue;
      pour(copy, i, j);
      if (JSON.stringify(copy.bottles) === JSON.stringify(deadBottles)) movePair = { from: i, to: j };
    }
  }
  assert.ok(movePair, '找到了通向死局的那一步');

  // 真实倒水 + 推进帧直到 renderer 动画结束回调 onPourEnd
  const m = app.game.tryPour(movePair.from, movePair.to);
  assert.ok(m, '倒水已触发');
  assert.equal(app.deadlocked, false, '倒水动画尚未落稳时先不弹死局提示');
  env.step(110); // 落稳触发 onPourEnd → checkDeadlock

  assert.equal(app.game.won, false);
  assert.equal(app.deadlocked, true, '落稳后判定为死局');
  assert.equal(app.renderer.deadlocked, true, '渲染层同步死局标记');

  // 死局时点提示按钮:免费次数不扣
  env.step(2);
  const hintBefore = app.game.hintRemaining;
  const hintBtn = app.renderer.buttons.find((b) => b.id === 'hint');
  env.tap(hintBtn.x + hintBtn.w / 2, hintBtn.y + hintBtn.h / 2);
  env.step(3);
  assert.equal(app.game.hintRemaining, hintBefore, '死局点提示不扣免费次数');

  // 点撤销按钮救回
  const undoBtn = app.renderer.buttons.find((b) => b.id === 'undo');
  env.tap(undoBtn.x + undoBtn.w / 2, undoBtn.y + undoBtn.h / 2);
  env.step(5);
  assert.equal(app.game.undoRemaining, 3, '前期零广告模式撤销不扣免费计数');
  assert.deepEqual(app.game.state.bottles, prevBottles, '撤销一步回到倒进死局前的有解局面');
  assert.equal(app.deadlocked, false, '撤销回有解局面后警告消除');
  app.destroy();
});

test('长按撤销(变现期):按住连续回退,免费额度耗尽即停,松手不补刀也不触发广告', () => {
  const prevEnabled = CONFIG.ads.enabled;
  CONFIG.ads.enabled = true;
  try {
    const { env, app } = boot();
    const res = solve(app.game.state.bottles, 100000);
    for (let i = 0; i < 4; i++) {
      const mv = res.moves[i];
      env.tap(center(app, mv.from).x, center(app, mv.from).y);
      env.step(2);
      env.tap(center(app, mv.to).x, center(app, mv.to).y);
      env.step(90);
    }
    assert.equal(app.game.state.moves, 4);
    assert.equal(app.game.undoRemaining, 3);

    let adCalls = 0;
    const origAd = app.withAd.bind(app);
    app.withAd = (...a) => { adCalls++; return origAd(...a); };

    env.step(2);
    const undoBtn = app.renderer.buttons.find((b) => b.id === 'undo');
    const ux = undoBtn.x + undoBtn.w / 2;
    const uy = undoBtn.y + undoBtn.h / 2;
    app.onDown(ux, uy);
    env.step(70);
    assert.equal(app.game.state.moves, 1, '4 步退掉 3 次免费额度后停在第 1 步');
    assert.equal(app.game.undoRemaining, 0);
    assert.ok(app.undoHold && app.undoHold.stopped, '免费次数耗尽当刻已停止连发');
    assert.ok(app.undoHold.longTriggered, '已标记进入过长按');

    app.onUp(ux, uy);
    env.step(2);
    assert.equal(app.game.state.moves, 1, '松手没有额外多撤销');
    assert.equal(adCalls, 0, '长按+松手全程未触发广告');
    app.destroy();
  } finally {
    CONFIG.ads.enabled = prevEnabled;
  }
});

test('长按撤销(前期零广告):不限免费次数连退到底,历史退空自停且全程零广告', () => {
  const prevEnabled = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const { env, app } = boot();
    const res = solve(app.game.state.bottles, 100000);
    for (let i = 0; i < 4; i++) {
      const mv = res.moves[i];
      env.tap(center(app, mv.from).x, center(app, mv.from).y);
      env.step(2);
      env.tap(center(app, mv.to).x, center(app, mv.to).y);
      env.step(90);
    }
    assert.equal(app.game.state.moves, 4);
    let adCalls = 0;
    app.withAd = () => { adCalls++; };
    const undoBtn = app.renderer.buttons.find((b) => b.id === 'undo');
    const ux = undoBtn.x + undoBtn.w / 2;
    const uy = undoBtn.y + undoBtn.h / 2;
    app.onDown(ux, uy);
    env.step(120);
    app.onUp(ux, uy);
    env.step(2);
    assert.equal(app.game.state.moves, 0, '4 步历史全部免费退回');
    assert.equal(adCalls, 0, '全程未触发广告');
    app.destroy();
  } finally {
    CONFIG.ads.enabled = prevEnabled;
  }
});

test('长按撤销:手指滑出按钮取消连退,普通单击撤销仍正常', () => {
  const { env, app } = boot();
  app.game.history.push({ bottles: app.game.state.bottles.map((b) => b.slice()), moves: 0 });
  app.game.state.moves = 1;
  env.step(2);
  const undoBtn = app.renderer.buttons.find((b) => b.id === 'undo');
  app.onDown(undoBtn.x + undoBtn.w / 2, undoBtn.y + undoBtn.h / 2);
  app.onMove(10, 10);
  assert.equal(app.undoHold, null);
  app.onUp(10, 10);
  assert.equal(app.game.undoRemaining, 3, '前期不限次模式计数保持不变');

  env.step(2);
  env.tap(undoBtn.x + undoBtn.w / 2, undoBtn.y + undoBtn.h / 2); // 普通快速点按
  env.step(3);
  assert.equal(app.game.state.moves, 0, '普通单击撤销正常退 1 步');
  assert.equal(app.game.state.moves, 0);
  app.destroy();
});

test('新手引导:首次第 1 关两步指引,完成首次倒水后永久收起并持久化', () => {
  const { env, app } = boot();
  assert.ok(app.tutorial, '首次进入第 1 关开启引导');
  env.step(3);
  const d1 = app.tutorialViewData();
  assert.equal(d1.stage, 'pick');

  env.tap(center(app, d1.from).x, center(app, d1.from).y);
  env.step(5);
  const d2 = app.tutorialViewData();
  assert.equal(d2.stage, 'pour');
  assert.notEqual(d2.to, d2.from);

  env.tap(center(app, d2.to).x, center(app, d2.to).y);
  env.step(110);
  assert.equal(app.game.state.moves, 1, '完成一次真实倒水');
  assert.equal(app.tutorial, null);
  assert.equal(app.tutorialDone, true);
  assert.equal(env.store.get('ws_tutorial_done'), true, '毕业标记已写入存储');

  app.loadLevel(0);
  assert.equal(app.tutorial, null, '重玩第 1 关不再显示引导');
  app.destroy();
});

test('选关页与星级:通关记最高星,顶栏进选关、切章、滚动不误选、点卡进关、返回', () => {
  const { env, app } = boot();
  const res = solve(app.game.state.bottles, 100000);
  for (const mv of res.moves) {
    env.tap(center(app, mv.from).x, center(app, mv.from).y);
    env.step(2);
    env.tap(center(app, mv.to).x, center(app, mv.to).y);
    env.step(90);
  }
  assert.equal(app.game.won, true);
  env.step(50);
  assert.equal(app.renderer.starMap[0], 3);
  assert.equal(env.store.get('ws_stars')[0], 3);

  app.loadLevel(0);
  env.step(3);
  const selBtn = app.renderer.buttons.find((b) => b.act === 'select');
  env.tap(selBtn.x + selBtn.w / 2, selBtn.y + selBtn.h / 2);
  assert.equal(app.scene, 'select');
  assert.equal(app.renderer.scene, 'select');

  env.step(3);
  assert.equal(app.renderer.buttons.filter((b) => b.act === 'selChapter').length, 4);

  // 点第 1 关卡片(考虑当前 openSelect 定位滚动后的屏幕坐标,先复位到顶)
  app.renderer.setSelectChapter(0);
  env.step(3);
  const gm = app.renderer.selectGridGeom();
  env.tap(gm.side + gm.cardW / 2, gm.top + gm.cardH / 2);
  assert.equal(app.scene, 'game');
  assert.equal(app.game.levelIndex, 0);

  // 第 3 章拖动滚动不误选
  app.openSelect();
  app.renderer.setSelectChapter(2);
  env.step(3);
  const cx = app.renderer.width / 2;
  const sy = gm.top + 60;
  app.onDown(cx, sy);
  app.onMove(cx, sy - 180);
  assert.ok(app.renderer.selectState.scrollY > 0, '向上滑动后 scrollY 增大');
  app.onUp(cx, sy - 180);
  assert.equal(app.scene, 'select', '拖动松手不触发选关');
  assert.equal(app.renderer.selectState.chapter, 2);

  // 滚到中部后点一张可见卡片,校验进的是对应全局关卡号
  env.step(2);
  const gm3 = app.renderer.selectGridGeom();
  const targetIdx = 2 * 100 + 35; // 第 3 章第 36 关(index 235)
  const r = Math.floor(35 / gm3.cols);
  const c = 35 % gm3.cols;
  const px = gm3.side + c * (gm3.cardW + gm3.gap) + gm3.cardW / 2;
  const py = gm3.top + r * (gm3.cardH + gm3.gap) + gm3.cardH / 2 - app.renderer.selectState.scrollY;
  if (py > gm3.top + gm3.cardH && py < gm3.bottom - gm3.cardH) {
    env.tap(px, py);
    assert.equal(app.scene, 'game');
    assert.equal(app.game.levelIndex, targetIdx, '点中第 236 关进入对应全局索引');
  }

  // 返回按钮
  app.openSelect();
  env.step(3);
  const back = app.renderer.buttons.find((b) => b.act === 'back');
  env.tap(back.x + back.w / 2, back.y + back.h / 2);
  assert.equal(app.scene, 'game');
  app.destroy();
});

test('液层顺序:混色瓶 [3,3,3,1] 在四个格位最终覆盖的颜色从底到顶是 3,3,3,1', () => {
  const { env, app } = boot();
  const R = app.renderer;
  const L = R.layout;
  const g = tubeGeom(L.tw, L.th);
  const u = { list: [3, 3, 3, 1], frac: 0, fracColor: 0, corked: false };

  const origGrad = R.liquidGrad.bind(R);
  R.liquidGrad = (c, tw) => { const gr = origGrad(c, tw); gr.__testColor = c; return gr; };
  env.ops.length = 0;
  // rot = 0 时 drawLiquid 内部的液面旋转坐标变换净平移为 0,fillRect 的 y 即管身局部坐标
  R.drawLiquid(g, u, 0, 0);
  R.liquidGrad = origGrad;

  let lastColor = 0;
  const layers = [];
  const tubeW = g.th * 2;
  for (const o of env.ops) {
    if (o.s === 'fillStyle') {
      if (o.v && typeof o.v === 'object' && o.v.__testColor) lastColor = o.v.__testColor;
    } else if (o.m === 'fillRect' && Math.abs(o.a[2] - tubeW) < 1) {
      layers.push({ y: o.a[1], h: o.a[3], color: lastColor });
    }
  }
  assert.equal(layers.length, 4, '4 格液层各画一次');

  const unit = (g.liqBot - g.liqTop) / 4;
  const expectedBottomUp = [3, 3, 3, 1]; // u.list[0] 在管底
  for (let k = 0; k < 4; k++) {
    const sampleY = g.liqBot - (k + 0.5) * unit; // 第 k 格中心(0 = 最底格)
    const covering = layers.filter((f) => sampleY >= f.y - 0.01 && sampleY <= f.y + f.h + 0.01);
    assert.ok(covering.length > 0, `第 ${k} 格有覆盖`);
    // 后绘制的盖在上面:取最后一个覆盖该采样点的液层颜色
    assert.equal(covering[covering.length - 1].color, expectedBottomUp[k], `管底起第 ${k + 1} 格颜色`);
  }
  // 绘制顺序保证:最先画的是顶色 1、最后画的是底色 3,下层依次覆盖自己的下半部分
  assert.equal(layers[0].color, 1);
  assert.equal(layers[3].color, 3);
  app.destroy();
});
