// js/core/game.js —— 游戏控制器:规则交互、撤销、提示、加瓶、过关评级。
// 只管"局面",不碰动画和渲染。倒水动画期间由上层置 inputLocked 拦截输入。
import { CONFIG } from '../config.js';
import { LEVELS } from '../levels-data.js';
import { cloneState, canPour, pour, isWin, isDone, normalize } from './state.js';
import { solve } from './solver.js';

export class GameController {
  constructor({ onChange } = {}) {
    this.onChange = onChange || function () {};
    this.levelIndex = 0;
    this.level = null;
    this.state = null;
    this.selected = null; // 当前选中的源瓶下标
    this.history = []; // 撤销栈 [{bottles, moves}]
    this.won = false;
    this.inputLocked = false; // 倒水动画期间为 true,此时忽略点按
    this.undoRemaining = 0;
    this.hintRemaining = 0;
    this.extraBottlesUsed = 0;
    this.baseCount = 0; // 本关初始瓶子数(加瓶只追加在后面)
    this.hintMove = null; // 当前提示 {from,to}
    this.hintUntil = 0; // 提示高亮过期时间戳
    this.solution = null; // 提示用:从 solutionKey 局面出发的一条最短解
    this.solutionKey = '';
  }

  loadLevel(index) {
    if (!LEVELS[index]) return false;
    this.levelIndex = index;
    this.level = LEVELS[index];
    this.state = cloneState({ bottles: this.level.bottles, moves: 0 });
    this.baseCount = this.state.bottles.length;
    this.selected = null;
    this.history = [];
    this.won = false;
    this.inputLocked = false;
    this.undoRemaining = CONFIG.freeUndosPerLevel;
    this.hintRemaining = CONFIG.freeHintsPerLevel;
    this.extraBottlesUsed = 0;
    this.hintMove = null;
    this.hintUntil = 0;
    this.solution = null;
    this.solutionKey = '';
    this.onChange({ type: 'level', levelIndex: index });
    return true;
  }

  // 已装满且同色的瓶子视为"封瓶",不可再选
  isLocked(index) {
    const b = this.state.bottles[index];
    return !!b && isDone(b);
  }

  // 供渲染层读取的画面数据
  getView() {
    return {
      levelIndex: this.levelIndex,
      level: this.level,
      bottles: this.state.bottles,
      moves: this.state.moves,
      selected: this.selected,
      won: this.won,
      undoRemaining: this.undoRemaining,
      hintRemaining: this.hintRemaining,
      extraBottlesUsed: this.extraBottlesUsed,
      canUndo: this.canUndo(),
      canAddBottle: this.canAddBottle(),
      hintMove: Date.now() < this.hintUntil ? this.hintMove : null
    };
  }

  // 兼容旧调用方
  getState() {
    return this.getView();
  }

  // ---- 选择 ----

  select(index) {
    const b = this.state.bottles[index];
    if (this.won || !b || b.length === 0 || isDone(b)) return false;
    this.selected = index;
    this.onChange({ type: 'select', index });
    return true;
  }

  deselect() {
    if (this.selected === null) return false;
    this.selected = null;
    this.onChange({ type: 'deselect' });
    return true;
  }

  // 点按一个瓶子:选中 / 取消选择 / 倒水 / 改选。返回本次点按的结果,供上层决定音效和动画。
  tap(index) {
    if (this.won || this.inputLocked) return { type: 'ignored' };
    const b = this.state.bottles[index];
    if (!b) return { type: 'ignored' };
    if (isDone(b)) return { type: 'locked', index };
    if (b.length === 0 && this.selected === null) return { type: 'reject', index };
    if (this.selected === null) {
      this.select(index);
      return { type: 'select', index };
    }
    if (this.selected === index) {
      this.deselect();
      return { type: 'deselect', index };
    }
    const move = this.tryPour(this.selected, index);
    if (move) return move;
    this.select(index); // 倒不进去:改为选中它
    return { type: 'reselect', index };
  }

  // ---- 倒水 ----

