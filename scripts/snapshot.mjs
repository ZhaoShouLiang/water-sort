// scripts/snapshot.mjs —— 画面快照工具(无需浏览器/微信开发者工具)。
// 在 Node 里用模拟微信环境跑真实的 GameApp,把某一帧的 canvas 绘制指令录下来,
// 再生成一个能在浏览器里原样回放的 HTML,用于人工检查画面。
//
// 用法: node scripts/snapshot.mjs [输出目录]
// 输出: snap-N.html(每个文件最多排 4 帧),用浏览器打开即可查看。
import { writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installFakeWx } from './fake-wx.mjs';
import { GameApp } from '../js/app.js';
import { solve, probeSolvable } from '../js/core/solver.js';
import { canPour } from '../js/core/state.js';

const outDir = process.argv[2] || join(tmpdir(), 'water-sort-snap');
mkdirSync(outDir, { recursive: true });

const frames = [];

function center(app, i) {
  const p = app.renderer.layout.positions[i];
  return { x: p.x + app.renderer.layout.tw / 2, y: p.y + app.renderer.layout.th / 2 };
}

// 跑到指定条件后录一帧
function capture(env, label) {
  env.ops.length = 0;
  env.step(1);
  frames.push({ label, width: env.wx.getSystemInfoSync().windowWidth, height: env.wx.getSystemInfoSync().windowHeight, ops: env.ops.slice() });
}

function boot(opts) {
  const env = installFakeWx(Object.assign({ record: true }, opts));
  const app = new GameApp({ parent: null });
  env.step(4);
  return { env, app };
}

// 执行一步着法(用模拟触摸),并让动画走完
function doMove(env, app, mv) {
  const a = center(app, mv.from);
  const b = center(app, mv.to);
  env.tap(a.x, a.y);
  env.step(2);
  env.tap(b.x, b.y);
  env.step(90);
}

// 把某一局面前几步按解法走掉,得到一个"下到一半"的局面
function playSome(app, env, steps) {
  const res = solve(app.game.state.bottles, 3000000);
  for (let i = 0; i < steps && i < res.moves.length; i++) doMove(env, app, res.moves[i]);
}

// 找一步合法着法
function findMove(app) {
  const n = app.game.state.bottles.length;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (canPour(app.game.state, i, j)) return { from: i, to: j };
    }
  }
  return null;
}

// 在指定关卡摆出一个确认无解的局面(含上一步撤销快照)
function forceDeadlock(app, levelIndex) {
  app.loadLevel(levelIndex);
  for (let seed = 11; seed < 120; seed++) {
    let s = seed;
    const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const st = { bottles: app.game.level.bottles.map((b) => b.slice()), moves: 0 };
    let prev = st.bottles.map((b) => b.slice());
    let dead = false;
    for (let k = 0; k < 25; k++) {
      prev = st.bottles.map((b) => b.slice());
      const ms = [];
      for (let i = 0; i < st.bottles.length; i++) for (let j = 0; j < st.bottles.length; j++) if (canPour(st, i, j)) ms.push([i, j]);
      if (!ms.length) break;
      const [i, j] = ms[Math.floor(rnd() * ms.length)];
      const top = st.bottles[i][st.bottles[i].length - 1];
      while (st.bottles[i].length && st.bottles[i][st.bottles[i].length - 1] === top && st.bottles[j].length < 4) st.bottles[j].push(st.bottles[i].pop());
      if (probeSolvable(st.bottles, { maxNodes: 80000, maxMs: 80 }) === false) { dead = true; break; }
    }
    if (dead) {
      app.game.history = [{ bottles: prev, moves: 0 }];
      app.game.state.bottles = st.bottles.map((b) => b.slice());
      app.game.state.moves = 5;
      app.game.undoRemaining = 2;
      app.checkDeadlock();
      return true;
    }
  }
  return false;
}
// ---- 场景(12 帧,每页 4 帧) ----
// 页 1:液层修复 + 新手引导两步 + 目标高亮 + 倒水 + 多色中盘
{
  const { env, app } = boot();
  env.step(45);
  capture(env, 'P1-1 第1关开局+新手引导①(混色正常)');
  const d1 = app.tutorialViewData();
  const c1 = center(app, d1.from);
  env.tap(c1.x, c1.y);
  env.step(25);
  capture(env, 'P1-2 新手引导② + 合法目标微光');
  const dNow = app.tutorialViewData();
  const tTo = center(app, dNow.to);
  env.tap(tTo.x, tTo.y); // 点推荐目标瓶开始真实倒水
  env.step(28);
  capture(env, 'P1-3 倒水中(倾斜分层与弧水)');
  env.step(100);
  capture(env, 'P1-4 第1关完成一步后(引导已毕业)');
  app.destroy();
}
{
  const { env, app } = boot();
  app.loadLevel(4); // 第 5 关 5 色左右
  env.step(40);
  playSome(app, env, 4);
  env.step(30);
  capture(env, 'P2-1 多色中盘(混色层叠分明)');
  app.destroy();

  const b2 = boot();
  forceDeadlock(b2.app, 250);
  b2.env.step(30);
  capture(b2.env, 'P2-2 死局预警(横幅+撤销金环)');
  b2.app.destroy();

  const b3 = boot();
  forceDeadlock(b3.app, 120);
  b3.app.game.undoRemaining = 0; // 免费次数用完的提示分支
  b3.env.step(20);
  capture(b3.env, 'P2-3 死局(免费撤销已用完文案)');
  b3.app.destroy();

  const b4 = boot({ width: 320, height: 568, dpr: 2 });
  forceDeadlock(b4.app, 250);
  b4.env.step(30);
  capture(b4.env, 'P2-4 小屏 320x568 死局预警');
  b4.app.destroy();
}
{
  const fakeStars = { 0: 3, 1: 3, 2: 2, 3: 3, 4: 2, 5: 3, 6: 1, 7: 3, 8: 2, 9: 3, 10: 2, 11: 3, 12: 3, 13: 2, 14: 3 };
  const b1 = boot();
  Object.assign(b1.app.renderer.starMap, fakeStars);
  b1.app.loadLevel(3);
  b1.env.step(20);
  b1.app.openSelect();
  b1.env.step(5);
  capture(b1.env, 'P3-1 选关页 第1章(星级+当前关框)');
  b1.app.renderer.setSelectChapter(2);
  b1.app.renderer.selectState.scrollY = 0;
  b1.env.step(5);
  capture(b1.env, 'P3-2 选关页 切到第3章大师');
  b1.app.renderer.setSelectChapter(3);
  b1.app.renderer.selectState.scrollY = 420; // 滚到炼狱章中部
  b1.env.step(5);
  capture(b1.env, 'P3-3 选关页 第4章滚动后');
  b1.app.destroy();

  const b2 = boot();
  appSelect240(b2);
  capture(b2.env, 'P3-4 第240关 两行满编(8色10瓶)');
  b2.app.destroy();

  // 第 13 帧:过关面板回归(放单独页或替换)
}
function appSelect240(b) {
  b.app.loadLevel(239);
  b.env.step(40);
  playSome(b.app, b.env, 6);
  b.env.step(10);
}

