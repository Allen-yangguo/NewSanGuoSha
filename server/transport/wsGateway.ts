/**
 * 原生 WebSocket 网关（小程序端专用）
 *
 * 为什么需要它：socket.io-client 依赖浏览器的 WebSocket/window，小程序没有 window，
 * 社区适配（weapp.socket.io）停留在 2.x、与 server 4.8 协议不兼容。
 * 这里用 ws 起一条独立通道，把消息翻译成与 socket.io 一致的 (payload, ack) 语义，
 * 复用同一份业务处理器，Web 端完全不受影响。
 *
 * 帧格式（极简 JSON）
 *   客户端 → 服务端：{ e: '事件名', d: 载荷, a: ackId }
 *   服务端 → 客户端：{ e: '事件名', d: 载荷 }       业务推送
 *                   { a: ackId, ok: true, data: {} }  ack 回包
 */
import * as http from 'http';
import { randomBytes } from 'crypto';
import { WebSocketServer, WebSocket, RawData } from 'ws';
import type { ClientConn, IOAdapter } from './types';

interface WsClient extends ClientConn {
  socket: WebSocket;
  rooms: Set<string>;
  handlers: Map<string, Array<(...args: any[]) => void>>;
  alive: boolean;
}

export interface WsGatewayOptions {
  server: http.Server;
  /** 默认 /ws */
  path?: string;
  /** 复用现有 JWT 校验 */
  verifyToken: (token: string) => any | null;
  /** 连接建立后交给业务层注册事件 */
  onConnection: (conn: ClientConn) => void;
  /** 心跳间隔，默认 25s */
  heartbeatMs?: number;
}

export interface WsGateway extends IOAdapter {
  clientCount(): number;
  close(): void;
}

function send(socket: WebSocket, payload: Record<string, any>): void {
  if (socket.readyState !== WebSocket.OPEN) return;
  try {
    socket.send(JSON.stringify(payload));
  } catch {
    /* 连接已断开，忽略 */
  }
}

export function createWsGateway(opts: WsGatewayOptions): WsGateway {
  const path = opts.path || '/ws';
  const heartbeatMs = opts.heartbeatMs ?? 25000;
  const clients = new Map<string, WsClient>();
  const wss = new WebSocketServer({ noServer: true });

  // 只接管 /ws 的 upgrade，其余（/socket.io/）原样放过
  const onUpgrade = (req: http.IncomingMessage, socket: any, head: Buffer) => {
    let url: URL;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch {
      return;
    }
    if (url.pathname !== path) return;

    const header = (req.headers.authorization || '') as string;
    const token = url.searchParams.get('token') || (header.startsWith('Bearer ') ? header.slice(7) : '');
    const payload = token ? opts.verifyToken(token) : null;
    if (!payload) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, ws => {
      (wss.emit as any)('connection', ws, req, payload);
    });
  };
  opts.server.on('upgrade', onUpgrade);

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage, authPayload: any) => {
    const id = `wx_${randomBytes(6).toString('hex')}`;
    const client: WsClient = {
      id,
      data: { auth: authPayload },
      handshake: { address: req.socket.remoteAddress || '', query: {} },
      socket: ws,
      rooms: new Set<string>(),
      handlers: new Map(),
      alive: true,
      on(event, handler) {
        const list = client.handlers.get(event) || [];
        list.push(handler);
        client.handlers.set(event, list);
      },
      join(room) {
        client.rooms.add(room);
      },
      leave(room) {
        client.rooms.delete(room);
      },
      emit(event, ...args) {
        send(ws, { e: event, d: args.length > 1 ? args : args[0] });
      },
    };
    clients.set(id, client);

    ws.on('pong', () => {
      client.alive = true;
    });

    ws.on('message', (raw: RawData) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      // 应用层心跳（小程序端定时发，不依赖 ws 协议层 ping）
      if (msg?.t === 'ping') {
        send(ws, { t: 'pong' });
        return;
      }
      const event = msg?.e;
      if (typeof event !== 'string') return;

      const ackId = msg.a;
      const ack = (ok: boolean, data?: any) => {
        if (ackId !== undefined) send(ws, { a: ackId, ok, data });
      };
      const list = client.handlers.get(event) || [];
      if (list.length === 0) {
        ack(false, { error: `未知事件：${event}` });
        return;
      }
      for (const handler of list) {
        try {
          // 与 socket.io 一致：处理器统一以 (payload, ack) 调用，payload 缺省为 undefined
          handler(msg.d, ack);
        } catch (e) {
          console.error(`[WS] 事件处理异常 ${event}:`, e);
          ack(false, { error: '服务器内部错误' });
        }
      }
    });

    ws.on('close', () => {
      clients.delete(id);
      const list = client.handlers.get('disconnect') || [];
      for (const handler of list) {
        try {
          handler('transport close');
        } catch (e) {
          console.error('[WS] disconnect 处理异常:', e);
        }
      }
    });

    ws.on('error', () => {
      /* 交由 close 统一清理 */
    });

    try {
      opts.onConnection(client);
    } catch (e) {
      console.error('[WS] 连接初始化失败:', e);
      ws.close();
    }
  });

  const heartbeat = setInterval(() => {
    for (const client of clients.values()) {
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      try {
        client.socket.ping();
      } catch {
        /* 忽略 */
      }
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  return {
    to(target: string) {
      return {
        emit(event: string, data?: any) {
          for (const client of clients.values()) {
            if (client.id === target || client.rooms.has(target)) send(client.socket, { e: event, d: data });
          }
        },
      };
    },
    emit(event: string, data?: any) {
      for (const client of clients.values()) send(client.socket, { e: event, d: data });
    },
    clientCount() {
      return clients.size;
    },
    close() {
      clearInterval(heartbeat);
      opts.server.off('upgrade', onUpgrade);
      for (const client of clients.values()) client.socket.close();
      clients.clear();
      wss.close();
    },
  };
}
