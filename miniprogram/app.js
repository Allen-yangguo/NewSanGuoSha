const auth = require('./utils/auth');
const socket = require('./utils/socket');
const sfx = require('./utils/sfx');
const tip = require('./utils/tip');

/**
 * 网络状态：断网/恢复
 *
 * WebSocket 的自动重连要等心跳超时（20s）才知道掉线，这期间玩家只觉得「点了没反应」。
 * 系统的网络状态事件几乎即时，而且能区分「手机没网」与「服务端挂了」，
 * 这正是内测阶段最常见的两类反馈。
 */
function watchNetwork() {
  if (typeof wx.onNetworkStatusChange !== 'function') return;
  wx.onNetworkStatusChange(res => {
    if (!res || res.isConnected) {
      tip.tip('网络已恢复');
      return;
    }
    // 从没连上过就别报了（首屏登录失败自己会提示），免得每次冷启动都弹
    if (socket.everConnected) tip.tip('网络已断开，恢复后会自动重连');
  });
}

/**
 * 版本更新
 *
 * 体验版/正式版发新版后，用户往往不会主动杀进程，一直跑旧包。
 * ready 之后由用户决定何时重启，applyUpdate 是静默重启，不会丢当前操作。
 */
function watchUpdate() {
  if (typeof wx.getUpdateManager !== 'function') return;
  const um = wx.getUpdateManager();
  if (typeof um.onUpdateReady === 'function') {
    um.onUpdateReady(() => {
      wx.showModal({
        title: '发现新版本',
        content: '新版本已下载完成，重启后生效',
        confirmText: '立即重启',
        cancelText: '稍后',
        success(r) {
          if (r.confirm) um.applyUpdate();
        },
      });
    });
  }
  if (typeof um.onUpdateFailed === 'function') um.onUpdateFailed(() => {});
}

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
    watchNetwork();
    watchUpdate();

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

  /** 未捕获异常兜底：真机白屏时至少留一条线索在 vConsole */
  onUnhandledRejection(res) {
    console.warn('[unhandled]', res && res.reason);
  },
});
