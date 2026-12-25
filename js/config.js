// js/config.js —— 全局配置(玩法平衡 / 动画 / 广告 / 统计)

// 四大章节(每章 100 关,共 400 关);start/end 为 LEVELS 下标的半开区间 [start, end)
export const CHAPTERS = [
  { id: 0, name: '初露锋芒', short: '新手', subtitle: '熟悉水色交融的节奏', start: 0, end: 100, color: '#FF6B4A', grad: ['#FF8A5C', '#F43F5E'] },
  { id: 1, name: '渐入佳境', short: '进阶', subtitle: '多色交错,步步为营', start: 100, end: 200, color: '#8B5CF6', grad: ['#A78BFA', '#7C3AED'] },
  { id: 2, name: '炉火纯青', short: '大师', subtitle: '空瓶稀缺,容不得大意', start: 200, end: 300, color: '#0EA5E9', grad: ['#38BDF8', '#2563EB'] },
  { id: 3, name: '琉璃宗师', short: '炼狱', subtitle: '十色极限,唯有宗师', start: 300, end: 400, color: '#D97706', grad: ['#FBBF24', '#EA580C'] }
];

// 关卡目标谱:由 4 章曲线生成 400 个槽位 [推荐色数, 空瓶数, 目标难度分下限, 目标难度分上限]
// 难度分定义:最优步数 + (单空瓶关额外加权 9,因单空瓶容错极低、实战难度高)
const LEVEL_SPECS = [];
(function buildSpecs() {
  const curve = [
    { mu0: 6, mu1: 16.5, c0: 3, c1: 6, oneEmpty: 0.12 },
    { mu0: 15, mu1: 23, c0: 5, c1: 7, oneEmpty: 0.24 },
    { mu0: 21, mu1: 28.5, c0: 7, c1: 9, oneEmpty: 0.24 },
    { mu0: 27, mu1: 35, c0: 8, c1: 10, oneEmpty: 0.2 }
  ];
  for (let ch = 0; ch < 4; ch++) {
    const p = curve[ch];
    for (let k = 0; k < 100; k++) {
      const t = k / 99;
      if (ch === 0 && k === 0) {
        LEVEL_SPECS.push([3, 2, 6, 6]); // 第 1 关固定经典入门局(3 色 6 步)
        continue;
      }
      const mu = Math.round(p.mu0 + (p.mu1 - p.mu0) * t);
      const colorCount = Math.max(p.c0, Math.min(p.c1, Math.round(p.c0 + (p.c1 - p.c0) * t)));
      // 单空瓶关只出现在章内后段(入门不虐新手),用确定性伪随机让分布自然
      const mix = (Math.sin((ch * 100 + k + 1) * 12.9898) * 43758.5453) % 1;
      const frac = mix < 0 ? mix + 1 : mix;
      const oneEmpty = ch > 0 ? frac < p.oneEmpty : frac < p.oneEmpty && k > 55;
      const emptyCount = oneEmpty ? 1 : 2;
      LEVEL_SPECS.push([colorCount, emptyCount, mu - 2, mu + 2]);
    }
  }
})();

export const CONFIG = {
  // 瓶子容量:每种颜色 4 格、一瓶只装一种颜色,是水排序经典规则
  bottleCap: 4,

  // 免费额度——用完后,对应操作需要看激励视频
  freeUndosPerLevel: 3, // 每关前 3 次撤销免费
  freeHintsPerLevel: 1, // 每关前 1 次提示免费
  maxExtraBottles: 2, // 看广告最多为本关额外加的空瓶数

  // 提示高亮停留时长(毫秒)
  hintHoldMs: 2200,

  // 过关星级:按 "实际步数 / 最少步数" 的比值评定
  stars: {
    three: 1.25, // ≤ 最少步数的 1.25 倍 → 3 星
    two: 1.8 // ≤ 1.8 倍 → 2 星,否则 1 星
  },

  // 倒水动画时长(毫秒):举起 → 倒水(基础 + 每格) → 归位
  anim: {
    liftMs: 220,
    pourBaseMs: 260,
    perUnitMs: 90,
    settleMs: 260
  },

  // 广告位:正式上线前在『微信公众平台-流量主-激励视频』创建广告位,把 adUnitId 填到这里
  // 留空时游戏仍可玩,广告相关操作会提示"广告暂未开通"
  ads: {
    unitIds: {
      undo: '', // 看广告撤销
      hint: '', // 看广告给提示
      addBottle: '' // 看广告加一个空瓶
    }
  },

  // 统计上报:留空 = 仅本地记录(可接自己的后端)
  stats: {
    reportUrl: '',
    uploadIntervalMs: 60000
  },

  // 关卡谱:每槽 [推荐颜色数, 空瓶数, 难度分下限, 难度分上限](共 400 关,与 LEVELS.length 一致)
  levelSpecs: LEVEL_SPECS,

  // 死局预警:每次倒水落稳后快速探测局面是否仍有解(超预算视为未知,不预警)
  deadlockCheck: {
    maxNodes: 60000,
    maxMs: 30
  },

  // 长按撤销:按住超过 longPressMs 开始连退,每 repeatMs 退一次
  undoHold: {
    longPressMs: 420,
    repeatMs: 230
  }
};
