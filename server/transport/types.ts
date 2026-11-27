/**
 * 传输层抽象 · 让同一套业务处理器同时服务两种通道
 *  - socket.io：Web 端（浏览器），行为保持不变
 *  - 原生 WebSocket：小程序端（无 window / 无 DOM，socket.io-client 不可用）
 *
 * ClientConn 只覆盖业务代码实际用到的 socket.io 接口子集：
 *   id / data / handshake / on / join / leave / emit
 */

export interface IOAdapter {
  /** 向单个连接 id 或房间名广播 */
  to(target: string): { emit(event: string, data?: any): void };
  /** 向所有连接广播 */
  emit(event: string, data?: any): void;
}

export interface ClientHandshake {
  address?: string;
  query?: Record<string, any>;
}

export interface ClientConn {
  id: string;
  data: Record<string, any>;
  handshake: ClientHandshake;
  on(event: string, handler: (...args: any[]) => void): void;
  join(room: string): void | Promise<void>;
  leave(room: string): void | Promise<void>;
  emit(event: string, ...args: any[]): void;
}

/** 把 socket.io 与原生 WS 合成一个广播出口 */
export function createFanout(primary: IOAdapter, secondary: IOAdapter): IOAdapter {
  return {
    to(target: string) {
      const a = primary.to(target);
      const b = secondary.to(target);
      return {
        emit(event: string, data?: any) {
          a.emit(event, data);
          b.emit(event, data);
        },
      };
    },
    emit(event: string, data?: any) {
      primary.emit(event, data);
      secondary.emit(event, data);
    },
  };
}
