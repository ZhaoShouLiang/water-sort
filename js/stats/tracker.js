// js/stats/tracker.js —— 本地统计:每日广告曝光、过关记录、安装日次日留存、重登判定。
// 数据存 localStorage / wx storage,不上传后端也能在本地看 v1 数据。
// 如需上报,配置 CONFIG.stats.reportUrl 后会把事件 POST 过去。
import { CONFIG } from '../config.js';
import { storage, httpRequest, isWechat } from '../adapter.js';
import { deepCopy } from '../utils.js';

const P = {
  installDay: 'ws_installDay', // 'YYYY-MM-DD'
  dailyImpressions: 'ws_dailyImpr', // {date: counts}
  levelClears: 'ws_levelClears', // 数组 {level, moves, extra, ts}
  adLog: 'ws_adLog', // [{action,date,ts}]
  lastSeenDay: 'ws_lastSeenDay'
};

function today() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function dayN(todayStr) {
  const [y, m, d] = todayStr.split('-').map(Number);
  return new Date(y, m - 1, d).getTime() / 86400000;
}

export class Tracker {
  constructor() {
    this.daily = storage.get(P.dailyImpressions, {});
    this.clears = storage.get(P.levelClears, []);
    this.adLog = storage.get(P.adLog, []);
    this.installDay = storage.get(P.installDay, today());
    this.lastSeenDay = storage.get(P.lastSeenDay, today());
    // 安装日
    if (!storage.get(P.installDay)) {
      storage.set(P.installDay, today());
    }
    // 上报队列
    this.pending = [];
    this.uploadTimer = null;
  }

  // 记一次广告曝光
  recordAd(action) {
    const d = today();
    this.daily[d] = (this.daily[d] || {}) ;
    this.daily[d][action] = (this.daily[d][action] || 0) + 1;
    storage.set(P.dailyImpressions, this.daily);
    this.adLog.push({ action, date: d, ts: Date.now() });
    if (this.adLog.length > 500) this.adLog = this.adLog.slice(-500);
    storage.set(P.adLog, this.adLog);
    this.enqueue({ type: 'ad', action, date: d });
  }

  // 记一次过关
  recordClear(levelIndex, moves, extra) {
    const item = { level: levelIndex, moves, extra, ts: Date.now() };
    this.clears.push(item);
    if (this.clears.length > 200) this.clears = this.clears.slice(-200);
    storage.set(P.levelClears, this.clears);
    this.enqueue({ type: 'clear', level: levelIndex, moves, extra });
  }

  // 记录本日活跃(用于次日留存:安装日当天活跃且次日回访)
  touch() {
    const d = today();
    if (this.lastSeenDay !== d) {
      this.lastSeenDay = d;
      storage.set(P.lastSeenDay, d);
      this.enqueue({ type: 'active', date: d });
    }
  }

  // 判断某人是否"次日回访":安装日是昨天且今天来过
  isNextDayRetention() {
    const d0 = this.installDay;
    const install = dayN(d0);
    let yesterdayInstall = false;
    if (dayN(today()) === install + 1) {
      // 今天是安装次日
      yesterdayInstall = true;
    }
    return yesterdayInstall;
  }

  // 汇总本地数据(给沙盒/开发者看)
  summary() {
    const d = today();
    const sortedDays = Object.keys(this.daily).sort();
    return {
      installDay: this.installDay,
      lastSeenDay: this.lastSeenDay,
      today,
      dailyImpressions: deepCopy(this.daily),
      todayImpressions: this.daily[d] || {},
      totalImpressions: Object.values(this.daily).reduce((s, o) => s + Object.values(o).reduce((a, b) => a + b, 0), 0),
      clearsCount: this.clears.length,
      lastClearedLevel: this.clears.length ? Math.max(...this.clears.map((c) => c.level)) + 1 : 0,
      nextDayRetention: this.isNextDayRetention(),
      adLogTail: this.adLog.slice(-10)
    };
  }

  // ---- 上报(可选) ----
  enqueue(ev) {
    this.pending.push(ev);
    if (!CONFIG.stats.reportUrl) return;
    if (this.pending.length >= 5) this.flush();
    if (!this.uploadTimer) {
      this.uploadTimer = setInterval(() => this.flush(), CONFIG.stats.uploadIntervalMs);
      if (this.uploadTimer.unref) this.uploadTimer.unref();
    }
  }

  flush() {
    if (!CONFIG.stats.reportUrl || this.pending.length === 0) return;
    const batch = this.pending.splice(0);
    httpRequest({
      url: CONFIG.stats.reportUrl,
      method: 'POST',
      data: { events: batch, device: { isWechat: isWechat() } },
      success: () => {},
      fail: () => {
        // 失败回填,下次再报
        this.pending = batch.concat(this.pending).slice(0, 50);
      }
    });
  }
}
