// js/ads/ads.js —— 激励视频广告适配层。
// 微信端:真实 wx.createRewardedVideoAd(激励视频)。
// Web 端:模拟广告(3 秒倒计时,看完回调成功),便于开发/演示。
// 每次成功看完广告都会走 onAdShown 回调埋点。
import { CONFIG } from '../config.js';
import { isWechat, toast } from '../adapter.js';

const ACTIONS = ['undo', 'hint', 'addBottle'];

export class AdManager {
  constructor({ onAdShown, overlayParent } = {}) {
    this.onAdShown = onAdShown || function () {};
    this.videoAds = {}; // action -> ad
    this.pending = null; // 正在展示、等待关闭回调的那一次 {resolve, action}
    this.overlayParent = overlayParent || null; // web 模拟广告的挂载容器(默认 body)
    if (CONFIG.ads.enabled && isWechat()) this.initWechatAds();
  }

  initWechatAds() {
    if (!CONFIG.ads.enabled || !isWechat()) return;
    const ids = CONFIG.ads.unitIds;
    for (let i = 0; i < ACTIONS.length; i++) {
      const key = ACTIONS[i];
      const id = ids[key];
      if (!id) continue;
      try {
        const ad = wx.createRewardedVideoAd({ adUnitId: id });
        this.videoAds[key] = ad;
        // onClose 只注册一次。旧版每 show 一次就多注册一个监听,
        // 导致一次观看触发多次结算与统计。
        if (ad.onClose) ad.onClose((res) => this.handleClose(res));
        if (ad.onError) {
          ad.onError((err) => {
            console.warn('[ads]', key, 'error', err && err.errMsg);
          });
        }
        if (ad.load) ad.load().catch(() => {});
      } catch (e) {
        console.warn('[ads] create rewarded ad failed', key, e);
      }
    }
  }

  // 对应操作是否可以通过看广告获得:未开启商业化(ads.enabled=false)恒为 false
  canShow(action) {
    if (!CONFIG.ads.enabled) return false;
    if (!isWechat()) return true;
    return !!this.videoAds[action];
  }

  // 展示激励视频。返回 Promise<boolean>,true 表示看完并发放奖励。
  // 零广告模式下直接 resolve(false),绝不创建模拟广告弹窗或触碰微信广告组件。
  show(action) {
    if (!CONFIG.ads.enabled) return Promise.resolve(false);
    const self = this;
    return new Promise((resolve) => {
      if (isWechat()) self._showWechat(action, resolve);
      else self._showWeb(action, resolve);
    });
  }

  handleClose(res) {
    const p = this.pending;
    this.pending = null;
    if (!p) return;
    if (res && res.isEnded) {
      this.onAdShown(p.action);
      p.resolve(true);
    } else {
      p.resolve(false); // 中途关闭不给奖励
    }
  }

  _showWechat(action, resolve) {
    const ad = this.videoAds[action];
    if (!ad) {
      toast('广告暂未开通');
      resolve(false);
      return;
    }
    this.pending = { resolve, action };
    const fail = () => {
      this.pending = null;
      resolve(false);
    };
    const retry = () => {
      if (!ad.load) { fail(); return; }
      ad.load().then(() => ad.show()).catch(() => {
        toast('广告加载失败,请稍后再试');
        fail();
      });
    };
    try {
      const r = ad.show();
      if (r && r.catch) r.catch(retry);
    } catch (e) {
      retry();
    }
  }

  _showWeb(action, resolve) {
    if (!this._el) this._buildWeb();
    const el = this._el;
    el.style.display = 'flex';
    const card = this._card;
    card.classList.remove('ws-ad-in');
    void card.offsetWidth; // 重新触发入场动画
    card.classList.add('ws-ad-in');

    let sec = 3;
    this._count.textContent = String(sec);
    this._bar.style.transform = 'scaleX(1)';
    clearInterval(this._timer);
    const self = this;
    this._timer = setInterval(() => {
      sec--;
      if (sec <= 0) {
        clearInterval(self._timer);
        self._hideWeb();
        self.onAdShown(action);
        resolve(true);
        return;
      }
      self._count.textContent = String(sec);
    }, 1000);
    // 进度条用 CSS 过渡走完 3 秒
    this._bar.style.transition = 'none';
    this._bar.style.transform = 'scaleX(1)';
    requestAnimationFrame(() => {
      this._bar.style.transition = 'transform 3s linear';
      this._bar.style.transform = 'scaleX(0)';
    });
    this._skip.onclick = () => {
      clearInterval(this._timer);
      this._hideWeb();
      resolve(false);
    };
  }

  _buildWeb() {
    const el = document.createElement('div');
    el.id = 'ws-ad-overlay';
    el.style.cssText = 'position:absolute;inset:0;background:rgba(40,25,20,.66);z-index:9999;display:none;align-items:center;justify-content:center;font-family:-apple-system,"PingFang SC","Microsoft YaHei",Arial,sans-serif;';
    el.innerHTML =
      '<div id="ws-ad-card" style="width:280px;background:#fff;border-radius:28px;padding:28px 24px 22px;box-shadow:0 24px 60px rgba(60,30,20,.35);text-align:center;">' +
      '<div style="font-size:13px;color:#8C756F;letter-spacing:2px">模拟激励视频</div>' +
      '<div id="ws-ad-count" style="font-size:64px;font-weight:800;color:#3B2A27;line-height:1.25">3</div>' +
      '<div style="height:6px;background:#F3E6DD;border-radius:3px;overflow:hidden;margin:6px 6px 14px">' +
      '<div id="ws-ad-bar" style="height:100%;background:linear-gradient(90deg,#FF7A45,#FF4F87);transform-origin:left;border-radius:3px"></div></div>' +
      '<div style="font-size:12px;color:#BFAEA8;line-height:1.6">浏览器预览用,看完即得奖励<br>正式环境为微信激励视频</div>' +
      '<button id="ws-ad-skip" style="margin-top:14px;background:#F6ECE5;border:none;color:#8C756F;padding:10px 26px;border-radius:18px;font-size:14px;font-weight:600;cursor:pointer">跳过</button>' +
      '</div>';
    (this.overlayParent || document.body).appendChild(el);
    this._el = el;
    this._card = el.querySelector('#ws-ad-card');
    this._count = el.querySelector('#ws-ad-count');
    this._bar = el.querySelector('#ws-ad-bar');
    this._skip = el.querySelector('#ws-ad-skip');
    if (document.head) {
      const st = document.createElement('style');
      st.textContent = '@keyframes wsAdIn{from{opacity:0;transform:translateY(24px) scale(.92)}to{opacity:1;transform:none}}.ws-ad-in{animation:wsAdIn .32s cubic-bezier(.2,.9,.3,1.2) both}';
      document.head.appendChild(st);
    }
  }

  _hideWeb() {
    if (this._el) this._el.style.display = 'none';
  }
}
