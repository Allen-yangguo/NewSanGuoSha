/**
 * 小程序 WebSocket 客户端（对接服务端 server/transport/wsGateway.ts）
 *
 * 帧格式与服务端一致：
 *   发送 { e: 事件名, d: 载荷, a: ackId }
 *   收   { e, d }            业务推送
 *        { a, ok, data }     ack 回包
 *
 * 特性：token 鉴权、ack Promise 化、应用层心跳、断线指数退避重连、重连后自动恢复监听
 */
const cfg = require('./config');
const storage = require('./storage');
const { describeNetworkError } = require('./hint');

const HEARTBEAT_MS = 20000;
const ACK_TIMEOUT_MS = 8000;
const MAX_RECONNECT = 20;

class WxSocket {
  constructor() {
    this.task = null;
    this.connected = false;
    this.opened = null; // connect 的 Promise
    this.ackId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.reconnectCount = 0;
    this.manualClosed = false;
    /** 是否曾成功连接过（用于区分首连与重连） */
    this.everConnected = false;
    this.onStatusChange = null;
  }

  connect() {
    if (this.connected) return Promise.resolve();
    if (this.opened) return this.opened;

    const token = storage.getToken();
    if (!token) return Promise.reject(new Error('未登录'));

    this.manualClosed = false;
    this.opened = new Promise((resolve, reject) => {
      let settled = false;
      const fail = err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.opened = null;
        reject(err);
      };
      const timer = setTimeout(() => fail(new Error(describeNetworkError('timeout'))), 10000);

      // token 走 header，不拼在 URL 上（避免出现在日志与抓包记录里）
      const task = wx.connectSocket({
        url: cfg.wsUrl(),
        header: { Authorization: 'Bearer ' + token },
        timeout: 10000,
      });
      this.task = task;

      task.onOpen(() => {
        settled = true;
        clearTimeout(timer);
        this.connected = true;
        this.opened = null;
        this.reconnectCount = 0;
        this.everConnected = true;
        this.startHeartbeat();
        this.notifyStatus(true);
        resolve();
      });

      task.onMessage(res => this.handleMessage(res.data));

      task.onClose(() => {
        clearTimeout(timer);
        const wasConnected = this.connected;
        this.connected = false;
        this.opened = null;
        this.stopHeartbeat();
        this.rejectAllPending('连接已断开');
        this.notifyStatus(false);
        if (!wasConnected) {
          // 握手阶段就被关闭：token 失效、服务端未启动、端口不通等
          fail(new Error(describeNetworkError('连接被服务器关闭')));
        }
        if (!this.manualClosed) this.scheduleReconnect();
      });

      task.onError(res => {
        this.connected = false;
        this.stopHeartbeat();
        fail(new Error(describeNetworkError(res && res.errMsg)));
      });
    });
    return this.opened;
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    if (this.reconnectCount >= MAX_RECONNECT) return;
    const delay = Math.min(1000 * Math.pow(1.6, this.reconnectCount), 15000);
    this.reconnectCount += 1;
    console.log(`[WS] ${Math.round(delay)}ms 后第 ${this.reconnectCount} 次重连`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch(() => this.scheduleReconnect());
    }, delay);
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.sendRaw({ t: 'ping' });
    }, HEARTBEAT_MS);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (msg && msg.t === 'pong') return;
    if (msg && msg.a !== undefined) {
      const p = this.pending.get(msg.a);
      if (p) {
        this.pending.delete(msg.a);
        p.resolve({ ok: msg.ok, data: msg.data });
      }
      return;
    }
    if (msg && msg.e) {
      const list = this.handlers.get(msg.e);
      if (list) {
        for (const fn of list.slice()) {
          try {
            fn(msg.d);
          } catch (e) {
            console.error(`[WS] 处理 ${msg.e} 出错`, e);
          }
        }
      }
    }
  }

  sendRaw(obj) {
    if (!this.task || !this.connected) return false;
    this.task.send({ data: JSON.stringify(obj) });
    return true;
  }

  /** 注册推送监听（可重复注册同一事件） */
  on(event, handler) {
    const list = this.handlers.get(event) || [];
    list.push(handler);
    this.handlers.set(event, list);
    return () => this.off(event, handler);
  }

  off(event, handler) {
    const list = this.handlers.get(event) || [];
    this.handlers.set(event, list.filter(fn => fn !== handler));
  }

  clearHandlers() {
    this.handlers.clear();
  }

  /** 发事件并等 ack */
  emit(event, payload) {
    const id = this.ackId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${event} 响应超时`));
      }, ACK_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: r => {
          clearTimeout(timer);
          resolve(r);
        },
      });
      const ok = this.sendRaw({ e: event, d: payload, a: id });
      if (!ok) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error('连接未就绪'));
      }
    });
  }

  rejectAllPending(reason) {
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.resolve({ ok: false, data: { error: reason } });
    }
  }

  notifyStatus(connected) {
    if (typeof this.onStatusChange === 'function') this.onStatusChange(connected);
  }

  close() {
    this.manualClosed = true;
    this.opened = null;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.task) {
      try {
        this.task.close();
      } catch (e) {
        /* ignore */
      }
      this.task = null;
    }
    this.connected = false;
    this.everConnected = false;
  }
}

module.exports = new WxSocket();
