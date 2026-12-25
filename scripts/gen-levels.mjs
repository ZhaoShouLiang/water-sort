// scripts/gen-levels.mjs —— 离线关卡包生成器(固定种子,可重复生成)
// 产出:js/levels-data.js,共 400 关(4 章 × 100 关)。
// 生成方法与质量保障:
//   1. 2 空瓶:颜色序列 Fisher-Yates 随机分瓶,用 BFS 精确求最优解 minMoves;
//   2. 1 空瓶:采用「严格可逆的逆规则打乱」(每次从源瓶取 1 格顶色放到顶色不同/为空的未满瓶,
//      且源瓶拿走后为空或新顶色仍为同色)——保证逆序正放必为合法解,再用 BFS 求精确最优解;
//   3. 按 CONFIG.levelSpecs 的目标难度分(最优步数 + 单空瓶加权)拟合每一槽,生成后全量复核可解。
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CONFIG } from '../js/config.js';
import { LEVELS as PREV_LEVELS } from '../js/levels-data.js';
import { solve } from '../js/core/solver.js';
import { cap } from '../js/core/state.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, '..', 'js', 'levels-data.js');

function mulberry32(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shufflePool(colors, empties, rnd) {
  const pool = [];
  for (let c = 1; c <= colors; c++) for (let k = 0; k < cap; k++) pool.push(c);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
  }
  const bottles = [];
  for (let i = 0; i < colors; i++) bottles.push(pool.slice(i * cap, i * cap + cap));
  for (let e = 0; e < empties; e++) bottles.push([]);
  return bottles;
}

// 严格可逆的逆规则打乱(详见文件头注释)
function inverseScramble(colors, empties, steps, rnd) {
  const bottles = [];
  for (let c = 1; c <= colors; c++) bottles.push([c, c, c, c]);
  for (let e = 0; e < empties; e++) bottles.push([]);
  let lastI = -1;
  let lastJ = -1;
  for (let k = 0; k < steps; k++) {
    const opts = [];
    for (let i = 0; i < bottles.length; i++) {
      const src = bottles[i];
      if (!src.length) continue;
      const c = src[src.length - 1];
      if (src.length > 1 && src[src.length - 2] !== c) continue;
      for (let j = 0; j < bottles.length; j++) {
        if (i === j || bottles[j].length >= cap) continue;
        const dst = bottles[j];
        if (dst.length && dst[dst.length - 1] === c) continue;
        if (lastI === j && lastJ === i) continue; // 避免立刻倒回原地
        opts.push([i, j]);
      }
    }
    if (!opts.length) break;
    const pick = opts[Math.floor(rnd() * opts.length)];
    bottles[pick[1]].push(bottles[pick[0]].pop());
    lastI = pick[0];
    lastJ = pick[1];
  }
  return bottles;
}

function candidateBottles(colorCount, emptyCount, rnd) {
  if (emptyCount === 2) return shufflePool(colorCount, 2, rnd);
  const steps = Math.round(colorCount * 28 + 30);
  return inverseScramble(colorCount, 1, steps, rnd);
}

function levelScore(lv) {
  return lv.minMoves + (lv.emptyCount === 1 ? 9 : 0);
}

function fitCandidate(targetC, emptyCount, lo, hi, rnd, maxTries) {
  let best = null;
  let bestDist = Infinity;
  let bestScore = 0;
  const mid = (lo + hi) / 2;
  for (let t = 0; t < maxTries; t++) {
    // 允许颜色数在推荐值 ±1 内微调,让难度分更容易贴近目标曲线
    const dc = t < 10 ? 0 : t % 2 === 0 ? -1 : 1;
    const c = Math.max(3, Math.min(10, targetC + dc));
    const bottles = candidateBottles(c, emptyCount, rnd);
    const res = solve(bottles, 200000);
    if (!res) continue;
    const lv = {
      bottles,
      minMoves: res.moves.length,
      colorCount: c,
      emptyCount
    };
    const score = levelScore(lv);
    const dist = score >= lo && score <= hi ? 0 : Math.min(Math.abs(score - lo), Math.abs(score - hi));
    if (dist < bestDist || (dist === bestDist && Math.abs(score - mid) < Math.abs(bestScore - mid))) {
      best = lv;
      bestDist = dist;
      bestScore = score;
    }
    if (dist === 0) return lv;
  }
  return best;
}

