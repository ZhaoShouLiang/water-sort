// js/app.js —— 应用主逻辑:装配 game/renderer/ads/sfx/tracker,处理输入、动画时序与广告闭环。
import { CONFIG } from './config.js';
import { GameController } from './core/game.js';
import { Renderer } from './render/renderer.js';
import { AdManager } from './ads/ads.js';
import { initSfx, unlock, sfx, isMuted, setMuted } from './audio/sfx.js';
import { Tracker } from './stats/tracker.js';
import { bindPointer, getStageSize, onResize, toast, storage, raf, vibrate } from './adapter.js';
import { LEVELS } from './levels-data.js';
import { clamp } from './utils.js';

const DRAG_SWITCH = 12; // 另一瓶已选中时,手指移动超过这个距离才切换为拖拽当前瓶

export class GameApp {
  constructor({ parent, onTrackerSummary } = {}) {
    this.parent = parent || null;
    this.onTrackerSummary = onTrackerSummary || null;

    this.tracker = new Tracker();
    this.tracker.touch();

    // 广告
    this.ads = new AdManager({
      onAdShown: (action) => this.tracker.recordAd(action),
      overlayParent: this.parent
    });

    // 控制器
    this.game = new GameController({ onChange: (ev) => this.onGameChange(ev) });

    // 渲染器
    this.renderer = new Renderer(parent, getStageSize(parent));
    this.renderer.onPourEnd = (move) => this.onPourEnd(move);
    this.renderer.adsAvailable = this.ads.canShow('undo') || this.ads.canShow('hint') || this.ads.canShow('addBottle');

    // 音效(读取静音设置)
    initSfx();
    this.renderer.muted = isMuted();

    // 进度与最佳步数持久化
    this.progressKey = 'ws_progress';
    this.bestKey = 'ws_best_moves';
    let saved = storage.get(this.progressKey, 0);
    if (typeof saved !== 'number' || saved < 0 || saved >= LEVELS.length) saved = 0;
    const bestMap = storage.get(this.bestKey, {});
    this.renderer.bestMap = bestMap && typeof bestMap === 'object' ? bestMap : {};

    // 输入与动画状态
    this.drag = null;
    this.pressedBtn = null;
    this.wonShown = false;
    this.timers = [];

    this.game.loadLevel(saved);

    // 主循环
    this.clock = 0;
    this.lastT = 0;
    this.running = true;
    this.loop = this.loop.bind(this);
    raf(this.loop);

    // 输入绑定:web 与微信都走这里(唯一的输入入口)
    this.unbindInput = bindPointer(
      this.renderer.canvas,
      { down: (p) => this.onDown(p.x, p.y), move: (p) => this.onMove(p.x, p.y), up: (p) => this.onUp(p.x, p.y) },
      () => ({ width: this.renderer.width, height: this.renderer.height })
    );
    this.unbindResize = onResize(() => this.resize());
  }

  resize() {
    this.renderer.resize(this.parent, getStageSize(this.parent));
  }

  // ---- 输入 ----
  // 交互模型:
  //  · 点一下瓶子 → 举起并选中;再点它 → 放下取消
  //  · 选中后点另一个瓶子 → 倒水(倒不进去则改为选中它)
  //  · 按住瓶子拖到另一个瓶子上松手 → 倒水

  onDown(x, y) {
    unlock();
    const btn = this.renderer.hitButton(x, y);
    if (btn) {
      // 过关面板出现后,面板之外的被遮住的按钮不再响应
      if (this.renderer.win && btn.act !== 'next' && btn.act !== 'retry') return;
      this.pressedBtn = btn;
      this.renderer.setPressed(btn.id);
      return;
    }
    if (this.renderer.win) return;
    const g = this.game;
    if (g.won || g.inputLocked) return;
    const idx = this.renderer.hitTube(x, y);
    if (idx === null) return;

    const wasSelected = g.selected === idx;
    const other = g.selected !== null && g.selected !== idx ? g.selected : null;

    if (other === null && !wasSelected && !g.select(idx)) {
      // 空瓶或已封瓶:晃一下
      this.renderer.nudge(idx);
      sfx.error();
      return;
    }
    this.drag = { idx, sx: x, sy: y, wasSelected, other, dragging: false };
    if (other === null) this.renderer.beginDrag(idx, x, y);
  }

  onMove(x, y) {
    const d = this.drag;
    if (!d) return;
    if (d.dragging) {
      this.renderer.moveDrag(x, y);
      return;
    }
    // 移动超过阈值才算"拖拽"(否则视为点按,手指轻微抖动不影响)
    const dist = Math.sqrt((x - d.sx) * (x - d.sx) + (y - d.sy) * (y - d.sy));
    if (dist > DRAG_SWITCH) {
      if (d.other !== null) {
        // 拖动的是当前瓶:改为选中并拖拽它
        this.game.select(d.idx);
        d.wasSelected = false;
        this.renderer.beginDrag(d.idx, x, y);
      }
      d.dragging = true;
    }
  }

