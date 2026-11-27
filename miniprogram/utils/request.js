/** wx.request 封装：统一拼接域名、带 token、统一错误 */
const cfg = require('./config');
const storage = require('./storage');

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
      url: cfg.HTTP_BASE + opts.url,
      method,
      data: opts.data || {},
      header,
      timeout: opts.timeout || 10000,
      success(res) {
        const body = res.data || {};
        if (res.statusCode >= 200 && res.statusCode < 300 && body.ok !== false) {
          resolve(body);
        } else {
          reject(new Error(body.message || `请求失败(${res.statusCode})`));
        }
      },
      fail(err) {
        reject(new Error(err.errMsg || '网络异常'));
      },
    });
  });
}

module.exports = { request };