const t0 = Date.now();
const rnd = mulberry32(20261225);
const levels = [];

for (let i = 0; i < CONFIG.levelSpecs.length; i++) {
  const [c, e, lo, hi] = CONFIG.levelSpecs[i];
  if (i === 0 && PREV_LEVELS.length && PREV_LEVELS[0]) {
    // 保留第 1 关(3 色 2 空,6 步经典入门局,供新手引导与冒烟测试)
    const keep = PREV_LEVELS[0];
    levels.push({
      bottles: keep.bottles.map((b) => b.slice()),
      minMoves: keep.minMoves,
      colorCount: keep.colorCount,
      emptyCount: keep.emptyCount
    });
    continue;
  }
  const lv = fitCandidate(c, e, lo, hi, rnd, e === 1 ? 35 : 18);
  if (!lv) throw new Error('槽位 ' + i + ' 生成失败');
  levels.push(lv);
  if ((i + 1) % 50 === 0) {
    console.log(`已生成 ${i + 1}/${CONFIG.levelSpecs.length} 关,耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
}

// ---- 全量复核:颜色守恒、瓶数 ----
for (let i = 0; i < levels.length; i++) {
  const lv = levels[i];
  if (lv.bottles.length !== lv.colorCount + lv.emptyCount) throw new Error(`L${i + 1} 瓶数不符`);
  const counts = {};
  for (const b of lv.bottles) {
    if (b.length > cap) throw new Error(`L${i + 1} 超容量`);
    for (const col of b) counts[col] = (counts[col] || 0) + 1;
  }
  if (Object.keys(counts).length !== lv.colorCount) throw new Error(`L${i + 1} 颜色种类不符`);
  for (const k in counts) if (counts[k] !== cap) throw new Error(`L${i + 1} 颜色数量不符`);
}

// ---- 紧凑编码写出 ----
function encodeBottles(bottles) {
  return bottles.map((b) => b.map((c) => String.fromCharCode(96 + c)).join('')).join(',');
}
const RAW = levels.map((lv) => encodeBottles(lv.bottles));
const MIN = levels.map((lv) => lv.minMoves);
const META = levels.map((lv) => `[${lv.colorCount},${lv.emptyCount}]`);

const chunk = (arr, n, fmt) => {
  const lines = [];
  for (let i = 0; i < arr.length; i += n) lines.push('  ' + arr.slice(i, i + n).map(fmt).join(', ') + ',');
  return lines.join('\n');
};

const out = `// js/levels-data.js —— 本文件由 scripts/gen-levels.mjs 自动生成(固定种子,可重复生成),请勿手改。
// 共 400 关(4 章 × 100 关),所有关卡均由 BFS 精确求解验证可解,minMoves 为真实最少步数。
// 紧凑编码:字母 a~j 表示颜色 1~10,每瓶一段字母,瓶与瓶之间用逗号分隔(空瓶即空串)。
const RAW = [
${chunk(RAW, 5, (s) => JSON.stringify(s))}
];
const MIN = [
${chunk(MIN, 20, (v) => String(v))}
];
const META = [
${chunk(META, 10, (s) => s)}
];

function decodeBottles(raw) {
  const parts = raw.split(',');
  const out = new Array(parts.length);
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i];
    const arr = new Array(s.length);
    for (let k = 0; k < s.length; k++) arr[k] = s.charCodeAt(k) - 96;
    out[i] = arr;
  }
  return out;
}

export const LEVELS = RAW.map((raw, i) => ({
  bottles: decodeBottles(raw),
  minMoves: MIN[i],
  colorCount: META[i][0],
  emptyCount: META[i][1]
}));

export const LEVEL_COUNT = LEVELS.length;
`;

writeFileSync(OUT, out, 'utf8');
console.log(`写入完成:${levels.length} 关,总耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s,文件大小 ${(out.length / 1024).toFixed(1)} KB`);

// 打印各章难度摘要
for (let ch = 0; ch < 4; ch++) {
  const seg = levels.slice(ch * 100, ch * 100 + 100);
  const m = seg.map((l) => l.minMoves);
  const one = seg.filter((l) => l.emptyCount === 1).length;
  console.log(`第 ${ch + 1} 章:最优步数 min/avg/max = ${Math.min(...m)} / ${(m.reduce((a, b) => a + b, 0) / m.length).toFixed(1)} / ${Math.max(...m)},单空瓶关 ${one} 个`);
}
