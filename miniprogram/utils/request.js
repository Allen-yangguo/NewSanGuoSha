/** wx.request 封装：统一拼接服务器地址、带 token、统一错误提示 */
const cfg = require('./config');
const storage = require('./storage');
const { describeNetworkError } = require('./hint');

/**
 * @param {{url:string, method?:string, data?:object, auth?:boolean, timeout?:number}} opts
 */
function request(opts) {
  const method = opts.method || 'GET';
  const header = { 'Content-Type': 'application/json' };
  if (opts.auth !== false) {
    const token = storage.getToken();
    if (token) header.Authorization = `Bearer ${token}`;
  }
  return new Promise((resolve, reject) => {
    wx.request({
      url: cfg.httpBase() + opts.url,
      method: method,
      data: opts.data || {},
      header: header,
      timeout: opts.timeout || 10000,
      success(res) {
        const body = res.data || {};
        if (res.statusCode >= 200 && res.statusCode < 300 && body.ok !== false) {
          resolve(body);
        } else {
          reject(new Error(body.message || '请求失败(' + res.statusCode + ')'));
        }
      },
      fail(err) {
        reject(new Error(describeNetworkError(err && err.errMsg, { kind: 'http' })));
      },
    });
  });
}

module.exports = { request };
