// tests/bundle.test.js —— 微信小游戏真正加载的产物 wxbuild/game.bundle.js
// 1. 产物必须是最新构建(旧版就是因为 bundle 比源码旧,微信里跑的不是当前代码);
// 2. 像 game.js 那样加载它,并在模拟微信环境里完整玩通一关。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { smokeTestBundle } from '../scripts/fake-wx.mjs';
import { solve } from '../js/core/solver.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUNDLE = join(ROOT, 'wxbuild', 'game.bundle.js');

function listJs(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) listJs(p, out);
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

test('打包产物不早于任何源码文件(否则请先运行 npm run build)', () => {
  const bundleTime = statSync(BUNDLE).mtimeMs;
  const newer = listJs(join(ROOT, 'js'), []).filter((f) => statSync(f).mtimeMs > bundleTime + 1000);
  assert.deepEqual(newer.map((f) => f.slice(ROOT.length + 1)), [], '以下源码比 bundle 新');
});

test('入口 game.js 只负责加载产物,不再自行绑定触摸事件', () => {
  const entry = readFileSync(join(ROOT, 'game.js'), 'utf8');
  assert.ok(entry.indexOf('wxbuild/game.bundle.js') !== -1, '入口应加载打包产物');
  assert.equal(/addEventListener|wx\.onTouch\w*/.test(entry), false, '输入统一由 adapter.bindPointer 绑定,入口不应再挂触摸监听');
});

test('像微信那样加载产物,并用模拟触摸完整玩通一关', async () => {
  const summary = await smokeTestBundle(BUNDLE, { solve });
  assert.equal(summary.touchListeners, 1);
  assert.ok(summary.moves >= 1);
});
