// js/render/theme.js —— 视觉主题:液体色板与界面配色。想整体换肤,改这个文件即可。
// 每种液体三个色阶:base(主色)/ light(受光面、液面)/ dark(暗部)。下标即颜色 id。
export const LIQUIDS = [
  null,
  { base: '#FF4D5E', light: '#FF9AA3', dark: '#D62F4A' }, // 1 红
  { base: '#FF9F1C', light: '#FFC56E', dark: '#E07A00' }, // 2 橙
  { base: '#FFD21F', light: '#FFEA80', dark: '#E0AE00' }, // 3 黄
  { base: '#2ECC71', light: '#8CEBAF', dark: '#1AA356' }, // 4 绿
  { base: '#2E9BFF', light: '#8AC6FF', dark: '#1372D6' }, // 5 蓝
  { base: '#9B5DE5', light: '#C9AAF7', dark: '#6E3BC9' }, // 6 紫
  { base: '#FF6BA9', light: '#FFB0D0', dark: '#E03F82' }, // 7 粉
  { base: '#14C4B2', light: '#74E4D9', dark: '#0A958A' }, // 8 青
  { base: '#A9764F', light: '#D2A984', dark: '#7A5234' }, // 9 棕
  { base: '#8E9AA7', light: '#C3CBD4', dark: '#5F6B78' } // 10 灰
];

export function liquidOf(id) {
  return LIQUIDS[id] || LIQUIDS[1];
}

// 界面配色(暖色奶油底 + 珊瑚橙主色)
export const UI = {
  bgTop: '#FFF8F1',
  bgMid: '#FFECE0',
  bgBottom: '#FFDDE4',
  blobA: 'rgba(255,196,160,0.50)',
  blobB: 'rgba(205,190,255,0.32)',

  ink: '#3B2A27', // 主文字
  inkSoft: '#8C756F', // 次级文字
  inkFaint: '#BFAEA8', // 弱化文字/禁用

  accent: '#FF7A45', // 主按钮色
  accent2: '#FF4F87', // 主按钮渐变终点
  gold: '#FFB020', // 星级/提示
  starOff: '#EBDFD8', // 未点亮的星

  btnFill: 'rgba(255,255,255,0.90)',
  btnShadow: 'rgba(150,90,60,0.22)',

  glass: 'rgba(255,255,255,0.34)', // 玻璃底色
  glassEdge: 'rgba(255,255,255,0.95)', // 瓶口高光
  glassLine: 'rgba(120,80,60,0.30)', // 玻璃轮廓线

  cork: '#D59A6B', // 软木塞
  corkDark: '#B87A4C'
};

export const FONT_FAMILY = '-apple-system, "PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';

// 生成 canvas font 字串。weight 传 'bold' 或省略。
export function font(size, weight) {
  return (weight ? weight + ' ' : '') + size + 'px ' + FONT_FAMILY;
}
