// js/core/game.js —— 游戏控制器:规则交互、撤销、三档提示与灵感池、加瓶、宗师挑战池、过关评级。
// 只管"局面与规则额度",不碰动画和渲染。倒水动画期间由上层置 inputLocked 拦截输入。
import { CONFIG } from '../config.js';
import { LEVELS } from '../levels-data.js';
import { storage } from '../adapter.js';
import { cloneState, canPour, pour, isWin, isDone, normalize, cap } from './state.js';
import { solveHint } from './solver.js';

// 与 theme.js 的 LIQUIDS 色板一致的颜色名,供思路提示文案直呼颜色(色弱玩家也能对照色点)
const COLOR_NAMES = ['', '石榴红', '琥珀橙', '柠檬金', '翡翠绿', '矢车菊蓝', '紫水晶', '蔷薇粉', '绿松石', '焦糖棕', '铂金灰'];

function topRunLen(b) {
  if (!b.length) return 0;
  const t = b[b.length - 1];
  let n = 0;
  for (let i = b.length - 1; i >= 0 && b[i] === t; i--) n++;
  return n;
}

function colorName(id) {
  return COLOR_NAMES[id] || '同色液';
}

// 宗师挑战综合难度分:最少步数为主,单空瓶低容错与高色数加权
function challengeScore(level) {
  return level.minMoves + (level.emptyCount === 1 ? 8 : 0) + level.colorCount * 0.5;
}

