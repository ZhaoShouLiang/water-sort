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
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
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
  const r = Math.max(0.01, rx);
  ctx.beginPath();
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, Math.max(0.01, ry) / r);
  ctx.arc(0, 0, r, 0, TAU);
  ctx.restore();
}

// 五角星路径
export function starPath(ctx, cx, cy, r, innerRatio) {
  const ratio = innerRatio || 0.52;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * ratio;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

// 四芒星闪光(水晶高光、星点爆发)
export function sparklePath(ctx, cx, cy, r, pinch) {
  const k = r * (pinch || 0.22);
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx + k * 0.45, cy - k * 0.45, cx + r, cy);
  ctx.quadraticCurveTo(cx + k * 0.45, cy + k * 0.45, cx, cy + r);
  ctx.quadraticCurveTo(cx - k * 0.45, cy + k * 0.45, cx - r, cy);
  ctx.quadraticCurveTo(cx - k * 0.45, cy - k * 0.45, cx, cy - r);
  ctx.closePath();
}

// 圆润皇冠路径
export function crownPath(ctx, cx, cy, w) {
  const h = w * 0.78;
  const x = cx - w / 2;
  const y = cy - h / 2;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.08, y + h * 0.86);
  ctx.lineTo(x, y + h * 0.2);
  ctx.quadraticCurveTo(x, y + h * 0.06, x + w * 0.08, y + h * 0.12);
  ctx.lineTo(x + w * 0.27, y + h * 0.36);
  ctx.lineTo(x + w * 0.44, y + h * 0.06);
  ctx.quadraticCurveTo(x + w * 0.5, y - h * 0.04, x + w * 0.56, y + h * 0.06);
  ctx.lineTo(x + w * 0.73, y + h * 0.36);
  ctx.lineTo(x + w * 0.92, y + h * 0.12);
  ctx.quadraticCurveTo(x + w, y + h * 0.06, x + w, y + h * 0.2);
  ctx.lineTo(x + w * 0.92, y + h * 0.86);
  ctx.quadraticCurveTo(cx, y + h * 0.96, x + w * 0.08, y + h * 0.86);
  ctx.closePath();
}

// 模拟柔和投影:3 层逐渐外扩、偏移递减的低透明度圆角矩形,不用 shadowBlur(手机更流畅,边缘更干净)
export function softShadow(ctx, x, y, w, h, r, offsetY, color, strength) {
  const s = strength == null ? 1 : strength;
  ctx.save();
  const layers = [
    [10, offsetY + 8, 0.045],
    [5, offsetY + 4, 0.06],
    [2, offsetY, 0.08]
  ];
  for (let i = 0; i < layers.length; i++) {
    const grow = layers[i][0];
    ctx.globalAlpha = layers[i][2] * s;
    roundRect(ctx, x - grow, y + layers[i][1] - grow * 0.4, w + grow * 2, h + grow * 0.8, r + grow);
    ctx.fillStyle = color || 'rgba(116,70,96,1)';
    ctx.fill();
  }
  ctx.restore();
}

// ---- 试管 ----
// 经典直筒圆底玻璃试管(比细颈奶瓶更利落、通透、有实验室质感)。
// 局部坐标原点在试管左上角,瓶口中心为 (cx, y0)。
export function tubeGeom(tw, th) {
  const wall = Math.max(2.6, tw * 0.058);
  const y0 = th * 0.045;
  const yB = th - 2;
  return {
    tw,
    th,
    cx: tw / 2,
    nw: tw, // 直筒口径(外宽)
    r: tw / 2,
    y0,
    ySh: y0 + 6,
    yB,
    wall,
    liqTop: y0 + Math.max(13, th * 0.088), // 满 4 格时的液面高度
    liqBot: yB - wall - 1.2 // 液体贴着管底内表面
  };
}

// 试管轮廓:直筒 + 圆底,一笔画出
export function tubePath(ctx, g) {
  const cx = g.cx;
  const half = g.tw / 2;
  const r = g.r;
  ctx.beginPath();
  ctx.moveTo(cx - half, g.y0);
  ctx.lineTo(cx - half, g.yB - r);
  ctx.arc(cx, g.yB - r, r, Math.PI, 0, true);
  ctx.lineTo(cx + half, g.y0);
  ctx.closePath();
}

// 试管内壁路径:液体裁剪在内壁以内,留出真实玻璃壁厚与底部玻璃厚度
export function tubeInnerPath(ctx, g) {
  const cx = g.cx;
  const half = g.tw / 2 - g.wall;
  const botY = g.yB - g.wall - 1;
  ctx.beginPath();
  ctx.moveTo(cx - half, g.y0);
  ctx.lineTo(cx - half, botY - half);
  ctx.arc(cx, botY - half, half, Math.PI, 0, true);
  ctx.lineTo(cx + half, g.y0);
  ctx.closePath();
}

// ---- 图标(圆润线条风格) ----

