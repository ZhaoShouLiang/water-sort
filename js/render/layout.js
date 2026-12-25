// js/render/layout.js —— 版面计算(纯函数,不依赖 canvas)。
// 给定画布逻辑尺寸与瓶子数量,算出每个瓶子的落位,以及瓶子宽高。
// 支持点击命中检测的同一套数据也来自这里。

export const TOP_BAR_H = 92; // 顶栏高度(关卡标题 + 步数 + 两个圆形按钮)
export const DOCK_H = 104; // 底栏高度(撤销/提示/加瓶)

const SIDE = 14; // 左右边距
const ROW_GAP = 34; // 行间距(要留出上一层瓶子被举起时的空间)
// 试管最大宽度随屏幕宽度变化:大屏/桌面舞台上瓶子也跟着放大,小屏不至于挤
function maxTubeWidth(width) {
  return Math.max(52, Math.min(74, width * 0.165));
}
const RATIO = 2.45; // 试管高宽比

export function computeLayout({ width, height, count, safeTop }) {
  const top = TOP_BAR_H + (safeTop || 0) + 10;
  const bottom = height - DOCK_H;
  const availW = width - SIDE * 2;
  const availH = bottom - top - 8;

  // 窄屏最多 4 列,否则最多 5 列;行数据此推出,再让各行列数尽量均匀
  const maxCols = width < 350 ? 4 : 5;
  const rows = Math.max(1, Math.ceil(count / maxCols));
  const cols = Math.ceil(count / rows);
  const pitch = availW / cols;

  let tw = Math.min(maxTubeWidth(width), pitch - 12);
  let th = tw * RATIO;
  const maxTh = (availH - ROW_GAP * (rows - 1)) / rows;
  if (th > maxTh) {
    th = Math.max(60, maxTh);
    tw = th / RATIO;
  }

  const totalH = rows * th + ROW_GAP * (rows - 1);
  const startY = top + Math.max(0, (availH - totalH) / 2);

  const positions = [];
  for (let i = 0; i < count; i++) {
    const r = Math.floor(i / cols);
    const inRow = Math.min(cols, count - r * cols); // 该行实际瓶子数(末行可能不满)
    const c = i - r * cols;
    const rowW = inRow * pitch;
    const x = SIDE + (availW - rowW) / 2 + c * pitch + (pitch - tw) / 2;
    const y = startY + r * (th + ROW_GAP);
    positions.push({ x, y });
  }
  return { cols, rows, tw, th, positions };
}

// 命中检测:坐标落在哪个瓶子的可点区域(瓶子矩形略向上放宽,举起时也点得到)
export function hitLayout(layout, x, y) {
  if (!layout) return null;
  const pad = 6;
  for (let i = layout.positions.length - 1; i >= 0; i--) {
    const p = layout.positions[i];
    if (x >= p.x - pad && x <= p.x + layout.tw + pad && y >= p.y - 22 && y <= p.y + layout.th + pad) return i;
  }
  return null;
}
