// js/render/renderer.js —— 渲染器「琉璃晨光 · Glass Atelier」。
// 场景:奶油极光背景 + 斜射晨光 + 每排磨砂晶石置物架(瓶子稳稳立于架上,投影落在板面)。
// 试管:直筒厚玻璃水晶管(中空瓶口唇环、弯月液层、水平液面、空心气泡、液体同色环境反光)。
// 所有画面都用 canvas 基础能力绘制,微信小游戏与浏览器共用同一套外观。
import { CONFIG, CHAPTERS } from '../config.js';
import { cap, isDone, canPour } from '../core/state.js';
import { LEVELS } from '../levels-data.js';
import { createCanvas, resizeCanvas } from '../adapter.js';
import { clamp } from '../utils.js';
import { UI, liquidOf, font } from './theme.js';
import { computeLayout, hitLayout } from './layout.js';
import {
  TAU, lerp, easeOutCubic, easeInOutCubic, easeOutBack,
  roundRect, oval, starPath, sparklePath, crownPath, softShadow,
  tubePath, tubeInnerPath, tubeGeom, drawIcon
} from './draw.js';
import { Particles } from './effects.js';

const POUR_ANGLE = (76 * Math.PI) / 180; // 倒水时试管的倾斜角
const DOCK_SAFE_H = 122; // 与 layout.js 的 DOCK_H 保持一致(气泡底部避让)

export class Renderer {
  constructor(parent, size) {
    this.canvas = null;
    this.ctx = null;
    this.dpr = 1;
    this.width = 375;
    this.height = 667;
    this.safeTop = 0;
    this.safeBottom = 0;
    this.time = 0;
    this.enterT = 0; // 关卡入场时间(试管依次弹入)
    this.tubes = []; // 每个试管的显示状态 {px,py,rot,scale,shake,pop}
    this.pour = null; // 进行中的倒水动画
    this.drag = null; // 进行中的拖拽 {idx,sx,sy,dx,dy}
    this.particles = new Particles();
    this.buttons = []; // 上一帧画出的可点按钮,供命中检测
    this.pressedId = null;
    this.win = null; // 过关面板状态
    this.muted = false;
    this.adsAvailable = true;
    this.bestMap = {}; // 各关最佳步数 {levelIndex: moves},由 app 注入
    this.starMap = {}; // 各关历史最高星级 {levelIndex: 1~3},由 app 注入
    this.challengeSet = new Set(); // 宗师挑战精选关卡全局索引集合
    this.challengeStats = { wins: 0 };
    this.scene = 'game'; // 'game' | 'select'
    this.deadlocked = false; // 当前局面是否已确认无解(由 app 探测注入)
    this.selectState = { chapter: 0, scrollY: 0 }; // 选关页状态
    this.onPourEnd = null;
    this.grads = {}; // 渐变对象缓存
    this.resize(parent, size);
  }

  // ---- 生命周期 ----

  resize(parent, size) {
    size = size || {};
    this.width = size.width || 375;
    this.height = size.height || 667;
    this.safeTop = size.safeTop || 0;
    this.safeBottom = size.safeBottom || 0;
    this.grads = {};
    if (!this.canvas) {
      const c = createCanvas(parent, this.width, this.height);
      this.canvas = c.canvas;
      this.ctx = c.ctx;
      this.dpr = c.dpr;
    } else {
      resizeCanvas(this.canvas, this.ctx, this.width, this.height, this.dpr);
    }
  }

  reset() {
    this.tubes = [];
    this.pour = null;
    this.drag = null;
    this.win = null;
    this.pressedId = null;
    this.enterT = 0;
    this.deadlocked = false;
    this.particles = new Particles();
  }

  // ---- 命中检测 ----

