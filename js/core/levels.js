// js/core/levels.js —— 关卡生成与加载
import { CONFIG } from '../config.js';
import { cap, canPour, pour } from './state.js';
import { solve as solveFromState } from './solver.js';

// 关卡从『完成态按随机倒水打乱』生成,天然保证可解
export function generateLevel(colorCount, emptyCount, minMoves, maxMoves, rnd = Math.random, maxTries = 300) {
  for (let t = 0; t < maxTries; t++) {
    const full = [];
    for (let c = 1; c <= colorCount; c++) full.push(Array(cap).fill(c));
    for (let e = 0; e < emptyCount; e++) full.push([]);
    const state = { bottles: full.map((b) => b.slice()), moves: 0 };
    const N = state.bottles.length;
    // 打乱步数落在 [minMoves, maxMoves] 区间内
    const want = minMoves + Math.floor(rnd() * (maxMoves - minMoves + 1));
    for (let s = 0; s < want; s++) {
      const moves = [];
      for (let i = 0; i < N; i++) {
        for (let j = 0; j < N; j++) {
          if (i !== j && canPour(state, i, j)) moves.push([i, j]);
        }
      }
      if (!moves.length) break;
      const [i, j] = moves[Math.floor(rnd() * moves.length)];
      pour(state, i, j);
    }
    // 校验可解且步数在区间
    const res = solveFromState(state.bottles);
    if (res && res.moves.length >= minMoves && res.moves.length <= maxMoves) {
      return { bottles: state.bottles.map((b) => b.slice()), minMoves: res.moves.length, index: 0 };
    }
  }
  return null;
}

// 生成全部关卡(依配置谱)
export function generateAll(rnd = Math.random) {
  const levels = [];
  for (let i = 0; i < CONFIG.levelSpecs.length; i++) {
    const [colorCount, emptyCount, minMoves, maxMoves] = CONFIG.levelSpecs[i];
    let lv = null;
    for (let tries = 0; tries < 100 && !lv; tries++) {
      lv = generateLevel(colorCount, emptyCount, minMoves, maxMoves, rnd);
    }
    if (!lv) throw new Error(`关卡 ${i + 1} 生成失败`);
    lv.index = i + 1;
    levels.push(lv);
  }
  return levels;
}

// 关卡初始状态副本(供控制器使用)
export function startFullState(level) {
  return { bottles: level.bottles.map((b) => b.slice()), moves: 0 };
}
