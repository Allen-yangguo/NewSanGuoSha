const { request } = require('../../utils/request');

Page({
  data: {
    type: 'score',
    rows: [],
    loading: true,
    error: '',
  },

  onLoad() {
    this.load();
  },

  /** 原生下拉刷新：排行榜是实时变动的，手势比找「刷新」按钮自然 */
  async onPullDownRefresh() {
    await this.load();
    if (typeof wx.stopPullDownRefresh === 'function') wx.stopPullDownRefresh();
  },

  async load() {
    this.setData({ loading: true, error: '' });
    try {
      const res = await request({ url: `/api/leaderboard?type=${this.data.type}`, auth: false });
      this.setData({ rows: res.data || [] });
    } catch (e) {
      this.setData({ error: e.message || '加载失败' });
    } finally {
      this.setData({ loading: false });
    }
  },

  onSwitch(e) {
    const type = e.currentTarget.dataset.type;
    if (type === this.data.type) return;
    this.setData({ type }, () => this.load());
  },
});