export function drawIcon(ctx, name, cx, cy, size, color, lineW) {
  const s = size;
  const lw = lineW || Math.max(2.2, s * 0.115);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (name === 'undo' || name === 'restart') {
    ctx.translate(cx, cy);
    if (name === 'restart') ctx.scale(-1, 1);
    const r = s * 0.35;
    const oy = s * 0.04;
    ctx.beginPath();
    ctx.arc(0, oy, r, Math.PI * 1.22, Math.PI * 2.78, false);
    ctx.stroke();
    const sx = Math.cos(Math.PI * 1.22) * r;
    const sy = oy + Math.sin(Math.PI * 1.22) * r;
    ctx.beginPath();
    ctx.moveTo(sx - s * 0.2, sy - s * 0.01);
    ctx.lineTo(sx + s * 0.05, sy - s * 0.19);
    ctx.lineTo(sx + s * 0.08, sy + s * 0.13);
    ctx.closePath();
    ctx.fill();
  } else if (name === 'hint') {
    const r = s * 0.28;
    const top = cy - s * 0.11;
    ctx.beginPath();
    ctx.arc(cx, top, r, Math.PI * 0.8, Math.PI * 0.2, false);
    ctx.lineTo(cx + s * 0.11, cy + s * 0.2);
    ctx.lineTo(cx - s * 0.11, cy + s * 0.2);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.1, cy + s * 0.32);
    ctx.lineTo(cx + s * 0.1, cy + s * 0.32);
    ctx.stroke();
    // 灯丝小点
    ctx.beginPath();
    ctx.arc(cx, top + 1, s * 0.05, 0, TAU);
    ctx.fill();
  } else if (name === 'add') {
    // 修长圆底试管 + 右侧清晰大加号
    ctx.lineWidth = lw * 0.95;
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.4, cy - s * 0.34);
    ctx.lineTo(cx - s * 0.4, cy + s * 0.12);
    ctx.arc(cx - s * 0.22, cy + s * 0.12, s * 0.18, Math.PI, 0, true);
    ctx.lineTo(cx - s * 0.04, cy - s * 0.34);
    ctx.stroke();
    ctx.lineWidth = lw * 1.05;
    ctx.beginPath();
    ctx.moveTo(cx + s * 0.12, cy - s * 0.02);
    ctx.lineTo(cx + s * 0.42, cy - s * 0.02);
    ctx.moveTo(cx + s * 0.27, cy - s * 0.17);
    ctx.lineTo(cx + s * 0.27, cy + s * 0.13);
    ctx.stroke();
  } else if (name === 'soundOn' || name === 'soundOff') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.35, cy - s * 0.13);
    ctx.lineTo(cx - s * 0.17, cy - s * 0.13);
    ctx.lineTo(cx + s * 0.05, cy - s * 0.31);
    ctx.lineTo(cx + s * 0.05, cy + s * 0.31);
    ctx.lineTo(cx - s * 0.17, cy + s * 0.13);
    ctx.lineTo(cx - s * 0.35, cy + s * 0.13);
    ctx.closePath();
    ctx.fill();
    if (name === 'soundOn') {
      ctx.beginPath();
      ctx.arc(cx + s * 0.05, cy, s * 0.22, -0.9, 0.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + s * 0.05, cy, s * 0.38, -0.85, 0.85);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.18, cy - s * 0.15);
      ctx.lineTo(cx + s * 0.42, cy + s * 0.15);
      ctx.moveTo(cx + s * 0.42, cy - s * 0.15);
      ctx.lineTo(cx + s * 0.18, cy + s * 0.15);
      ctx.stroke();
    }
  } else if (name === 'play') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.2, cy - s * 0.3);
    ctx.quadraticCurveTo(cx - s * 0.24, cy - s * 0.3, cx - s * 0.2, cy - s * 0.2);
    ctx.lineTo(cx - s * 0.2, cy + s * 0.2);
    ctx.quadraticCurveTo(cx - s * 0.24, cy + s * 0.3, cx - s * 0.12, cy + s * 0.25);
    ctx.lineTo(cx + s * 0.32, cy + s * 0.05);
    ctx.quadraticCurveTo(cx + s * 0.4, cy, cx + s * 0.32, cy - s * 0.05);
    ctx.lineTo(cx - s * 0.12, cy - s * 0.25);
    ctx.closePath();
    ctx.fill();
  } else if (name === 'share') {
    // 三节点分享网络图标:左一点,右上下两点
    const ax = cx - s * 0.27;
    const ay = cy;
    const bx1 = cx + s * 0.25;
    const by1 = cy - s * 0.25;
    const bx2 = cx + s * 0.25;
    const by2 = cy + s * 0.25;
    ctx.lineWidth = lw * 0.85;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx1, by1);
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx2, by2);
    ctx.stroke();
    const r = s * 0.13;
    for (const [px, py] of [[ax, ay], [bx1, by1], [bx2, by2]]) {
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (name === 'grid') {
    const r = s * 0.07;
    const d = s * 0.18;
    const a = s * 0.26;
    ctx.lineWidth = lw * 0.9;
    for (const ox of [-d, d]) {
      for (const oy of [-d, d]) {
        roundRect(ctx, cx + ox - a / 2, cy + oy - a / 2, a, a, r);
        ctx.stroke();
      }
    }
  } else if (name === 'back') {
    ctx.beginPath();
    ctx.moveTo(cx + s * 0.14, cy - s * 0.28);
    ctx.lineTo(cx - s * 0.16, cy);
    ctx.lineTo(cx + s * 0.14, cy + s * 0.28);
    ctx.stroke();
  } else if (name === 'arrowRight') {
    ctx.beginPath();
    ctx.moveTo(cx - s * 0.16, cy - s * 0.26);
    ctx.lineTo(cx + s * 0.14, cy);
    ctx.lineTo(cx - s * 0.16, cy + s * 0.26);
    ctx.stroke();
  }
  ctx.restore();
}
