// tests/levels.test.js —— 关卡数据完整性与可解性校验(400 关 · 4 章)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from '../js/levels-data.js';
import { solve, probeSolvable } from '../js/core/solver.js';
import { CONFIG, CHAPTERS } from '../js/config.js';
import { cap, pour, isWin } from '../js/core/state.js';

test('关卡数量与配置一致(400 关,四章各 100 关)', () => {
  assert.equal(LEVELS.length, 400);
  assert.equal(LEVELS.length, CONFIG.levelSpecs.length);
  assert.equal(CHAPTERS.length, 4);
  for (let c = 0; c < CHAPTERS.length; c++) {
    assert.equal(CHAPTERS[c].end - CHAPTERS[c].start, 100);
    if (c === 0) assert.equal(CHAPTERS[c].start, 0);
    else assert.equal(CHAPTERS[c].start, CHAPTERS[c - 1].end);
  }
  assert.equal(CHAPTERS[CHAPTERS.length - 1].end, LEVELS.length);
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
    for (const k of count.keys()) assert.ok(k >= 1 && k <= lv.colorCount && k <= 10, `L${i + 1} 颜色id在色板范围内`);
  });
});

test('全量 400 关均可解(快速死局探测器在充足预算内找到解)', () => {
  for (let i = 0; i < LEVELS.length; i++) {
    const ok = probeSolvable(LEVELS[i].bottles, { maxNodes: 250000, maxMs: 300 });
    assert.equal(ok, true, `L${i + 1} 应可解`);
  }
});

test('抽样 BFS 精确复核:记录的 minMoves 就是真实最少步数', () => {
  const picks = [0, 1, 5, 12, 30, 60, 99, 100, 130, 160, 199, 200, 230, 260, 299, 300, 330, 360, 380, 399];
  for (const i of picks) {
    const lv = LEVELS[i];
    const res = solve(lv.bottles, 3000000);
    assert.ok(res, `L${i + 1} BFS 可解`);
    assert.equal(res.moves.length, lv.minMoves, `L${i + 1} 最少步数字段(${lv.minMoves})与实际(${res.moves.length})一致`);
  }
});

test('章节难度递进:四章平均最少步数依次递增,第 1 章整体适合入门', () => {
  const avgs = CHAPTERS.map((ch) => {
    const seg = LEVELS.slice(ch.start, ch.end);
    return seg.reduce((s, lv) => s + lv.minMoves, 0) / seg.length;
  });
  for (let c = 1; c < avgs.length; c++) assert.ok(avgs[c] > avgs[c - 1], `第 ${c + 1} 章平均难度应高于第 ${c} 章`);
  assert.ok(avgs[0] < 14, '新手章平均步数不宜过高');
});

test('第 1 关按最优解走完可达胜利', () => {
  const lv = LEVELS[0];
  const res = solve(lv.bottles, 3000000);
  const st = { bottles: lv.bottles.map((b) => b.slice()), moves: 0 };
  for (const m of res.moves) pour(st, m.from, m.to);
  assert.equal(isWin(st), true);
});
