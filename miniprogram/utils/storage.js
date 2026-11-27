/** 本地存储封装（token / 用户信息），单独成文件避免 request 与 auth 循环引用 */
const TOKEN_KEY = 'sgs_token';
const USER_KEY = 'sgs_user';

function getToken() {
  return wx.getStorageSync(TOKEN_KEY) || '';
}

function setToken(token) {
  if (token) wx.setStorageSync(TOKEN_KEY, token);
}

function clearToken() {
  wx.removeStorageSync(TOKEN_KEY);
  wx.removeStorageSync(USER_KEY);
}

function getUser() {
  return wx.getStorageSync(USER_KEY) || null;
}

function setUser(user) {
  if (user) wx.setStorageSync(USER_KEY, user);
}

module.exports = { getToken, setToken, clearToken, getUser, setUser };
