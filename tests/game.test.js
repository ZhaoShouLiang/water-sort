// tests/game.test.js —— 游戏控制器:选择/倒水/撤销/加瓶/提示/星级
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameController } from '../js/core/game.js';
import { CONFIG } from '../js/config.js';
import { canPour, isDone, isWin } from '../js/core/state.js';
import { solve } from '../js/core/solver.js';

function newGame() {
  const g = new GameController();
  g.loadLevel(0);
  return g;
}

test('进入关卡时免费额度按运营阶段初始化(前期撤销不限次+全局灵感池,变现期按配置发每关次数)', () => {
  const g = newGame();
  assert.equal(g.undoRemaining, CONFIG.freeUndosPerLevel);
  assert.equal(g.undoUnlimited, !CONFIG.ads.enabled);
  assert.equal(g.hintRemaining, CONFIG.ads.enabled ? CONFIG.freeHintsPerLevel : CONFIG.hints.initialEnergy);
  assert.equal(g.extraBottlesUsed, 0);
  assert.equal(g.won, false);
  assert.equal(g.selected, null);
});

test('点按:选中 → 再点取消', () => {
  const g = newGame();
  assert.equal(g.tap(0).type, 'select');
  assert.equal(g.selected, 0);
  assert.equal(g.tap(0).type, 'deselect');
  assert.equal(g.selected, null);
});

test('没有选中时点空瓶:拒绝,不选中', () => {
  const g = newGame();
  const empty = g.state.bottles.findIndex((b) => b.length === 0);
  assert.deepEqual(g.tap(empty), { type: 'reject', index: empty });
  assert.equal(g.selected, null);
});

test('选中后点另一瓶:能倒则倒,并返回动画所需的记录', () => {
  const g = newGame();
  // 第 1 关: [[3,3,3,1],[2,2,2,1],[1,3,1,2],[],[]]
  g.tap(0);
  const res = g.tap(3); // 倒入空瓶
  assert.equal(res.type, 'pour');
  assert.equal(res.from, 0);
  assert.equal(res.to, 3);
  assert.equal(res.poured, 1);
  assert.equal(res.color, 1);
  assert.deepEqual(res.fromBefore, [3, 3, 3, 1]);
  assert.deepEqual(res.toBefore, []);
  assert.deepEqual(g.state.bottles[3], [1]);
  assert.equal(g.state.moves, 1);
  assert.equal(g.selected, null, '倒水后取消选中');
});

test('倒不进去时改为选中所点的瓶子', () => {
  const g = newGame();
  g.state.bottles = [[1, 1, 1, 2], [2, 2, 2, 3], [], []];
  g.tap(0); // 顶色 2
  const res = g.tap(1); // 顶色 3:颜色不同,倒不进去
  assert.equal(res.type, 'reselect');
  assert.equal(res.index, 1);
  assert.equal(g.selected, 1);
  assert.equal(g.state.moves, 0, '没有发生倒水');
});

test('满瓶不能再倒入,但可以从它(未封瓶)倒出', () => {
  const g = newGame();
  g.state.bottles = [[1, 1, 1, 2], [2, 2, 2, 1], [], []];
  g.tap(0);
  assert.equal(g.tap(1).type, 'reselect', '目标已满');
  // 此时已改为选中 1 号瓶(顶色 1),直接倒入空瓶
  assert.equal(g.selected, 1);
  assert.equal(g.tap(2).type, 'pour');
  assert.deepEqual(g.state.bottles[2], [1]);
});

test('已装满同色的瓶子被锁定:不可选、点按返回 locked', () => {
  const g = newGame();
  g.state.bottles = [[1, 1, 1, 1], [2, 2, 2, 2], []];
  assert.equal(g.isLocked(0), true);
  assert.deepEqual(g.tap(0), { type: 'locked', index: 0 });
  assert.equal(g.select(0), false);
  assert.equal(g.selected, null);
});

test('动画期间 inputLocked:忽略点按', () => {
  const g = newGame();
  g.inputLocked = true;
  assert.deepEqual(g.tap(0), { type: 'ignored' });
  assert.equal(g.tryPour(0, 3), null);
});

