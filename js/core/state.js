// js/core/state.js —— 水排序核心状态模型与规则
// 瓶子 = 数组,数组末尾是瓶口;颜色用正整数 id;每瓶容量 cap。
export const cap = 4;

// 创建初始状态。colorList: 每色 cap 个(顺序按瓶分),numEmpty: 空瓶数
export function createState(colorList, numEmpty) {
  const colors = colorList.slice();
  const full = Math.floor(colors.length / cap);
  const bottles = [];
  for (let i = 0; i < full; i++) bottles.push(colors.slice(i * cap, i * cap + cap));
  for (let e = 0; e < numEmpty; e++) bottles.push([]);
  return { bottles, moves: 0 };
}

// 标准完整(未打乱)状态:每色 cap 个,带 numEmpty 空瓶
export function fullState(colorCount, numEmpty) {
  const list = [];
  for (let c = 1; c <= colorCount; c++) for (let k = 0; k < cap; k++) list.push(c);
  return createState(list, numEmpty);
}

// 一步倒水是否合法(不改变状态)
export function canPour(state, srcIdx, dstIdx) {
  if (srcIdx === dstIdx) return false;
  const src = state.bottles[srcIdx];
  const dst = state.bottles[dstIdx];
  if (!src || !dst) return false;
  if (src.length === 0) return false;
  if (dst.length >= cap) return false;
  const top = src[src.length - 1];
  if (dst.length === 0) return true;
  return dst[dst.length - 1] === top;
}

// 执行倒水,原地修改并返回倒出的格数
export function pour(state, srcIdx, dstIdx) {
  const src = state.bottles[srcIdx];
  const dst = state.bottles[dstIdx];
  const top = src[src.length - 1];
  let poured = 0;
  while (src.length > 0 && src[src.length - 1] === top && dst.length < cap) {
    dst.push(src.pop());
    poured++;
  }
  state.moves++;
  return poured;
}

// 瓶子是否完成(满且同色)或空
export function isDone(bottle) {
  return bottle.length === cap && bottle.every((x) => x === bottle[0]);
}
export function isEmpty(bottle) {
  return bottle.length === 0;
}

// 整个状态是否胜利
export function isWin(state) {
  return state.bottles.every((b) => b.length === 0 || isDone(b));
}

export function cloneState(state) {
  return { bottles: state.bottles.map((b) => b.slice()), moves: state.moves };
}

// 规范哈希(BFS 去重):瓶子顺序没意义,但每个瓶子的颜色顺序有意义。
// 因此不丢弃空瓶/已完成瓶,而是对整组瓶子做稳定排序后序列化,
// 这样 "完成瓶+空瓶" 与 "未满纯色瓶" 不会被错误地当作同构.
// 用单个字符表示一格(颜色 id → 字母),每瓶以 "." 结尾,再整组排序拼接。
// 相比 join(',') 少掉每瓶 3~4 次小数组分配,求解器每扩展一个节点都要调用它。
export function normalize(state) {
  const parts = new Array(state.bottles.length);
  for (let i = 0; i < state.bottles.length; i++) {
    const b = state.bottles[i];
    let s = '';
    for (let k = 0; k < b.length; k++) s += String.fromCharCode(96 + b[k]);
    parts[i] = s + '.';
  }
  return parts.sort().join('');
}
