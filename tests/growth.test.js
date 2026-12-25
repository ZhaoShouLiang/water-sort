// tests/growth.test.js —— 前期零广告运营机制 + 后期激励视频开关 + 宗师挑战引导 回归测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../js/config.js';
import { LEVELS } from '../js/levels-data.js';
import { GameController, buildChallengePool } from '../js/core/game.js';
import { solveHint } from '../js/core/solver.js';
import { canPour, pour, isWin } from '../js/core/state.js';
import { AdManager } from '../js/ads/ads.js';
import { GameApp } from '../js/app.js';
import { installFakeWx } from '../scripts/fake-wx.mjs';

function bootApp(opts) {
  const env = installFakeWx(Object.assign({ record: true }, opts));
  const app = new GameApp({ parent: null });
  env.step(4);
  return { env, app };
}

function hasNaN(v, seen = []) {
  if (typeof v === 'number') return Number.isNaN(v);
  if (v && typeof v === 'object') {
    if (seen.indexOf(v) !== -1) return false;
    seen.push(v);
    for (const k of Object.keys(v)) if (hasNaN(v[k], seen)) return true;
  }
  return false;
}

test('前期 ads.enabled=false:不创建微信激励视频实例,canShow/show 均直接拒绝', async () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const env = installFakeWx();
    let created = 0;
    env.wx.createRewardedVideoAd = () => {
      created++;
      return { onClose() {}, onError() {}, load() {}, show() {} };
    };
    const ads = new AdManager();
    assert.equal(created, 0, '零广告模式绝不调用 wx.createRewardedVideoAd');
    assert.equal(ads.canShow('hint'), false);
    assert.equal(ads.canShow('undo'), false);
    assert.equal(ads.canShow('addBottle'), false);
    assert.equal(await ads.show('hint'), false);
    assert.equal(created, 0);
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

test('三档提示:思路(免费不指瓶) → 源瓶(只亮源瓶) → 完整指路(扣灵感,连点只续时)', () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const g = new GameController();
    g.loadLevel(0);
    const t0 = Date.now();
    const full0 = g.hintRemaining;

    const r1 = g.requestHint(t0);
    assert.equal(r1.stage, 1);
    assert.ok(r1.text.length >= 6);
    assert.equal(g.getView().hintMove, null, '思路档不画完整路线');
    assert.equal(g.getView().hintSource, null, '思路档不亮具体源瓶');
    assert.equal(g.hintRemaining, full0, '思路档不扣灵感');

    const r2 = g.requestHint(t0 + 100);
    assert.equal(r2.stage, 2);
    const v2 = g.getView();
    assert.equal(v2.hintSource, r2.from, '源瓶档只高亮源瓶');
    assert.equal(v2.hintMove, null, '源瓶档不画目标箭头');
    assert.equal(g.hintRemaining, full0, '源瓶档不扣灵感');

    const r3 = g.requestHint(t0 + 200);
    assert.equal(r3.stage, 3);
    assert.equal(canPour(g.state, r3.from, r3.to), true);
    assert.ok(g.getView().hintMove, '第 3 档给出完整路线');
    assert.equal(g.hintRemaining, full0 - 1);

    const r4 = g.requestHint(t0 + 300);
    assert.equal(r4.refreshed, true);
    assert.equal(g.hintRemaining, full0 - 1, '箭头闪烁期间连点不重复扣灵感');

    // 源瓶高亮过期后再点,必须回到第 1 档思路而不是直接跳到扣费档
    g.resetHintLadder();
    const t1 = t0 + 10_000;
    g.requestHint(t1);
    g.requestHint(t1 + 10);
    assert.equal(g.hintStage, 2);
    const afterExpire = t1 + 10 + CONFIG.hints.stage2HoldMs + 1;
    const rAfter = g.requestHint(afterExpire);
    assert.equal(rAfter.stage, 1, '源瓶线索过期后重点回到思路档');
    assert.equal(g.hintRemaining, full0 - 1, '过期重点未误扣灵感');
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

test('前期灵感池跨重开/切关共享、持久化保存,并按时间戳离线回复', () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const env = installFakeWx();
    const g = new GameController({ persistEnergy: true });
    g.loadLevel(0);
    const init = CONFIG.hints.initialEnergy;
    const t0 = Date.now();
    g.requestHint(t0);
    g.requestHint(t0 + 10);
    g.requestHint(t0 + 20);
    assert.equal(g.hintRemaining, init - 1);

    g.loadLevel(0); // 重开本关
    assert.equal(g.hintRemaining, init - 1, '重开不刷新灵感池');
    g.loadLevel(5); // 切换关卡
    assert.equal(g.hintRemaining, init - 1, '切关不刷新灵感池');

    const g2 = new GameController({ persistEnergy: true });
    assert.equal(g2.hintRemaining, init - 1, '重新创建控制器后从本地存储恢复');

    // regenAt 是「下 1 点回复的时刻」:若下 1 点时刻已过去 1.2 个周期,说明期间触发了 2 次回复(+1 个剩余进度)
    env.wx.setStorageSync(CONFIG.hints.energyKey, {
      count: 2,
      regenAt: Date.now() - Math.floor(CONFIG.hints.regenMs * 1.2)
    });
    const g3 = new GameController({ persistEnergy: true });
    assert.equal(g3.hintRemaining, 4, '离线按时间戳回复 2 点');
    assert.ok(g3.hintRegenAt > Date.now(), '下一点回复时间戳已推进到未来');
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

test('灵感耗尽时不看广告也不卡死:退回免费源瓶线索,冷却结束后恢复完整指路', () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const g = new GameController();
    g.loadLevel(0);
    const t0 = Date.now();
    g.hintRemaining = 0;
    g.hintRegenAt = t0 + 30_000;
    assert.equal(g.requestHint(t0).stage, 1);
    assert.equal(g.requestHint(t0 + 10).stage, 2);
    const r = g.requestHint(t0 + 20);
    assert.equal(r.ok, true);
    assert.equal(r.cooldown, true);
    assert.equal(r.stage, 2);
    assert.ok(g.getView().hintSource !== null);
    assert.equal(g.getView().hintMove, null);
    assert.match(g.getView().hintText, /冷却/);
    assert.equal(g.hintRemaining, 0);

    // 时间推进到回复点后,高亮过期再完整走阶梯可正常用灵感
    const later = t0 + 31_000;
    g.requestHint(later); // stage 1
    g.requestHint(later + 10); // stage 2
    const rFull = g.requestHint(later + 20); // stage 3
    assert.equal(rFull.stage, 3);
    assert.equal(g.hintRemaining, 0, '刚回复的 1 点被本次完整指路消耗');
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

test('solveHint:典型关卡与后期高难关给出的整条路径合法可达胜利;确认死局返回 null', () => {
  for (const idx of [0, 50, 200, 250, 320, 399]) {
    const res = solveHint(GameLevels(idx));
    assert.ok(res && res.moves.length, `第 ${idx + 1} 关应给出提示路径`);
    const st = { bottles: GameLevels(idx).map((b) => b.slice()), moves: 0 };
    for (const m of res.moves) {
      assert.equal(canPour(st, m.from, m.to), true, `L${idx + 1} 路径中存在非法步`);
      pour(st, m.from, m.to);
    }
    assert.equal(isWin(st), true, `L${idx + 1} 提示路径必须走到胜利`);
  }
  assert.equal(solveHint([[1, 2, 3, 1], [2, 3, 1, 2], [3, 1, 2, 3]]), null, '无解死局不给假提示');

  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const g = new GameController();
    g.loadLevel(0);
    g.state.bottles = [[1, 2, 3, 1], [2, 3, 1, 2], [3, 1, 2, 3]];
    const before = g.hintRemaining;
    const r = g.requestHint(Date.now());
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'unsolvable');
    assert.equal(g.hintRemaining, before, '死局点提示不扣灵感');
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

function GameLevels(i) { return LEVELS[i].bottles; }

test('前期 App:提示按钮走三档,加瓶用免费额度,全程无视频组件与广告曝光', () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const { env, app } = bootApp();
    let adCreations = 0;
    env.wx.createRewardedVideoAd = () => { adCreations++; return {}; };
    assert.equal(app.renderer.adsAvailable, false);

    env.step(3);
    const hintBtn = app.renderer.buttons.find((b) => b.act === 'hint');
    const hx = hintBtn.x + hintBtn.w / 2;
    const hy = hintBtn.y + hintBtn.h / 2;
    env.tap(hx, hy); env.step(2);
    assert.equal(app.game.hintStage, 1);
    env.tap(hx, hy); env.step(2);
    assert.equal(app.game.hintStage, 2);
    env.tap(hx, hy); env.step(2);
    assert.equal(app.game.hintStage, 3);
    assert.ok(app.game.hintMove);
    assert.equal(app.game.hintRemaining, CONFIG.hints.initialEnergy - 1);

    const addBtn = app.renderer.buttons.find((b) => b.act === 'addBottle');
    env.tap(addBtn.x + addBtn.w / 2, addBtn.y + addBtn.h / 2);
    env.step(2);
    assert.equal(app.game.extraBottlesUsed, 1);
    assert.equal(app.game.canAddBottle(), false, '前期每关免费加 1 瓶后不再追加');
    env.tap(addBtn.x + addBtn.w / 2, addBtn.y + addBtn.h / 2);
    env.step(2);
    assert.equal(app.game.extraBottlesUsed, 1);

    assert.equal(adCreations, 0);
    assert.equal(app.tracker.summary().totalImpressions, 0, '零广告模式曝光统计为 0');
    app.destroy();
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

test('后期 ads.enabled=true:超额撤销/完整提示/加瓶走激励视频,中途关闭不发奖,看完才发奖', async () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = true;
  try {
    const { env, app } = bootApp();
    const adActions = [];
    let adResult = false;
    app.withAd = (action, reward) => {
      adActions.push(action);
      if (adResult) reward();
    };

    // 撤销:用完每关 3 次后走广告
    const mv = solveHint(app.game.state.bottles).moves[0];
    app.game.tryPour(mv.from, mv.to);
    app.game.inputLocked = false;
    app.game.undoRemaining = 0;
    adResult = false;
    app.doUndo(true);
    assert.deepEqual(adActions, ['undo']);
    assert.equal(app.game.state.moves, 1, '广告未看完不执行撤销');
    adResult = true;
    app.doUndo(true);
    assert.equal(app.game.state.moves, 0, '看完撤销广告后恢复局面');

    // 完整提示:每关第 1 次完整指路免费;再次完整指路且冷却/次数用尽后看广告
    app.onButton('hint'); // 1 思路
    app.onButton('hint'); // 2 源瓶
    app.onButton('hint'); // 3 完整(消耗免费次数)
    assert.equal(app.game.hintRemaining, 0);
    assert.ok(app.game.hintMove);
    app.game.hintUntil = 0; // 让箭头过期,进入新一轮
    app.onButton('hint');
    app.onButton('hint');
    adResult = false;
    const adCallsBefore = adActions.length;
    app.onButton('hint');
    assert.equal(adActions.length, adCallsBefore + 1, '免费完整提示用完后请求激励视频');
    assert.equal(adActions[adActions.length - 1], 'hint');
    assert.equal(app.game.hintStage, 2, '中途关闭广告仍停留在源瓶线索,不发完整箭头');

    adResult = true;
    app.onButton('hint');
    assert.equal(app.game.hintStage, 3, '看完广告后展示完整指路');

    // 加瓶:变现期免费次数为 0,走激励视频
    app.onButton('addBottle');
    assert.equal(adActions[adActions.length - 1], 'addBottle');
    assert.equal(app.game.extraBottlesUsed, 1);
    env.step(2);
    app.destroy();
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

test('宗师挑战:精选第 3/4 章高压池,入口/下一场/退出流程,以及通关成熟度邀请按钮', () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const pool = buildChallengePool();
    assert.equal(pool.length, CONFIG.challenge.poolSize);
    assert.equal(new Set(pool).size, pool.length, '挑战池不重复');
    assert.ok(pool.every((i) => i >= 200 && i < 400), '全部来自大师/炼狱章节');

    const { env, app } = bootApp();
    app.openSelect();
    env.step(3);
    const entry = app.renderer.buttons.find((b) => b.act === 'challenge');
    assert.ok(entry, '选关页存在宗师挑战入口');
    env.tap(entry.x + entry.w / 2, entry.y + entry.h / 2);
    env.step(3);
    assert.equal(app.scene, 'game');
    assert.equal(app.challenge.active, true);
    assert.equal(app.game.levelIndex, pool[0]);

    app.nextLevel();
    assert.equal(app.challenge.active, true);
    assert.equal(app.game.levelIndex, pool[1], '挑战模式「下一关」进入下一场精选挑战');
    assert.equal(app.game.getView().levelIndex, pool[1]);

    app.loadLevel(5); // 玩家主动选普通关则退出挑战会话
    assert.equal(app.challenge.active, false);

    // 达到成熟度后过关面板出现宗师挑战邀请按钮,点击直达挑战
    for (let i = 0; i < CONFIG.challenge.inviteAfterClears; i++) app.renderer.starMap[i] = 3;
    app.renderer.showWin({ stars: 3, moves: 6, minMoves: 6, showChallenge: true, inviteReady: true });
    env.step(3);
    const inviteBtn = app.renderer.buttons.find((b) => b.id === 'challenge');
    assert.ok(inviteBtn, '过关面板展示宗师挑战邀请');
    env.tap(inviteBtn.x + inviteBtn.w / 2, inviteBtn.y + inviteBtn.h / 2);
    env.step(3);
    assert.equal(app.challenge.active, true);
    assert.equal(app.renderer.win, null, '进入挑战后关闭原过关面板');
    app.destroy();
  } finally {
    CONFIG.ads.enabled = prev;
  }
});

test('新界面状态(思路气泡/源瓶环/冷却环/宗师横幅/邀请面板)整帧绘制无 NaN 且选关卡片不压横幅', () => {
  const prev = CONFIG.ads.enabled;
  CONFIG.ads.enabled = false;
  try {
    const { env, app } = bootApp();
    const checkFrame = (label) => {
      env.ops.length = 0;
      env.step(1);
      assert.equal(hasNaN(env.ops), false, label + ' 无 NaN');
    };
    app.game.requestHint(Date.now());
    checkFrame('思路气泡帧');
    app.game.requestHint(Date.now() + 1);
    checkFrame('源瓶高亮帧');

    app.game.hintRemaining = 0;
    app.game.hintRegenAt = Date.now() + 30000;
    app.game.resetHintLadder();
    app.game.requestHint(Date.now());
    app.game.requestHint(Date.now() + 1);
    app.game.requestHint(Date.now() + 2);
    checkFrame('灵感冷却环与兜底气泡帧');

    app.openSelect();
    checkFrame('选关页宗师横幅帧');
    const gm = app.renderer.selectGridGeom();
    assert.ok(gm.top >= app.renderer.safeTop + 124 + 38 + 10, '网格顶部避让宗师横幅');

    app.loadLevel(0);
    app.renderer.showWin({ stars: 3, moves: 6, minMoves: 6, showChallenge: true });
    env.step(30);
    checkFrame('带宗师邀请的过关面板');
    app.destroy();
  } finally {
    CONFIG.ads.enabled = prev;
  }
});