test('撤销:恢复上一局面,并清空选中与提示', () => {
  const g = newGame();
  g.tap(0);
  g.tap(3);
  g.hint();
  assert.equal(g.canUndo(), true);
  assert.equal(g.undo(), true);
  assert.deepEqual(g.state.bottles[0], [3, 3, 3, 1]);
  assert.deepEqual(g.state.bottles[3], []);
  assert.equal(g.state.moves, 0);
  assert.equal(g.canUndo(), false);
  assert.equal(g.undo(), false);
});

test('撤销不会丢颜色:先倒进额外空瓶再撤销,总量守恒', () => {
  const g = newGame();
  g.addExtraBottle(); // 第 5 号瓶
  g.tap(0);
  const res = g.tryPour(0, 5);
  assert.ok(res, '应能倒入新加的空瓶');
  assert.deepEqual(g.state.bottles[5], [1]);
  const total = (st) => st.bottles.reduce((s, b) => s + b.length, 0);
  const before = total(g.state);
  g.undo();
  assert.equal(g.state.bottles.length, 6, '撤销后额外空瓶仍在');
  assert.equal(total(g.state), before, '总格数不变');
  assert.deepEqual(g.state.bottles[0], [3, 3, 3, 1]);
  assert.deepEqual(g.state.bottles[5], [], '额外瓶恢复为空');
});

test('加瓶后立刻撤销:补回空瓶,瓶子数量一致', () => {
  const g = newGame();
  g.tap(0);
  g.tap(3); // 产生一条历史
  g.addExtraBottle();
  g.undo();
  assert.equal(g.state.bottles.length, 6);
  assert.equal(g.state.bottles[5].length, 0);
});

test('加瓶有上限,过关后不能加', () => {
  const g = newGame();
  assert.equal(g.addExtraBottle(), true);
  assert.equal(g.addExtraBottle(), true);
  assert.equal(g.addExtraBottle(), false);
  assert.equal(g.canAddBottle(), false);
  assert.equal(g.extraBottlesUsed, CONFIG.maxExtraBottles);
});

test('提示返回一步合法着法,且高亮会在一段时间后过期', () => {
  const g = newGame();
  const h = g.hint();
  assert.ok(h);
  assert.notEqual(h.from, h.to);
  assert.equal(canPour(g.state, h.from, h.to), true);
  assert.ok(g.getView().hintMove, '提示刚给出时应有高亮');
  g.hintUntil = Date.now() - 1;
  assert.equal(g.getView().hintMove, null);
});

test('连续提示沿同一条解法给出后续步骤', () => {
  const g = newGame();
  const h1 = g.hint();
  g.tryPour(h1.from, h1.to);
  const h2 = g.hint();
  assert.ok(h2);
  assert.equal(canPour(g.state, h2.from, h2.to), true);
});

test('按最优解走完:判胜,最后一瓶被标记完成,评为 3 星', () => {
  const g = newGame();
  const res = solve(g.state.bottles, 3000000);
  let last = null;
  for (const m of res.moves) last = g.tryPour(m.from, m.to);
  assert.equal(isWin(g.state), true);
  assert.equal(g.won, true);
  assert.ok(last.win && last.completed, '最后一步应同时标记 win 与 completed');
  assert.equal(isDone(g.state.bottles[last.to]), true);
  assert.equal(g.state.moves, g.level.minMoves);
  assert.equal(g.stars(), 3);
  assert.equal(g.tap(0).type, 'ignored', '过关后不再响应点按');
  assert.equal(g.undoRemaining >= 0, true);
});

test('星级按"实际步数 / 最少步数"评定', () => {
  const g = newGame();
  const min = g.level.minMoves; // 第 1 关为 6
  g.state.moves = Math.floor(min * 1.2);
  assert.equal(g.stars(), 3);
  g.state.moves = Math.floor(min * 1.5);
  assert.equal(g.stars(), 2);
  g.state.moves = min * 2;
  assert.equal(g.stars(), 1);
});

test('getView 提供渲染所需的全部字段', () => {
  const g = newGame();
  const v = g.getView();
  for (const k of ['levelIndex', 'level', 'bottles', 'moves', 'selected', 'won', 'undoRemaining', 'hintRemaining', 'extraBottlesUsed', 'canUndo', 'canAddBottle', 'hintMove']) {
    assert.ok(k in v, '缺少字段 ' + k);
  }
  assert.equal(v.canUndo, false);
  assert.equal(v.canAddBottle, true);
});
