/** 微信登录：wx.login → /api/wx/login → token */
const { request } = require('./request');
const storage = require('./storage');

/** 取一次性 code；开发者工具无 AppID 时会失败，降级为稳定的本地假 code */
function getLoginCode() {
  return new Promise(resolve => {
    wx.login({
      success(r) {
        if (r.code) return resolve(r.code);
        resolve(fallbackCode());
      },
      fail() {
        resolve(fallbackCode());
      },
    });
  });
}

let fallbackSeed = '';
function fallbackCode() {
  // 同一个「设备」复用同一 code，服务端 mock 模式会据此复用同一账号
  if (!fallbackSeed) {
    fallbackSeed = wx.getStorageSync('sgs_dev_code') || '';
    if (!fallbackSeed) {
      fallbackSeed = 'dev-' + Date.now() + '-' + Math.floor(Math.random() * 1e6);
      wx.setStorageSync('sgs_dev_code', fallbackSeed);
    }
  }
  return fallbackSeed;
}

/**
 * 登录（幂等）：已有 token 且 /api/auth/me 有效则直接复用
 * @returns {Promise<{token:string,user:object,mock?:boolean}>}
 */
async function login(force) {
  const existing = storage.getToken();
  if (existing && !force) {
    try {
      const me = await request({ url: '/api/auth/me' });
      if (me.ok && me.user) {
        storage.setUser(me.user);
        return { token: existing, user: me.user };
      }
    } catch (e) {
      storage.clearToken();
    }
  }

  const code = await getLoginCode();
  const res = await request({
    url: '/api/wx/login',
    method: 'POST',
    data: { code },
    auth: false,
  });
  if (!res.ok || !res.token) throw new Error(res.message || '登录失败');
  storage.setToken(res.token);
  storage.setUser(res.user);
  return { token: res.token, user: res.user, mock: res.mock };
}

/** 当前登录态是否有效 */
async function checkSession() {
  if (!storage.getToken()) return null;
  try {
    const me = await request({ url: '/api/auth/me' });
    if (!me.ok) return null;
    storage.setUser(me.user);
    return me.user;
  } catch (e) {
    return null;
  }
}

function logout() {
  storage.clearToken();
}

module.exports = { login, checkSession, logout };
