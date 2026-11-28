/**
 * 分级提示
 *
 * wx.showToast 的 title 在 icon:'none' 下只会显示两行，超出被截断。
 * 而 hint.js 生成的排错指引动辄 40~70 字（「不在合法域名列表…」「检查手机与电脑
 * 是否同一 Wi-Fi…」），用 toast 弹出来只剩半句，用户根本看不到该怎么修。
 *
 * 所以按长度分流：
 *   短文案（≤16 字）→ toast，不打断操作
 *   长文案          → modal，必须点「知道了」才消失
 */

/** toast 能完整显示的字数上限 */
const TOAST_MAX = 16;

/**
 * @param {string} text
 * @param {{title?:string}} [opts] modal 标题，默认「提示」
 */
function tip(text, opts) {
  const msg = String(text === undefined || text === null ? '' : text).trim();
  if (!msg) return;
  if (msg.length <= TOAST_MAX) {
    wx.showToast({ title: msg, icon: 'none', duration: 2000 });
    return;
  }
  wx.showModal({
    title: (opts && opts.title) || '提示',
    content: msg,
    showCancel: false,
    confirmText: '知道了',
  });
}

/**
 * 从异常对象取文案再提示
 * @param {any} e
 * @param {string} [fallback]
 */
function err(e, fallback) {
  const msg = (e && (e.message || e.errMsg)) || fallback || '操作失败';
  tip(msg, { title: '出错了' });
}

module.exports = { tip, err, TOAST_MAX };
