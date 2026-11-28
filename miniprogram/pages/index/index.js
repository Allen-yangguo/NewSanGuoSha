const auth = require('../../utils/auth');
const socket = require('../../utils/socket');
const cfg = require('../../utils/config');
const sfx = require('../../utils/sfx');
const tip = require('../../utils/tip');
const haptic = require('../../utils/haptic');

Page({
  data: {
    loading: true,
    error: '',
    user: null,
    mock: false,
    tables: [],
    sitting: false,
    serverLabel: '',
    serverTip: '',
    sfxOn: true,
    bgmOn: true,
  },

  onLoad() {
    this._unsubs = [];
    this.setData({ sfxOn: sfx.isEnabled(), bgmOn: sfx.isBgmOn() });
    this._unsubs.push(socket.on('tableList', list => this.setData({ tables: this.decorate(list) })));
    this._unsubs.push(
      socket.on('tableUpdate', summary => {
        const tables = this.data.tables.map(t => (t.id === summary.id ? this.decorateOne(summary) : t));
        this.setData({ tables });
      }),
    );
    socket.onStatusChange = connected => {
      if (connected && this.data.user) this.refreshTables();
    };
    this.syncServerInfo();
    this.bootstrap();
    // 大厅是分享落点：显式打开转发按钮与朋友圈入口
    if (typeof wx.showShareMenu === 'function') {
      wx.showShareMenu({ menus: ['shareAppMessage', 'shareTimeline'], fail: () => {} });
    }
  },

  /** 转发给好友：落点是干净的大厅，不是某个半场对局 */
  onShareAppMessage() {
    return {
      title: '三国卡牌对战 · 1V1 对决，单机也能玩',
      path: '/pages/index/index',
    };
  },

  /** 分享到朋友圈 */
  onShareTimeline() {
    return { title: '三国卡牌对战 · 吞食天地 1V1' };
  },

  onShow() {
    if (this.data.user && socket.connected && !this.data.loading) this.refreshTables();
  },

  onUnload() {
    (this._unsubs || []).forEach(fn => fn());
    socket.onStatusChange = null;
  },

  /** 把当前服务器地址同步到界面 */
  syncServerInfo() {
    const info = cfg.describe();
    this.setData({ serverLabel: info.label, serverTip: info.tip });
  },

  async bootstrap() {
    this.setData({ loading: true, error: '' });
    try {
      const res = await auth.login();
      this.setData({ user: res.user, mock: !!res.mock });
      await socket.connect();
      await this.refreshTables();
    } catch (e) {
      this.setData({ error: e.message || '登录失败，请重试' });
    } finally {
      this.setData({ loading: false });
      this.syncServerInfo();
    }
  },

  async refreshTables() {
    try {
      const r = await socket.emit('getTableList');
      if (r.ok) this.setData({ tables: this.decorate(r.data) });
    } catch (e) {
      console.warn('刷新大厅失败', e);
    }
  },

  decorate(list) {
    return (list || []).map(t => this.decorateOne(t));
  },

  decorateOne(t) {
    const seat = s => ({
      name: s.name,
      ready: !!s.ready,
      present: !!s.present,
      empty: !s.name,
      label: !s.name ? '空座' : s.present ? s.name : `${s.name}（掉线）`,
    });
    return {
      id: t.id,
      started: !!t.started,
      gameOver: !!t.gameOver,
      p1: seat(t.p1),
      p2: seat(t.p2),
      statusText: t.started ? (t.gameOver ? '已结束' : '对局中') : '等待中',
    };
  },

  async onSit(e) {
    const { table, slot } = e.currentTarget.dataset;
    if (this.data.sitting) return;
    this.setData({ sitting: true });
    try {
      const name = (this.data.user && this.data.user.nickname) || '';
      const r = await socket.emit('sitDown', { tableId: Number(table), slot, name });
      if (!r.ok) {
        tip.tip((r.data && r.data.error) || '入座失败');
        return;
      }
      wx.navigateTo({ url: `/pages/battle/battle?tableId=${table}&slot=${slot}` });
    } catch (err) {
      tip.err(err, '网络异常');
    } finally {
      this.setData({ sitting: false });
    }
  },

  /**
   * 服务器设置：内测时每人按自己电脑的局域网 IP 填一次，不用改代码重传体验版
   * 支持直接粘贴 http://x / https://x / wss://x/ws，会自动规整
   */
  onServerSettings() {
    const current = cfg.getHost();
    wx.showModal({
      title: '服务器地址',
      editable: true,
      content: current,
      placeholderText: '例：192.168.1.5:3000',
      confirmText: '保存',
      success: res => {
        if (!res.confirm) return;
        const input = String(res.content === undefined ? '' : res.content).trim();
        if (!input) {
          tip.tip('地址不能为空');
          return;
        }
        if (input === current) return;
        try {
          cfg.setHost(input);
        } catch (err) {
          tip.err(err, '地址格式不对');
          return;
        }
        this.applyServerChange();
      },
    });
  },

  /** 换服务器：断开旧连接、清掉旧 token（各服 JWT 不通用），重新登录 */
  applyServerChange() {
    socket.close();
    auth.logout();
    this.setData({ user: null, tables: [], error: '' });
    this.syncServerInfo();
    const info = cfg.describe();
    tip.tip(`已切换到 ${info.host}`);
    this.bootstrap();
  },

  onResetServer() {
    cfg.resetHost();
    this.applyServerChange();
  },

  /** 音效开关：打开时立刻响一声做预览 */
  onToggleSfx() {
    const on = sfx.toggleSfx();
    this.setData({ sfxOn: on });
    if (on) sfx.play('tap');
  },

  /** 音乐开关：大厅不放 BGM，对局里生效 */
  onToggleBgm() {
    const on = sfx.toggleBgm();
    this.setData({ bgmOn: on });
    tip.tip(on ? '对局中将播放音乐' : '已关闭音乐');
  },

  /** 单机：不进服务端，直接开本地引擎 */
  onSingle() {
    wx.navigateTo({ url: '/pages/battle/battle?mode=local' });
  },

  onRefresh() {
    this.refreshTables();
    haptic.light();
    tip.tip('已刷新');
  },

  onRecord() {
    wx.navigateTo({ url: '/pages/record/record' });
  },

  onRetry() {
    this.bootstrap();
  },
});
