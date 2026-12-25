// tests/share.test.js —— 微信分享卡片(单机/零隐私承诺兼容)与上传包忽略规则 回归测试
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { GameApp } from '../js/app.js';
import { installFakeWx } from '../scripts/fake-wx.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function overlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

test('上传包忽略测试/脚本/文档/网页与源码目录,但绝不忽略运行必需文件', () => {
  const cfg = JSON.parse(readFileSync(join(ROOT, 'project.config.json'), 'utf8'));
  const ignored = cfg.packOptions.ignore.map((x) => x.value);
  for (const dir of ['.backup', 'tests', 'scripts', 'docs', 'output', 'web', 'js']) {
    assert.ok(ignored.includes(dir), `上传包应忽略 ${dir}/`);
  }
  assert.ok(!ignored.includes('wxbuild'), '不能忽略 bundle 目录');
  assert.ok(!ignored.includes('game.js'), '不能忽略入口 game.js');
  assert.ok(!ignored.includes('game.json'), '不能忽略 game.json');
});

test('进入微信环境自动开启转发菜单并注册分享回调,回调不发起任何网络请求', () => {
  const env = installFakeWx();
  let requests = 0;
  env.wx.request = () => { requests++; };
  const app = new GameApp({ parent: null });
  env.step(5);

  assert.equal(env.shareMenuCalls.length, 1, '调用了 showShareMenu');
  assert.equal(env.shareHandlers.length, 1, '注册了 onShareAppMessage');
  const card = env.shareHandlers[0]();
  assert.ok(card.title.includes('脑子倒进水'), '分享标题带游戏名');
  assert.equal(card.query, `level=${app.game.levelIndex + 1}`);
  assert.equal(requests, 0, '分享过程零网络请求');

  app.destroy();
  assert.equal(env.shareHandlers.length, 0, 'destroy 后注销分享回调');
});

test('过关面板「挑战好友」按钮可直接唤起分享卡片,且不关闭面板、不触发广告、不发网络请求', () => {
  const env = installFakeWx({ record: true });
  let requests = 0;
  env.wx.request = () => { requests++; };
  const app = new GameApp({ parent: null });
  env.step(4);
  app.renderer.showWin({ stars: 3, moves: 11, minMoves: 10, isNewBest: true, isLast: false, showChallenge: true });
  env.step(35);

  const btns = app.renderer.buttons.filter((b) => ['next', 'retry', 'share', 'challenge'].includes(b.id));
  assert.equal(btns.length, 4, '过关面板有主按钮、再玩一次、挑战好友、宗师邀请 4 个入口');
  for (let i = 0; i < btns.length; i++) {
    for (let j = i + 1; j < btns.length; j++) {
      assert.equal(overlap(btns[i], btns[j]), false, `${btns[i].id} 与 ${btns[j].id} 按钮不能重叠`);
    }
  }

  let adShown = 0;
  app.withAd = () => { adShown++; };
  const sh = btns.find((b) => b.id === 'share');
  env.tap(sh.x + sh.w / 2, sh.y + sh.h / 2);
  env.step(2);

  assert.equal(env.shareCalls.length, 1, '点击挑战好友调用了 wx.shareAppMessage');
  assert.equal(env.shareCalls[0].query, `level=${app.game.levelIndex + 1}`);
  assert.ok(env.shareCalls[0].title.includes('11 步'), '分享标题带本局步数');
  assert.ok(app.renderer.win, '分享后过关面板仍在(玩家可继续点下一关)');
  assert.equal(adShown, 0, '分享不触发激励视频');
  assert.equal(requests, 0, '分享不发网络请求(兼容单机模式)');
  app.destroy();
});

test('小屏(320x568)下带宗师邀请与分享按钮的过关面板所有按钮互不重叠且不超出屏幕', () => {
  const env = installFakeWx({ width: 320, height: 568, record: true });
  const app = new GameApp({ parent: null });
  env.step(4);
  app.renderer.showWin({ stars: 2, moves: 18, minMoves: 14, showChallenge: true });
  env.step(35);
  const btns = app.renderer.buttons.filter((b) => ['next', 'retry', 'share', 'challenge'].includes(b.id));
  for (const b of btns) {
    assert.ok(b.x >= 0 && b.x + b.w <= 320, `${b.id} 水平方向不越界`);
    assert.ok(b.y >= 0 && b.y + b.h <= 568, `${b.id} 垂直方向不越界`);
  }
  for (let i = 0; i < btns.length; i++) {
    for (let j = i + 1; j < btns.length; j++) assert.equal(overlap(btns[i], btns[j]), false);
  }
  app.destroy();
});

test('好友卡片冷启动带 level 参数时直达该关并提示接招,且不覆盖原 ws_progress 存档', () => {
  const env = installFakeWx();
  env.store.set('ws_progress', 7); // 原进度在第 8 关
  env.launchState.query = { level: '35' };
  const app = new GameApp({ parent: null });
  env.step(35); // 推进超过 300ms 延时任务
  assert.equal(app.game.levelIndex, 34, '从分享卡片进入直达第 35 关');
  assert.equal(env.store.get('ws_progress'), 7, '原主进度存档未被覆盖');
  assert.ok(env.toasts.some((t) => t.includes('第 35 关挑战')), '弹出好友挑战提示');

  // 非法 level 参数忽略
  app.destroy();
  env.launchState.query = { level: '999' };
  const app2 = new GameApp({ parent: null });
  assert.equal(app2.game.levelIndex, 7, '非法 level 回退到原存档进度');
  app2.destroy();
});

test('缺少分享能力的环境下降级为提示,不抛错', () => {
  const env = installFakeWx();
  env.wx.shareAppMessage = undefined;
  const app = new GameApp({ parent: null });
  env.step(3);
  assert.equal(app.doShare(true), false);
  assert.ok(env.toasts.some((t) => t.includes('发送给朋友')));
  app.destroy();
});
