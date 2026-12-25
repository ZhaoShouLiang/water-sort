// js/render/draw.js —— Canvas 绘制原语与缓动函数。不依赖具体画面,也不碰平台 API。
// 只用最基础的 2D 上下文能力(moveTo/lineTo/arc/bezier/gradient),保证微信小游戏 canvas 可用。
import { clamp } from '../utils.js';

export const TAU = Math.PI * 2;

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function easeOutCubic(t) {
  t = clamp(t, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

export function easeInOutCubic(t) {
  t = clamp(t, 0, 1);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutBack(t) {
  t = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

// ---- 路径 ----

export function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

// 椭圆路径(用 arc + 缩放实现,不依赖 ctx.ellipse)
export function oval(ctx, cx, cy, rx, ry) {
  ctx.beginPath();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, ry / rx);
  ctx.arc(0, 0, rx, 0, TAU);
  ctx.restore();
}

// 五角星路径
export function starPath(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.5;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

// ---- 试管 ----

// 试管几何参数(局部坐标,原点在试管左上角)
export function tubeGeom(tw, th) {
  return {
    tw,
    th,
    cx: tw / 2, // 中轴
    nw: tw * 0.5, // 瓶颈宽
    r: tw / 2, // 管身半径
    y0: th * 0.05, // 瓶口
    ySh: th * 0.2, // 肩部(瓶颈过渡到管身)
    yB: th - 3, // 管底
    wall: Math.max(2.5, tw * 0.06), // 液体与管壁的间隙
    liqTop: th * 0.2 + 8, // 液柱顶端(装满 4 格时到这里)
    liqBot: th - 5 // 液柱底端
  };
}

// 试管轮廓:细颈 + 外扩肩部 + 圆底,一笔画出
export function tubePath(ctx, g) {
  const cx = g.cx;
  const half = g.nw / 2;
  ctx.beginPath();
  ctx.moveTo(cx - half, g.y0);
  ctx.lineTo(cx - half, g.ySh - 8);
  ctx.bezierCurveTo(cx - half, g.ySh - 1, cx - g.r, g.ySh + 2, cx - g.r, g.ySh + 12);
  ctx.lineTo(cx - g.r, g.yB - g.r);
  ctx.arc(cx, g.yB - g.r, g.r, Math.PI, 0, true);
  ctx.lineTo(cx + g.r, g.ySh + 12);
  ctx.bezierCurveTo(cx + g.r, g.ySh + 2, cx + half, g.ySh - 1, cx + half, g.ySh - 8);
  ctx.lineTo(cx + half, g.y0);
  ctx.closePath();
}

// ---- 图标(线条风格,统一线宽) ----

export function drawIcon(ctx, name, cx, cy, size, color, lineW) {
  const s = size;
  const lw = lineW || Math.max(2, s * 0.1);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (name === 'undo' || name === 'restart') {
    ctx.translate(cx, cy);
    if (name === 'restart') ctx.scale(-1, 1); // 重开 = 撤销图标左右镜像
    const r = s * 0.36;
    const oy = s * 0.04;
    ctx.beginPath();
    ctx.arc(0, oy, r, Math.PI * 1.25, Math.PI * 2.75, false);
    ctx.stroke();
    // 箭头在弧线起点(左上),指向左
    const sx = Math.cos(Math.PI * 1.25) * r;
    const sy = oy + Math.sin(Math.PI * 1.25) * r;
    ctx.beginPath();
    ctx.moveTo(sx - s * 0.2, sy);
    ctx.lineTo(sx + s * 0.04, sy - s * 0.17);
    ctx.lineTo(sx + s * 0.04, sy + s * 0.17);
    ctx.closePath();
    ctx.fill();
  } else if (name === 'hint') {
    // 灯泡:圆形玻璃泡 + 收口的灯颈 + 灯座
    const r = s * 0.28;
    const top = cy - s * 0.12;
    ctx.beginPath();
    ctx.arc(cx, top, r, Math.PI * 0.78, Math.PI * 0.22, false);
    // 左右两侧向下收成灯颈
    ctx.lineTo(cx + s * 0.1, cy + s * 0.2);
    ctx.lineTo(cx - s * 0.1, cy + s * 0.2);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.1, cy + s * 0.31);
    ctx.lineTo(cx + s * 0.1, cy + s * 0.31);
    ctx.stroke();
  } else if (name === 'add') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.32, cy);
    ctx.lineTo(cx + s * 0.32, cy);
    ctx.moveTo(cx, cy - s * 0.32);
    ctx.lineTo(cx, cy + s * 0.32);
    ctx.stroke();
  } else if (name === 'soundOn' || name === 'soundOff') {
    // 喇叭
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.34, cy - s * 0.13);
    ctx.lineTo(cx - s * 0.16, cy - s * 0.13);
    ctx.lineTo(cx + s * 0.06, cy - s * 0.32);
    ctx.lineTo(cx + s * 0.06, cy + s * 0.32);
    ctx.lineTo(cx - s * 0.16, cy + s * 0.13);
    ctx.lineTo(cx - s * 0.34, cy + s * 0.13);
    ctx.closePath();
    ctx.fill();
    if (name === 'soundOn') {
      ctx.beginPath();
      ctx.arc(cx + s * 0.06, cy, s * 0.22, -0.9, 0.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + s * 0.06, cy, s * 0.38, -0.85, 0.85);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.18, cy - s * 0.16);
      ctx.lineTo(cx + s * 0.44, cy + s * 0.16);
      ctx.moveTo(cx + s * 0.44, cy - s * 0.16);
      ctx.lineTo(cx + s * 0.18, cy + s * 0.16);
      ctx.stroke();
    }
  } else if (name === 'play') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.22, cy - s * 0.3);
    ctx.lineTo(cx + s * 0.3, cy);
    ctx.lineTo(cx - s * 0.22, cy + s * 0.3);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}
