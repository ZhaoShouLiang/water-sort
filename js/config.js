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
      // 第 1 章采用「松紧交替心流曲线」:新手前 40 关全部双空瓶保底,拒绝开局劝退;
      // 每 6 关一个小循环(小高峰后紧跟回落爽感关),第 40 关后再少量引入单空瓶挑战。
      if (ch === 0 && k < 40) {
        let c = 4;
        let mu = 10;
        if (k <= 4) {
          c = 3;
          mu = [7, 8, 9, 9][k - 1];
        } else if (k <= 11) {
          c = 4;
          mu = k === 9 ? 11 : 10 + Math.round((k - 5) * 0.7); // k=9 故意插一关回落爽感关
        } else {
          c = k < 18 ? 4 : 5;
          const pos = k % 6;
          mu = pos === 0 ? 15 : pos <= 2 ? 12 : 13 + Math.round((k - 12) * 0.12);
        }
        LEVEL_SPECS.push([c, 2, mu - 2, mu + 2]);
        continue;
      }
      const mu = Math.round(p.mu0 + (p.mu1 - p.mu0) * t);
      const colorCount = Math.max(p.c0, Math.min(p.c1, Math.round(p.c0 + (p.c1 - p.c0) * t)));
      // 单空瓶关容错极低,第 1 章 40 关后才少量出现(约 8%)
      const mix = (Math.sin((ch * 100 + k + 1) * 12.9898) * 43758.5453) % 1;
      const frac = mix < 0 ? mix + 1 : mix;
      const oneEmpty = ch > 0 ? frac < p.oneEmpty : frac < 0.08 && k >= 40;
      const emptyCount = oneEmpty ? 1 : 2;
      LEVEL_SPECS.push([colorCount, emptyCount, mu - 2, mu + 2]);
    }
  }
})();

export const CONFIG = {
  // 瓶子容量:每种颜色 4 格、一瓶只装一种颜色,是水排序经典规则
  bottleCap: 4,

  // 免费额度与「灵感池」
  // - ads.enabled=false(前期零广告):撤销不限次免费、每关 1 次免费加瓶;提示前两档无限免费,
  //   第 3 档「完整指路」扣全局共享的灵感点(重开本关/切关不会重置,耗尽后仍退回免费源瓶线索)。
  // - ads.enabled=true(后期变现):撤销每关前 freeUndosPerLevel 次免费,超出看激励视频;
  //   提示每关前 freeHintsPerLevel 次完整指路免费,超出看激励视频;加瓶看激励视频。
  freeUndosPerLevel: 3,
  freeHintsPerLevel: 1,
  freeAddBottlesEarly: 1,
  maxExtraBottles: 2, // 单关额外空瓶总数硬上限

  // 三档渐进提示:① 思路点拨(颜色+策略,不指瓶) → ② 源瓶点拨(只亮源瓶) → ③ 完整指路(源→目标箭头)
  hints: {
    maxEnergy: 5, // 前期模式全局灵感池上限(完整指路点数)
    initialEnergy: 5, // 新玩家初始灵感点
    regenMs: 60000, // 灵感点每 60 秒回复 1 点(离线/切后台也按时间戳结算)
    energyKey: 'ws_hint_energy_v1', // 灵感池本地持久化 key
    bfsMaxMs: 40, // 第 1 段:限时剪枝 BFS 求最短解的毫秒预算(避免高难关卡阻塞主线程)
    bfsMaxNodes: 20000,
    fallbackMaxMs: 30, // 第 2 段:启发式 DFS 求一条稳妥可行解的毫秒预算
    fallbackMaxNodes: 30000,
    stage2HoldMs: 6500 // 第 2 档源瓶高亮停留毫秒数;过期后再点回到第 1 档,防误扣第 3 档额度
  },

  // 宗师挑战:从第 3、4 章精选高压力关卡组成独立挑战流(不重排原 400 关,不影响已有存档)
  challenge: {
    poolSize: 40,
    inviteAfterClears: 8 // 普通关卡通关达到该数后,选关页/过关面板重点引导宗师挑战
  },

  // 提示高亮停留时长(毫秒)
  hintHoldMs: 2600,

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

  // 商业化总开关 —— 冷启动引流期保持 false(全游戏零广告、不初始化广告位、不弹模拟广告):
  //   false(前期引流):撤销免费不限次、每关 1 次免费加瓶、渐进提示前 2 档无限免费 + 第 3 档走灵感点数/冷却;
  //   true(后期变现):填入下方广告位 ID 并改为 true,自动恢复「超额撤销看激励视频、完整提示看激励视频、加瓶看激励视频」。
  //   后期引导高难度:第 3、4 章(201~400 关,炉火纯青/琉璃宗师,多 1 空瓶高压局)即现成的「宗师挑战」池,
  //   可在用户量达标后通过选关页引导或活动入口把玩家引过去,再配合激励视频提示变现。
  ads: {
    enabled: false,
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

  // 关卡谱:仅供离线重新生成关卡(npm run gen:levels)使用的目标谱;当前 js/levels-data.js 的 400 关已独立校验,
  // 不跑生成脚本时改这里不会改变现有关卡。现有关卡前 17 关已以 3 色双空瓶为主、第 1 章平均 11.5 步。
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
