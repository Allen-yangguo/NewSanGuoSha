/**
 * 触感反馈
 *
 * 手机在口袋里、或者静音打游戏时，震动是唯一的反馈通道。
 * 火拼类手游的通用做法：受击重震、命中轻震、结算长震。
 *
 * 跟随音效开关：用户关掉音效通常就是要「安静」，此时不该再震。
 * 开发者工具不支持 vibrateShort，会走 fail 回调，这里静默吞掉。
 */
const sfx = require('./sfx');

function buzz(type) {
  if (!sfx.isEnabled()) return;
  if (typeof wx === 'undefined' || typeof wx.vibrateShort !== 'function') return;
  try {
    wx.vibrateShort({ type: type, fail: () => {} });
  } catch (e) {
    /* 部分机型/工具不支持，忽略 */
  }
}

module.exports = {
  light: () => buzz('light'),
  medium: () => buzz('medium'),
  heavy: () => buzz('heavy'),
};
