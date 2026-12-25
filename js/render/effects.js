// js/render/effects.js —— 粒子特效:过关彩带、成瓶时的星点飞溅。
// 纯视觉,不参与任何游戏逻辑。
import { LIQUIDS } from './theme.js';

export class Particles {
  constructor() {
    this.list = [];
  }

  // 过关彩带:从顶部撒下
  confetti(width) {
    const colors = LIQUIDS.slice(1);
    for (let i = 0; i < 70; i++) {
      this.list.push({
        kind: 'confetti',
        x: Math.random() * width,
        y: -20 - Math.random() * 120,
        vx: (Math.random() - 0.5) * 90,
        vy: 140 + Math.random() * 180,
        w: 5 + Math.random() * 5,
        h: 8 + Math.random() * 7,
        rot: Math.random() * 6.28,
        vr: (Math.random() - 0.5) * 10,
        color: colors[Math.floor(Math.random() * colors.length)].base,
        life: 1.9 + Math.random() * 0.6,
        t: 0
      });
    }
  }

  // 星点飞溅:从某点呈放射状散开
  sparkle(x, y, color) {
    const palette = ['#FFFFFF', '#FFE08A', color || '#FFB020'];
    for (let i = 0; i < 14; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5;
      const sp = 90 + Math.random() * 170;
      this.list.push({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        r: 1.6 + Math.random() * 2.4,
        color: palette[i % palette.length],
        life: 0.55 + Math.random() * 0.3,
        t: 0
      });
    }
  }

  update(dt) {
    const g = 420;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.t += dt;
      if (p.t >= p.life) {
        this.list.splice(i, 1);
        continue;
      }
      p.vy += g * dt * (p.kind === 'confetti' ? 0.25 : 1);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'confetti') {
        p.vx *= 1 - dt * 0.9;
        p.rot += p.vr * dt;
      }
    }
  }

  draw(ctx) {
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      const fade = Math.min(1, (p.life - p.t) / 0.35);
      ctx.globalAlpha = fade;
      ctx.fillStyle = p.color;
      if (p.kind === 'confetti') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 0.7)));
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