// ---- 生成回放页 ----
const PER_PAGE = 4;
const pages = Math.ceil(frames.length / PER_PAGE);
for (let p = 0; p < pages; p++) {
  const slice = frames.slice(p * PER_PAGE, p * PER_PAGE + PER_PAGE);
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>snapshot ${p + 1}</title>
<style>
  body{margin:0;background:#6b6b6b;font:13px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",Arial,sans-serif}
  .row{display:flex;flex-wrap:wrap;gap:16px;padding:16px}
  .f{background:#fff;box-shadow:0 6px 20px rgba(0,0,0,.35);border-radius:18px;overflow:hidden}
  .f canvas{display:block}
  .l{position:absolute;color:#fff;background:rgba(0,0,0,.55);padding:2px 8px;border-radius:10px;margin:8px;font-size:12px}
  .w{position:relative}
</style></head><body><div class="row" id="row"></div>
<script>
const FRAMES = ${JSON.stringify(slice)};
const row = document.getElementById('row');
for (const f of FRAMES) {
  const d = document.createElement('div'); d.className = 'f';
  const w = document.createElement('div'); w.className = 'w';
  const c = document.createElement('canvas');
  c.width = f.width * 2; c.height = f.height * 2;
  c.style.width = f.width + 'px'; c.style.height = f.height + 'px';
  const l = document.createElement('div'); l.className = 'l'; l.textContent = f.label;
  w.appendChild(c); w.appendChild(l); d.appendChild(w); row.appendChild(d);
  const ctx = c.getContext('2d');
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  const resolve = (v) => {
    if (v && v.__g) {
      const g = v.__g === 'createLinearGradient' ? ctx.createLinearGradient(...v.args) : ctx.createRadialGradient(...v.args);
      for (const s of v.stops) g.addColorStop(s[0], s[1]);
      return g;
    }
    return v;
  };
  for (const op of f.ops) {
    if (op.m) { const fn = ctx[op.m]; if (typeof fn === 'function') fn.apply(ctx, op.a.map(resolve)); }
    else ctx[op.s] = resolve(op.v);
  }
}
</script></body></html>`;
  writeFileSync(join(outDir, `snap-${p + 1}.html`), html, 'utf8');
}
console.log(`已生成 ${pages} 个快照页 → ${outDir}`);
for (const f of frames) console.log(' -', f.label, `(${f.ops.length} 条绘制指令)`);
