/**
 * 小程序音效桩（构建期替换 client/src/audio/SoundManager）
 *
 * 浏览器版用 Web Audio / <audio>，小程序里没有这些 API。
 * 这里只把播放请求转给宿主：小程序在 app.js 里设置 wx.__sgsSfx 即可接管。
 */
function play(type) {
  try {
    if (typeof wx !== 'undefined' && typeof wx.__sgsSfx === 'function') {
      wx.__sgsSfx(type);
    }
  } catch (e) {
    /* 播放失败不影响对局 */
  }
}

module.exports = {
  soundManager: {
    play: play,
    init: function () {},
    setEnabled: function () {},
  },
};
