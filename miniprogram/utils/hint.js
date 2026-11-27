/**
 * 把微信/系统的报错翻译成能直接照做的提示
 *
 * 真机上最常见的三类失败：
 *   1. 域名不在合法域名列表（未备案 / 忘了配 socket 合法域名 / 走了 https 白名单外的地址）
 *   2. 连不上（IP 写错、不在同一 Wi-Fi、服务端没起、防火墙拦了端口）
 *   3. 证书问题（自签证书、证书链不完整）
 */
const cfg = require('./config');

/**
 * @param {string} raw 原始 errMsg，例如 "request:fail url not in domain list"
 * @param {{kind?:'http'|'ws'}} opts
 */
function describeNetworkError(raw, opts) {
  const msg = String(raw || '');
  const info = cfg.describe();
  const low = msg.toLowerCase();
  const isWs = !opts || opts.kind !== 'http';

  if (low.indexOf('domain list') >= 0 || low.indexOf('not in domain') >= 0 || low.indexOf('合法域名') >= 0) {
    return (
      '服务器域名不在合法域名列表：' +
      info.host +
      '。真机/体验版要求 https/wss + 已备案域名，并配置 socket 合法域名；' +
      '内测可改用局域网 IP（如 192.168.1.5:3000）'
    );
  }
  if (low.indexOf('ssl') >= 0 || low.indexOf('certificate') >= 0 || low.indexOf('tls') >= 0) {
    return 'TLS 握手失败：' + info.host + ' 的证书无效或不完整（自签证书在真机上不被信任）';
  }
  if (low.indexOf('timeout') >= 0) {
    return '连接超时：' + info.host + ' 无响应。检查服务端是否已启动、端口是否正确' + (info.lan ? '、手机与电脑是否同一 Wi-Fi' : '');
  }
  if (info.lan) {
    return (isWs ? '无法连接 ' : '请求失败：') + info.host + '。检查手机与电脑是否同一 Wi-Fi、服务端是否监听 0.0.0.0、防火墙是否放行端口';
  }
  return (isWs ? '无法连接 ' : '请求失败：') + info.host + (msg ? '（' + msg + '）' : '');
}

module.exports = { describeNetworkError };
