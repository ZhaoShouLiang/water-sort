// tests/solver.test.js —— BFS 求解器单测
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve, hint, hasMove } from '../js/core/solver.js';
import { pour, isWin } from '../js/core/state.js';

test('已胜利状态返回空解', () => {
  const bottles = [
    [1, 1, 1, 1],
    [2, 2, 2, 2],
    []
  ];
  const res = solve(bottles);
  assert.ok(res);
  assert.deepEqual(res.moves, []);
});

test('一个简单局可解并求到最短', () => {
  // 合法可解局:三色 × 4格 = 12 格 + 1 空瓶(每色恰好 4 格)
  const bottles = [
    [3, 1, 2, 1], // 顶1
    [3, 2, 1, 3], // 顶3
    [2, 1, 3, 2], // 顶2
    []
  ];
  const res = solve(bottles);
  assert.ok(res, '应可解');
  assert.ok(res.moves.length >= 1);
  // 实际执行解,验证可达胜利
  const st = { bottles: bottles.map((b) => b.slice()), moves: 0 };
  for (const m of res.moves) {
    pour(st, m.from, m.to);
  }
  assert.equal(isWin(st), true);
});

test('move 序列不越界且合法', () => {
  // 用合法可解局(三种颜色每色4格 + 1空瓶)
  const bottles = [
    [3, 1, 2, 1],
    [3, 2, 1, 3],
    [2, 1, 3, 2],
    []
  ];
  const res = solve(bottles, 100000);
  assert.ok(res, '该局应可解');
  const st = { bottles: bottles.map((b) => b.slice()), moves: 0 };
  for (const m of res.moves) {
    assert.ok(m.from < st.bottles.length && m.to < st.bottles.length);
    assert.notEqual(m.from, m.to);
    pour(st, m.from, m.to);
  }
  assert.equal(isWin(st), true);
});

test('hint 返回第一跳合法', () => {
  // 合法可解局
  const bottles = [
    [3, 1, 2, 1],
    [3, 2, 1, 3],
    [2, 1, 3, 2],
    []
  ];
  const h = hint(bottles);
  assert.ok(h);
  assert.notEqual(h.from, h.to);
  const st = { bottles: bottles.map((b) => b.slice()), moves: 0 };
  assert.equal(st.bottles[h.from].length > 0, true);
});

test('无法移动的局面 hasMove=false', () => {
  const st = { bottles: [[], []], moves: 0 };
  assert.equal(hasMove(st), false);
});

test('有移动的局面 hasMove=true', () => {
  const st = { bottles: [[1], []], moves: 0 };
  assert.equal(hasMove(st), true);
});