  hitButton(x, y) {
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i];
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b;
    }
    return null;
  }

  hitTube(x, y) {
    return hitLayout(this.layout, x, y);
  }

  setPressed(id) {
    this.pressedId = id;
  }

  // ---- 交互反馈 ----

  beginDrag(idx, x, y) {
    this.drag = { idx, sx: x, sy: y, dx: 0, dy: 0 };
  }

  moveDrag(x, y) {
    if (!this.drag) return;
    this.drag.dx = clamp(x - this.drag.sx, -170, 170);
    this.drag.dy = clamp(y - this.drag.sy, -150, 170);
  }

  endDrag() {
    this.drag = null;
  }

  nudge(idx) {
    const t = this.tubes[idx];
    if (t) t.shake = 1;
  }

  pop(idx, color) {
    const t = this.tubes[idx];
    if (!t || !this.layout) return;
    t.pop = 1;
    const g = tubeGeom(this.layout.tw, this.layout.th);
    const p = this.layout.positions[idx];
    this.particles.sparkle(p.x + g.cx, p.y + 18, color ? liquidOf(color).light : UI.gold);
  }

  playPour(move) {
    const A = CONFIG.anim;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const tr = L.positions[move.to];
    const side = tr.x + g.cx > this.width / 2 ? -1 : 1;
    const pourMs = A.pourBaseMs + A.perUnitMs * move.poured;
    this.drag = null;
    this.pour = {
      move,
      t: 0,
      e: 0,
      q: 0,
      liftMs: A.liftMs,
      pourMs,
      settleMs: A.settleMs,
      total: A.liftMs + pourMs + A.settleMs,
      side
    };
    return this.pour.total;
  }

  showWin(info) {
    this.win = {
      t: 0,
      stars: info.stars || 1,
      moves: info.moves,
      minMoves: info.minMoves,
      isNewBest: !!info.isNewBest,
      isLast: !!info.isLast,
      inChallenge: !!info.inChallenge,
      showChallenge: !!info.showChallenge,
      inviteReady: !!info.inviteReady
    };
    this.particles.confetti(this.width);
  }

  hideWin() {
    this.win = null;
  }

  // ---- 主绘制 ----

  draw(view, dt) {
    const ctx = this.ctx;
    if (!ctx) return;
    dt = clamp(dt || 0.016, 0, 0.05);
    this.time += dt;
    if (this.scene === 'select') {
      this.particles.update(dt);
      this.drawBackground();
      this.buttons = [];
      this.drawLevelSelect();
      this.particles.draw(ctx, 'front');
      return;
    }
    this.enterT += dt;
    this.currentLevelIndex = view.levelIndex;
    const n = view.bottles.length;
    this.layout = computeLayout({ width: this.width, height: this.height, count: n, safeTop: this.safeTop });
    this.syncTubes(n);
    this.updateAnimations(dt);
    this.updateTubes(dt, view);
    this.particles.update(dt);

    this.drawBackground();
    this.drawShelves();
    this.drawTargetHints(view); // 选中源瓶后,合法目标瓶的外圈微光(在试管下层,被管身压住内圈只留外晕)

    // 被选中/拖拽/正在倒水的试管最后画,压在最上层
    const top = this.pour ? this.pour.move.from : this.drag ? this.drag.idx : view.selected;
    for (let i = 0; i < n; i++) {
      if (i !== top) this.drawTube(i, view);
    }
    if (top !== null && top !== undefined && top < n) this.drawTube(top, view);
    this.drawStream();
    this.drawHintArrow(view);
    this.drawTutorial(view);
    this.particles.draw(ctx, 'back');

    this.buttons = [];
    this.drawTopBar(view);
    this.drawDock(view);
    if (this.deadlocked && !this.win && !view.won) this.drawDeadlockBanner(view);
    else if (!this.win && !view.won && view.hintText) this.drawHintBubble(view);
    if (this.win) this.drawWinPanel();
    this.particles.draw(ctx, 'front');
  }

  syncTubes(n) {
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    while (this.tubes.length < n) {
      const i = this.tubes.length;
      const p = L.positions[i];
      this.tubes.push({ px: p.x + g.cx, py: p.y + g.y0, rot: 0, scale: 1, shake: 0, pop: this.tubes.length ? 1 : 0 });
    }
    this.tubes.length = n;
  }

  updateAnimations(dt) {
    if (this.pour) {
      const p = this.pour;
      p.t += dt * 1000;
      if (p.t < p.liftMs) {
        p.e = easeInOutCubic(p.t / p.liftMs);
        p.q = 0;
      } else if (p.t < p.liftMs + p.pourMs) {
        p.e = 1;
        p.q = (p.t - p.liftMs) / p.pourMs;
      } else {
        p.e = 1 - easeInOutCubic((p.t - p.liftMs - p.pourMs) / p.settleMs);
        p.q = 1;
      }
      if (p.t >= p.total) {
        this.pour = null;
        if (this.onPourEnd) this.onPourEnd(p.move);
      }
    }
    if (this.win) this.win.t += dt;
  }

  updateTubes(dt, view) {
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const kEase = 1 - Math.exp(-dt * 16);
    const kDrag = 1 - Math.exp(-dt * 34);
    for (let i = 0; i < this.tubes.length; i++) {
      const t = this.tubes[i];
      const rest = L.positions[i];
      let tx = rest.x + g.cx;
      let ty = rest.y + g.y0;
      let rot = 0;
      let scale = 1;
      let k = kEase;

      if (this.pour && this.pour.move.from === i) {
        const tr = L.positions[this.pour.move.to];
        const hx = tr.x + g.cx + this.pour.side * g.tw * 0.2;
        const hy = tr.y - 4;
        const e = this.pour.e;
        tx = lerp(tx, hx, e);
        ty = lerp(ty, hy, e);
        rot = -this.pour.side * POUR_ANGLE * e;
        scale = 1 + 0.03 * e;
        k = 1;
      } else if (this.drag && this.drag.idx === i) {
        tx += this.drag.dx;
        ty += this.drag.dy - 32;
        rot = clamp(this.drag.dx * 0.0009, -0.1, 0.1);
        scale = 1.06;
        k = kDrag;
      } else if (view.selected === i) {
        ty -= 20 + Math.sin(this.time * 5) * 2.2;
        scale = 1.04;
      }

      t.px += (tx - t.px) * k;
      t.py += (ty - t.py) * k;
      t.rot += (rot - t.rot) * k;
      t.scale += (scale - t.scale) * k;
      if (t.shake > 0) t.shake = Math.max(0, t.shake - dt * 3.4);
      if (t.pop > 0) t.pop = Math.max(0, t.pop - dt * 2.4);
    }
  }

  // 这一帧某支试管里"显示"的液体:倒水动画期间按进度插值
  unitsOf(i, view) {
    const live = view.bottles[i];
    const out = { list: live, frac: 0, fracColor: 0, corked: live.length === cap && isDone(live) };
    const p = this.pour;
    if (!p) return out;
    if (p.move.from === i) {
      const keep = p.move.fromBefore.length - p.move.poured * p.q;
      const cnt = Math.floor(keep + 0.0001);
      out.list = p.move.fromBefore.slice(0, cnt);
      out.frac = keep - cnt;
      out.fracColor = p.move.color;
    } else if (p.move.to === i) {
      const add = p.move.poured * p.q;
      const cnt = Math.floor(add + 0.0004);
      const list = p.move.toBefore.slice();
      for (let k = 0; k < cnt; k++) list.push(p.move.color);
      out.list = list;
      out.frac = add - cnt;
      out.fracColor = p.move.color;
      out.corked = false;
    }
    return out;
  }

  // ---- 背景 ----

  drawBackground() {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const gr = ctx.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, UI.bgTop);
    gr.addColorStop(0.52, UI.bgMid);
    gr.addColorStop(1, UI.bgBottom);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, W, H);

    // 缓慢漂移的极光柔光团
    this.drawBlob(W * 0.14 + Math.sin(this.time * 0.25) * 14, H * 0.12, W * 0.78, UI.blobA);
    this.drawBlob(W * 0.9 + Math.cos(this.time * 0.21) * 16, H * 0.84, W * 0.82, UI.blobB);
    this.drawBlob(W * 0.85, H * 0.32, W * 0.5, 'rgba(255,236,196,0.35)');

    // 左上斜射的晨光光束(极淡,营造清晨通透空气感)
    this.drawBeam(W * 0.16, -40, W * 0.24, 0.22);
    this.drawBeam(W * 0.34, -40, W * 0.09, 0.3);
  }

  drawBeam(x, y, w, alpha) {
    const ctx = this.ctx;
    const H = this.height;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(0.44);
    const gr = ctx.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.5, 'rgba(255,255,255,' + alpha + ')');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, w, H * 1.5);
    ctx.restore();
  }

  drawBlob(cx, cy, r, color) {
    const ctx = this.ctx;
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, color);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // ---- 磨砂晶石置物架 ----

  drawShelves() {
    const ctx = this.ctx;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    for (let r = 0; r < L.rows; r++) {
      let minX = Infinity;
      let maxX = -Infinity;
      let baseY = 0;
      for (let i = r * L.cols; i < Math.min(this.tubes.length, (r + 1) * L.cols); i++) {
        const p = L.positions[i];
        minX = Math.min(minX, p.x);
        maxX = Math.max(maxX, p.x + L.tw);
        baseY = p.y + L.th;
      }
      if (minX > maxX) continue;
      const sx = minX - 14;
      const sw = maxX - minX + 28;
      const sy = baseY - 1.5;
      const sh = 12;

      // 板子投在背景上的长而柔的悬浮阴影
      ctx.save();
      ctx.translate(sx + sw / 2, sy + sh + 11);
      ctx.scale(1, 0.24);
      const gr = ctx.createRadialGradient(0, 0, sw * 0.1, 0, 0, sw * 0.56);
      gr.addColorStop(0, 'rgba(140,95,120,0.20)');
      gr.addColorStop(1, 'rgba(140,95,120,0)');
      ctx.fillStyle = gr;
      ctx.beginPath();
      ctx.arc(0, 0, sw * 0.56, 0, TAU);
      ctx.fill();
      ctx.restore();

      // 板身:暖白晶石渐变 + 顶部亮面 + 底部细厚度线(厚 12px,有玉石质感)
      roundRect(ctx, sx, sy, sw, sh, 6);
      const body = ctx.createLinearGradient(0, sy, 0, sy + sh);
      body.addColorStop(0, '#FFFFFF');
      body.addColorStop(0.38, '#FCF4EF');
      body.addColorStop(0.82, '#EEDDD6');
      body.addColorStop(1, '#E4CCC4');
      ctx.fillStyle = body;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(170,125,140,0.2)';
      ctx.stroke();

      roundRect(ctx, sx + 5, sy + 1.5, sw - 10, 2.4, 1.2);
      ctx.fillStyle = 'rgba(255,255,255,0.98)';
      ctx.fill();
      void g;
    }
  }

  // 瓶子落在板面上的椭圆接触影(随高度变淡变小)
  drawContactShadow(cx, y, tw, lift, tint) {
    const ctx = this.ctx;
    const rx = tw * 0.58 * (1 - lift * 0.32);
    const alpha = 0.26 * (1 - lift * 0.62);
    ctx.save();
    ctx.translate(cx, y);
    ctx.scale(1, 0.22);
    const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    gr.addColorStop(0, 'rgba(96,62,88,' + alpha.toFixed(3) + ')');
    gr.addColorStop(1, 'rgba(96,62,88,0)');
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, TAU);
    ctx.fill();

    // 选中 / 提示时,板面上泛起一圈对应颜色的光环
    if (tint) {
      const hr = rx * 1.5;
      const hg = ctx.createRadialGradient(0, 0, 0, 0, 0, hr);
      hg.addColorStop(0, tint);
      hg.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.globalAlpha = 0.55 + 0.25 * Math.sin(this.time * 6);
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(0, 0, hr, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- 试管 ----

  drawTube(i, view) {
    const ctx = this.ctx;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const t = this.tubes[i];
    const rest = L.positions[i];
    const units = this.unitsOf(i, view);

    const lift = clamp((rest.y + g.y0 - t.py) / 80, 0, 1);
    const isSel = view.selected === i;
    const hinted = (!!view.hintMove && (view.hintMove.from === i || view.hintMove.to === i)) || view.hintSource === i;
    const tint = hinted ? 'rgba(255,181,31,0.32)' : isSel ? 'rgba(255,107,74,0.26)' : null;
    this.drawContactShadow(rest.x + g.cx, rest.y + L.th + 3, L.tw, lift, tint);

    // 入场依次上浮淡入(只作用于绘制位移,不影响 t.px 命中与拖拽)
    const enterP = clamp((this.enterT - i * 0.032) / 0.5, 0, 1);
    const enterDy = (1 - easeOutCubic(enterP)) * 30;

    let px = t.px;
    let scale = t.scale;
    if (t.shake > 0) px += Math.sin(t.shake * 42) * 7 * t.shake;
    if (t.pop > 0) scale *= 1 + 0.15 * Math.sin(t.pop * Math.PI);

    ctx.save();
    if (enterP < 1) ctx.globalAlpha = clamp(enterP * 2.4, 0, 1);
    ctx.translate(px, t.py + enterDy);
    ctx.rotate(t.rot);
    ctx.scale(scale, scale);
    ctx.translate(-g.cx, -g.y0);

    // 选中 / 提示:双层柔光 + 一圈亮白细描边
    if (isSel || hinted) {
      tubePath(ctx, g);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 20;
      ctx.strokeStyle = hinted ? 'rgba(255,181,31,0.10)' : 'rgba(255,107,74,0.10)';
      ctx.stroke();
      ctx.lineWidth = 11;
      ctx.strokeStyle = hinted ? 'rgba(255,181,31,0.22)' : 'rgba(255,107,74,0.22)';
      ctx.stroke();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = hinted ? 'rgba(255,196,55,0.95)' : 'rgba(255,255,255,0.98)';
      ctx.stroke();
    } else if (units.corked) {
      // 已成瓶:常驻一圈极淡的金色微光,一眼识别"已完成"
      tubePath(ctx, g);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(255,191,36,0.18)';
      ctx.stroke();
    }

    // 玻璃外底
    tubePath(ctx, g);
    ctx.fillStyle = this.cached('body|' + L.tw, function () {
      const gr = ctx.createLinearGradient(0, 0, 0, g.th);
      gr.addColorStop(0, 'rgba(255,255,255,0.56)');
      gr.addColorStop(0.35, 'rgba(255,255,255,0.20)');
      gr.addColorStop(1, 'rgba(255,255,255,0.32)');
      return gr;
    });
    ctx.fill();

    // 液体裁剪在内壁路径里,严格留出玻璃壁厚与底部玻璃厚度
    ctx.save();
    tubeInnerPath(ctx, g);
    ctx.clip();
    // 玻璃内腔的冷调微阴影画在液体下方:空瓶在浅色背景上也有通透的腔体深度,不影响液色纯净
    ctx.fillStyle = this.cached('cavity|' + g.tw + '|' + g.th, function () {
      const gr = ctx.createLinearGradient(0, g.y0, 0, g.liqBot);
      gr.addColorStop(0, 'rgba(116,94,136,0.14)');
      gr.addColorStop(0.4, 'rgba(116,94,136,0.07)');
      gr.addColorStop(1, 'rgba(116,94,136,0.03)');
      return gr;
    });
    ctx.fillRect(0, 0, g.tw, g.th);
    this.drawLiquid(g, units, i, t.rot);
    ctx.restore();

    // 玻璃明暗与高光(覆盖在液体之上,形成玻璃罩在液体外的通透感)
    ctx.save();
    tubePath(ctx, g);
    ctx.clip();
    this.drawGlassShading(g, units);
    ctx.restore();

    // 外轮廓线
    tubePath(ctx, g);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = UI.glassLine;
    ctx.stroke();

    // 加厚中空玻璃瓶口(外唇亮环 + 内孔微暗椭圆,呈现真实玻璃壁厚度)
    this.drawRim(g);

    if (units.corked) this.drawCork(g);
    ctx.restore();
  }

  drawLiquid(g, u, i, rot) {
    const ctx = this.ctx;
    const total = u.list.length + u.frac;
    if (total < 0.003) return;

    const unit = (g.liqBot - g.liqTop) / cap;
    const surfaceY = g.liqBot - total * unit;

    // 物理细节:液面在重力下始终水平。绕当前液面反向旋转 -rot,在此坐标系里液层互相平行、液面水平,
    // 超出管身的部分由内壁 clip 裁掉,底部圆弧形也由内壁路径精确裁出。
    ctx.save();
    ctx.translate(g.cx, surfaceY);
    ctx.rotate(-(rot || 0));
    ctx.translate(-g.cx, -surfaceY);

    const x = g.cx - g.th;
    const w = g.th * 2;

    // 每层从自己的顶面画到深处,由内壁 clip 裁出圆底;必须【从上到下】(k 从大到小)绘制,
    // 后画的下层盖住自己以下的部分——这样底层在任意倾斜角下贴满圆底不露白,也不会盖住上方液层。
    const deep = g.liqBot + g.th; // 足够深即可,管底圆弧由 clip 精确裁切
    for (let k = u.list.length - 1; k >= 0; k--) {
      const topY = g.liqBot - (k + 1) * unit; // u.list[k] 占据 [topY, topY + unit] 这一格
      ctx.fillStyle = this.liquidGrad(u.list[k], g.tw);
      ctx.fillRect(x, topY, w, Math.max(1, deep - topY));
      // 层间微弯月面(浅色细弧面,画在该层顶缘,不被后续下层覆盖)
      if (k > 0) {
        oval(ctx, g.cx, topY + 0.8, g.th * 0.6, 2.4);
        ctx.fillStyle = liquidOf(u.list[k]).light;
        ctx.globalAlpha = 0.42;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    if (u.frac > 0.002) {
      // 正在倒入的分数层位于液面 surfaceY 处、厚度仅 frac*unit,只画自身厚度(略向下重叠防缝隙)
      ctx.fillStyle = this.liquidGrad(u.fracColor, g.tw);
      ctx.fillRect(x, surfaceY, w, Math.max(1, u.frac * unit + 2));
    }

    // 最上层液面:有透视的椭圆液面 + 受光亮边
    const pal = liquidOf(u.frac > 0.002 ? u.fracColor : u.list[u.list.length - 1]);
    oval(ctx, g.cx, surfaceY + 0.8, g.th * 0.6, 2.8);
    ctx.fillStyle = pal.top;
    ctx.globalAlpha = 0.92;
    ctx.fill();
    ctx.globalAlpha = 1;

    // 液面上一弯高光细弧
    ctx.beginPath();
    ctx.arc(g.cx - g.tw * 0.06, surfaceY + 1.2, g.tw * 0.3, Math.PI * 1.12, Math.PI * 1.78);
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1.3;
    ctx.lineCap = 'round';
    ctx.stroke();

    // 液体里的空心小气泡(缓慢上浮,带白边高光,静止画面也有生命力)
    for (let b = 0; b < 4; b++) {
      const ph = this.time * (0.2 + (b % 2) * 0.07) + b * 0.29 + i * 0.17;
      const cyc = ph % 1;
      const span = Math.max(4, total * unit - 8);
      const by = g.liqBot - 5 - cyc * span;
      if (by < surfaceY + 5) continue;
      const bx = g.cx + Math.sin(ph * 6 + b * 2) * (g.tw * 0.26);
      const br = 1.1 + (b % 3) * 0.45;
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ctx.restore();
  }

  drawGlassShading(g, units) {
    const ctx = this.ctx;
    // 圆柱体积明暗:左受光、右背光,最右边缘再透一点环境亮(玻璃厚度感)
    ctx.fillStyle = this.cached('shade|' + g.tw, function () {
      const gr = ctx.createLinearGradient(0, 0, g.tw, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0.44)');
      gr.addColorStop(0.18, 'rgba(255,255,255,0.16)');
      gr.addColorStop(0.36, 'rgba(255,255,255,0.02)');
      gr.addColorStop(0.68, 'rgba(80,45,75,0)');
      gr.addColorStop(0.9, 'rgba(80,45,75,0.13)');
      gr.addColorStop(1, 'rgba(255,255,255,0.22)');
      return gr;
    });
    ctx.fillRect(0, 0, g.tw, g.th);

    // 液体透射到玻璃内壁的环境色反光(右侧一条淡淡的同色晕染)
    const topC = units.list.length ? units.list[units.list.length - 1] : units.fracColor;
    if (topC && (units.list.length + units.frac) > 0.2) {
      const pal = liquidOf(topC);
      ctx.fillStyle = this.cached('amb|' + topC + '|' + g.tw, function () {
        const gr = ctx.createLinearGradient(g.tw * 0.78, 0, g.tw, 0);
        gr.addColorStop(0, 'rgba(255,255,255,0)');
        gr.addColorStop(1, pal.base);
        return gr;
      });
      ctx.globalAlpha = 0.14;
      ctx.fillRect(g.tw * 0.78, g.liqTop, g.tw * 0.22, g.liqBot - g.liqTop);
      ctx.globalAlpha = 1;
    }

    // 左侧主高光条(宽圆角、上下渐隐)
    ctx.fillStyle = this.cached('hl|' + g.tw + '|' + g.th, function () {
      const gr = ctx.createLinearGradient(0, g.y0, 0, g.yB);
      gr.addColorStop(0, 'rgba(255,255,255,0.85)');
      gr.addColorStop(0.25, 'rgba(255,255,255,0.65)');
      gr.addColorStop(0.82, 'rgba(255,255,255,0.25)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      return gr;
    });
    roundRect(ctx, g.cx - g.r * 0.74, g.y0 + 8, Math.max(3, g.tw * 0.1), g.yB - g.y0 - g.r * 1.15, 4);
    ctx.fill();

    // 左侧第二条细高光(玻璃折射双高光,更通透)
    roundRect(ctx, g.cx - g.r * 0.52, g.y0 + 12, 1.6, g.yB - g.y0 - g.r * 1.3, 1);
    ctx.fillStyle = 'rgba(255,255,255,0.42)';
    ctx.fill();

    // 圆底内侧的一道弧形反光(弯玻璃底的聚光)
    ctx.beginPath();
    ctx.arc(g.cx, g.yB - g.r, g.r * 0.76, Math.PI * 0.24, Math.PI * 0.76);
    ctx.strokeStyle = 'rgba(255,255,255,0.48)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  drawRim(g) {
    const ctx = this.ctx;
    const rw = g.tw / 2 + 1.6;
    // 外唇玻璃环
    oval(ctx, g.cx, g.y0, rw, 3.5);
    const gr = ctx.createLinearGradient(0, g.y0 - 3.5, 0, g.y0 + 3.5);
    gr.addColorStop(0, 'rgba(255,255,255,0.98)');
    gr.addColorStop(1, 'rgba(244,232,236,0.78)');
    ctx.fillStyle = gr;
    ctx.fill();
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(110,88,118,0.28)';
    ctx.stroke();

    // 内孔(体现中空管口)
    oval(ctx, g.cx, g.y0 + 0.2, rw - 3.4, 1.9);
    ctx.fillStyle = 'rgba(122,98,128,0.16)';
    ctx.fill();
  }

  drawCork(g) {
    const ctx = this.ctx;
    const wTop = g.tw * 0.66;
    const wBot = g.tw * 0.58;
    const topY = g.y0 - 10.5;
    const botY = g.y0 + 2;

    ctx.save();
    // 软木塞锥形主体(上宽下窄,插入管口)
    ctx.beginPath();
    ctx.moveTo(g.cx - wTop / 2, topY + 3);
    ctx.quadraticCurveTo(g.cx - wTop / 2, topY, g.cx - wTop / 2 + 3, topY);
    ctx.lineTo(g.cx + wTop / 2 - 3, topY);
    ctx.quadraticCurveTo(g.cx + wTop / 2, topY, g.cx + wTop / 2, topY + 3);
    ctx.lineTo(g.cx + wBot / 2, botY);
    ctx.lineTo(g.cx - wBot / 2, botY);
    ctx.closePath();
    const gr = ctx.createLinearGradient(g.cx - wTop / 2, 0, g.cx + wTop / 2, 0);
    gr.addColorStop(0, '#C98B58');
    gr.addColorStop(0.35, '#E7B98B');
    gr.addColorStop(1, '#B97B48');
    ctx.fillStyle = gr;
    ctx.fill();

    // 顶部木塞平面
    oval(ctx, g.cx, topY, wTop / 2, 2.8);
    ctx.fillStyle = '#F1CFA6';
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = 'rgba(140,88,48,0.35)';
    ctx.stroke();

    // 软木纹理小点
    ctx.fillStyle = 'rgba(120,70,35,0.26)';
    oval(ctx, g.cx - wTop * 0.2, topY + 5.5, 1.2, 0.9);
    ctx.fill();
    oval(ctx, g.cx + wTop * 0.18, topY + 8, 1.5, 1);
    ctx.fill();
    oval(ctx, g.cx + wTop * 0.02, topY + 3.5, 0.9, 0.8);
    ctx.fill();

    // 软木塞顶的一枚小小金圈(完成勋章感)
    oval(ctx, g.cx, topY, wTop * 0.24, 1.1);
    ctx.strokeStyle = 'rgba(212,152,42,0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  // ---- 倒水水流 ----

  drawStream() {
    const p = this.pour;
    if (!p || p.e < 0.98 || p.q <= 0 || p.q >= 1) return;
    const srcTube = this.tubes[p.move.from];
    if (!srcTube) return;
    const ctx = this.ctx;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const tr = L.positions[p.move.to];

    // 精确取源瓶"较低一侧瓶唇"的当前世界坐标(随试管旋转实时计算)
    const lipDx = (p.side > 0 ? -1 : 1) * (g.tw * 0.46);
    const sx = srcTube.px + lipDx * srcTube.scale * Math.cos(srcTube.rot);
    const sy = srcTube.py + lipDx * srcTube.scale * Math.sin(srcTube.rot);

    // 落入目标瓶的终点:随目标瓶液面上涨而抬高
    const unit = (g.liqBot - g.liqTop) / cap;
    const tx = tr.x + g.cx - p.side * g.tw * 0.08;
    const ty = tr.y + g.liqBot - (p.move.toBefore.length + p.move.poured * p.q) * unit + 1;
    if (!(ty > sy + 4) || !Number.isFinite(sx) || !Number.isFinite(sy)) return;

    const pal = liquidOf(p.move.color);
    const fade = clamp(Math.min(p.q * 12, (1 - p.q) * 12), 0, 1); // 起止瞬间水柱渐粗渐细
    const lw = Math.max(2.5, g.tw * 0.115) * (0.75 + 0.25 * fade) * (0.94 + 0.06 * Math.sin(this.time * 36));

    ctx.save();
    ctx.lineCap = 'round';
    const cpx = lerp(sx, tx, 0.18);
    const cpy = lerp(sy, ty, 0.42);

    // 1. 水柱柔光外晕
    ctx.globalAlpha = 0.2 * fade;
    ctx.strokeStyle = pal.light;
    ctx.lineWidth = lw + 5;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cpx, cpy, tx, ty);
    ctx.stroke();

    // 2. 水柱主体(深色细边勾勒体积)
    ctx.globalAlpha = 1;
    ctx.strokeStyle = pal.deep || pal.base;
    ctx.lineWidth = lw + 1.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cpx, cpy, tx, ty);
    ctx.stroke();

    // 3. 主色内芯
    ctx.strokeStyle = pal.base;
    ctx.lineWidth = lw - 1.4;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cpx, cpy, tx, ty);
    ctx.stroke();

    // 4. 高光细流(偏一侧,带水的流动感)
    ctx.globalAlpha = 0.78;
    ctx.strokeStyle = pal.top || pal.light;
    ctx.lineWidth = Math.max(1.4, lw * 0.26);
    ctx.beginPath();
    ctx.moveTo(sx - lw * 0.16, sy);
    ctx.quadraticCurveTo(cpx - lw * 0.16, cpy, tx - lw * 0.14, ty);
    ctx.stroke();

    // 瓶唇衔接处的小水珠
    ctx.globalAlpha = 1;
    ctx.fillStyle = pal.base;
    oval(ctx, sx, sy, lw * 0.56, lw * 0.48);
    ctx.fill();

    // 落水处:两层扩散涟漪环
    for (let k = 0; k < 2; k++) {
      const ph = (this.time * 2.8 + k * 0.5) % 1;
      ctx.globalAlpha = (1 - ph) * 0.65;
      oval(ctx, tx, ty, 3 + ph * (g.tw * 0.36), 1.2 + ph * 3.4);
      ctx.strokeStyle = pal.light;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // 落水处弹起的 3 颗小水珠(周期抛物线,无需状态)
    for (let k = 0; k < 3; k++) {
      const ph = (this.time * 2.6 + k / 3) % 1;
      const dir = k % 2 === 0 ? 1 : -1;
      const bx = tx + dir * (4 + ph * (9 + k * 3));
      const by = ty - Math.sin(ph * Math.PI) * (11 + k * 2.5);
      ctx.globalAlpha = (1 - ph) * 0.85;
      ctx.fillStyle = pal.light;
      ctx.beginPath();
      ctx.arc(bx, by, Math.max(0.6, 2.1 * (1 - ph * 0.55)), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- 提示:流动的星光轨迹 ----

  drawHintArrow(view) {
    const h = view.hintMove;
    if (!h) return;
    const ctx = this.ctx;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const a = L.positions[h.from];
    const b = L.positions[h.to];
    if (!a || !b) return;
    const x1 = a.x + g.cx;
    const y1 = a.y - 18;
    const x2 = b.x + g.cx;
    const y2 = b.y - 18;
    const mx = (x1 + x2) / 2;
    const my = Math.min(y1, y2) - 48;

    ctx.save();
    // 柔底弧线
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = UI.gold;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(mx, my, x2, y2);
    ctx.stroke();

    // 沿贝塞尔曲线追逐的星光小点(头亮尾暗)
    const N = 18;
    for (let k = 0; k < N; k++) {
      const u = ((k / N + this.time * 0.65) % 1);
      const iu = 1 - u;
      const px = iu * iu * x1 + 2 * iu * u * mx + u * u * x2;
      const py = iu * iu * y1 + 2 * iu * u * my + u * u * y2;
      const r = 1.3 + u * 2.4;
      ctx.globalAlpha = 0.2 + u * 0.8;
      ctx.fillStyle = u > 0.85 ? '#FFE58A' : UI.gold;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, TAU);
      ctx.fill();
    }

    // 终点小三角箭头(沿切线方向)
    const tx = x2 - mx;
    const ty = y2 - my;
    const len = Math.sqrt(tx * tx + ty * ty) || 1;
    const ux = tx / len;
    const uy = ty / len;
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = UI.gold;
    ctx.beginPath();
    ctx.moveTo(x2 + ux * 3, y2 + uy * 3);
    ctx.lineTo(x2 - ux * 12 - uy * 7, y2 - uy * 12 + ux * 7);
    ctx.quadraticCurveTo(x2 - ux * 9, y2 - uy * 9, x2 - ux * 12 + uy * 7, y2 - uy * 12 - ux * 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ---- 顶栏 ----

  drawTopBar(view) {
    const ctx = this.ctx;
    const W = this.width;
    const y = this.safeTop + 16;
    const S = 38;
    this.roundButton('select', 'select', 14, y + 4, S, 'grid');
    this.roundButton('restart', 'restart', 14 + S + 8, y + 4, S, 'restart');
    this.roundButton('sound', 'sound', W - 14 - S, y + 4, S, this.muted ? 'soundOff' : 'soundOn');

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 顶部小标签 LEVEL XX(加宽字距,精致排版)
    const lvLabel = view.inChallenge
      ? '宗师挑战  ' + (view.challengePos || 1) + '/' + (view.challengeTotal || 1)
      : 'L E V E L  ' + String(view.levelIndex + 1).padStart(2, '0');
    ctx.font = font(9.5, 'bold');
    ctx.fillStyle = 'rgba(255,107,74,0.85)';
    ctx.fillText(lvLabel, W / 2, y + 6);

    // 主标题
    ctx.fillStyle = UI.ink;
    ctx.font = font(21, 'bold');
    ctx.fillText('第 ' + (view.levelIndex + 1) + ' 关', W / 2, y + 24);

    // 步数 + 最佳/目标 胶囊
    const label = '步数';
    const num = String(view.moves);
    const best = this.bestMap[view.levelIndex];
    const subLabel = best != null ? '最佳' : '目标';
    const subNum = String(best != null ? best : (view.level && view.level.minMoves) || num);

    ctx.font = font(11.5);
    const lw = ctx.measureText(label).width;
    const l2w = ctx.measureText(subLabel).width;
    ctx.font = font(14, 'bold');
    const nw = ctx.measureText(num).width;
    ctx.font = font(12.5, 'bold');
    const sw = ctx.measureText(subNum).width;

    const ph = 26;
    const padL = 20;
    const gap1 = 6;
    const segGap = 10;
    const gap2 = 6;
    const pw = padL + 6 + lw + gap1 + nw + segGap + 1 + segGap + l2w + gap2 + sw + 14;
    const px = W / 2 - pw / 2;
    const py = y + 47;

    softShadow(ctx, px, py, pw, ph, 13, 1, 'rgba(130,85,110,1)', 0.45);
    roundRect(ctx, px, py, pw, ph, 13);
    ctx.fillStyle = 'rgba(255,255,255,0.84)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.stroke();

    // 小珊瑚圆点装饰
    ctx.beginPath();
    ctx.arc(px + padL - 3, py + ph / 2, 3, 0, TAU);
    ctx.fillStyle = UI.accent;
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = UI.inkSoft;
    ctx.font = font(11.5);
    ctx.fillText(label, px + padL + 6, py + ph / 2 + 0.5);
    ctx.fillStyle = UI.ink;
    ctx.font = font(14, 'bold');
    ctx.fillText(num, px + padL + 6 + lw + gap1, py + ph / 2 + 0.5);

    // 分隔竖线
    const divX = px + padL + 6 + lw + gap1 + nw + segGap;
    ctx.fillStyle = 'rgba(150,120,145,0.22)';
    ctx.fillRect(divX, py + 7, 1, ph - 14);

    ctx.fillStyle = UI.inkSoft;
    ctx.font = font(11.5);
    ctx.fillText(subLabel, divX + 1 + segGap, py + ph / 2 + 0.5);
    ctx.fillStyle = best != null ? '#D98A06' : '#9A8698';
    ctx.font = font(12.5, 'bold');
    ctx.fillText(subNum, divX + 1 + segGap + l2w + gap2, py + ph / 2 + 0.5);
    ctx.textAlign = 'center';
  }

  roundButton(id, act, x, y, s, icon) {
    const ctx = this.ctx;
    ctx.save();
    this.applyPressed(id, x + s / 2, y + s / 2);
    // 奶油立体圆钮:假阴影 + 底部微厚度边 + 奶油白渐变主体
    softShadow(ctx, x, y, s, s, s / 2, 2, 'rgba(120,75,105,1)', 0.85);
    ctx.beginPath();
    ctx.arc(x + s / 2, y + s / 2 + 2.5, s / 2, 0, TAU);
    ctx.fillStyle = 'rgba(216,194,206,0.85)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(x + s / 2, y + s / 2, s / 2, 0, TAU);
    const gr = ctx.createLinearGradient(0, y, 0, y + s);
    gr.addColorStop(0, '#FFFFFF');
    gr.addColorStop(1, '#FCF5F0');
    ctx.fillStyle = gr;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.stroke();

    drawIcon(ctx, icon, x + s / 2, y + s / 2 + 0.5, 21, '#5B4A63', 2.3);
    ctx.restore();
    this.buttons.push({ id, act, x: x - 4, y: y - 4, w: s + 8, h: s + 8 });
  }

  // ---- 底栏(一整块悬浮式毛玻璃托盘 + 三个粉彩底座按钮) ----

  drawDock(view) {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const x = 12;
    const w = W - 24;
    const h = 80;
    const y = H - this.safeBottom - 14 - h;
    const r = 26;

    // 托盘假阴影与主体
    softShadow(ctx, x, y, w, h, r, 5, 'rgba(116,70,96,1)', 1.25);
    roundRect(ctx, x, y, w, h, r);
    const tg = ctx.createLinearGradient(0, y, 0, y + h);
    tg.addColorStop(0, 'rgba(255,255,255,0.94)');
    tg.addColorStop(1, 'rgba(255,249,245,0.90)');
    ctx.fillStyle = tg;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(255,255,255,0.98)';
    ctx.stroke();

    const slotW = (w - 24) / 3;
    const playing = !view.won;
    const undoUnlimited = view.undoUnlimited === true;
    this.dockSlot('undo', 'undo', '撤销', 'undo', x + 12 + slotW * 0, y, slotW, h, playing && view.canUndo,
      undoUnlimited ? '∞' : view.undoRemaining, !undoUnlimited && view.undoRemaining <= 0,
      ['#EAF1FF', '#D5E5FF'], '#3B82F6', this.deadlocked && playing && view.canUndo);
    const hintNeedsAd = CONFIG.ads.enabled && view.hintStage === 2 && view.hintRemaining <= 0 && this.adsAvailable;
    this.dockSlot('hint', 'hint', '提示', 'hint', x + 12 + slotW * 1, y, slotW, h, playing,
      view.hintRemaining, hintNeedsAd, ['#FFF5DA', '#FFE5A6'], '#D98A06', false,
      CONFIG.ads.enabled ? 1 : view.hintCooldownRatio);
    const freeAdd = view.addBottleFreeLeft || 0;
    this.dockSlot('add', 'addBottle', '加瓶', 'add', x + 12 + slotW * 2, y, slotW, h,
      playing && (freeAdd > 0 || this.adsAvailable), freeAdd, freeAdd <= 0 && this.adsAvailable,
      ['#E4F8F1', '#C6EFE1'], '#0D9488');
  }

  dockSlot(id, act, label, icon, slotX, trayY, slotW, trayH, enabled, count, needsAd, gradStops, iconColor, alert, progress) {
    const ctx = this.ctx;
    if (needsAd && !this.adsAvailable) enabled = false;

    const cx = slotX + slotW / 2;
    const bs = 38; // 图标底座尺寸
    const bx = cx - bs / 2;
    const by = trayY + 10;

    ctx.save();
    this.applyPressed(id, cx, by + bs / 2);

    if (alert) {
      // 死局预警时,撤销底座泛起呼吸金环,引导玩家点这里
      const pulse = (Math.sin(this.time * 5) + 1) / 2;
      ctx.beginPath();
      ctx.arc(cx, by + bs / 2, bs * 0.72 + pulse * 4, 0, TAU);
      ctx.fillStyle = `rgba(255,183,3,${0.1 + pulse * 0.1})`;
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = `rgba(245,158,11,${0.55 + pulse * 0.4})`;
      ctx.stroke();
    }

    // 图标底座 squircle(禁用态用干净浅灰,不用整体降透明度)
    roundRect(ctx, bx, by, bs, bs, 13);
    const g = ctx.createLinearGradient(bx, by, bx, by + bs);
    if (enabled) {
      g.addColorStop(0, gradStops[0]);
      g.addColorStop(1, gradStops[1]);
    } else {
      g.addColorStop(0, '#F2EFF6');
      g.addColorStop(1, '#E7E2EF');
    }
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = enabled ? 'rgba(255,255,255,0.85)' : 'rgba(226,219,234,0.9)';
    ctx.stroke();

    drawIcon(ctx, icon, cx, by + bs / 2 + 0.5, 22, enabled ? iconColor : '#A89EB7', 2.2);

    // 前期灵感回复中的细圆环进度(思路/源瓶两档不受冷却影响,按钮始终可点)
    if (typeof progress === 'number' && progress < 0.995) {
      ctx.beginPath();
      ctx.arc(cx, by + bs / 2 + 0.5, bs * 0.66, 0, TAU);
      ctx.strokeStyle = 'rgba(217,138,6,0.12)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, by + bs / 2 + 0.5, bs * 0.66, -Math.PI / 2, -Math.PI / 2 + TAU * Math.max(0.03, progress));
      ctx.strokeStyle = '#EAB308';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }

    // 文字标签
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = font(11.5, 'bold');
    ctx.fillStyle = enabled ? '#4A3D52' : '#A59AAE';
    ctx.fillText(label, cx, trayY + 64);

    // 右上角小角标:免费次数数字 或 视频奖励小徽章
    if (enabled) {
      if (needsAd) {
        const aw = 21;
        const ah = 16;
        const ax = bx + bs - aw + 4;
        const ay = by - 3;
        roundRect(ctx, ax, ay, aw, ah, 8);
        const ag = ctx.createLinearGradient(ax, ay, ax + aw, ay);
        ag.addColorStop(0, '#FFC93C');
        ag.addColorStop(1, '#FF9F1C');
        ctx.fillStyle = ag;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
        drawIcon(ctx, 'play', ax + aw / 2 - 1.5, ay + ah / 2 + 0.3, 11, '#FFFFFF', 1);
      } else {
        const nx = bx + bs - 1;
        const ny = by + 1;
        ctx.beginPath();
        ctx.arc(nx, ny, 9.5, 0, TAU);
        ctx.fillStyle = UI.accent;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#FFFFFF';
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = font(10.5, 'bold');
        ctx.fillText(String(count), nx, ny + 0.5);
      }
    }
    ctx.restore();
    this.buttons.push({ id, act, x: slotX + 2, y: trayY + 4, w: slotW - 4, h: trayH - 8 });
  }

  applyPressed(id, cx, cy) {
    const ctx = this.ctx;
    if (this.pressedId !== id) return;
    ctx.translate(cx, cy);
    ctx.scale(0.93, 0.93);
    ctx.translate(-cx, -cy);
  }

  // ---- P0:合法目标瓶微光高亮 ----

  drawTargetHints(view) {
    if (view.selected === null || view.selected === undefined || this.pour || view.won) return;
    const ctx = this.ctx;
    const L = this.layout;
    if (!L) return;
    const g = tubeGeom(L.tw, L.th);
    const bottles = view.bottles;
    const src = view.selected;
    if (!bottles[src] || !bottles[src].length) return;
    const pulse = (Math.sin(this.time * 4.6) + 1) / 2;
    for (let j = 0; j < bottles.length; j++) {
      if (j === src || !canPour({ bottles }, src, j)) continue;
      const p = L.positions[j];
      if (!p) continue;
      ctx.save();
      ctx.translate(p.x, p.y);
      // 外圈柔光晕
      ctx.beginPath();
      tubePath(ctx, g);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 12;
      ctx.strokeStyle = `rgba(255,107,74,${0.12 + pulse * 0.1})`;
      ctx.stroke();
      ctx.restore();

      // 外扩 3px 的一圈清晰珊瑚细环(整圈完整露在管身外侧,不被管身遮挡)
      ctx.save();
      ctx.translate(p.x + g.cx, p.y + L.th / 2);
      ctx.scale(1 + 7 / g.cx, 1 + 6 / (L.th / 2));
      ctx.translate(-(p.x + g.cx), -(p.y + L.th / 2));
      ctx.beginPath();
      tubePath(ctx, g);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = `rgba(255,107,74,${0.58 + pulse * 0.32})`;
      ctx.stroke();
      ctx.restore();

      // 瓶口上方一颗轻轻呼吸的小珊瑚点,标示"可以倒到这里"
      ctx.beginPath();
      ctx.arc(p.x + g.cx, p.y - 9 - pulse * 2, 3, 0, TAU);
      ctx.fillStyle = UI.accent;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.stroke();
    }
  }

  // ---- 渐进提示气泡:第 1 档讲思路,第 2 档配源瓶高亮给线索;位于 Dock 上方不遮试管 ----

  drawHintBubble(view) {
    const ctx = this.ctx;
    const W = this.width;
    const text = String(view.hintText || '');
    if (!text) return;
    const tag = view.hintStage === 1 ? '思路' : view.hintStage === 2 ? '线索' : '提示';
    const x0 = 12;
    const h = 32;
    const y = this.height - this.safeBottom - 14 - 80 - 34;

    ctx.save();
    ctx.font = font(12, 'bold');
    const tagW = 40;
    const colorExtra = view.hintColor ? 14 : 4;
    const maxTextW = W - x0 * 2 - 14 - tagW - 8 - colorExtra - 12;
    let label = text;
    if (ctx.measureText(label).width > maxTextW) {
      while (label.length > 2 && ctx.measureText(label + '…').width > maxTextW) label = label.slice(0, -1);
      label += '…';
    }
    const tw = ctx.measureText(label).width;
    const w = Math.min(W - x0 * 2, 14 + tagW + 8 + colorExtra + tw + 14);
    const bx = (W - w) / 2;

    softShadow(ctx, bx, y, w, h, h / 2, 3, 'rgba(90,60,120,1)', 0.9);
    roundRect(ctx, bx, y, w, h, h / 2);
    const bg = ctx.createLinearGradient(bx, y, bx, y + h);
    bg.addColorStop(0, '#FFFDF9');
    bg.addColorStop(1, '#F8F1FF');
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(167,139,250,0.45)';
    ctx.stroke();

    // 左侧档位小胶囊
    const tagX = bx + 11;
    roundRect(ctx, tagX, y + 7, tagW, h - 14, 10);
    ctx.fillStyle = view.hintStage === 1 ? '#EDE9FE' : '#FEF3C7';
    ctx.fill();
    ctx.fillStyle = view.hintStage === 1 ? '#6D28D9' : '#B45309';
    ctx.font = font(11, 'bold');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, tagX + tagW / 2, y + h / 2 + 0.5);

    let tx = tagX + tagW + 8;
    if (view.hintColor) {
      ctx.beginPath();
      ctx.arc(tx + 4, y + h / 2, 4, 0, TAU);
      ctx.fillStyle = liquidOf(view.hintColor).base;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
      tx += colorExtra;
    } else {
      tx += colorExtra - 10;
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = UI.ink;
    ctx.font = font(12, 'bold');
    ctx.fillText(label, tx, y + h / 2 + 0.5);
    ctx.restore();
  }

  // ---- P0:死局预警横幅 ----

  drawDeadlockBanner(view) {
    const ctx = this.ctx;
    const W = this.width;
    const text = view.canUndo
      ? (view.undoUnlimited || view.undoRemaining > 0 ? '当前局面已无解 · 免费撤销一步试试' : '当前局面已无解 · 可撤销或重开')
      : '当前局面已无解 · 点上方重开本关';

    ctx.font = font(12, 'bold');
    const tw = ctx.measureText(text).width;
    const h = 32;
    const w = Math.min(W - 24, tw + 50);
    const x = (W - w) / 2;
    const y = this.height - this.safeBottom - 14 - 80 - 40; // Dock 托盘上方净空区

    ctx.save();
    softShadow(ctx, x, y, w, h, h / 2, 3, 'rgba(120,70,20,1)', 0.9);
    roundRect(ctx, x, y, w, h, h / 2);
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#FFFDF8');
    g.addColorStop(1, '#FFF4DF');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(245,158,11,0.55)';
    ctx.stroke();

    // 左侧琥珀色感叹号圆徽
    const ix = x + 20;
    const iy = y + h / 2;
    ctx.beginPath();
    ctx.arc(ix, iy, 9.5, 0, TAU);
    ctx.fillStyle = '#F59E0B';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(12, 'bold');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', ix, iy + 0.5);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#8A4B08';
    ctx.font = font(12, 'bold');
    ctx.fillText(text, x + 35, iy + 0.5);
    ctx.textAlign = 'center';
    ctx.restore();
  }

  // ---- P0:新手两步小引导(无弹窗,光波 + 气泡直接指在试管上) ----

  drawTutorial(view) {
    const tut = view.tutorial;
    if (!tut || this.pour || view.won || this.win) return;
    const L = this.layout;
    if (!L) return;
    const idx = tut.stage === 'pick' ? tut.from : tut.to;
    const p = L.positions[idx];
    if (!p) return;
    const ctx = this.ctx;
    const g = tubeGeom(L.tw, L.th);
    const cx = p.x + g.cx;
    const cy = p.y + L.th / 2;

    ctx.save();
    // 1) 扩散波纹光环
    for (let k = 0; k < 3; k++) {
      const ph = (this.time * 0.85 + k / 3) % 1;
      const r = L.tw * 0.5 + ph * L.tw * 0.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.strokeStyle = `rgba(255,107,74,${(1 - ph) * 0.45})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    // 2) 试管外圈金色描边光
    ctx.translate(p.x, p.y);
    tubePath(ctx, g);
    ctx.lineWidth = 3.2;
    ctx.strokeStyle = UI.gold;
    ctx.stroke();
    ctx.restore();

    // 3) 气泡(深紫底白字,左侧步骤数字圆徽,三角尾巴指向目标瓶)
    const stageNum = tut.stage === 'pick' ? '1' : '2';
    const text = tut.stage === 'pick' ? '点一下发光的试管' : '再点发光的这里倒入';
    ctx.font = font(12.5, 'bold');
    const tw = ctx.measureText(text).width;
    const bw = tw + 50;
    const bh = 32;
    const anchorX = cx;
    let bx = clamp(anchorX - bw / 2, 12, this.width - 12 - bw);
    let by = p.y - 52;
    let tailUp = true; // 气泡在上方,尾巴朝下
    if (by < this.safeTop + 94) {
      by = Math.min(this.height - this.safeBottom - DOCK_SAFE_H - bh - 6, p.y + L.th + 18);
      tailUp = false;
    }

    ctx.save();
    softShadow(ctx, bx, by, bw, bh, 16, 3, 'rgba(60,35,80,1)', 1);
    roundRect(ctx, bx, by, bw, bh, 16);
    const bg = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
    bg.addColorStop(0, '#5B466B');
    bg.addColorStop(1, '#433250');
    ctx.fillStyle = bg;
    ctx.fill();

    // 小三角尾巴(夹在气泡水平范围内,指向瓶口中心)
    const tx = clamp(anchorX, bx + 18, bx + bw - 18);
    ctx.beginPath();
    if (tailUp) {
      ctx.moveTo(tx - 6, by + bh - 1);
      ctx.lineTo(tx + 6, by + bh - 1);
      ctx.lineTo(tx, by + bh + 6);
    } else {
      ctx.moveTo(tx - 6, by + 1);
      ctx.lineTo(tx + 6, by + 1);
      ctx.lineTo(tx, by - 6);
    }
    ctx.closePath();
    ctx.fill();

    // 数字圆徽
    ctx.beginPath();
    ctx.arc(bx + 20, by + bh / 2, 10, 0, TAU);
    ctx.fillStyle = UI.accent;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = font(11, 'bold');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stageNum, bx + 20, by + bh / 2 + 0.5);

    ctx.textAlign = 'left';
    ctx.font = font(12.5, 'bold');
    ctx.fillText(text, bx + 35, by + bh / 2 + 0.5);
    ctx.textAlign = 'center';
    ctx.restore();
  }

  // ---- P0:选关页(章节标签 + 可滚动星级网格) ----

  setSelectChapter(ch) {
    const idx = clamp(ch, 0, CHAPTERS.length - 1);
    this.selectState.chapter = idx;
    this.selectState.scrollY = 0;
  }

  selectGridGeom() {
    const top = this.safeTop + 190;
    const bottom = this.height - this.safeBottom - 36;
    const cols = 5;
    const side = 16;
    const gap = 9;
    const cardW = (this.width - side * 2 - gap * (cols - 1)) / cols;
    const cardH = cardW * 1.04;
    const totalCards = CHAPTERS[this.selectState.chapter].end - CHAPTERS[this.selectState.chapter].start;
    const rows = Math.ceil(totalCards / cols);
    const totalH = rows * (cardH + gap) - gap;
    const viewH = Math.max(60, bottom - top);
    const maxScroll = Math.max(0, totalH - viewH);
    this.selectState.scrollY = clamp(this.selectState.scrollY || 0, 0, maxScroll);
    return { top, bottom, cols, side, gap, cardW, cardH, totalH, viewH, maxScroll };
  }

  hitLevelCard(x, y) {
    if (this.scene !== 'select') return null;
    const ch = CHAPTERS[this.selectState.chapter];
    const gm = this.selectGridGeom();
    if (y < gm.top || y > gm.bottom || x < gm.side || x > this.width - gm.side) return null;
    for (let i = 0; i < ch.end - ch.start; i++) {
      const r = Math.floor(i / gm.cols);
      const c = i % gm.cols;
      const cx = gm.side + c * (gm.cardW + gm.gap);
      const cy = gm.top + r * (gm.cardH + gm.gap) - this.selectState.scrollY;
      if (x >= cx && x <= cx + gm.cardW && y >= cy && y <= cy + gm.cardH) return ch.start + i;
    }
    return null;
  }

  drawLevelSelect() {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const S = 42;
    const topY = this.safeTop + 16;

    // 顶栏:返回 + 居中标题 + 右上总星数胶囊
    this.roundButton('back', 'back', 16, topY, S, 'back');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = UI.ink;
    ctx.font = font(20, 'bold');
    ctx.fillText('选择关卡', W / 2, topY + 15);
    ctx.font = font(10.5);
    ctx.fillStyle = UI.inkSoft;
    ctx.fillText(`共 ${LEVELS.length} 关 · 全部开放挑战`, W / 2, topY + 33);

    let totalStars = 0;
    let maxStars = 0;
    for (const k in this.starMap) totalStars += this.starMap[k] || 0;
    maxStars = LEVELS.length * 3;
    const starLabel = `${totalStars}/${maxStars}`;
    ctx.font = font(11.5, 'bold');
    const sw = ctx.measureText(starLabel).width;
    const pw = sw + 34;
    const ph = 28;
    const px = W - 14 - pw;
    const py = topY + 7;
    softShadow(ctx, px, py, pw, ph, 14, 2, 'rgba(120,75,105,1)', 0.7);
    roundRect(ctx, px, py, pw, ph, 14);
    ctx.fillStyle = 'rgba(255,255,255,0.94)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    starPath(ctx, px + 15, py + ph / 2, 7.5, 0.5);
    ctx.fillStyle = '#FFC53D';
    ctx.fill();
    ctx.fillStyle = '#8A5A00';
    ctx.font = font(11.5, 'bold');
    ctx.textAlign = 'left';
    ctx.fillText(starLabel, px + 26, py + ph / 2 + 0.5);
    ctx.textAlign = 'center';

    // 章节 tab
    const tabY = this.safeTop + 78;
    const tabH = 40;
    const gap = 8;
    const side = 16;
    const tabW = (W - side * 2 - gap * (CHAPTERS.length - 1)) / CHAPTERS.length;
    for (let c = 0; c < CHAPTERS.length; c++) {
      const ch = CHAPTERS[c];
      const tx = side + c * (tabW + gap);
      const active = c === this.selectState.chapter;
      ctx.save();
      this.applyPressed('chap' + c, tx + tabW / 2, tabY + tabH / 2);
      if (active) {
        softShadow(ctx, tx, tabY, tabW, tabH, tabH / 2, 3, 'rgba(110,60,90,1)', 0.8);
        roundRect(ctx, tx, tabY, tabW, tabH, tabH / 2);
        const g = ctx.createLinearGradient(tx, tabY, tx + tabW, tabY + tabH);
        g.addColorStop(0, ch.grad[0]);
        g.addColorStop(1, ch.grad[1]);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = font(13.5, 'bold');
      } else {
        roundRect(ctx, tx, tabY + 2, tabW, tabH, tabH / 2);
        ctx.fillStyle = 'rgba(215,190,205,0.5)';
        ctx.fill();
        roundRect(ctx, tx, tabY, tabW, tabH, tabH / 2);
        ctx.fillStyle = 'rgba(255,255,255,0.92)';
        ctx.fill();
        ctx.fillStyle = UI.inkSoft;
        ctx.font = font(13, 'bold');
      }
      ctx.fillText(ch.short, tx + tabW / 2, tabY + tabH / 2 + 0.5);
      ctx.restore();
      this.buttons.push({ id: 'chap' + c, act: 'selChapter', chapter: c, x: tx - 3, y: tabY - 3, w: tabW + 6, h: tabH + 6 });
    }

    // 宗师挑战横幅:把已入门/高手自然引向第 3、4 章高压精选关
    const poolSize = this.challengeSet && this.challengeSet.size ? this.challengeSet.size : CONFIG.challenge.poolSize;
    let clearCnt = 0;
    for (const k in this.starMap) if (this.starMap[k] > 0) clearCnt++;
    const invReady = clearCnt >= CONFIG.challenge.inviteAfterClears;
    const bX = side;
    const bY = this.safeTop + 124;
    const bW = W - side * 2;
    const bH = 38;
    ctx.save();
    if (invReady) softShadow(ctx, bX, bY, bW, bH, 19, 5, 'rgba(217,119,6,1)', 1.2);
    roundRect(ctx, bX, bY, bW, bH, 19);
    const bgGrad = ctx.createLinearGradient(bX, bY, bX + bW, bY + bH);
    bgGrad.addColorStop(0, invReady ? '#FFF5D6' : '#FFF8EB');
    bgGrad.addColorStop(1, '#F3EAFF');
    ctx.fillStyle = bgGrad;
    ctx.fill();
    ctx.lineWidth = invReady ? 1.6 : 1;
    ctx.strokeStyle = invReady ? 'rgba(245,158,11,0.65)' : 'rgba(251,191,36,0.45)';
    ctx.stroke();

    crownPath(ctx, bX + 24, bY + 19, 22);
    ctx.fillStyle = '#D97706';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#7C2D12';
    ctx.font = font(13, 'bold');
    ctx.fillText('宗师挑战', bX + 42, bY + 14);
    ctx.fillStyle = '#8C6D5D';
    ctx.font = font(10);
    const wins = (this.challengeStats && this.challengeStats.wins) || 0;
    ctx.fillText(invReady ? `手感正佳，来试硬骨头 · ${poolSize} 局精选` : `精选 ${poolSize} 局高压关 · 已胜 ${wins} 场`, bX + 42, bY + 27);

    const goW = 74;
    const goX = bX + bW - goW - 8;
    roundRect(ctx, goX, bY + 6, goW, 26, 13);
    const goG = ctx.createLinearGradient(goX, bY + 6, goX + goW, bY + 6);
    goG.addColorStop(0, '#F59E0B');
    goG.addColorStop(1, '#D97706');
    ctx.fillStyle = goG;
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.font = font(12, 'bold');
    ctx.fillText('去挑战', goX + goW / 2, bY + 19.5);
    ctx.restore();
    this.buttons.push({ id: 'challengeEntry', act: 'challenge', x: bX, y: bY, w: bW, h: bH });

    // 当前章节标题与本章星数
    const ch = CHAPTERS[this.selectState.chapter];
    const subY = this.safeTop + 176;
    ctx.textAlign = 'left';
    ctx.fillStyle = ch.color;
    ctx.font = font(12.5, 'bold');
    ctx.fillText(`第 ${ch.id + 1} 章 · ${ch.name}`, side, subY);
    let chStars = 0;
    for (let idx = ch.start; idx < ch.end; idx++) chStars += this.starMap[idx] || 0;
    ctx.textAlign = 'right';
    ctx.fillStyle = UI.inkSoft;
    ctx.font = font(11, 'bold');
    ctx.fillText(`本章 ${chStars}/${(ch.end - ch.start) * 3} 星`, W - side, subY);
    ctx.textAlign = 'center';

    // 网格(裁剪在可视区内滚动绘制)
    const gm = this.selectGridGeom();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, gm.top, W, gm.bottom - gm.top);
    ctx.clip();

    const total = ch.end - ch.start;
    const firstRow = Math.max(0, Math.floor(this.selectState.scrollY / (gm.cardH + gm.gap)) - 1);
    const lastRow = Math.min(Math.ceil(total / gm.cols) - 1, Math.ceil((this.selectState.scrollY + gm.viewH) / (gm.cardH + gm.gap)));

    for (let r = firstRow; r <= lastRow; r++) {
      for (let c = 0; c < gm.cols; c++) {
        const i = r * gm.cols + c;
        if (i >= total) continue;
        const idx = ch.start + i;
        const stars = this.starMap[idx] || 0;
        const isCurrent = idx === this.currentLevelIndex;
        const x = gm.side + c * (gm.cardW + gm.gap);
        const y = gm.top + r * (gm.cardH + gm.gap) - this.selectState.scrollY;

        // 底部微厚度层 + 卡面
        roundRect(ctx, x, y + 2.5, gm.cardW, gm.cardH, 13);
        ctx.fillStyle = isCurrent ? 'rgba(244,63,94,0.22)' : 'rgba(196,172,196,0.32)';
        ctx.fill();
        roundRect(ctx, x, y, gm.cardW, gm.cardH, 13);
        const cg = ctx.createLinearGradient(x, y, x, y + gm.cardH);
        if (stars > 0) {
          cg.addColorStop(0, '#FFFDF8');
          cg.addColorStop(1, '#FFF1D6');
        } else {
          cg.addColorStop(0, '#FFFFFF');
          cg.addColorStop(1, '#FBF7FA');
        }
        ctx.fillStyle = cg;
        ctx.fill();
        ctx.lineWidth = isCurrent ? 2 : 1;
        ctx.strokeStyle = isCurrent ? UI.accent : 'rgba(255,255,255,0.95)';
        ctx.stroke();

        // 宗师挑战池成员右上角一枚金色小标记
        if (this.challengeSet && this.challengeSet.has(idx)) {
          ctx.beginPath();
          ctx.arc(x + gm.cardW - 8, y + 8, 3.2, 0, TAU);
          ctx.fillStyle = '#D97706';
          ctx.fill();
        }

        // 关卡号
        ctx.fillStyle = isCurrent ? UI.accent : UI.ink;
        ctx.font = font(16, 'bold');
        ctx.textAlign = 'center';
        ctx.fillText(String(idx + 1), x + gm.cardW / 2, y + gm.cardH * 0.34);

        // 三颗小星
        const starY = y + gm.cardH * 0.72;
        for (let k = 0; k < 3; k++) {
          const sx = x + gm.cardW / 2 + (k - 1) * 15.5;
          starPath(ctx, sx, starY, 5.4, 0.5);
          ctx.fillStyle = k < stars ? '#FFC53D' : '#ECE6F0';
          ctx.fill();
        }
      }
    }
    ctx.restore();

    // 上下边缘奶油渐隐遮罩(严格画在网格可视区内部,不越界遮到副标题或底部提示)
    const fadeH = 12;
    const topGrad = ctx.createLinearGradient(0, gm.top, 0, gm.top + fadeH);
    topGrad.addColorStop(0, 'rgba(255,244,236,0.95)');
    topGrad.addColorStop(1, 'rgba(255,244,236,0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, gm.top, W, fadeH);

    const botGrad = ctx.createLinearGradient(0, gm.bottom - fadeH, 0, gm.bottom);
    botGrad.addColorStop(0, 'rgba(255,244,236,0)');
    botGrad.addColorStop(1, 'rgba(255,244,236,0.95)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, gm.bottom - fadeH, W, fadeH);

    // 底部操作提示
    ctx.fillStyle = UI.inkSoft;
    ctx.font = font(10.5);
    ctx.textAlign = 'center';
    ctx.fillText(gm.maxScroll > 0 ? '上下滑动浏览本章关卡 · 点击卡片直接挑战' : '点击任意关卡直接挑战', W / 2, H - this.safeBottom - 17);
  }

  // ---- 过关面板 ----

  drawWinPanel() {
    const w = this.win;
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const fade = easeOutCubic(w.t / 0.3);
    ctx.fillStyle = 'rgba(44,28,52,' + (0.46 * fade).toFixed(3) + ')';
    ctx.fillRect(0, 0, W, H);

    const cw = Math.min(W - 40, 336);
    const ch = w.showChallenge ? 432 : 388;
    const cx = W / 2;
    const cy = H / 2 - 4;
    const e = easeOutBack(clamp((w.t - 0.1) / 0.45, 0, 1));

    ctx.save();
    ctx.translate(cx, cy + (1 - e) * 56);
    ctx.scale(Math.max(0.01, e), Math.max(0.01, e));

    // 卡片柔和投影 + 奶油微渐变主体
    softShadow(ctx, -cw / 2, -ch / 2, cw, ch, 32, 14, 'rgba(30,15,35,1)', 2.2);
    roundRect(ctx, -cw / 2, -ch / 2, cw, ch, 32);
    const cardG = ctx.createLinearGradient(0, -ch / 2, 0, ch / 2);
    cardG.addColorStop(0, '#FFFFFF');
    cardG.addColorStop(1, '#FFF6EE');
    ctx.fillStyle = cardG;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.stroke();

    // 卡片顶部暖金光环光晕
    this.drawBlob(0, -ch / 2 + 76, 125, 'rgba(255,206,84,0.30)');

    // 顶部探出的皇冠徽章
    this.drawCrownBadge(0, -ch / 2, w.t);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = UI.ink;
    ctx.font = font(25, 'bold');
    const title = w.isLast ? '全部通关!' : w.stars === 3 ? '完美通关' : w.stars === 2 ? '太棒了!' : '顺利过关';
    ctx.fillText(title, 0, -ch / 2 + 56);

    ctx.font = font(12);
    ctx.fillStyle = UI.inkSoft;
    ctx.fillText(w.isNewBest ? '★ 刷新最佳纪录 ★' : '干得漂亮,每一滴都恰到好处', 0, -ch / 2 + 81);

    // 三颗星拱形排列:底座星常显,金星依次弹出点亮
    const baseStarY = -ch / 2 + 136;
    for (let i = 0; i < 3; i++) {
      const sx = (i - 1) * 70;
      const sy = baseStarY - (i === 1 ? 11 : 0);
      const r = i === 1 ? 28 : 22.5;

      // 底座星
      starPath(ctx, sx, sy, r, 0.52);
      ctx.fillStyle = UI.starOff;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();

      // 点亮动画
      const s = easeOutBack(clamp((w.t - 0.28 - i * 0.14) / 0.42, 0, 1));
      if (s <= 0.01) continue;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.scale(s, s);
      starPath(ctx, 0, 0, r, 0.52);
      const sg = ctx.createLinearGradient(0, -r, 0, r);
      sg.addColorStop(0, '#FFF3B0');
      sg.addColorStop(0.45, '#FFC82E');
      sg.addColorStop(1, '#F59E0B');
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(190,110,10,0.35)';
      ctx.stroke();

      // 星星左上高光小弧
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.66, Math.PI * 1.1, Math.PI * 1.55);
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      // 刚点亮瞬间的四芒星闪光
      const flashT = (w.t - (0.42 + i * 0.14)) / 0.45;
      if (flashT > 0 && flashT < 1) {
        ctx.save();
        ctx.translate(sx + r * 0.6, sy - r * 0.65);
        ctx.rotate(flashT * 0.9);
        ctx.globalAlpha = Math.sin(flashT * Math.PI);
        sparklePath(ctx, 0, 0, 12 * (0.6 + 0.6 * flashT), 0.22);
        ctx.fillStyle = '#FFD66B';
        ctx.fill();
        ctx.restore();
      }
    }

    // 数据双卡:本局步数 / 最少步数
    const gap = 10;
    const cardW = (cw - 56 - gap) / 2;
    const cardH = 56;
    const cardY = -ch / 2 + 192;
    this.statCard(-cardW - gap / 2, cardY, cardW, cardH, '本局步数', w.moves, w.moves <= (w.minMoves || 1));
    this.statCard(gap / 2, cardY, cardW, cardH, '最少步数', w.minMoves || w.moves, false);

    // 主按钮:下一关(珊瑚莓粉渐变 + 顶光 + 箭头)
    const bw = cw - 56;
    const bx = -bw / 2;
    const by = cardY + (w.showChallenge ? 68 : 72);
    const bh = w.showChallenge ? 48 : 52;
    this.applyPressed('next', 0, by + bh / 2);
    ctx.save();
    softShadow(ctx, bx, by, bw, bh, 26, 5, 'rgba(240,80,110,1)', 2.1);
    roundRect(ctx, bx, by, bw, bh, 26);
    const gr = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    gr.addColorStop(0, UI.accent);
    gr.addColorStop(1, UI.accent2);
    ctx.fillStyle = gr;
    ctx.fill();
    // 按钮内部上方柔光条
    roundRect(ctx, bx + 12, by + 4, bw - 24, bh * 0.42, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();

    const nextLabel = w.inChallenge ? '下一场挑战' : w.isLast ? '再玩一轮' : '下一关';
    ctx.font = font(18, 'bold');
    const nextTw = ctx.measureText(nextLabel).width;
    const groupW = nextTw + 8 + 14;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(nextLabel, -groupW / 2 + nextTw / 2, by + bh / 2 + 0.5);
    drawIcon(ctx, 'arrowRight', -groupW / 2 + nextTw + 8 + 5, by + bh / 2 + 0.5, 16, '#FFFFFF', 2.6);
    ctx.restore();

    // 次按钮:底行固定并排「再玩一次」+「挑战好友」(自愿转发卡片,不给道具、不碰剪切板);
    // 达到成熟度门槛时,在主按钮与底行之间放一条通栏「宗师挑战」金色邀请条。
    const gapX = 10;
    const rw = (bw - gapX) / 2;
    const sw = rw;
    const retryX = bx;
    const shareX = bx + rw + gapX;
    const chBarY = by + bh + 10;
    const chBarH = 34;
    const rh = w.showChallenge ? 38 : 40;
    const ry = w.showChallenge ? chBarY + chBarH + 10 : by + bh + 14;

    ctx.save();
    ctx.translate(retryX + rw / 2, 0);
    this.applyPressed('retry', 0, ry + rh / 2);
    ctx.translate(-(retryX + rw / 2), 0);
    roundRect(ctx, retryX, ry, rw, rh, 20);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#F6EEF3';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#EBDDE8';
    ctx.stroke();
    ctx.font = font(13, 'bold');
    const retryTw = ctx.measureText('再玩一次').width;
    const retryGroupW = 15 + 6 + retryTw;
    drawIcon(ctx, 'restart', retryX + rw / 2 - retryGroupW / 2 + 7.5, ry + rh / 2, 15, '#8A788F', 2);
    ctx.fillStyle = '#7B6A84';
    ctx.fillText('再玩一次', retryX + rw / 2 - retryGroupW / 2 + 15 + 6 + retryTw / 2, ry + rh / 2 + 0.5);
    ctx.restore();

    // 「挑战好友」分享按钮(柔和天蓝胶囊 + 分享网络图标)
    ctx.save();
    ctx.translate(shareX + sw / 2, 0);
    this.applyPressed('share', 0, ry + rh / 2);
    ctx.translate(-(shareX + sw / 2), 0);
    roundRect(ctx, shareX, ry, sw, rh, 20);
    ctx.textAlign = 'center';
    const sg = ctx.createLinearGradient(shareX, ry, shareX, ry + rh);
    sg.addColorStop(0, '#EBF4FF');
    sg.addColorStop(1, '#DBEAFE');
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#BFDBFE';
    ctx.stroke();
    ctx.font = font(13, 'bold');
    const shTw = ctx.measureText('挑战好友').width;
    const shGroupW = 15 + 6 + shTw;
    drawIcon(ctx, 'share', shareX + sw / 2 - shGroupW / 2 + 7.5, ry + rh / 2, 15, '#2563EB', 1.8);
    ctx.fillStyle = '#1D4ED8';
    ctx.fillText('挑战好友', shareX + sw / 2 - shGroupW / 2 + 15 + 6 + shTw / 2, ry + rh / 2 + 0.5);
    ctx.restore();

    let challengeBtnY = 0;
    if (w.showChallenge) {
      challengeBtnY = chBarY;
      ctx.save();
      this.applyPressed('challenge', bx + bw / 2, chBarY + chBarH / 2);
      roundRect(ctx, bx, chBarY, bw, chBarH, 17);
      const chg = ctx.createLinearGradient(bx, chBarY, bx + bw, chBarY);
      chg.addColorStop(0, '#FEF3C7');
      chg.addColorStop(1, '#FDE68A');
      ctx.fillStyle = chg;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#F59E0B';
      ctx.stroke();
      const label = '宗师挑战 · 40 局高手精选';
      ctx.font = font(13, 'bold');
      const tw = ctx.measureText(label).width;
      const gTotal = 20 + 7 + tw;
      const gx = -gTotal / 2;
      crownPath(ctx, gx + 10, chBarY + chBarH / 2 + 1, 20);
      ctx.fillStyle = '#B45309';
      ctx.fill();
      ctx.fillStyle = '#92400E';
      ctx.textAlign = 'left';
      ctx.fillText(label, gx + 27, chBarY + chBarH / 2 + 0.5);
      ctx.restore();
    }

    ctx.restore();

    this.buttons.push({ id: 'next', act: 'next', x: cx + bx, y: cy + by, w: bw, h: bh });
    this.buttons.push({ id: 'retry', act: 'retry', x: cx + retryX, y: cy + ry, w: rw, h: rh });
    this.buttons.push({ id: 'share', act: 'share', x: cx + shareX, y: cy + ry, w: sw, h: rh });
    if (w.showChallenge) {
      this.buttons.push({ id: 'challenge', act: 'challenge', x: cx + bx, y: cy + challengeBtnY, w: bw, h: chBarH });
    }
  }

  statCard(x, y, w, h, label, value, highlight) {
    const ctx = this.ctx;
    roundRect(ctx, x, y, w, h, 16);
    ctx.fillStyle = highlight ? '#FFF5DC' : 'rgba(246,238,243,0.8)';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = highlight ? 'rgba(245,180,30,0.45)' : 'rgba(232,220,230,0.8)';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = highlight ? '#B87A0A' : UI.inkSoft;
    ctx.font = font(11);
    ctx.fillText(label, x + w / 2, y + 16);
    ctx.fillStyle = highlight ? '#D98A06' : UI.ink;
    ctx.font = font(21, 'bold');
    ctx.fillText(String(value), x + w / 2, y + 39);
  }

  drawCrownBadge(cx, cy, t) {
    const ctx = this.ctx;
    const r = 33;
    ctx.save();
    // 徽章外柔光
    const glow = ctx.createRadialGradient(cx, cy, r * 0.5, cx, cy, r * 1.6);
    glow.addColorStop(0, 'rgba(255,198,60,0.35)');
    glow.addColorStop(1, 'rgba(255,198,60,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.6, 0, TAU);
    ctx.fill();

    // 外环金圈
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    const rg = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
    rg.addColorStop(0, '#FFE082');
    rg.addColorStop(0.5, '#FFB51F');
    rg.addColorStop(1, '#E08900');
    ctx.fillStyle = rg;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();

    // 内白圆
    ctx.beginPath();
    ctx.arc(cx, cy, r - 5, 0, TAU);
    ctx.fillStyle = '#FFF9EC';
    ctx.fill();

    // 皇冠(轻微上下呼吸)
    const bob = Math.sin(t * 3) * 1;
    crownPath(ctx, cx, cy + bob + 1, 40);
    const cg = ctx.createLinearGradient(cx, cy - 14, cx, cy + 14);
    cg.addColorStop(0, '#FFE082');
    cg.addColorStop(1, '#F59E0B');
    ctx.fillStyle = cg;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = '#D98A06';
    ctx.stroke();

    // 皇冠三颗小宝石点
    ctx.fillStyle = '#FFF8E1';
    for (const dx of [-12.5, 0, 12.5]) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy - 11 + (dx === 0 ? -2 : 0) + bob, 2.2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- 小工具 ----

  cached(key, make) {
    let v = this.grads[key];
    if (!v) {
      v = make();
      this.grads[key] = v;
    }
    return v;
  }

  // 液体的横向渐变(左深折射 → 受光亮带 → 主色 → 右暗 → 右边缘微亮),呈圆柱体积感
  liquidGrad(colorId, tw) {
    const key = 'liq|' + colorId + '|' + Math.round(tw);
    const ctx = this.ctx;
    const pal = liquidOf(colorId);
    return this.cached(key, function () {
      const gr = ctx.createLinearGradient(0, 0, tw, 0);
      gr.addColorStop(0, pal.deep || pal.dark);
      gr.addColorStop(0.2, pal.light);
      gr.addColorStop(0.46, pal.base);
      gr.addColorStop(0.82, pal.dark || pal.deep);
      gr.addColorStop(1, pal.base);
      return gr;
    });
  }
}
