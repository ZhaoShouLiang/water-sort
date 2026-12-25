// tests/state.test.js —— 状态模型与倒水规则单测
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cap,
  createState,
  fullState,
  canPour,
  pour,
  isDone,
  isEmpty,
  isWin,
  cloneState,
  normalize
} from '../js/core/state.js';

test('cap 为 4(瓶子容量)', () => {
  assert.equal(cap, 4);
});

test('createState 按 cap 分组生成瓶子', () => {
  const st = createState([1, 1, 1, 1, 2, 2, 2, 2], 0);
  assert.deepEqual(st.bottles, [
    [1, 1, 1, 1],
    [2, 2, 2, 2]
  ]);
  assert.equal(st.moves, 0);
});

test('fullState 生成每色多瓶', () => {
  const st = fullState(3, 2);
  assert.equal(st.bottles.length, 5); // 3 瓶满 + 2 空
  assert.equal(st.bottles[0].length, 4);
  assert.deepEqual(st.bottles[4], []);
});

test('空瓶可倒入任何颜色', () => {
  const st = createState([1, 1, 1, 1, 2, 2, 2, 2], 1);
  assert.equal(canPour(st, 0, 2), true); // 满色瓶 -> 空瓶
});

test('不同色不可倒入', () => {
  const st = { bottles: [[1, 1, 1, 1], [2, 2, 2, 2], []], moves: 0 };
  // 倒 1 的颜色到已有 2 的瓶:不可
  st.bottles[0] = [1, 1, 1, 1];
  st.bottles[1] = [2, 3, 3, 2];
  assert.equal(canPour(st, 0, 1), false);
});

test('同色可倒入且倒入多格直到满或耗尽', () => {
  const st = { bottles: [[1, 1, 1, 1], [], []], moves: 0 };
  const n = pour(st, 0, 1);
  assert.equal(n, 4); // 全部 4 格同色倒入空瓶
  assert.deepEqual(st.bottles[0], []);
  assert.deepEqual(st.bottles[1], [1, 1, 1, 1]);
  assert.equal(st.moves, 1);
});

test('部分倒入:目标剩 2 格时只倒 2 格', () => {
  const st = { bottles: [[1, 1, 1, 1], [1, 1], []], moves: 0 };
  const n = pour(st, 0, 1);
  assert.equal(n, 2);
  assert.deepEqual(st.bottles[0], [1, 1]);
  assert.deepEqual(st.bottles[1], [1, 1, 1, 1]);
  assert.equal(st.moves, 1);
});

test('倒入自己不合法,源空不合法', () => {
  const st = { bottles: [[], [2, 2, 2, 2], []], moves: 0 };
  assert.equal(canPour(st, 0, 1), false);
  assert.equal(canPour(st, 1, 1), false);
  assert.equal(canPour(st, 1, 2), true);
});

test('isDone / isEmpty', () => {
  assert.equal(isDone([1, 1, 1, 1]), true);
  assert.equal(isDone([1, 1, 2, 1]), false);
  assert.equal(isDone([1, 1, 1]), false);
  assert.equal(isEmpty([]), true);
  assert.equal(isEmpty([1]), false);
});

test('isWin 全满或全空才算赢', () => {
  const win = { bottles: [[1, 1, 1, 1], [2, 2, 2, 2], []], moves: 4 };
  assert.equal(isWin(win), true);
  const notWin = { bottles: [[1, 1, 1, 1], [2, 2, 2], []], moves: 4 };
  assert.equal(isWin(notWin), false);
});

test('cloneState 深拷贝,互不影响', () => {
  const st = { bottles: [[1, 2, 3], [4, 4, 4, 4], []], moves: 2 };
  const c = cloneState(st);
  c.bottles[0].push(9);
  c.moves = 99;
  assert.deepEqual(st.bottles[0], [1, 2, 3]);
  assert.equal(st.moves, 2);
});

test('normalize 瓶子间无序,但空瓶/完成瓶参与哈希(颜色顺序有意义)', () => {
  // 一组瓶子无序时 normalize 相同
  const a = { bottles: [[1, 1, 1, 1], [2, 2, 2, 2], []], moves: 0 };
  const b = { bottles: [[2, 2, 2, 2], [1, 1, 1, 1], []], moves: 0 };
  assert.equal(normalize(a), normalize(b));

  // 但"完成瓶+空瓶"与中间态不能混
  const c = { bottles: [[1, 1, 1, 1], [], []], moves: 0 };
  const d = { bottles: [[1, 1, 1], [], []], moves: 0 };
  assert.notEqual(normalize(c), normalize(d));
});

test('normalize 不同局面不同', () => {
  const a = { bottles: [[1, 2], [2, 2, 2, 2], []], moves: 0 };
  const b = { bottles: [[1, 1], [2, 2, 2, 2], []], moves: 0 };
  assert.notEqual(normalize(a), normalize(b));
});
