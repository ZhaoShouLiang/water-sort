// game.js —— 微信小游戏入口(只负责加载 bundle,不在这里写玩法/触摸逻辑)。
// 运营阶段开关在 js/config.js:前期 CONFIG.ads.enabled = false(零广告 + 渐进免费提示);
// 后期填入广告位 ID 后改为 true 即切换激励视频变现。改完源码执行 npm run build 重新生成 bundle。
//
// 触摸输入由 GameApp 内部经 adapter.bindPointer 统一绑定(web 与微信共用一套逻辑)。
// 注意:这里不要再给 canvas 另挂触摸监听 —— 旧版正是在这里多挂了一个监听,
// 导致一次点击被处理两遍,并且把已经是逻辑像素的坐标又除以了 pixelRatio。
require('./wxbuild/game.bundle.js');

globalThis.__wsApp = new globalThis.GameApp({ parent: null });
