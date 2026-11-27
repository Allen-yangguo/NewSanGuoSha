/**
 * 微信小程序登录路由 · 挂载到 /api/wx
 *
 *   POST /api/wx/login   { code, nickname?, avatar? }  → { ok, token, user, mock }
 *   GET  /api/wx/config                                 → { ok, mock }  客户端用来提示「当前为 mock 登录」
 */
import { Router, Request, Response } from 'express';
import { loginByWxCode } from './authService';
import { isWxMockMode } from './wx';

export function createWxRouter(): Router {
  const router = Router();

  router.get('/config', (_req: Request, res: Response) => {
    return res.json({ ok: true, mock: isWxMockMode() });
  });

  router.post('/login', async (req: Request, res: Response) => {
    const { code, nickname, avatar } = req.body || {};
    if (!code) return res.json({ ok: false, message: '参数错误' });
    const result = await loginByWxCode(String(code), { nickname, avatar });
    return res.json(result);
  });

  return router;
}
