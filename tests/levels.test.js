// tests/levels.test.js —— 关卡数据完整性与可解性校验
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from '../js/levels-data.js';
import { solve } from '../js/core/solver.js';
import { CONFIG } from '../js/config.js';
import { cap, canPour, pour, isWin } from '../js/core/state.js';

test('关卡数量与配置一致', () => {
  assert.equal(LEVELS.length, CONFIG.levelSpecs.length);
});

test('每关瓶子数 = 颜色数 + 空瓶数,每瓶 ≤ cap', () => {
  LEVELS.forEach((lv, i) => {
    assert.equal(lv.bottles.length, lv.colorCount + lv.emptyCount, `L${i + 1} 瓶子数`);
    lv.bottles.forEach((b) => {
      assert.ok(b.length <= cap, `L${i + 1} 某瓶超容量`);
    });
  });
});

test('每关颜色总数 = colorCount × cap(每种颜色恰好 cap 个)', () => {
  LEVELS.forEach((lv, i) => {
    const count = new Map();
    for (const b of lv.bottles) for (const c of b) count.set(c, (count.get(c) || 0) + 1);
    assert.equal(count.size, lv.colorCount, `L${i + 1} 颜色种类数`);
    for (const v of count.values()) assert.equal(v, cap, `L${i + 1} 颜色数量`);
    // 颜色 id ∈ [1, colorCount]
    for (const k of count.keys()) assert.ok(k >= 1 && k <= lv.colorCount, `L${i + 1} 颜色id`);
  });
});

test('每关都可解且最少步数 ≤ minMoves 字段', () => {
  for (let i = 0; i < LEVELS.length; i++) {
    const lv = LEVELS[i];
    const res = solve(lv.bottles, 3000000);
    assert.ok(res, `L${i + 1} 应可解`);
    assert.ok(res.moves.length <= lv.minMoves + 1, `L${i + 1} 求解步数(${res.moves.length})应贴近最优(${lv.minMoves})`);
  }
});

test('解确实可达胜利', () => {
  const lv = LEVELS[0];
  const res = solve(lv.bottles, 3000000);
  const st = { bottles: lv.bottles.map((b) => b.slice()), moves: 0 };
  for (const m of res.moves) pour(st, m.from, m.to);
  assert.equal(isWin(st), true);
});
