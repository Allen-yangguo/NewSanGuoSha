/**
 * 环境配置（运行时可切换，不用改代码重新上传体验版）
 *
 * 微信规则（官方文档「网络」）：
 *   - 服务器域名必须是 https / wss，且域名已完成 ICP 备案；不能填 IP 或 localhost
 *   - 但「局域网 IP」是官方豁免项（基础库 2.4.0 起），真机/体验版可直连，
 *     既不需要备案，也不需要打开调试模式
 *
 * 因此这里把服务器地址做成用户可改的一项设置：
 *   - 局域网内测：填 192.168.x.x:3000（自动用 http/ws）
 *   - 线上部署：填 已备案域名 或 https://域名（自动用 https/wss）
 */

const SERVER_KEY = 'sgs_server_host';

const DEFAULT_HOST = '127.0.0.1:3000';
const WS_PATH = '/ws';

/** 设置页里给的一键预设 */
const PRESETS = [
  { label: '本机调试（开发者工具）', host: '127.0.0.1:3000' },
  { label: '局域网（手机与电脑同一 Wi-Fi）', host: '192.168.1.100:3000' },
  { label: '线上（已备案域名）', host: 'your-domain.com' },
];

/** 内网/本机地址：微信允许直连（无需备案） */
const LAN_RE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i;

function isLanHost(host) {
  return LAN_RE.test(String(host || '').trim());
}

/**
 * 规整用户输入 → 纯 host[:port]
 * 支持：192.168.1.5:3000 / http://a.com / https://a.com/ / wss://a.com/ws
 */
function normalize(input) {
  let s = String(input === undefined || input === null ? '' : input).trim();
  if (!s) return '';
  s = s.replace(/^[a-z]+:\/\//i, ''); // 去协议
  s = s.split('/')[0]; // 去路径
  s = s.replace(/\s+/g, '');
  return s;
}

/** 是否走 TLS：显式写了协议就按协议；没写则局域网用明文、公网默认 TLS */
function isSecure(input, normalizedHost) {
  const scheme = (String(input || '').match(/^([a-z]+):\/\//i) || [])[1];
  if (scheme) return /^(https|wss)$/i.test(scheme);
  if (isLanHost(normalizedHost)) return false;
  return true;
}

/** 把一条地址解析成实际要用的 base / ws 地址 */
function build(input) {
  const host = normalize(input) || DEFAULT_HOST;
  const secure = isSecure(input === undefined ? getHost() : input, host);
  const lan = isLanHost(host);
  return {
    host: host,
    secure: secure,
    lan: lan,
    httpBase: (secure ? 'https' : 'http') + '://' + host,
    wsUrl: (secure ? 'wss' : 'ws') + '://' + host + WS_PATH,
  };
}

/** 当前服务器地址 */
function getHost() {
  try {
    return wx.getStorageSync(SERVER_KEY) || DEFAULT_HOST;
  } catch (e) {
    return DEFAULT_HOST;
  }
}

/** 保存服务器地址，返回规整后的值 */
function setHost(input) {
  const host = normalize(input);
  if (!host) throw new Error('服务器地址不能为空');
  if (!/^[^\s/]+$/.test(host)) throw new Error('地址格式不对，示例 192.168.1.5:3000');
  wx.setStorageSync(SERVER_KEY, host);
  return host;
}

function resetHost() {
  wx.removeStorageSync(SERVER_KEY);
}

function httpBase() {
  return build(getHost()).httpBase;
}

function wsUrl() {
  return build(getHost()).wsUrl;
}

/**
 * 给 UI 用的一句话描述
 * @returns {{host:string,lan:boolean,secure:boolean,httpBase:string,wsUrl:string,label:string,tip:string}}
 */
function describe(input) {
  const info = build(input === undefined ? getHost() : input);
  const kind = info.lan ? '局域网' : info.secure ? 'HTTPS' : '明文';
  let tip;
  if (info.lan) {
    tip = '局域网地址：手机需与电脑同一 Wi-Fi，服务端监听 0.0.0.0，无需备案';
  } else if (info.secure) {
    tip = '需为已备案域名，并在小程序后台「开发管理 → 服务器域名 → socket 合法域名」配置';
  } else {
    tip = '公网明文地址：仅开发者工具或打开调试模式时可用，不可用于正式版';
  }
  return {
    host: info.host,
    lan: info.lan,
    secure: info.secure,
    httpBase: info.httpBase,
    wsUrl: info.wsUrl,
    label: info.host + '（' + kind + '）',
    tip: tip,
  };
}

module.exports = {
  DEFAULT_HOST,
  WS_PATH,
  PRESETS,
  isLanHost,
  normalize,
  build,
  getHost,
  setHost,
  resetHost,
  httpBase,
  wsUrl,
  describe,
};