// 从第 3、4 章(大师/炼狱)各精选一半高压关卡,再按难度由低到高排成挑战序列。
// 只挑现有关卡索引,不修改原 400 关顺序与玩家进度。
let cachedChallengePool = null;
export function buildChallengePool(size) {
  const target = Math.max(2, Math.min(200, size || CONFIG.challenge.poolSize));
  if (!size && cachedChallengePool) return cachedChallengePool.slice();
  const halfA = Math.ceil(target / 2);
  const halfB = target - halfA;
  const pick = (start, end, n) => LEVELS
    .slice(start, end)
    .map((lv, k) => ({ index: start + k, score: challengeScore(lv) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .map((x) => x.index);
  const picked = pick(200, 300, halfA).concat(pick(300, 400, halfB));
  picked.sort((a, b) => challengeScore(LEVELS[a]) - challengeScore(LEVELS[b]));
  if (!size) cachedChallengePool = picked.slice();
  return picked;
}

export class GameController {
  constructor({ onChange, persistEnergy = false } = {}) {
    this.onChange = onChange || function () {};
    this.persistEnergy = !!persistEnergy;
    this.levelIndex = 0;
    this.level = null;
    this.state = null;
    this.selected = null; // 当前选中的源瓶下标
    this.history = []; // 撤销栈 [{bottles, moves}]
    this.won = false;
    this.inputLocked = false; // 倒水动画期间为 true,此时忽略点按
    this.undoRemaining = CONFIG.freeUndosPerLevel; // 变现期剩余免费撤销次数
    this.undoUnlimited = !CONFIG.ads.enabled; // 前期零广告:撤销免费不限次
    this.hintRemaining = CONFIG.ads.enabled ? CONFIG.freeHintsPerLevel : CONFIG.hints.initialEnergy;
    this.hintRegenAt = 0; // 下 1 点灵感回复的绝对时间戳(0 表示已满或无需回复)
    this.hintStage = 0; // 当前有效渐进提示档位:0 无 / 1 思路 / 2 源瓶 / 3 完整指路
    this.hintText = ''; // 策略/线索文案(倒水后清除)
    this.hintColor = 0; // 文案旁颜色圆点 id
    this.hintSource = null; // 第 2 档单独高亮的源瓶下标(不亮目标、不画箭头)
    this.hintSourceUntil = 0;
    this.extraBottlesUsed = 0;
    this.baseCount = 0; // 本关初始瓶子数(加瓶只追加在后面)
    this.hintMove = null; // 当前完整提示 {from,to}
    this.hintUntil = 0; // 提示高亮过期时间戳
    this.solution = null; // 提示路径缓存(从 solutionKey 局面出发)
    this.solutionKey = '';

    if (this.persistEnergy && !CONFIG.ads.enabled) this.restoreHintEnergy();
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
    this.undoUnlimited = !CONFIG.ads.enabled;
    if (CONFIG.ads.enabled) {
      // 变现期:完整指路免费次数按关重置
      this.hintRemaining = CONFIG.freeHintsPerLevel;
      this.hintRegenAt = 0;
    } else {
      // 前期:灵感池跨关卡/重开共享,不因重开刷满
      this.syncHintCharges(Date.now());
    }
    this.extraBottlesUsed = 0;
    this.resetHintLadder();
    this.solution = null;
    this.solutionKey = '';
    this.onChange({ type: 'level', levelIndex: index });
    return true;
  }

  isLocked(index) {
    const b = this.state.bottles[index];
    return !!b && isDone(b);
  }

  getView() {
    const now = Date.now();
    this.syncHintCharges(now);
    const hintSource = now < this.hintSourceUntil ? this.hintSource : null;
    const hintMove = now < this.hintUntil ? this.hintMove : null;
    const hintText = this.hintStage === 1
      ? this.hintText
      : this.hintStage === 2 && now < this.hintSourceUntil ? this.hintText : '';
    return {
      levelIndex: this.levelIndex,
      level: this.level,
      bottles: this.state.bottles,
      moves: this.state.moves,
      selected: this.selected,
      won: this.won,
      undoRemaining: this.undoRemaining,
      undoUnlimited: this.undoUnlimited,
      hintRemaining: this.hintRemaining,
      hintStage: this.hintStage,
      hintText,
      hintColor: this.hintColor,
      hintCooldownRatio: this.hintCooldownRatio(now),
      extraBottlesUsed: this.extraBottlesUsed,
      addBottleFreeLeft: this.addBottleFreeLeft(),
      canUndo: this.canUndo(),
      canAddBottle: this.canAddBottle(),
      hintMove,
      hintSource: hintSource === undefined ? null : hintSource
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
    this.select(index);
    return { type: 'reselect', index };
  }

  // ---- 倒水 ----

  tryPour(from, to) {
    if (this.won || this.inputLocked || !canPour(this.state, from, to)) return null;
    const before = cloneState(this.state);
    this.history.push(before);
    const src = this.state.bottles[from];
    const color = src[src.length - 1];
    const poured = pour(this.state, from, to);
    this.selected = null;
    this.resetHintLadder();

    // 玩家这一步正好走在提示路径上:沿用剩余路径,下次提示无需重算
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

  // ---- 撤销与加瓶 ----

  canUndo() {
    return !this.won && this.history.length > 0;
  }

  // 只恢复局面与历史;免费额度/广告判断由上层 doUndo 统一处理,保持单元调用纯粹
  undo() {
    if (!this.canUndo()) return false;
    const snap = this.history.pop();
    const bottles = snap.bottles.map((b) => b.slice());
    const want = this.baseCount + this.extraBottlesUsed;
    while (bottles.length < want) bottles.push([]);
    this.state = { bottles, moves: snap.moves };
    this.selected = null;
    this.won = false;
    this.resetHintLadder();
    this.solution = null;
    this.solutionKey = '';
    this.onChange({ type: 'undo' });
    return true;
  }

  addBottleFreeLeft() {
    if (CONFIG.ads.enabled) return 0;
    return Math.max(0, CONFIG.freeAddBottlesEarly - this.extraBottlesUsed);
  }

  canAddBottle() {
    if (this.won) return false;
    if (!CONFIG.ads.enabled) return this.addBottleFreeLeft() > 0;
    return this.extraBottlesUsed < CONFIG.maxExtraBottles;
  }

  // 加一个空瓶,追加在末尾。直接调用默认遵守全局硬上限;上层前期模式传入免费上限。
  addExtraBottle(maxUsed) {
    const max = maxUsed == null ? CONFIG.maxExtraBottles : maxUsed;
    if (this.won || this.extraBottlesUsed >= max) return false;
    this.state.bottles.push([]);
    this.extraBottlesUsed++;
    this.onChange({ type: 'addBottle', index: this.state.bottles.length - 1 });
    return true;
  }

  // ---- 三档渐进提示与全局灵感池 ----

  resetHintLadder() {
    this.hintStage = 0;
    this.hintText = '';
    this.hintColor = 0;
    this.hintMove = null;
    this.hintUntil = 0;
    this.hintSource = null;
    this.hintSourceUntil = 0;
  }

  restoreHintEnergy() {
    const saved = storage.get(CONFIG.hints.energyKey, null);
    if (saved && typeof saved === 'object' && Number.isFinite(saved.count)) {
      this.hintRemaining = Math.max(0, Math.min(CONFIG.hints.maxEnergy, Math.floor(saved.count)));
      this.hintRegenAt = Number.isFinite(saved.regenAt) ? saved.regenAt : 0;
      this.syncHintCharges(Date.now());
      this.saveHintEnergy();
    }
  }

  saveHintEnergy() {
    if (!this.persistEnergy || CONFIG.ads.enabled) return;
    storage.set(CONFIG.hints.energyKey, { count: this.hintRemaining, regenAt: this.hintRegenAt });
  }

  // 前期模式按时间戳回复灵感点;变现期的免费额度只按关发放,不随时间回复
  syncHintCharges(now) {
    if (CONFIG.ads.enabled) return;
    const max = CONFIG.hints.maxEnergy;
    let changed = false;
    if (this.hintRemaining >= max) {
      this.hintRemaining = max;
      if (this.hintRegenAt) changed = true;
      this.hintRegenAt = 0;
      if (changed) this.saveHintEnergy();
      return;
    }
    if (!this.hintRegenAt) {
      this.hintRegenAt = now + CONFIG.hints.regenMs;
      changed = true;
    }
    while (this.hintRemaining < max && now >= this.hintRegenAt) {
      this.hintRemaining++;
      this.hintRegenAt = this.hintRemaining < max ? this.hintRegenAt + CONFIG.hints.regenMs : 0;
      changed = true;
    }
    if (changed) this.saveHintEnergy();
  }

  hintCooldownRatio(now) {
    if (this.hintRemaining >= CONFIG.hints.maxEnergy || !this.hintRegenAt) return 1;
    const left = this.hintRegenAt - now;
    return Math.max(0, Math.min(1, 1 - left / CONFIG.hints.regenMs));
  }

  // 优先沿用当前局面已缓存的解法路径;否则限时剪枝 BFS → 稳妥启发式路径兜底。
  // 返回 null 表示确认无解/已胜利(不会把玩家往已知死路指)。
  findHintMove() {
    const key = normalize(this.state);
    if (this.solution && this.solution.length && this.solutionKey === key) {
      const first = this.solution[0];
      if (canPour(this.state, first.from, first.to)) return first;
    }
    const res = solveHint(this.state.bottles, {
      maxMs: CONFIG.hints.bfsMaxMs,
      maxNodes: CONFIG.hints.bfsMaxNodes,
      fallbackMaxMs: CONFIG.hints.fallbackMaxMs,
      fallbackMaxNodes: CONFIG.hints.fallbackMaxNodes
    });
    if (res && res.moves && res.moves.length) {
      const first = res.moves[0];
      if (!canPour(this.state, first.from, first.to)) return null;
      this.solution = res.moves.slice();
      this.solutionKey = key;
      return first;
    }
    // 极端超时仍未找到稳妥路径时宁可不给箭头,也不拿未验证的启发式单步误导玩家
    return null;
  }

  buildIdea(mv) {
    const bottles = this.state.bottles;
    const src = bottles[mv.from];
    const dst = bottles[mv.to];
    const color = src[src.length - 1];
    const cname = colorName(color);
    const run = topRunLen(src);
    const poured = Math.min(run, cap - dst.length);
    if (dst.length > 0 && dst.length + poured >= cap) {
      return { text: `把${cname}补齐封瓶，这步最划算`, color };
    }
    if (dst.length > 0 && src.length === poured) {
      return { text: `把${cname}整瓶倒空，腾出周转空间`, color };
    }
    if (dst.length > 0) {
      return { text: `优先叠加${cname}，同色合并更省空瓶`, color };
    }
    if (src.length - poured > 0) {
      return { text: `瓶口的${cname}先挪开，露出下面压着的颜色`, color };
    }
    return { text: `借助空瓶周转${cname}，记得留一个机动空位`, color };
  }

  revealFullHint(mv, now = Date.now()) {
    if (!mv) return null;
    this.hintMove = { from: mv.from, to: mv.to };
    this.hintUntil = now + CONFIG.hintHoldMs;
    this.hintSource = null;
    this.hintSourceUntil = 0;
    this.hintText = '';
    this.hintColor = 0;
    this.hintStage = 3;
    this.onChange({ type: 'hint', stage: 3, from: mv.from, to: mv.to });
    return this.hintMove;
  }

  showSourceHint(mv, text, now) {
    const color = this.state.bottles[mv.from][this.state.bottles[mv.from].length - 1];
    this.hintStage = 2;
    this.hintSource = mv.from;
    this.hintSourceUntil = now + CONFIG.hints.stage2HoldMs;
    this.hintMove = null;
    this.hintUntil = 0;
    this.hintColor = color;
    this.hintText = text;
    this.onChange({ type: 'hint', stage: 2, from: mv.from });
  }

  // 三档阶梯(每次倒水/撤销重置回第 1 档):
  //   第 1 点 → 思路点拨(永远免费,不指具体瓶)
  //   第 2 点 → 源瓶点拨(永远免费,只亮源瓶,目标让玩家自己判断)
  //   第 3 点 → 完整指路:前期扣全局灵感池(耗尽退回免费源瓶线索,不弹广告);
  //             变现期先扣每关免费完整提示,用完后返回 needAd 由 app 播激励视频(未看完不扣奖励)。
  requestHint(now = Date.now()) {
    if (this.won || this.inputLocked) return { ok: false, reason: 'locked' };
    const mv = this.findHintMove();
    if (!mv) return { ok: false, reason: 'unsolvable' };

    // 完整箭头仍在闪烁时重点:只续时,不重复扣额度
    if (this.hintStage === 3 && now < this.hintUntil) {
      this.hintUntil = now + CONFIG.hintHoldMs;
      return { ok: true, stage: 3, refreshed: true, from: mv.from, to: mv.to };
    }

    // 只有「上一档仍然有效可见」才升级;源瓶高亮过期后重点回到思路档,绝不误扣第 3 档
    const stageAlive = this.hintStage === 1 ? !!this.hintText
      : this.hintStage === 2 ? now < this.hintSourceUntil
      : false;
    const nextStage = !stageAlive ? 1 : this.hintStage === 1 ? 2 : 3;

    if (nextStage === 1) {
      const idea = this.buildIdea(mv);
      this.hintStage = 1;
      this.hintText = idea.text;
      this.hintColor = idea.color;
      this.hintMove = null;
      this.hintUntil = 0;
      this.hintSource = null;
      this.hintSourceUntil = 0;
      this.onChange({ type: 'hint', stage: 1 });
      return { ok: true, stage: 1, text: idea.text };
    }

    if (nextStage === 2) {
      const color = this.state.bottles[mv.from][this.state.bottles[mv.from].length - 1];
      this.showSourceHint(mv, `试试动发光的这瓶：「${colorName(color)}」能接到哪里？`, now);
      return { ok: true, stage: 2, from: mv.from };
    }

    this.syncHintCharges(now);
    if (this.hintRemaining > 0) {
      this.hintRemaining--;
      if (!this.hintRegenAt && this.hintRemaining < CONFIG.hints.maxEnergy && !CONFIG.ads.enabled) {
        this.hintRegenAt = now + CONFIG.hints.regenMs;
      }
      this.saveHintEnergy();
      this.revealFullHint(mv, now);
      return { ok: true, stage: 3, from: mv.from, to: mv.to };
    }

    if (CONFIG.ads.enabled) {
      // 不改写当前档位,广告取消后玩家再点仍是这一次第 3 档请求
      return { ok: true, stage: 3, needAd: true, from: mv.from, to: mv.to };
    }

    // 前期零广告兜底:灵感冷却中绝不卡死玩家,继续给免费的源瓶线索并提示回复秒数
    const sec = Math.max(1, Math.ceil((this.hintRegenAt - now) / 1000));
    this.showSourceHint(mv, `灵感冷却约 ${sec} 秒 · 先送你免费的源瓶线索`, now);
    return { ok: true, stage: 2, cooldown: true, from: mv.from };
  }

  // 直接给完整一步:用于变现期看完激励视频后的发奖,以及兼容旧测试/工具调用(不扣额度)
  hint() {
    if (this.won) return null;
    const mv = this.findHintMove();
    return mv ? this.revealFullHint(mv) : null;
  }

  // ---- 过关评级 ----

  stars() {
    if (!this.level || !this.state) return 0;
    const min = this.level.minMoves || this.state.moves || 1;
    const ratio = this.state.moves / min;
    if (ratio <= CONFIG.stars.three) return 3;
    if (ratio <= CONFIG.stars.two) return 2;
    return 1;
  }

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
