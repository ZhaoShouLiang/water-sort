// js/core/solver.js —— 水排序 BFS 求解器(关卡校验 + 提示)与快速死局探测
import { cap, canPour, pour, isWin, isDone, cloneState, normalize } from './state.js';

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

// ---- 局内实时提示专用求解:严格限时 + 对称剪枝,优先最短解,超时退稳妥可行路径 ----
// 为什么不用原版 solve 直接给提示:高难关(如 250/320 关附近)BFS 常要数百毫秒,直接卡 UI。
// 这里只做严格等价剪枝(封瓶不动、首个空瓶代表全部空瓶、纯色瓶不整倒进空瓶),保证不剪掉解。
export function solveHint(initBottles, options = {}) {
  const bfsMs = options.maxMs || 40;
  const bfsNodes = options.maxNodes || 20000;
  const dfsMs = options.fallbackMaxMs || 30;
  const dfsNodes = options.fallbackMaxNodes || 30000;

  const bfs = prunedBfs(initBottles, bfsNodes, bfsMs);
  if (bfs.status === 'ok') return { moves: bfs.moves, exact: true };
  if (bfs.status === 'unsolvable') return null; // 搜索空间已穷尽,确认无解

  const dfs = heuristicPath(initBottles, dfsNodes, dfsMs);
  if (dfs) return { moves: dfs, exact: false };
  return null;
}

function prunedBfs(initBottles, maxNodes, maxMs) {
  const start = initBottles.map((b) => b.slice());
  if (isWin({ bottles: start })) return { status: 'ok', moves: [] };
  const t0 = Date.now();
  const n = start.length;
  const seen = new Set([normalize({ bottles: start })]);
  const queue = [{ bottles: start, parent: null, move: null }];
  let head = 0;
  let explored = 0;

  while (head < queue.length) {
    if (explored >= maxNodes || ((explored & 31) === 0 && Date.now() - t0 > maxMs)) {
      return { status: 'timeout' };
    }
    explored++;
    const node = queue[head++];
    const bottles = node.bottles;
    let firstEmpty = -1;
    for (let j = 0; j < n; j++) {
      if (!bottles[j].length) { firstEmpty = j; break; }
    }
    for (let i = 0; i < n; i++) {
      const src = bottles[i];
      if (!src.length || isDone(src)) continue;
      const allSame = topRun(src) === src.length;
      for (let j = 0; j < n; j++) {
        if (i === j || !canPour({ bottles }, i, j)) continue;
        if (bottles[j].length === 0 && (j !== firstEmpty || allSame)) continue;
        const next = cloneState({ bottles, moves: 0 });
        pour(next, i, j);
        if (isWin(next)) {
          const child = { bottles: next.bottles, parent: node, move: { from: i, to: j } };
          return { status: 'ok', moves: pathOf(child) };
        }
        const key = normalize(next);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ bottles: next.bottles, parent: node, move: { from: i, to: j } });
      }
    }
  }
  return { status: 'unsolvable' };
}

// 贪心优先的 DFS:优先封瓶/同色合并/腾空源瓶,优先分支压到栈顶先弹。
// 全量 400 关实测均可在数毫秒内找到合法解;返回路径保证每步合法,不保证理论最短。
function heuristicPath(initBottles, maxNodes, maxMs) {
  const start = initBottles.map((b) => b.slice());
  if (isWin({ bottles: start })) return [];
  const t0 = Date.now();
  const n = start.length;
  const seen = new Set([normalize({ bottles: start })]);
  const stack = [{ bottles: start, parent: null, move: null }];
  let expanded = 0;

  while (stack.length) {
    if (expanded >= maxNodes || ((expanded & 127) === 0 && Date.now() - t0 > maxMs)) return null;
    expanded++;
    const node = stack.pop();
    const bottles = node.bottles;
    let firstEmpty = -1;
    for (let j = 0; j < n; j++) {
      if (!bottles[j].length) { firstEmpty = j; break; }
    }
    const moves = [];
    for (let i = 0; i < n; i++) {
      const src = bottles[i];
      if (!src.length || isDone(src)) continue;
      const run = topRun(src);
      for (let j = 0; j < n; j++) {
        if (i === j || !canPour({ bottles }, i, j)) continue;
        const dst = bottles[j];
        const poured = Math.min(run, cap - dst.length);
        if (dst.length === 0) {
          if (j !== firstEmpty || poured === src.length) continue;
        }
        let prio = 0;
        if (dst.length > 0) {
          prio += 40;
          if (dst.length + poured === cap) prio += 35;
          if (src.length === poured) prio += 25;
        } else {
          prio -= 15;
          if (src.length > poured) prio += 10;
        }
        moves.push({ i, j, prio });
      }
    }
    moves.sort((a, b) => b.prio - a.prio);
    for (let k = moves.length - 1; k >= 0; k--) {
      const { i, j } = moves[k];
      const next = cloneState({ bottles, moves: 0 });
      pour(next, i, j);
      if (isWin(next)) {
        const path = [{ from: i, to: j }];
        for (let cur = node; cur && cur.move; cur = cur.parent) path.push(cur.move);
        return path.reverse();
      }
      const key = normalize(next);
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push({ bottles: next.bottles, parent: node, move: { from: i, to: j } });
    }
  }
  return null;
}