  onUp(x, y) {
    if (this.pressedBtn) {
      const b = this.pressedBtn;
      this.pressedBtn = null;
      this.renderer.setPressed(null);
      const hit = this.renderer.hitButton(x, y);
      if (hit && hit.id === b.id) this.onButton(b.act);
      return;
    }
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    this.renderer.endDrag();

    const g = this.game;
    // 已有选中瓶 A,这次点的是 T:尝试 A → T
    if (d.other !== null && !d.dragging) {
      if (g.tryPour(d.other, d.idx)) return;
      if (!g.select(d.idx)) {
        this.renderer.nudge(d.idx);
        sfx.error();
      }
      return;
    }
    const target = this.renderer.hitTube(x, y);
    if (target !== null && target !== d.idx) {
      g.tryPour(d.idx, target); // 倒不进去时瓶子回到原位并保持选中
      return;
    }
    // 松手在自己身上或空白处:点按已选中的瓶子 = 取消选择
    if (!d.dragging && d.wasSelected) g.deselect();
  }

  // ---- 按钮 ----

  onButton(act) {
    const g = this.game;
    const panel = !!this.renderer.win;
    if (panel && act !== 'next' && act !== 'retry') return;
    sfx.click();

    switch (act) {
      case 'restart':
      case 'retry':
        this.loadLevel(g.levelIndex);
        break;
      case 'sound':
        setMuted(!isMuted());
        this.renderer.muted = isMuted();
        break;
      case 'undo': {
        if (!g.canUndo()) return;
        if (g.undoRemaining > 0) {
          g.undoRemaining--;
          g.undo();
        } else {
          this.withAd('undo', () => g.undo());
        }
        break;
      }
      case 'hint': {
        if (g.won) return;
        if (g.hintRemaining > 0) {
          g.hintRemaining--;
          if (!g.hint()) g.hintRemaining++; // 无解可提示时不扣次数
        } else {
          this.withAd('hint', () => g.hint());
        }
        break;
      }
      case 'addBottle': {
        if (!g.canAddBottle()) {
          toast('本关加瓶已达上限');
          return;
        }
        this.withAd('addBottle', () => g.addExtraBottle());
        break;
      }
      case 'next':
        this.nextLevel();
        break;
      default:
        break;
    }
    this.callTrackerSummary();
  }

  // 看完广告才执行 reward
  withAd(action, reward) {
    this.ads.show(action).then((ok) => {
      if (ok) reward();
      this.callTrackerSummary();
    });
  }

  // ---- 局面变化 → 音效与动画 ----

  onGameChange(ev) {
    switch (ev.type) {
      case 'select':
        sfx.select();
        break;
      case 'deselect':
        sfx.deselect();
        break;
      case 'pour': {
        const durMs = this.renderer.playPour(ev);
        this.game.inputLocked = true;
        vibrate();
        // 水流在"举起"动画结束后才出现,声音随之延迟
        this.after(CONFIG.anim.liftMs, () => sfx.pour(ev.poured));
        break;
      }
      case 'undo':
        sfx.undo();
        break;
      case 'hint':
        sfx.hint();
        break;
      case 'addBottle':
        sfx.addBottle();
        break;
      case 'level':
        this.renderer.reset();
        break;
      default:
        break;
    }
    this.callTrackerSummary();
  }

  onPourEnd(move) {
    this.game.inputLocked = false;
    if (move.completed) {
      this.renderer.pop(move.to, move.color);
      sfx.pop();
    }
    if (move.win && !this.wonShown) {
      this.wonShown = true;
      const stats = this.game.winStats();
      this.tracker.recordClear(stats.levelIndex, stats.moves, stats.extraBottles);
      const isLast = stats.levelIndex + 1 >= LEVELS.length;
      // 最佳步数记录
      const prevBest = this.renderer.bestMap[stats.levelIndex];
      const isNewBest = prevBest == null || stats.moves < prevBest;
      if (isNewBest) {
        this.renderer.bestMap[stats.levelIndex] = stats.moves;
        storage.set(this.bestKey, this.renderer.bestMap);
      }
      this.after(450, () => {
        this.renderer.showWin({ stars: stats.stars, moves: stats.moves, minMoves: stats.minMoves, isNewBest, isLast });
        sfx.win();
      });
    }
  }

  // ---- 关卡流转 ----

  loadLevel(index) {
    this.wonShown = false;
    this.drag = null;
    this.game.loadLevel(index);
    storage.set(this.progressKey, index);
    this.callTrackerSummary();
  }

  nextLevel() {
    const g = this.game;
    this.renderer.hideWin();
    if (g.levelIndex + 1 >= LEVELS.length) {
      this.loadLevel(0); // 全部通关后从头开始
      return;
    }
    this.loadLevel(g.levelIndex + 1);
  }

  // ---- 延时任务(用游戏时钟,不依赖 setTimeout,方便测试与切后台)----

  after(ms, fn) {
    this.timers.push({ at: this.clock + ms / 1000, fn });
  }

  runTimers() {
    if (!this.timers.length) return;
    const due = [];
    this.timers = this.timers.filter((t) => {
      if (t.at <= this.clock) {
        due.push(t);
        return false;
      }
      return true;
    });
    for (let i = 0; i < due.length; i++) due[i].fn();
  }

  // ---- 渲染循环 ----

  loop(t) {
    if (!this.running) return;
    const dt = this.lastT ? clamp((t - this.lastT) / 1000, 0, 0.05) : 0.016;
    this.lastT = t;
    this.clock += dt;
    this.runTimers();
    this.renderer.draw(this.game.getView(), dt);
    raf(this.loop);
  }

  callTrackerSummary() {
    if (this.onTrackerSummary) this.onTrackerSummary(this.tracker.summary());
  }

  destroy() {
    this.running = false;
    if (this.unbindInput) this.unbindInput();
  }
}
