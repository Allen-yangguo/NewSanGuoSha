const auth = require('./utils/auth');
const socket = require('./utils/socket');
const sfx = require('./utils/sfx');

App({
  globalData: {
    user: null,
    /** 上次进入的大厅桌号，用于对局页返回 */
    lastTableId: null,
  },

  onLaunch() {
    // 音效：读开关、统一音频参数；单机引擎通过这个钩子播声音
    sfx.init();
    sfx.installBridge();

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

  onShow() {
    // 从后台回来：接着放对局页的 BGM（如果之前在放）
    sfx.resumeBgm();
  },

  onHide() {
    // 小程序切后台：暂停 BGM（保留实例），连接交给系统回收，回前台由页面重新 connect
    sfx.suspendBgm();
  },
});
