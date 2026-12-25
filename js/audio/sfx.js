// js/audio/sfx.js —— 音效系统(WebAudio 合成,不依赖外部音频文件)
// 微信小游戏用 wx.createWebAudioContext,浏览器用 AudioContext。音效用振荡器合成,
// 无需音频资源,首包体积小、离线可跑。静音状态会持久化。
import { getAudioContext, storage } from '../adapter.js';

let ctx = null;
let muted = false;
const MUTE_KEY = 'ws_muted';

export function initSfx() {
  if (!ctx) ctx = getAudioContext();
  muted = !!storage.get(MUTE_KEY, false);
}

// 浏览器/iOS 需要用户手势后才能出声:在第一次按下时调用
export function unlock() {
  if (ctx && ctx.resume) {
    try { ctx.resume(); } catch (e) {}
  }
}

export function isMuted() {
  return muted;
}

export function setMuted(m) {
  muted = !!m;
  storage.set(MUTE_KEY, muted);
  if (!muted) unlock();
}

// 单个音。slideTo 给出时做滑音。
function tone(freq, dur, type, vol, when, slideTo) {
  if (muted || !ctx) return;
  try {
    const t0 = ctx.currentTime + (when || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(vol || 0.12, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  } catch (e) {}
}

// 各事件音效
export const sfx = {
  // 选瓶(轻点击)
  select: () => tone(620, 0.06, 'triangle', 0.08),
  // 取消选择
  deselect: () => tone(440, 0.06, 'triangle', 0.06),
  // 倒水(一串上行水声)
  pour: (n) => {
    const count = Math.max(1, n || 1);
    for (let i = 0; i < count; i++) tone(300 + i * 70, 0.12, 'sine', 0.09, i * 0.07, 520 + i * 60);
  },
  // 成瓶(清脆的"叮")
  pop: () => {
    tone(880, 0.09, 'sine', 0.12, 0, 1320);
    tone(1320, 0.16, 'triangle', 0.08, 0.06);
  },
  // 无效操作
  error: () => tone(190, 0.12, 'square', 0.05),
  // 撤销
  undo: () => tone(500, 0.09, 'triangle', 0.08, 0, 330),
  // 提示
  hint: () => {
    tone(988, 0.09, 'sine', 0.09, 0);
    tone(1319, 0.14, 'sine', 0.09, 0.09);
  },
  // 加瓶
  addBottle: () => tone(784, 0.1, 'triangle', 0.1, 0, 1047),
  // 按钮
  click: () => tone(560, 0.04, 'triangle', 0.06),
  // 死局预警(轻柔的双音提醒,不刺耳)
  deadlock: () => {
    tone(523, 0.14, 'triangle', 0.07, 0);
    tone(392, 0.2, 'sine', 0.08, 0.13);
  },
  // 过关
  win: () => {
    const notes = [523, 659, 784, 1047];
    for (let i = 0; i < notes.length; i++) tone(notes[i], 0.18, 'sine', 0.12, i * 0.11);
  }
};
