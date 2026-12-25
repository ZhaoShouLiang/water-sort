// js/render/renderer.js —— 渲染器:背景、玻璃试管、倒水/选中/拖拽/提示动画、顶栏、底栏、过关面板。
// 所有画面都用 canvas 绘制,因此微信小游戏与浏览器共用同一套外观
// (旧版在 web 用 DOM 弹层、微信用 toast,两端表现不一致,且微信端没有任何过关画面)。
//
// 约定:坐标一律是画布逻辑像素;每帧根据瓶子数量重新计算版面,瓶子位置带缓动,
// 所以加瓶、重排时试管会自己滑到新位置。
import { CONFIG } from '../config.js';
import { cap, isDone } from '../core/state.js';
import { createCanvas, resizeCanvas } from '../adapter.js';
import { clamp } from '../utils.js';
import { UI, liquidOf, font } from './theme.js';
import { computeLayout, hitLayout } from './layout.js';
import { TAU, lerp, easeOutCubic, easeInOutCubic, easeOutBack, roundRect, oval, starPath, tubePath, tubeGeom, drawIcon } from './draw.js';
import { Particles } from './effects.js';

const POUR_ANGLE = (78 * Math.PI) / 180; // 倒水时试管的倾斜角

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
    this.tubes = []; // 每个试管的显示状态 {px,py,rot,scale,shake,pop}
    this.pour = null; // 进行中的倒水动画
    this.drag = null; // 进行中的拖拽 {idx,sx,sy,dx,dy}
    this.particles = new Particles();
    this.buttons = []; // 上一帧画出的可点按钮,供命中检测
    this.pressedId = null;
    this.win = null; // 过关面板状态
    this.muted = false;
    this.adsAvailable = true; // 广告是否可用(不可用时"需看广告"的按钮置灰)
    this.onPourEnd = null; // 倒水动画结束回调 (move)
    this.grads = {}; // 渐变对象缓存
    this.resize(parent, size);
  }

  // ---- 生命周期 ----

  // size: {width, height, safeTop, safeBottom}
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

  // 切关时清空动画与粒子
  reset() {
    this.tubes = [];
    this.pour = null;
    this.drag = null;
    this.win = null;
    this.pressedId = null;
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

  // 拖拽:按下即记录起点,移动时试管跟随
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

  // 摇晃(点了空瓶/封瓶)
  nudge(idx) {
    const t = this.tubes[idx];
    if (t) t.shake = 1;
  }

  // 成瓶时弹一下 + 星点
  pop(idx, color) {
    const t = this.tubes[idx];
    if (!t || !this.layout) return;
    t.pop = 1;
    const g = tubeGeom(this.layout.tw, this.layout.th);
    const p = this.layout.positions[idx];
    this.particles.sparkle(p.x + g.cx, p.y + 14, color ? liquidOf(color).light : UI.gold);
  }

  // 播放倒水动画。move 为 GameController.tryPour 的返回值。返回动画总时长(毫秒)。
  playPour(move) {
    const A = CONFIG.anim;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const tr = L.positions[move.to];
    // 源瓶落在目标瓶的外侧(目标在左半屏就放右边,反之放左边),避免伸出屏幕
    const side = tr.x + g.cx > this.width / 2 ? -1 : 1;
    const pourMs = A.pourBaseMs + A.perUnitMs * move.poured;
    this.drag = null;
    this.pour = {
      move,
      t: 0,
      e: 0, // 0 = 原位,1 = 倒水位
      q: 0, // 倒水进度 0..1
      liftMs: A.liftMs,
      pourMs,
      settleMs: A.settleMs,
      total: A.liftMs + pourMs + A.settleMs,
      side
    };
    return this.pour.total;
  }

  showWin(info) {
    this.win = { t: 0, stars: info.stars || 1, moves: info.moves, minMoves: info.minMoves, isLast: !!info.isLast };
    this.particles.confetti(this.width);
  }

  hideWin() {
    this.win = null;
  }

  // ---- 主绘制 ----

  // view: GameController.getView()
  draw(view, dt) {
    const ctx = this.ctx;
    if (!ctx) return;
    dt = clamp(dt || 0.016, 0, 0.05);
    this.time += dt;
    const n = view.bottles.length;
    this.layout = computeLayout({ width: this.width, height: this.height, count: n, safeTop: this.safeTop });
    this.syncTubes(n);
    this.updateAnimations(dt);
    this.updateTubes(dt, view);
    this.particles.update(dt);

    this.drawBackground();

    // 被选中/拖拽/正在倒水的试管最后画,压在最上层
    const top = this.pour ? this.pour.move.from : this.drag ? this.drag.idx : view.selected;
    for (let i = 0; i < n; i++) {
      if (i !== top) this.drawTube(i, view);
    }
    if (top !== null && top !== undefined && top < n) this.drawTube(top, view);
    this.drawStream();
    this.particles.draw(ctx);
    this.drawHintArrow(view);

    this.buttons = [];
    this.drawTopBar(view);
    this.drawDock(view);
    if (this.win) this.drawWinPanel();
  }

  syncTubes(n) {
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    while (this.tubes.length < n) {
      const i = this.tubes.length;
      const p = L.positions[i];
      // 新加入的试管(加瓶)直接出现在原位并弹一下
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

  // 计算每个试管这一帧的目标位姿,并做缓动。位姿用"瓶口中点 + 旋转角"表示,方便绕瓶口旋转。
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
        const hx = tr.x + g.cx + this.pour.side * g.tw * 0.22;
        const hy = tr.y + 2;
        const e = this.pour.e;
        tx = lerp(tx, hx, e);
        ty = lerp(ty, hy, e);
        rot = -this.pour.side * POUR_ANGLE * e;
        scale = 1 + 0.04 * e;
        k = 1; // 动画自带缓动,直接跟随
      } else if (this.drag && this.drag.idx === i) {
        tx += this.drag.dx;
        ty += this.drag.dy - 30; // 提在手指上方,避免被手指挡住
        scale = 1.06;
        k = kDrag;
      } else if (view.selected === i) {
        ty -= 18 + Math.sin(this.time * 5) * 2;
        scale = 1.03;
      }

      t.px += (tx - t.px) * k;
      t.py += (ty - t.py) * k;
      t.rot += (rot - t.rot) * k;
      t.scale += (scale - t.scale) * k;
      if (t.shake > 0) t.shake = Math.max(0, t.shake - dt * 3.4);
      if (t.pop > 0) t.pop = Math.max(0, t.pop - dt * 2.4);
    }
  }

  // 这一帧某支试管里"显示"的液体:倒水动画期间按进度插值,其余时间直接用真实局面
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
      out.corked = false; // 正在被倒入的瓶子先不盖软木塞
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
    gr.addColorStop(0.55, UI.bgMid);
    gr.addColorStop(1, UI.bgBottom);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, W, H);
    this.drawBlob(W * 0.12, H * 0.1, W * 0.75, UI.blobA);
    this.drawBlob(W * 0.92, H * 0.9, W * 0.8, UI.blobB);
  }

  drawBlob(cx, cy, r, color) {
    const ctx = this.ctx;
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, color);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  // ---- 试管 ----

  drawShadow(cx, y, tw, lift) {
    const ctx = this.ctx;
    const rx = tw * 0.62 * (1 - lift * 0.25);
    const gr = ctx.createRadialGradient(cx, y, 0, cx, y, rx);
    gr.addColorStop(0, 'rgba(110,70,50,' + (0.3 * (1 - lift * 0.6)).toFixed(3) + ')');
    gr.addColorStop(1, 'rgba(110,70,50,0)');
    ctx.save();
    ctx.translate(cx, y);
    ctx.scale(1, 0.16);
    ctx.translate(-cx, -y);
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(cx, y, rx, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawTube(i, view) {
    const ctx = this.ctx;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const t = this.tubes[i];
    const rest = L.positions[i];
    const units = this.unitsOf(i, view);
    const lift = clamp((rest.y + g.y0 - t.py) / 70, 0, 1);
    this.drawShadow(rest.x + g.cx, rest.y + L.th + 8, L.tw, lift);

    let px = t.px;
    let scale = t.scale;
    if (t.shake > 0) px += Math.sin(t.shake * 42) * 7 * t.shake;
    if (t.pop > 0) scale *= 1 + 0.15 * Math.sin(t.pop * Math.PI);

    const hinted = !!view.hintMove && (view.hintMove.from === i || view.hintMove.to === i);

    ctx.save();
    ctx.translate(px, t.py);
    ctx.rotate(t.rot);
    ctx.scale(scale, scale);
    ctx.translate(-g.cx, -g.y0);

    // 光晕:选中为暖白,提示为金色
    if (i === view.selected || hinted) {
      tubePath(ctx, g);
      ctx.lineJoin = 'round';
      ctx.lineWidth = 14;
      ctx.strokeStyle = hinted ? 'rgba(255,176,32,0.35)' : 'rgba(255,138,84,0.35)';
      ctx.stroke();
      ctx.lineWidth = 5;
      ctx.strokeStyle = hinted ? UI.gold : 'rgba(255,255,255,0.95)';
      ctx.stroke();
    }

    // 玻璃底色
    tubePath(ctx, g);
    ctx.fillStyle = this.cached('body|' + L.tw, function () {
      const gr = ctx.createLinearGradient(0, 0, 0, g.th);
      gr.addColorStop(0, 'rgba(255,255,255,0.62)');
      gr.addColorStop(0.35, 'rgba(255,255,255,0.26)');
      gr.addColorStop(1, 'rgba(255,255,255,0.38)');
      return gr;
    });
    ctx.fill();

    // 液体 + 玻璃质感(都裁剪在管内)
    ctx.save();
    tubePath(ctx, g);
    ctx.clip();
    this.drawLiquid(g, units, i);
    this.drawGlassShading(g);
    ctx.restore();

    // 轮廓与瓶口
    tubePath(ctx, g);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = UI.glassLine;
    ctx.stroke();
    oval(ctx, g.cx, g.y0, g.nw / 2 + 1.5, 3.2);
    ctx.fillStyle = UI.glassEdge;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = UI.glassLine;
    ctx.stroke();

    if (units.corked) this.drawCork(g);
    ctx.restore();
  }

  drawLiquid(g, u, i) {
    const ctx = this.ctx;
    const unit = (g.liqBot - g.liqTop) / cap;
    const x = g.wall;
    const w = g.tw - g.wall * 2;
    for (let k = 0; k < u.list.length; k++) {
      const top = g.liqBot - (k + 1) * unit;
      ctx.fillStyle = this.liquidGrad(u.list[k], g.tw);
      ctx.fillRect(x, top, w, unit + 0.6);
    }
    const total = u.list.length + u.frac;
    let topColor = u.list.length ? u.list[u.list.length - 1] : 0;
    if (u.frac > 0.002) {
      ctx.fillStyle = this.liquidGrad(u.fracColor, g.tw);
      ctx.fillRect(x, g.liqBot - total * unit, w, u.frac * unit + 0.6);
      topColor = u.fracColor;
    }
    if (total < 0.03) return;

    // 液面:一圈浅色椭圆,表示受光的液面
    const sy = g.liqBot - total * unit;
    oval(ctx, g.cx, sy + 0.6, w / 2 - 0.5, 2.4);
    ctx.fillStyle = liquidOf(topColor).light;
    ctx.globalAlpha = 0.9;
    ctx.fill();
    ctx.globalAlpha = 1;

    // 气泡:缓慢上浮的小点,让静止的画面也有生命感
    const isPouring = this.pour && this.pour.move.from === i;
    if (isPouring || total < 0.3) return;
    ctx.fillStyle = 'rgba(255,255,255,0.34)';
    for (let b = 0; b < 3; b++) {
      const ph = this.time * 0.22 + b * 0.37 + i * 0.21;
      const cyc = ph % 1;
      const by = g.liqBot - 4 - cyc * (total * unit - 10);
      const bx = g.cx + Math.sin(ph * 7 + b * 2) * w * 0.27;
      ctx.beginPath();
      ctx.arc(bx, by, 1.1 + (b % 2) * 0.7, 0, TAU);
      ctx.fill();
    }
  }

  drawGlassShading(g) {
    const ctx = this.ctx;
    // 圆柱明暗:左侧受光、右侧背光
    ctx.fillStyle = this.cached('shade|' + g.tw, function () {
      const gr = ctx.createLinearGradient(0, 0, g.tw, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0.42)');
      gr.addColorStop(0.3, 'rgba(255,255,255,0.06)');
      gr.addColorStop(0.62, 'rgba(255,255,255,0)');
      gr.addColorStop(0.88, 'rgba(80,40,30,0.10)');
      gr.addColorStop(1, 'rgba(80,40,30,0.24)');
      return gr;
    });
    ctx.fillRect(0, 0, g.tw, g.th);
    // 左侧高光条
    ctx.fillStyle = this.cached('hl|' + g.tw, function () {
      const gr = ctx.createLinearGradient(0, g.ySh, 0, g.yB);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.15, 'rgba(255,255,255,0.6)');
      gr.addColorStop(0.8, 'rgba(255,255,255,0.28)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      return gr;
    });
    roundRect(ctx, g.cx - g.r * 0.62, g.ySh + 8, g.tw * 0.12, g.yB - g.ySh - g.tw * 0.55, 4);
    ctx.fill();
  }

  drawCork(g) {
    const ctx = this.ctx;
    const w = g.nw * 0.68;
    roundRect(ctx, g.cx - w / 2, g.y0 - 11, w, 13, 4);
    ctx.fillStyle = UI.cork;
    ctx.fill();
    roundRect(ctx, g.cx - w / 2, g.y0 - 3, w, 5, 2);
    ctx.fillStyle = UI.corkDark;
    ctx.fill();
    roundRect(ctx, g.cx - w / 2 + 3, g.y0 - 9, 3, 7, 1.5);
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fill();
  }

  // 倒出的水流
  drawStream() {
    const p = this.pour;
    if (!p || p.e < 0.98 || p.q <= 0 || p.q >= 1) return;
    const ctx = this.ctx;
    const L = this.layout;
    const g = tubeGeom(L.tw, L.th);
    const tr = L.positions[p.move.to];
    const x = tr.x + g.cx + p.side * g.tw * 0.14;
    const y0 = tr.y + 3;
    const unit = (g.liqBot - g.liqTop) / cap;
    const y1 = tr.y + g.liqBot - (p.move.toBefore.length + p.move.poured * p.q) * unit + 1;
    if (!(y1 > y0 + 2)) return; // 用 !(...) 而不是 <=,NaN 也一并挡住
    const pal = liquidOf(p.move.color);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = pal.base;
    ctx.lineWidth = Math.max(4, g.tw * 0.1);
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
    ctx.stroke();
    ctx.strokeStyle = pal.light;
    ctx.globalAlpha = 0.75;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 1.3, y0);
    ctx.lineTo(x - 1.3, y1);
    ctx.stroke();
    // 落水处的小水花
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = pal.light;
    for (let k = 0; k < 3; k++) {
      oval(ctx, x + Math.sin(this.time * 22 + k * 2.1) * 6, y1 - 1, 3.2, 1.2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 提示箭头:从源瓶顶划一道弧线指向目标瓶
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
    const y1 = a.y - 16;
    const x2 = b.x + g.cx;
    const y2 = b.y - 16;
    const mx = (x1 + x2) / 2;
    const my = Math.min(y1, y2) - 46;
    ctx.save();
    ctx.globalAlpha = 0.65 + 0.35 * Math.sin(this.time * 6);
    ctx.strokeStyle = UI.gold;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.setLineDash([8, 7]);
    ctx.lineDashOffset = -this.time * 40;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.quadraticCurveTo(mx, my, x2, y2);
    ctx.stroke();
    ctx.setLineDash([]);
    const tx = x2 - mx;
    const ty = y2 - my;
    const len = Math.sqrt(tx * tx + ty * ty) || 1;
    const ux = tx / len;
    const uy = ty / len;
    ctx.fillStyle = UI.gold;
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - ux * 13 - uy * 6, y2 - uy * 13 + ux * 6);
    ctx.lineTo(x2 - ux * 13 + uy * 6, y2 - uy * 13 - ux * 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ---- 顶栏 ----

  drawTopBar(view) {
    const ctx = this.ctx;
    const W = this.width;
    const y = this.safeTop + 20;
    const S = 40;
    this.roundButton('restart', 'restart', 16, y, S, 'restart');
    this.roundButton('sound', 'sound', W - 16 - S, y, S, this.muted ? 'soundOff' : 'soundOn');

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = UI.ink;
    ctx.font = font(22, 'bold');
    ctx.fillText('第 ' + (view.levelIndex + 1) + ' 关', W / 2, y + 17);

    // 步数胶囊
    const label = '步数';
    const num = String(view.moves);
    ctx.font = font(13);
    const lw = ctx.measureText(label).width;
    ctx.font = font(15, 'bold');
    const nw = ctx.measureText(num).width;
    const pw = lw + nw + 26;
    const ph = 26;
    const px = W / 2 - pw / 2;
    const py = y + 36;
    roundRect(ctx, px, py, pw, ph, 13);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.fillStyle = UI.inkSoft;
    ctx.font = font(13);
    ctx.fillText(label, px + 13, py + ph / 2 + 0.5);
    ctx.fillStyle = UI.ink;
    ctx.font = font(15, 'bold');
    ctx.fillText(num, px + 18 + lw, py + ph / 2 + 0.5);
    ctx.textAlign = 'center';
  }

  roundButton(id, act, x, y, s, icon) {
    const ctx = this.ctx;
    ctx.save();
    this.applyPressed(id, x + s / 2, y + s / 2);
    ctx.shadowColor = UI.btnShadow;
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = UI.btnFill;
    ctx.beginPath();
    ctx.arc(x + s / 2, y + s / 2, s / 2, 0, TAU);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    drawIcon(ctx, icon, x + s / 2, y + s / 2, 22, UI.ink, 2.2);
    ctx.restore();
    this.buttons.push({ id, act, x, y, w: s, h: s });
  }

  // ---- 底栏 ----

  drawDock(view) {
    const W = this.width;
    const H = this.height;
    const h = 54;
    const gap = 10;
    const side = 16;
    const bw = (W - side * 2 - gap * 2) / 3;
    const y = H - this.safeBottom - 18 - h;
    const playing = !view.won;
    // 免费额度用完后需要看广告;加瓶始终需要看广告
    this.dockButton('undo', 'undo', '撤销', 'undo', side, y, bw, h, playing && view.canUndo, view.undoRemaining, view.undoRemaining <= 0);
    this.dockButton('hint', 'hint', '提示', 'hint', side + bw + gap, y, bw, h, playing, view.hintRemaining, view.hintRemaining <= 0);
    this.dockButton('add', 'addBottle', '加瓶', 'add', side + (bw + gap) * 2, y, bw, h, playing && view.canAddBottle, 1, true);
  }

  // enabled: 是否可点;count: 剩余免费次数;needsAd: 本次是否需要看广告
  dockButton(id, act, label, icon, x, y, w, h, enabled, count, needsAd) {
    const ctx = this.ctx;
    if (needsAd && !this.adsAvailable) enabled = false;
    ctx.save();
    if (!enabled) ctx.globalAlpha = 0.45;
    this.applyPressed(id, x + w / 2, y + h / 2);
    ctx.shadowColor = UI.btnShadow;
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 5;
    roundRect(ctx, x, y, w, h, 18);
    ctx.fillStyle = UI.btnFill;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    const cy = y + h / 2;
    ctx.font = font(15, 'bold');
    const tw = ctx.measureText(label).width;
    const left = x + w / 2 - (22 + 6 + tw) / 2;
    drawIcon(ctx, icon, left + 11, cy, 22, UI.ink, 2.4);
    ctx.fillStyle = UI.ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, left + 28, cy + 0.5);
    ctx.textAlign = 'center';

    if (enabled) {
      const bx = x + w - 8;
      const by = y + 5;
      ctx.beginPath();
      ctx.arc(bx, by, 9, 0, TAU);
      ctx.fillStyle = needsAd ? UI.gold : UI.accent;
      ctx.fill();
      if (needsAd) {
        drawIcon(ctx, 'play', bx + 0.5, by, 12, '#fff');
      } else {
        ctx.fillStyle = '#fff';
        ctx.font = font(11, 'bold');
        ctx.fillText(String(count), bx, by + 0.5);
      }
    }
    ctx.restore();
    this.buttons.push({ id, act, x, y, w, h });
  }

  // 按下时按钮缩小一点(以 cx,cy 为中心)
  applyPressed(id, cx, cy) {
    const ctx = this.ctx;
    if (this.pressedId !== id) return;
    ctx.translate(cx, cy);
    ctx.scale(0.92, 0.92);
    ctx.translate(-cx, -cy);
  }

  // ---- 过关面板 ----

  drawWinPanel() {
    const w = this.win;
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const fade = easeOutCubic(w.t / 0.3);
    ctx.fillStyle = 'rgba(50,30,25,' + (0.5 * fade).toFixed(3) + ')';
    ctx.fillRect(0, 0, W, H);

    const cw = Math.min(W - 44, 340);
    const ch = 318;
    const cx = W / 2;
    const cy = H / 2 - 6;
    const e = easeOutBack(clamp((w.t - 0.1) / 0.45, 0, 1));

    ctx.save();
    ctx.translate(cx, cy + (1 - e) * 50);
    ctx.scale(e, e);
    ctx.shadowColor = 'rgba(60,30,20,0.30)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 16;
    roundRect(ctx, -cw / 2, -ch / 2, cw, ch, 28);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = UI.ink;
    ctx.font = font(26, 'bold');
    const title = w.isLast ? '全部通关!' : w.stars === 3 ? '完美!' : w.stars === 2 ? '太棒了!' : '过关!';
    ctx.fillText(title, 0, -ch / 2 + 50);

    // 星星:从左到右依次弹出
    const starY = -ch / 2 + 112;
    for (let i = 0; i < 3; i++) {
      const s = easeOutBack(clamp((w.t - 0.25 - i * 0.12) / 0.4, 0, 1));
      if (s <= 0.01) continue;
      const r = (i === 1 ? 30 : 24) * s;
      const sx = (i - 1) * 72;
      starPath(ctx, sx, starY, r);
      ctx.fillStyle = i < w.stars ? UI.gold : UI.starOff;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }

    ctx.fillStyle = UI.inkSoft;
    ctx.font = font(14);
    ctx.fillText('步数 ' + w.moves + '  ·  最少 ' + w.minMoves + ' 步', 0, 22);

    const bw = cw - 56;
    const bx = -bw / 2;
    const by = 50;
    this.applyPressed('next', 0, by + 26);
    ctx.shadowColor = 'rgba(255,122,69,0.4)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 8;
    roundRect(ctx, bx, by, bw, 52, 26);
    const gr = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    gr.addColorStop(0, UI.accent);
    gr.addColorStop(1, UI.accent2);
    ctx.fillStyle = gr;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = '#fff';
    ctx.font = font(18, 'bold');
    ctx.fillText(w.isLast ? '重新开始' : '下一关', 0, by + 26.5);

    ctx.fillStyle = UI.inkSoft;
    ctx.font = font(14);
    ctx.fillText('再玩一次', 0, by + 88);
    ctx.restore();

    // 命中区域按面板完全展开时的位置登记
    this.buttons.push({ id: 'next', act: 'next', x: cx + bx, y: cy + by, w: bw, h: 52 });
    this.buttons.push({ id: 'retry', act: 'retry', x: cx - 60, y: cy + by + 66, w: 120, h: 44 });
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

  // 液体的横向渐变(左暗-受光-主色-右暗),呈圆柱体积感。按颜色和管宽缓存。
  liquidGrad(colorId, tw) {
    const key = 'liq|' + colorId + '|' + Math.round(tw);
    const ctx = this.ctx;
    const pal = liquidOf(colorId);
    return this.cached(key, function () {
      const gr = ctx.createLinearGradient(0, 0, tw, 0);
      gr.addColorStop(0, pal.dark);
      gr.addColorStop(0.24, pal.light);
      gr.addColorStop(0.52, pal.base);
      gr.addColorStop(0.84, pal.dark);
      gr.addColorStop(1, pal.base);
      return gr;
    });
  }
}
