// js/render/effects.js —— 粒子特效:分前后景的双层彩带、四芒星闪光与星点飞溅。
// 纯视觉,不参与任何游戏逻辑。
import { LIQUIDS } from './theme.js';
import { sparklePath } from './draw.js';

export class Particles {
  constructor() {
    this.list = [];
  }

  // 过关彩带:一部分在面板后方,一部分飘在面板前方,更有景深
  confetti(width) {
    const colors = LIQUIDS.slice(1);
    for (let i = 0; i < 96; i++) {
      const pal = colors[Math.floor(Math.random() * colors.length)];
      this.list.push({
        kind: i % 5 === 0 ? 'paperDot' : 'confetti',
        front: i % 3 !== 0,
        x: Math.random() * width,
        y: -20 - Math.random() * 200,
        vx: (Math.random() - 0.5) * 80,
        vy: 120 + Math.random() * 170,
        w: 5 + Math.random() * 5,
        h: 7 + Math.random() * 8,
        rot: Math.random() * 6.28,
        vr: (Math.random() - 0.5) * 11,
        phase: Math.random() * 6.28,
        color: i % 7 === 0 ? '#FFC83D' : pal.base,
        light: pal.light,
        life: 2.4 + Math.random() * 0.9,
        t: 0
      });
    }
  }

  // 星点飞溅:四芒星闪光 + 圆光点混合
  sparkle(x, y, color) {
    const palette = ['#FFFFFF', '#FFE08A', color || '#FFB020'];
    for (let i = 0; i < 18; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.8;
      const sp = 80 + Math.random() * 190;
      this.list.push({
        kind: i % 3 === 0 ? 'star4' : 'spark',
        front: true,
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: i % 3 === 0 ? 4 + Math.random() * 4 : 1.6 + Math.random() * 2.2,
        rot: Math.random() * 1.5,
        color: palette[i % palette.length],
        life: 0.6 + Math.random() * 0.4,
        t: 0
      });
    }
  }

  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.list.splice(i, 1);
        continue;
      }
      if (p.kind === 'confetti' || p.kind === 'paperDot') {
        p.vy += 110 * dt;
        p.vy = Math.min(p.vy, 210); // 彩带飘落有终端速度,飘得更轻盈
        p.vx *= 1 - dt * 0.8;
        p.x += (p.vx + Math.sin(p.t * 5 + p.phase) * 34) * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
      } else {
        p.vy += 380 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot = (p.rot || 0) + dt * 2.4;
      }
    }
  }

  // layer: 'back' 只画后景,'front' 只画前景;不传画全部
  draw(ctx, layer) {
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      if (layer === 'back' && p.front) continue;
      if (layer === 'front' && !p.front) continue;
      const fade = Math.min(1, (p.life - p.t) / 0.45, p.t / 0.05);
      ctx.globalAlpha = Math.max(0, fade);
      ctx.fillStyle = p.color;
      if (p.kind === 'confetti') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        const flip = Math.max(0.15, Math.abs(Math.cos(p.t * 4.2 + p.phase)));
        ctx.fillRect(-p.w / 2, (-p.h * flip) / 2, p.w, p.h * flip);
        ctx.fillStyle = p.light;
        ctx.globalAlpha = fade * 0.35;
        ctx.fillRect(-p.w / 2, (-p.h * flip) / 2, p.w * 0.4, p.h * flip);
        ctx.restore();
      } else if (p.kind === 'paperDot') {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.w * 0.48, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'star4') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        sparklePath(ctx, 0, 0, p.r * (0.7 + 0.3 * Math.sin(p.t * 14)), 0.24);
        ctx.fill();
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
}