// ---- 死局快速探测(供死局预警使用) ----
// 返回:true(找到一条解) / false(搜索空间完整穷尽,确认无解) / null(超出节点或时间预算,未知)。
// 铁律:绝不把「没搜完」当成「无解」,只有完整搜完所有分支仍无解才返回 false。
// 搜索完备性说明:水排序的状态只取决于各瓶颜色排列、与历史路径无关,因此全局 visited 去重是完备的;
// 剪枝只做严格等价对称消除:
//   1) 不动已完成封瓶(与游戏内 isLocked 规则一致);
//   2) 整瓶纯色的未满瓶倒进空瓶只是换瓶号,结果同构,跳过;
//   3) 多个空瓶完全等价,只考虑倒进「第一个空瓶」。
export function probeSolvable(initBottles, options = {}) {
  const maxNodes = options.maxNodes || 60000;
  const maxMs = options.maxMs || 30;
  const start = initBottles.map((b) => b.slice());
  if (isWin({ bottles: start })) return true;

  const t0 = Date.now();
  const n = start.length;
  const seen = new Set([normalize({ bottles: start })]);
  const stack = [start];
  let expanded = 0;

  while (stack.length) {
    if (expanded >= maxNodes || (expanded & 255) === 0 && Date.now() - t0 > maxMs) {
      return null; // 预算耗尽:未知,不误报
    }
    expanded++;
    const bottles = stack.pop();

    // 收集本节点所有非等价冗余的合法移动
    const moves = [];
    let firstEmpty = -1;
    for (let j = 0; j < n; j++) {
      if (bottles[j].length === 0) { firstEmpty = j; break; }
    }
    for (let i = 0; i < n; i++) {
      const src = bottles[i];
      if (!src.length || isDone(src)) continue;
      const top = src[src.length - 1];
      let allSame = true;
      for (let k = 0; k < src.length; k++) if (src[k] !== top) { allSame = false; break; }
      for (let j = 0; j < n; j++) {
        if (i === j || !canPour({ bottles }, i, j)) continue;
        const dst = bottles[j];
        if (dst.length === 0) {
          if (j !== firstEmpty) continue; // 空瓶对称
          if (allSame) continue; // 纯色整瓶倒空瓶,对称无意义
        }
        // 启发式分值:能让目标满瓶/让源倒空/同色叠加 的优先
        let prio = 0;
        if (dst.length > 0) {
          prio += 10;
          if (dst.length + topRun(src) === cap) prio += 8; // 倒完刚好装满
          if (src.length <= topRun(src)) prio += 4; // 源瓶能倒空
        } else {
          prio -= 6; // 优先用非空瓶互倒,万不得已再用空瓶
        }
        moves.push({ i, j, prio });
      }
    }
    if (!moves.length) continue; // 死路,回溯
    moves.sort((a, b) => b.prio - a.prio);
    for (let k = 0; k < moves.length; k++) {
      const { i, j } = moves[k];
      const next = cloneState({ bottles, moves: 0 });
      pour(next, i, j);
      if (isWin(next)) return true;
      const key = normalize(next);
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push(next.bottles);
    }
  }
  return false; // 完整穷尽搜索空间仍无解 → 确认死局
}

function topRun(b) {
  const t = b[b.length - 1];
  let c = 0;
  for (let k = b.length - 1; k >= 0 && b[k] === t; k--) c++;
  return c;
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
