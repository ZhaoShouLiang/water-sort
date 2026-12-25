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
import { solve } from '../js/core/solver.js';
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

// ---- 场景 ----
{
  const { env, app } = boot();
  env.step(45); // 等试管入场动画完成
  capture(env, '第1关 开局(晨光+置物架)');
  const c = center(app, 0);
  env.tap(c.x, c.y);
  env.step(25);
  capture(env, '第1关 选中试管(柔光+底光晕)');
  const mv = findMove(app);
  env.tap(c.x, c.y); // 取消
  env.step(8);
  env.tap(center(app, mv.from).x, center(app, mv.from).y);
  env.step(3);
  env.tap(center(app, mv.to).x, center(app, mv.to).y);
  env.step(27); // 举起后倒水中:倾斜液面水平 + 弧水 + 涟漪
  capture(env, '第1关 倒水中(水平液面+弧水)');
  env.step(100);
  app.game.hint();
  env.step(20);
  capture(env, '第1关 提示(流动星光)');
  app.destroy();
}
{
  const { env, app } = boot();
  app.loadLevel(5); // 多色关卡,瓶子更多颜色更丰富
  env.step(40);
  playSome(app, env, 4);
  env.step(30);
  capture(env, '第6关 中盘(多色弯月液层)');
  app.destroy();
}
{
  const { env, app } = boot();
  playSome(app, env, 5);
  const res = solve(app.game.state.bottles, 3000000);
  const mv = res.moves[0];
  env.tap(center(app, mv.from).x, center(app, mv.from).y);
  env.step(2);
  env.tap(center(app, mv.to).x, center(app, mv.to).y);
  env.step(52);
  capture(env, '过关:最后一滴落下');
  env.step(40); // 皇冠徽章弹出 + 第一颗星刚点亮闪光
  capture(env, '过关面板:皇冠弹出与星光');
  env.step(70);
  capture(env, '过关面板:完整三星');
  app.destroy();
}
{
  const { env, app } = boot();
  app.loadLevel(8); // 7 色 9 瓶,两行
  env.step(40);
  playSome(app, env, 7);
  app.game.addExtraBottle();
  env.step(60);
  capture(env, '第9关 两行 + 加瓶');
  app.destroy();
}
{
  const { env, app } = boot();
  app.loadLevel(11);
  app.game.addExtraBottle();
  app.game.addExtraBottle();
  env.step(40);
  playSome(app, env, 9);
  capture(env, '第12关 终局 11 瓶三行');
  app.destroy();
}
{
  const { env, app } = boot({ width: 320, height: 568, dpr: 2 });
  app.loadLevel(6);
  env.step(45);
  capture(env, '小屏 320x568 第7关');
  app.destroy();
}
{
  const { env, app } = boot({ width: 400, height: 840, dpr: 2 });
  env.step(45);
  playSome(app, env, 3);
  env.step(30);
  capture(env, '桌面舞台 400x840');
  app.destroy();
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
