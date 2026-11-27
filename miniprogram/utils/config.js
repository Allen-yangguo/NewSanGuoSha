/**
 * 环境配置
 *
 * 开发：微信开发者工具勾选「不校验合法域名」，直连本机 3000 端口
 * 生产：改成已备案域名（必须 https/wss + 443），并在 mp 后台加入 request/socket 合法域名
 */
const DEV = true;

const DEV_HOST = '127.0.0.1:3000';
const PROD_HOST = 'your-domain.com';

const host = DEV ? DEV_HOST : PROD_HOST;

module.exports = {
  DEV,
  HOST: host,
  HTTP_BASE: `${DEV ? 'http' : 'https'}://${host}`,
  WS_URL: `${DEV ? 'ws' : 'wss'}://${host}/ws`,
};
