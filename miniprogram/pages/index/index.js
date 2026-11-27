const auth = require('../../utils/auth');
const socket = require('../../utils/socket');

Page({
  data: {
    loading: true,
    error: '',
    user: null,
    mock: false,
    tables: [],
    sitting: false,
  },

  onLoad() {
    this._unsubs = [];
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
    this.bootstrap();
  },

  onShow() {
    if (this.data.user && socket.connected && !this.data.loading) this.refreshTables();
  },

  onUnload() {
    (this._unsubs || []).forEach(fn => fn());
    socket.onStatusChange = null;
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
        wx.showToast({ title: (r.data && r.data.error) || '入座失败', icon: 'none' });
        return;
      }
      wx.navigateTo({ url: `/pages/battle/battle?tableId=${table}&slot=${slot}` });
    } catch (err) {
      wx.showToast({ title: err.message || '网络异常', icon: 'none' });
    } finally {
      this.setData({ sitting: false });
    }
  },

  onRefresh() {
    this.refreshTables();
    wx.showToast({ title: '已刷新', icon: 'none' });
  },

  onRecord() {
    wx.navigateTo({ url: '/pages/record/record' });
  },

  onRetry() {
    this.bootstrap();
  },
});