  // 执行一次倒水。成功返回 move 记录(含倒水前两瓶的内容,供动画使用),失败返回 null。
  tryPour(from, to) {
    if (this.won || this.inputLocked || !canPour(this.state, from, to)) return null;
    const before = cloneState(this.state);
    this.history.push(before);
    const src = this.state.bottles[from];
    const color = src[src.length - 1];
    const poured = pour(this.state, from, to);
    this.selected = null;
    this.hintMove = null;
    this.hintUntil = 0;

    // 提示解法缓存:这一步若正好沿解法走,则沿用剩余路径,下次提示无需重新求解
    const prevKey = normalize(before);
    if (this.solution && this.solution.length && this.solutionKey === prevKey &&
        this.solution[0].from === from && this.solution[0].to === to) {
      this.solution = this.solution.slice(1);
      this.solutionKey = normalize(this.state);
    } else {
      this.solution = null;
      this.solutionKey = '';
    }

    const move = {
      type: 'pour',
      from,
      to,
      poured,
      color,
      fromBefore: before.bottles[from].slice(),
      toBefore: before.bottles[to].slice(),
      completed: isDone(this.state.bottles[to]),
      win: false
    };
    if (isWin(this.state)) {
      this.won = true;
      move.win = true;
    }
    this.onChange(move);
    return move;
  }

  // ---- 撤销 ----

  canUndo() {
    return !this.won && this.history.length > 0;
  }

  undo() {
    if (!this.canUndo()) return false;
    const snap = this.history.pop();
    const bottles = snap.bottles.map((b) => b.slice());
    // 快照可能早于"加瓶":把当时还不存在的额外空瓶补回来,保证瓶子数量一致
    const want = this.baseCount + this.extraBottlesUsed;
    while (bottles.length < want) bottles.push([]);
    this.state = { bottles, moves: snap.moves };
    this.selected = null;
    this.won = false;
    this.hintMove = null;
    this.hintUntil = 0;
    this.solution = null;
    this.solutionKey = '';
    this.onChange({ type: 'undo' });
    return true;
  }

  // ---- 加瓶 ----

  canAddBottle() {
    return !this.won && this.extraBottlesUsed < CONFIG.maxExtraBottles;
  }

  // 加一个空瓶,追加在末尾。每关最多 maxUsed 次。
  addExtraBottle(maxUsed) {
    const max = maxUsed == null ? CONFIG.maxExtraBottles : maxUsed;
    if (this.won || this.extraBottlesUsed >= max) return false;
    this.state.bottles.push([]);
    this.extraBottlesUsed++;
    this.onChange({ type: 'addBottle', index: this.state.bottles.length - 1 });
    return true;
  }

  // ---- 提示 ----

  // 返回下一步 {from,to};死局或已过关返回 null。同时开始高亮。
  hint() {
    if (this.won) return null;
    const key = normalize(this.state);
    if (!this.solution || !this.solution.length || this.solutionKey !== key) {
      const res = solve(this.state.bottles);
      if (!res || !res.moves.length) return null;
      this.solution = res.moves;
      this.solutionKey = key;
    }
    const mv = this.solution[0];
    this.hintMove = { from: mv.from, to: mv.to };
    this.hintUntil = Date.now() + CONFIG.hintHoldMs;
    this.onChange({ type: 'hint', from: mv.from, to: mv.to });
    return this.hintMove;
  }

  // ---- 过关评级 ----

  // 1~3 星:按实际步数相对最少步数的比值
  stars() {
    if (!this.level || !this.state) return 0;
    const min = this.level.minMoves || this.state.moves || 1;
    const ratio = this.state.moves / min;
    if (ratio <= CONFIG.stars.three) return 3;
    if (ratio <= CONFIG.stars.two) return 2;
    return 1;
  }

  // 胜利后的统计数据(供展示与埋点)
  winStats() {
    return {
      levelIndex: this.levelIndex,
      moves: this.state.moves,
      minMoves: this.level && this.level.minMoves,
      extraBottles: this.extraBottlesUsed,
      stars: this.stars()
    };
  }
}
