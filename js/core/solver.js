// js/core/solver.js —— 水排序 BFS 求解器(关卡校验 + 提示)
import { cap, canPour, pour, isWin, cloneState, normalize } from './state.js';

// BFS 求最短解。initBottles: 瓶子数组([[..],[..],..])。返回 {moves:[{from,to}], explored} 或 null
// 搜索顺序与去重规则和最初版本完全一致(保证解仍为最短),只做了两处等价的提速:
//  1. 节点只记"父节点 + 这一步",回溯时再拼路径 —— 不再为每个节点复制整条 path;
//  2. 用下标推进队列,不再 shift()(O(n))。
export function solve(initBottles, maxNodes = 200000) {
  const start = initBottles.map((b) => b.slice());
  if (isWin({ bottles: start })) return { moves: [], explored: 1 };
  const n = start.length;
  const queue = [{ bottles: start, parent: null, move: null }];
  const seen = new Set([normalize({ bottles: start })]);
  let explored = 1;
  let head = 0;

  while (head < queue.length) {
    if (explored > maxNodes) return null;
    explored++;
    const node = queue[head++];
    const bottles = node.bottles;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        if (!canPour({ bottles }, i, j)) continue;
        const next = cloneState({ bottles, moves: 0 });
        pour(next, i, j);
        const k = normalize(next);
        if (seen.has(k)) continue;
        const child = { bottles: next.bottles, parent: node, move: { from: i, to: j } };
        if (isWin(next)) return { moves: pathOf(child), explored };
        seen.add(k);
        queue.push(child);
      }
    }
  }
  return null;
}

function pathOf(node) {
  const moves = [];
  for (let cur = node; cur && cur.move; cur = cur.parent) moves.push(cur.move);
  return moves.reverse();
}

// 提示:返回一步 {from,to} 或 null(已胜利/死局)
export function hint(initBottles) {
  const res = solve(initBottles);
  if (!res || res.moves.length === 0) return null;
  return res.moves[0];
}

// 是否还存在任何合法移动
export function hasMove(state) {
  const n = state.bottles.length;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j && canPour(state, i, j)) return true;
    }
  }
  return false;
}
