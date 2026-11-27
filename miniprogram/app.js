const auth = require('./utils/auth');
const socket = require('./utils/socket');

App({
  globalData: {
    user: null,
    /** 上次进入的大厅桌号，用于对局页返回 */
    lastTableId: null,
  },

  onLaunch() {
    // 静默校验登录态，失效则清空（不阻塞首屏）
    auth
      .checkSession()
      .then(user => {
        if (user) {
          this.globalData.user = user;
          return socket.connect().catch(() => {});
        }
        return null;
      })
      .catch(() => {});
  },

  onHide() {
    // 小程序切后台：保留连接交给系统回收，回前台由页面重新 connect
  },
});
