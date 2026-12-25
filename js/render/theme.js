// js/render/theme.js —— 视觉主题:「琉璃晨光 · Glass Atelier」。
// 每种液体 5 个色阶:top(液面高光) / light(受光) / base(主色) / deep(暗部) / dark(最深折射边)。下标即颜色 id。
export const LIQUIDS = [
  null,
  { base: '#F43F5E', top: '#FDA4B0', light: '#FF8595', deep: '#D62447', dark: '#AD1535' }, // 1 石榴红
  { base: '#F97316', top: '#FDBA74', light: '#FFA85C', deep: '#D95A08', dark: '#B34402' }, // 2 琥珀橙
  { base: '#F5C518', top: '#FDE68A', light: '#FFDA47', deep: '#D9A400', dark: '#B38700' }, // 3 柠檬金
  { base: '#10B981', top: '#6EE7B7', light: '#4ADE9A', deep: '#059669', dark: '#047857' }, // 4 翡翠绿
  { base: '#3B82F6', top: '#93C5FD', light: '#7CB4FC', deep: '#2563EB', dark: '#1D4ED8' }, // 5 矢车菊蓝
  { base: '#8B5CF6', top: '#C4B5FD', light: '#B195FC', deep: '#7C3AED', dark: '#6D28D9' }, // 6 紫水晶
  { base: '#EC4899', top: '#F9A8D4', light: '#F472B6', deep: '#DB2777', dark: '#BE185D' }, // 7 蔷薇粉
  { base: '#06B6D4', top: '#67E8F9', light: '#38D4EE', deep: '#0891B2', dark: '#0E7490' }, // 8 绿松石
  { base: '#B4683B', top: '#E2B08A', light: '#CE8B5E', deep: '#95512B', dark: '#7C3F20' }, // 9 焦糖棕
  { base: '#8B9BB0', top: '#CBD5E1', light: '#B6C3D4', deep: '#718096', dark: '#5B687C' }  // 10 铂金灰
];

export function liquidOf(id) {
  return LIQUIDS[id] || LIQUIDS[1];
}

// 界面配色:奶油极光背景 + 珊瑚莓果主色 + 柔金强调
export const UI = {
  bgTop: '#FDF9F4',
  bgMid: '#FAEFE6',
  bgBottom: '#F5E4EC',
  blobA: 'rgba(255,199,160,0.46)',
  blobB: 'rgba(198,186,255,0.34)',

  ink: '#3D3142',
  inkSoft: '#8B7D90',
  inkFaint: '#B8ACBC',

  accent: '#FF6B4A',
  accent2: '#F43F8E',
  gold: '#FFB51F',
  goldDeep: '#D98A06',
  starOff: '#F1E7EE',

  btnFill: 'rgba(255,255,255,0.92)',
  btnShadow: 'rgba(130,80,105,0.16)',

  glass: 'rgba(255,255,255,0.30)',
  glassEdge: 'rgba(255,255,255,0.96)',
  glassLine: 'rgba(96,78,112,0.34)',

  cork: '#DDA877',
  corkDark: '#B87B4B'
};

export const FONT_FAMILY = '-apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';

// 生成 canvas font 字串。weight 传 'bold' 或数字(如 '600')。
export function font(size, weight) {
  return (weight ? weight + ' ' : '') + size + 'px ' + FONT_FAMILY;
}
