// tests/layout.test.js —— 版面计算:瓶子不出界、不重叠、行内居中、极端数量也放得下
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLayout, hitLayout, TOP_BAR_H, DOCK_H } from '../js/render/layout.js';

function checkBounds(width, height, count) {
  const L = computeLayout({ width, height, count, safeTop: 0 });
  assert.equal(L.positions.length, count);
  assert.ok(L.tw > 20 && L.th > 50, `试管尺寸异常 ${L.tw}x${L.th}`);
  const bottom = height - DOCK_H;
  for (let i = 0; i < count; i++) {
    const p = L.positions[i];
    assert.ok(p.x >= 0 && p.x + L.tw <= width + 0.01, `第 ${i} 个试管横向出界`);
    assert.ok(p.y >= TOP_BAR_H, `第 ${i} 个试管侵入顶栏`);
    assert.ok(p.y + L.th <= bottom + 0.01, `第 ${i} 个试管侵入底栏`);
  }
  // 同行试管之间不重叠
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const a = L.positions[i];
      const b = L.positions[j];
      const overlap = Math.abs(a.x - b.x) < L.tw - 0.01 && Math.abs(a.y - b.y) < L.th - 0.01;
      assert.equal(overlap, false, `第 ${i}、${j} 个试管重叠`);
    }
  }
  return L;
}

test('常见屏幕与瓶子数量下,版面都在安全区域内', () => {
  for (const [w, h] of [[320, 568], [375, 667], [390, 844], [414, 896], [420, 860]]) {
    for (let n = 4; n <= 11; n++) checkBounds(w, h, n);
  }
});

test('5 支以内排成一行,7~10 支排两行,11 支排三行(375 宽)', () => {
  assert.equal(computeLayout({ width: 375, height: 667, count: 5, safeTop: 0 }).rows, 1);
  assert.equal(computeLayout({ width: 375, height: 667, count: 7, safeTop: 0 }).rows, 2);
  assert.equal(computeLayout({ width: 375, height: 667, count: 10, safeTop: 0 }).rows, 2);
  const three = computeLayout({ width: 375, height: 667, count: 11, safeTop: 0 });
  assert.equal(three.rows, 3);
  assert.equal(three.cols, 4);
});

test('末行不满时水平居中', () => {
  const L = computeLayout({ width: 375, height: 667, count: 7, safeTop: 0 });
  const lastRow = L.positions.slice(4); // 4 + 3
  const left = lastRow[0].x;
  const right = lastRow[2].x + L.tw;
  assert.ok(Math.abs((375 - right) - left) < 0.5, '末行应左右留白相等');
});

test('刘海屏:整版下移 safeTop', () => {
  const a = computeLayout({ width: 375, height: 812, count: 5, safeTop: 44 });
  assert.ok(a.positions[0].y >= TOP_BAR_H + 44);
});

test('命中检测:试管矩形内命中,向上放宽,空白处返回 null', () => {
  const L = computeLayout({ width: 375, height: 667, count: 5, safeTop: 0 });
  const p = L.positions[2];
  assert.equal(hitLayout(L, p.x + L.tw / 2, p.y + L.th / 2), 2);
  assert.equal(hitLayout(L, p.x + L.tw / 2, p.y - 12), 2, '举起时向上的区域也能点到');
  assert.equal(hitLayout(L, p.x + L.tw / 2, p.y - 40), null);
  assert.equal(hitLayout(L, 5, 5), null);
});
