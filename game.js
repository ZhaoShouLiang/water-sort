// game.js —— 微信小游戏入口。
// 加载打包后的单文件 bundle(wxbuild/game.bundle.js,由 npm run build 生成),创建 GameApp。
//
// 触摸输入由 GameApp 内部经 adapter.bindPointer 统一绑定(web 与微信共用一套逻辑)。
// 注意:这里不要再给 canvas 另挂触摸监听 —— 旧版正是在这里多挂了一个监听,
// 导致一次点击被处理两遍,并且把已经是逻辑像素的坐标又除以了 pixelRatio。
require('./wxbuild/game.bundle.js');

globalThis.__wsApp = new globalThis.GameApp({ parent: null });
