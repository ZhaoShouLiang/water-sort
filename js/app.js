// js/app.js —— 应用主逻辑:装配 game/renderer/ads/sfx/tracker,处理输入、动画时序与广告闭环。
import { CONFIG, CHAPTERS } from './config.js';
import { GameController } from './core/game.js';
import { probeSolvable, solve } from './core/solver.js';
import { canPour } from './core/state.js';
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

    // 进度、最佳步数与每关最高星级持久化
    this.progressKey = 'ws_progress';
    this.bestKey = 'ws_best_moves';
    this.starKey = 'ws_stars';
    this.tutorialKey = 'ws_tutorial_done';
    let saved = storage.get(this.progressKey, 0);
    if (typeof saved !== 'number' || saved < 0 || saved >= LEVELS.length) saved = 0;
    const bestMap = storage.get(this.bestKey, {});
    this.renderer.bestMap = bestMap && typeof bestMap === 'object' ? bestMap : {};
    const starMap = storage.get(this.starKey, {});
    this.renderer.starMap = starMap && typeof starMap === 'object' ? starMap : {};

    // 场景与交互状态
    this.scene = 'game'; // 'game' | 'select'
    this.renderer.scene = 'game';
    this.deadlocked = false;
    this.drag = null;
    this.pressedBtn = null;
    this.undoHold = null; // 长按撤销连退 {startX,startY,fired,nextAt}
    this.selDrag = null; // 选关页滚动拖动 {y0,startScroll,moved}
    this.wonShown = false;
    this.timers = [];
    this.tutorialDone = !!storage.get(this.tutorialKey, false);
    this.tutorial = null;

    this.game.loadLevel(saved);
    this.setupTutorial();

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
    if (this.scene === 'select') {
      const sb = this.renderer.hitButton(x, y);
      if (sb) {
        this.pressedBtn = sb;
        this.renderer.setPressed(sb.id);
        return;
      }
      this.selDrag = { y0: y, startScroll: this.renderer.selectState.scrollY, moved: false };
      return;
    }
    const btn = this.renderer.hitButton(x, y);
    if (btn) {
      // 过关面板出现后,面板之外的被遮住的按钮不再响应
      if (this.renderer.win && btn.act !== 'next' && btn.act !== 'retry') return;
      this.pressedBtn = btn;
      this.renderer.setPressed(btn.id);
      if (btn.act === 'undo') {
        this.undoHold = { startX: x, startY: y, fired: false, nextAt: this.clock + CONFIG.undoHold.longPressMs / 1000 };
      }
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
    if (this.scene === 'select') {
      const s = this.selDrag;
      if (!s) return;
      const dy = y - s.y0;
      if (Math.abs(dy) > 8) s.moved = true;
      if (s.moved) {
        const gm = this.renderer.selectGridGeom();
        this.renderer.selectState.scrollY = clamp(s.startScroll - dy, 0, gm.maxScroll);
      }
      return;
    }
    // 手指滑出撤销按钮区域则取消长按连退
    if (this.undoHold) {
      const b = this.renderer.hitButton(x, y);
      if (!b || b.id !== 'undo') this.undoHold = null;
    }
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
    if (this.scene === 'select') {
      if (this.pressedBtn) {
        const b = this.pressedBtn;
        this.pressedBtn = null;
        this.renderer.setPressed(null);
        const hit = this.renderer.hitButton(x, y);
        if (hit && hit.id === b.id) this.onButton(b.act, b);
        return;
      }
      const s = this.selDrag;
      this.selDrag = null;
      if (s && !s.moved) {
        const idx = this.renderer.hitLevelCard(x, y);
        if (idx !== null) {
          sfx.click();
          this.loadLevel(idx);
        }
      }
      return;
    }
    if (this.pressedBtn) {
      const b = this.pressedBtn;
      const hold = this.undoHold;
      this.pressedBtn = null;
      this.undoHold = null;
      this.renderer.setPressed(null);
      // 只要进入过长按连退计时(哪怕中途耗尽停止),松手都不再补一次单击撤销/弹广告
      if (b.id === 'undo' && hold && hold.longTriggered) return;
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

  onButton(act, btn) {
    // 选关页内只响应返回、音效、章节标签
    if (this.scene === 'select') {
      if (act === 'back') {
        sfx.click();
        this.scene = 'game';
        this.renderer.scene = 'game';
      } else if (act === 'sound') {
        sfx.click();
        setMuted(!isMuted());
        this.renderer.muted = isMuted();
      } else if (act === 'selChapter') {
        sfx.click();
        this.renderer.setSelectChapter(btn ? btn.chapter : 0);
      }
      return;
    }

    const g = this.game;
    const panel = !!this.renderer.win;
    if (panel && act !== 'next' && act !== 'retry' && act !== 'select') return;
    sfx.click();

    switch (act) {
      case 'select':
        this.openSelect();
        break;
      case 'restart':
      case 'retry':
        this.loadLevel(g.levelIndex);
        break;
      case 'sound':
        setMuted(!isMuted());
        this.renderer.muted = isMuted();
        break;
      case 'undo':
        this.doUndo(true);
        break;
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
        this.withAd('addBottle', () => {
          if (g.addExtraBottle()) this.checkDeadlock();
        });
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

  // 执行一次撤销。allowAd=false 时(长按连退)免费次数耗尽不会自动弹广告。
  doUndo(allowAd) {
    const g = this.game;
    if (this.scene !== 'game' || g.won || g.inputLocked || !g.canUndo()) return false;
    if (g.undoRemaining > 0) {
      g.undoRemaining--;
      g.undo();
      this.checkDeadlock();
      this.callTrackerSummary();
      return true;
    }
    if (!allowAd) {
      toast('免费撤销已用完，点按可观看视频撤销');
      return false;
    }
    this.withAd('undo', () => {
      if (g.undo()) this.checkDeadlock();
    });
    return false;
  }

  // 长按撤销:超过 longPressMs 后按 repeatMs 连续回退,直到次数或历史耗尽
  updateUndoHold() {
    const h = this.undoHold;
    if (!h || h.stopped) return;
    if (this.scene !== 'game' || !this.pressedBtn || this.pressedBtn.id !== 'undo') {
      this.undoHold = null;
      return;
    }
    if (this.clock < h.nextAt) return;
    h.longTriggered = true;
    const ok = this.doUndo(false);
    if (ok) h.fired = true;
    // 免费次数耗尽、历史已退空或本次未成功:立即停止后续连发(但保留 hold 供松手识别,不补刀)
    if (!ok || this.game.undoRemaining <= 0 || !this.game.canUndo()) {
      h.stopped = true;
      return;
    }
    h.nextAt = this.clock + CONFIG.undoHold.repeatMs / 1000;
  }

  // ---- 死局预警:在倒水落稳 / 撤销 / 加瓶后快速探测(超预算视为未知,不误报) ----

  checkDeadlock() {
    if (this.game.won || this.scene !== 'game') {
      this.setDeadlocked(false);
      return null;
    }
    const res = probeSolvable(this.game.state.bottles, CONFIG.deadlockCheck);
    this.setDeadlocked(res === false);
    return res;
  }

  setDeadlocked(v) {
    if (v && !this.deadlocked) sfx.deadlock();
    this.deadlocked = !!v;
    this.renderer.deadlocked = !!v;
  }

  // ---- 选关页 ----

  openSelect() {
    this.scene = 'select';
    this.renderer.scene = 'select';
    this.drag = null;
    this.pressedBtn = null;
    this.undoHold = null;
    this.selDrag = null;
    this.renderer.endDrag();
    this.renderer.setPressed(null);
    const lv = this.game.levelIndex;
    const ch = CHAPTERS.find((c) => lv >= c.start && lv < c.end) || CHAPTERS[0];
    this.renderer.setSelectChapter(ch.id);
    // 打开时滚到当前关所在行附近,玩家一眼看到自己在哪
    const gm = this.renderer.selectGridGeom();
    const row = Math.floor((lv - ch.start) / gm.cols);
    this.renderer.selectState.scrollY = clamp(row * (gm.cardH + gm.gap) - gm.viewH * 0.35, 0, gm.maxScroll);
  }

  // ---- 新手两步引导(仅第 1 关且从未完成过首次倒水时激活) ----

  setupTutorial() {
    this.tutorial = null;
    if (this.tutorialDone || this.game.levelIndex !== 0) return;
    const res = solve(this.game.state.bottles, 80000);
    if (!res || !res.moves.length) return;
    this.tutorial = { from: res.moves[0].from, to: res.moves[0].to };
  }

  tutorialViewData() {
    if (!this.tutorial || this.game.won || this.game.inputLocked) return null;
    const sel = this.game.selected;
    if (sel === null || sel === undefined) return { stage: 'pick', from: this.tutorial.from };
    // 玩家已选中某瓶:优先指向推荐目标;若自己选的是别的瓶,指向它的一个合法目标
    const to = sel === this.tutorial.from ? this.tutorial.to : this.firstLegalTarget(sel);
    if (to === null || to === undefined) return { stage: 'pick', from: this.tutorial.from };
    return { stage: 'pour', from: sel, to };
  }

  firstLegalTarget(src) {
    const bottles = this.game.state.bottles;
    for (let j = 0; j < bottles.length; j++) {
      if (j !== src && canPour({ bottles }, src, j)) return j;
    }
    return null;
  }

  finishTutorial() {
    if (!this.tutorial && this.tutorialDone) return;
    this.tutorial = null;
    this.tutorialDone = true;
    storage.set(this.tutorialKey, true);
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
    this.finishTutorial(); // 完成第一次倒水即视为学会,永久收起新手引导
    if (move.completed) {
      this.renderer.pop(move.to, move.color);
      sfx.pop();
    }
    if (move.win && !this.wonShown) {
      this.wonShown = true;
      this.setDeadlocked(false);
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
      // 每关历史最高星级(选关页星级收集)
      const prevStars = this.renderer.starMap[stats.levelIndex] || 0;
      if (stats.stars > prevStars) {
        this.renderer.starMap[stats.levelIndex] = stats.stars;
        storage.set(this.starKey, this.renderer.starMap);
      }
      this.after(450, () => {
        this.renderer.showWin({ stars: stats.stars, moves: stats.moves, minMoves: stats.minMoves, isNewBest, isLast });
        sfx.win();
      });
    } else if (!move.win) {
      this.checkDeadlock(); // 落稳后立即检查是否走进死局
    }
  }

  // ---- 关卡流转 ----

  loadLevel(index) {
    this.wonShown = false;
    this.drag = null;
    this.pressedBtn = null;
    this.undoHold = null;
    this.selDrag = null;
    this.scene = 'game';
    this.renderer.scene = 'game';
    this.setDeadlocked(false);
    this.game.loadLevel(index);
    storage.set(this.progressKey, index);
    this.setupTutorial();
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
    this.updateUndoHold();
    const view = this.game.getView();
    if (this.scene === 'game') view.tutorial = this.tutorialViewData();
    this.renderer.draw(view, dt);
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
