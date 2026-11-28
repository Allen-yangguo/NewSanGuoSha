# 微信小程序版 · 设计方案

| 项 | 内容 |
|---|---|
| 状态 | **已评审通过 · M1 联机 + M2 单机 + M3 完整对局界面（v0.4）** |
| 分支 | `feat/wechat-miniprogram` |
| 基线 | `main@d7f3bc7`（V6.2） |
| 日期 | 2026-11-28 |
| 目标 | 用户在微信里点开即玩，微信一键登录，与 Web 端账号 / 战绩互通 |

---

## 0. 结论先行

| 维度 | 判断 |
|---|---|
| 逻辑复用 | **高**。`assets/scripts/core/**`（3073 行）+ `localEngine.ts`（843 行）+ 协议类型（233 行）几乎原样可用 |
| UI 重写 | **必须**。`App.vue`（833 行）+ 10 个组件是 Vue + DOM + 内联 SVG，小程序没有 DOM，只能重写 |
| 后端改动 | **中等**。微信登录 + 用户表加字段 + 一条原生 WebSocket 通道（socket.io 客户端在小程序里跑不起来） |
| 能否上线 | **开发可立即开始，正式提审受资质约束**（第 1 节），建议先以「体验版」内测推进 |
| 工期 | MVP 约 **21 人日**（1 人全职，不含资质办理与审核等待） |

---

## 1. 前置条件与合规（先看这里，它决定这件事能做到哪一步）

微信对「游戏」类目是全平台资质要求最严的一档，且**不是先上线后补证**。逐项对照：

| 项 | 现状 | 要求 | 卡点 |
|---|---|---|---|
| 小程序账号 | 无 | 注册 + 微信认证（企业/个体工商户，约 300 元/年） | **阻塞发布** |
| 服务类目 | — | 必须选「游戏」；个人主体不开放该类的正式发布能力 | **阻塞发布** |
| 软件著作权 | 无 | 游戏类目必备材料，登记周期数周～数月 | **阻塞发布** |
| 工信部小程序备案 | 无 | 所有小程序强制备案，且需先有已备案域名 | **阻塞发布** |
| 游戏版号 | 无 | 含内购/虚拟支付必须；「卡牌对战」属深度品类，通常按需版号处理；纯广告变现的轻休闲才有豁免空间 | **阻塞商业化** |
| 已备案 HTTPS 域名 | 无固定域名 | 小程序 request/socket 合法域名必须 **https/wss + 443 端口 + 已备案**，不支持 IP 和自定义端口 | **阻塞真机联调** |
| 用户隐私保护指引 | 无 | mp 后台须配置（涉及登录、头像昵称） | 阻塞发布 |
| AppID / AppSecret | 无 | `wx.login` 必需 | **阻塞登录开发** |

**建议路径：**

1. **现在就能做**：注册小程序（个人主体也行）拿 AppID → 开发版 + 体验版（≤1000 名体验成员）真机可玩，完全绕开类目和版号
2. **同步办**：企业/个体户主体、软著、域名备案 —— 这三项是发布的前置，且有等待周期，越早启动越好
3. **发行方式决定版号**：只做无内购的对战、靠广告变现，可先谈豁免；一旦要卖道具，版号是硬门槛

> 换句话说：**代码今天就能写，能不能发是另一条线。** 评审时请顺便告诉我你的主体类型和是否已有域名，我好判断联调方案。

---

## 2. 技术路线（三选一）

| 路线 | 做法 | 逻辑复用 | UI 复用 | 主要代价 | 上线形态 |
|---|---|---|---|---|---|
| **A. 原生小程序**（推荐） | WXML/WXSS + TS，`core` 直接 import | ~100% | 0% | UI 全重写；内联 SVG 动画要改 | 小程序（游戏类目） |
| B. Taro 4 + Vue3 | 编译到小程序，复用 `.vue` | ~100% | 50~70% | CSS 子集、无内联 `<svg>`、动画重写、构建链多一层、调试体验差 | 同上 |
| C. 微信小游戏（Cocos） | 复用仓库里 `assets/scripts/cocos` 适配层 | ~100% | 0% | canvas 全量重画，工作量最大 | 小游戏（正规游戏发行） |

### 2.1 为什么是「小程序」而不是「小游戏」

这两者是**互斥的账号类型**（注册时确定，同一个 AppID 不能既是小程序又是小游戏），运行时、入口、UI 技术栈完全不同：

| | 小程序（本项目） | 小游戏 |
|---|---|---|
| 配置 | `compileType: miniprogram`，`app.json` + 页面 | `compileType: game`，单 `game.js` |
| 界面 | WXML/WXSS，系统渲染，flex/滚动/文本换行开箱可用 | 全 canvas 自绘（或 Cocos/Laya/Unity 导出） |
| 主包上限 | 2 MB | 4 MB |
| 触控 | `bindtap` / `catchtap` / 手势 | 只有 `wx.onTouchStart/Move/End` |
| 独有能力 | 原生导航栏、下拉刷新、分享卡片、页面栈 | **开放数据域**（好友头像昵称、好友排行、托管数据） |
| 广告 | 流量主 Banner / 激励视频 | 激励视频更成熟 |

小游戏真正独占、小程序拿不到的只有**开放数据域关系链**（好友排行榜、好友托管数据）。而本项目的排行榜是**服务端全局榜**（`/api/leaderboard?type=score|active`），不依赖关系链，这块需求小程序完全覆盖。

不转小游戏的四条理由：

1. **UI 成本**：大厅列表、结算六项明细、锦囊三选一弹层、手牌横向滚动、长文本换行——WXML 几十行的事，canvas 里要自己实现布局、滚动、裁剪与命中测试，等于重写整个表现层（现有 2683 行引擎产物之外还要再加一套 UI 框架）。
2. **合规不降反升**：小程序的游戏类目同样要版号；小游戏的游戏类目审核更严（休闲类也要版号），且需单独的游戏资质。转过去并不能绕开第 1 节那堆前置条件。
3. **性能不是瓶颈**：包体 636 KB、AI 用 `setTimeout` 分段思考（300~600 ms）不阻塞渲染。小游戏的优势是 60fps 全屏自绘，对回合制卡牌是负收益。
4. **音效动机已消失**：小游戏主包 4 MB 确实能直接塞下 Web 那套 2.8 MB 音效，但已用程序化合成压到 282 KB（见 12.1），这条不再成立。

> 只有在「主打好友排行 + 分享裂变」时，开放数据域才值得付出转形态的代价。纯对局玩法，小程序是更优解。

**推荐 A**，理由：

- 这个项目的 UI 是**卡片布局 + CSS 动画**，WXSS 能承接绝大部分；B 省下的那点 CSS，抵不过 Taro 的兼容坑和构建复杂度
- 原生小程序调试、真机预览、分包策略都最直接，出问题好定位
- 仓库里的 Cocos 适配层是 V1.0 时代的两张文件，早于当前引擎，C 路线实际上等于重做表现层，留到「要正式发行 + 商业化」时再评估

---

## 3. 总体架构与复用边界

```
┌──────────────────────────┐
│ 微信小程序（WXML/WXSS）  │
│  ├─ pages: 入口/对战/战绩 │
│  ├─ core/ 引擎（原样复用）│
│  └─ wx-socket 客户端      │
└───────────┬──────────────┘
            │ wss (443)
┌───────────▼──────────────┐        ┌──────────────────┐
│ nginx（备案域名 + 证书） │        │ 微信 jscode2session│
└───────────┬──────────────┘        └────────▲─────────┘
            │                                │
┌───────────▼────────────────────────────────┴─────────┐
│ Node 服务（现有 Express + Socket.IO）                 │
│  ├─ /api/wx/login  ← 新增（code → openid → JWT）      │
│  ├─ /socket.io     ← Web 端，不动                     │
│  ├─ /ws            ← 新增原生 WS 网关（小程序用）     │
│  ├─ transport/handlers.ts ← 由 server.ts 抽出，双通道共用 │
│  └─ data/*.json    ← 用户 / 战绩 / 等级（沿用）        │
└───────────────────────────────────────────────────────┘
```

复用边界（决定工作量）：

| 模块 | 行数 | 处理 | 说明 |
|---|---|---|---|
| `assets/scripts/core/**` | 3073 | **原样复用** | 纯 TS，无平台 API |
| `client/src/engine/localEngine.ts` | 843 | **复用**，小改 | 唯一外部依赖是 `soundManager`，抽成注入接口即可 |
| `client/src/types/protocol.ts` | 233 | **原样复用** | 128 个事件的类型定义前后端共用 |
| `client/src/store/gameStore.ts` | 938 | **改写** | 依赖 `vue` 的 `reactive/ref/watch`；事件分发逻辑保留，响应式层换成轻量实现 |
| `client/src/App.vue` + 10 组件 | 833 + ~2.5k | **重写** | DOM/内联 SVG/CSS 伪元素 |
| `client/src/audio/SoundManager.ts` | ~200 | **重写** | `AudioContext` → `wx.createInnerAudioContext` |

---

## 4. 微信登录

```
小程序                        Node 服务                      微信开放接口
  │  wx.login() → code          │                              │
  ├──────── POST /api/wx/login ─►                              │
  │                             ├── jscode2session ───────────►│
  │                             │◄── openid / unionid / session_key
  │                             ├─ 查 users.wx_openid
  │                             │   命中 → 取用户
  │                             │   未命中 → 建号（昵称「玩家xxxx」）
  │                             ├─ signToken(JWT, 7d)
  │◄── { token, user } ─────────┤
  ├─ setStorageSync('token')    │
  ├─ socket 握手 auth.token ───►│  （与现有 Web 端同一套校验）
```

关键约定：

- **session_key 永不下发**，AppSecret 只放服务端环境变量（`WX_APP_ID` / `WX_APP_SECRET`）
- 前端拿不到 openid，只拿 uid（沿用 `u<id>` 规则）
- token 过期或 401 → `wx.checkSession` 失败则静默 `wx.login` 重新换 token，用户无感
- 游客：先给临时身份（复用现有 guest 机制），点头像可一键升级为微信账号并继承战绩
- **手机号绑定放到二期**（`getPhoneNumber` 需企业主体），一期只做微信 + 游客

---

## 5. 服务端改造清单

| 项 | 内容 |
|---|---|
| 环境变量 | `WX_APP_ID`、`WX_APP_SECRET`（仅服务端） |
| `users` 表字段 | 新增 `wx_openid`（唯一索引）、`wx_unionid`、`avatar`、`login_type`；`phone` / `password_hash` 改为可空 |
| 新增接口 | `POST /api/wx/login`（code 换 token） |
| 复用接口 | `/api/auth/me`、`/api/auth/nickname`、战绩与排行榜接口不变 |
| JWT | 复用 `signToken`，payload 加 `loginType`，uid 规则不变 |
| 网络 | 新增 `/ws` 原生网关（第 6 节），`/socket.io` 保持服务 Web 端 |
| 数据兼容 | 老 `users.json` 直接可读：`wx_openid` 缺省为空，不影响手机号账号 |

风险提示：现在用 JSON 文件库，**多实例并发写会丢数据**。小程序阶段建议单实例部署 + 写入加锁 + 每日备份；量上来再迁 SQLite/Postgres（届时 `db.ts` 的接口不变，只换实现）。

---

## 6. 网络层：为什么必须加一条原生 WS 通道

- `socket.io-client` 依赖浏览器的 WebSocket/window，小程序没有 `window`；社区适配 `weapp.socket.io` 停在 2.x，与当前 server 4.8 协议不兼容
- 做法：把 `server/server.ts` 里的事件处理抽到 `server/transport/handlers.ts`，`socket.io` 与 `ws` 各写一层薄适配，**共用同一套 handler** —— 两端行为天然一致，Web 端零改动
- 帧格式（极简）：请求 `{ e: 'event', d: payload, a: ackId }`，回包 `{ a: ackId, ok, data }`
- 心跳 25s；断线重连指数退避；重连后复用现有「槽位恢复」逻辑（`localStorage` → `wx.setStorageSync`）

工作量：服务端 ~1.5 人日，客户端 ~1 人日。比硬啃社区适配器可控得多。

---

## 7. 小程序端结构

```
miniprogram/
├── app.ts / app.json / app.wxss
├── core/                    # 从 assets/scripts/core 同步（构建期拷贝）
├── pages/
│   ├── index/               # 登录 + 入口（单机 / 联机 / 战绩 / 设置）
│   ├── battle/              # 对战主界面（大厅、牌桌、结算同页切换）
│   └── record/              # 战绩与排行榜
├── components/
│   ├── game-card/  player-panel/  played-zone/
│   ├── entry/  lobby/  auth/
│   └── victory/  defeat/  guide/  music-btn/
├── utils/                   # wx-socket、音效（sfx.js / battle-sfx.js）、存储、格式化
├── assets/audio/            # 18 个音效 + 24s 循环 BGM（gen-audio.js 生成，约 282 KB）
└── package.json             # npm 构建 core 依赖
```

体积预算（主包上限 2 MB）：

| 内容 | 预估 | 策略 |
|---|---|---|
| 业务代码 + core + npm 产物 | ~400 KB | 直接打包 |
| 音效 + BGM（18 + 1 段，程序化合成） | ~282 KB | 直接打进主包（`miniprogram/assets/audio/`，`npm run gen:audio` 生成） |
| 图片 | ~0 | 图标用 WXSS 绘制或 base64（<10 KB 的才内联） |

---

## 8. 交互与适配要点

| 要点 | Web 现状 | 小程序做法 |
|---|---|---|
| 卡牌视觉 | CSS 渐变 / 阴影 / 伪元素 | WXSS 基本都支持，渐变 OK |
| 胜利/失败过场 | 内联 SVG path 形变 | 关键 2 个改 canvas 动画，其次降级为图片位移+缩放 |
| 绝杀闪光 | `radial-gradient` 叠加 | WXSS 支持径向渐变 |
| 音效 | Web Audio 实时合成 + mp3 双路 | `wx.createInnerAudioContext` 播包内 mp3，每类一个实例、按类型节流 |
| 手牌操作 | 横向滚动 + 拖拽出牌 | `scroll-view` + 触摸事件；**拖拽改为「点选→确认」**，命中率更高也更稳 |
| 安全区 | `env(safe-area-inset-*)` | 同 API，注意 rpx 换算 |
| 屏幕方向 | 响应式 | **建议锁竖屏**，卡片纵列排布，省一套布局 |

---

## 9. 里程碑（1 人全职估算）

| 阶段 | 内容 | 人日 | 验收标准 |
|---|---|---|---|
| M1 骨架 | 分支初始化、`core` 复用打通、微信登录闭环、`/ws` 通道连通 | 3 | 真机登录后能进大厅、收到房间状态 |
| M2 单机 | 单机 vs AI 全流程 + 卡牌/面板/出牌区组件 | 6 | ✅ 飞行模式下能完整打完一局（`npm run test:local` 无头验证） |
| M3 联机 | 房间/准备/出牌/结算/断线重连 | 7 | 两个微信号真机对战一局并正确结算战绩 |
| M4 打磨 | 过场动画、音效、战绩页、异常兜底、体验版上传 | 5 | 体验版可发内测，无阻断性 bug |
| **合计** | | **≈ 21** | |

不含：旁观、模拟玩家、管理后台、支付/广告。

---

## 10. 风险清单

| 风险 | 影响 | 对策 |
|---|---|---|
| 类目/版号卡审核 | 无法正式上线 | 先体验版内测；同步办软著 + 备案；发行方式定版号策略 |
| 没有备案域名 | 真机联调直接不通 | 尽早备案（国内主机即可），联调期可先用开发者工具「不校验合法域名」 |
| SVG 过场降级 | 观感变差 | 只重做胜利/失败两个关键动画，其余用 WXSS |
| JSON 库并发写 | 数据损坏 | 单实例 + 写锁 + 每日备份 |
| socket.io 兼容 | 联机不通 | 走原生 WS 网关，不依赖社区适配 |
| 微信登录需要 AppSecret | 拿不到就没法联调 | 先做 mock 登录（本地生成 token），AppID 到位后切换 |

---

## 11. 待你拍板（6 项）

| # | 决策 | 选项 | 我的建议 |
|---|---|---|---|
| 1 | 技术路线 | A 原生 / B Taro / C 小游戏 | **A** |
| 2 | 主体与账号 | 个人 / 个体工商户 / 企业；是否已有 AppID | 影响能否提审，个人主体只能体验版 |
| 3 | 首发形态 | 体验版内测 / 直接正式提审 | **先体验版** |
| 4 | 登录策略 | 仅微信 / 微信 + 手机号 / 保留游客 | **微信 + 游客**（游客可升级） |
| 5 | MVP 是否含联机 | 先单机 / 单机 + 联机 | **含联机**，否则丢掉核心玩法 |
| 6 | 音效资源 | CDN 托管 / 程序化合成压进主包 | **已落地：合成套装打进主包**（282 KB，免域名、免备案、离线可玩） |

---

## 12. 实施进度（M1 已完成）

| 步骤 | 状态 | 落地物 |
|---|---|---|
| 分支 | ✅ | `feat/wechat-miniprogram` |
| 双通道传输层 | ✅ | `server/transport/wsGateway.ts`、`server/transport/types.ts`（`createFanout`），`server.ts` 改为命名函数 `handleConnection` 并接入 fanout，Web 端 socket.io 行为不变 |
| 微信登录 | ✅ | `server/auth/wx.ts`（真实 `jscode2session` + 未配 Key 时 mock）、`server/auth/wxRoutes.ts`（`POST /api/wx/login`、`GET /api/wx/config`） |
| 用户表 | ✅ | `users` 增 `wx_openid` / `wx_unionid` / `avatar` / `login_type`，旧数据自动补 `login_type` |
| 小程序骨架 | ✅ | `miniprogram/`（index 大厅 / battle 对局 / record 排行榜 + game-card 组件 + wx-socket 客户端） |
| 端到端验证 | ✅ | `npm run test:wx`：地址解析 9 项 + 登录 → 鉴权 → 入座 → 开局 → 出牌 → 断线重连 24 项，全通过 |
| 服务器地址运行时可切 | ✅ | `miniprogram/utils/config.js` 读 storage，大厅底部可改地址；`http/https/ws/wss` 与局域网 IP 自动识别；`npm run lan` 打印本机局域网地址 |
| 联机地址适配 | ✅ | 内测走局域网 IP（微信官方豁免，无需备案、无需开调试）；线上填已备案域名自动切 wss |
| token 传输 | ✅ | 小程序端改为 `Authorization: Bearer` header，不再拼在 URL；服务端 header/query 双兼容 |
| 对局界面（完整版） | ✅ M3 | 锦囊三选一弹层（缺/残/急按血量与阶段解锁）、桌面出牌区、魅惑/伤害效果飘字、胜负过场（胜/败/和 + 光晕 + 金片）、结算面板（双方总分 + 六项明细 + 再来一局）；展示逻辑抽到 `miniprogram/utils/battle-view.js`，配 74 项单测 |
| 引擎复用（单机） | ✅ M2 | `npm run sync:core` 用 esbuild 把 core + localEngine 打成 `miniprogram/core/localEngine.js`（约 100 KB，target es2017）；大厅「单机对战」直接跑本地引擎，断网可玩；`npm run test:local` 无头跑完整一局人机 |
| 音效系统 | ✅ | `scripts/mp/gen-audio.js` 程序化合成 18 个音效 + 24s 循环 BGM（纯 Node + ffmpeg，产物入库）；`miniprogram/utils/sfx.js` 负责播放/节流/静音/BGM 生命周期；`utils/battle-sfx.js` 让联机事件与引擎的 `sfxForCard` 同口径；大厅与对局页各有开关；`npm run test:wxsfx` 22 项 |
| 小程序原生能力 | ✅ | 自定义导航栏（合并原顶栏，省一行）、屏幕常亮、震动反馈、返回拦截、分享、下拉刷新、版本更新、网络状态；`utils/tip.js` 分级提示 + `utils/haptic.js` 触感；`npm run test:wxnative` 9 项 |
| 体验版上传 | ⏳ | 需要 AppID 与开发者工具 |

### 12.1 音效：为什么没有沿用 Web 端那套 mp3

Web 端的 15 个 mp3 + bgm.wav 共 2.8 MB，超过主包 2 MB 上限；走 CDN 又要备案域名 + 配 downloadFile 白名单（内测阶段纯属给自己加门槛）。而小程序音效全是 0.2~2 s 的点音，**重新合成一份更小的**比搬运更划算：

| 方案 | 体积 | 前置条件 | 离线单机 | 结论 |
|---|---|---|---|---|
| 搬运 Web mp3 进主包 | 2.8 MB | 无 | ✅ | ❌ 超限 |
| 走 CDN | 0 | 备案域名 + 白名单 | ❌ | ❌ 内测期不划算 |
| 压进分包 | ~700 KB | 分包异步加载，播放前可能未下载 | 部分 | ⚠️ 音画不同步 |
| **程序化合成压主包** | **282 KB** | 无 | ✅ | ✅ 采用 |

音色按三国题材重做，不是 Web 那套的降采样：古筝拨弦用 Karplus-Strong 延迟线、编钟用非谐和泛音簇、甲片撞击用高频簇 + 瞬态、刀风用噪声过扫频带通、战鼓用正弦下滑。生成器固定随机种子，同样代码产出同样字节，方便入库和 review。

运行时要点：
- **每类一个 `InnerAudioContext`**（懒创建 + `warmup` 预热），同类 50~160 ms 节流——出牌事件与伤害事件几乎同时到，靠节流避免叠音爆音
- 包内路径失败先换相对路径重试一次，再失败标记该音效损坏，不反复重试拖慢对局
- `setInnerAudioOption({ obeyMuteSwitch: true })`：用户按了静音键就该安静
- BGM 只在对局页放：`onLoad/onShow` 起，`onHide` 挂起（保留进度），`onUnload` 停；来电中断走 `onAudioInterruptionBegin`
- 开关分别持久化（`sgsSfx` / `sgsBgm`）

### 12.2 用上了哪些原生能力，哪些故意不用

小程序的价值一半在组件，一半在这些「只有宿主才做得到」的能力上。逐条过了一遍，凡是能和 Web 端体验拉开差距的都接了：

| 能力 | 用在哪 | 为什么不用「自绘/第三方」 | 不支持时 |
|---|---|---|---|
| `navigationStyle: custom` + `getMenuButtonBoundingClientRect` | 对局页导航行：`‹ 返回 / 连接点 / 桌 3 · 第 5 回合 / 牌库 45 / 音` | 原生标题栏只能写「对局」，回合与牌库还得再占一行；合并后白得 64rpx 给手牌区。高度按胶囊上下留白反推，不写死 44px | 回退 44px 行高 |
| `wx.setKeepScreenOn` | 进对局常亮，离开恢复 | 等对手出牌可能十几秒，息屏就断了节奏 | 静默跳过 |
| `wx.vibrateShort` | 受击 heavy、轮到我方 light、结算 heavy | 静音/口袋场景唯一的反馈通道；跟随音效开关，关音效就不震 | `fail` 吞掉 |
| `wx.enableAlertBeforeUnload` | 对局中拦返回/侧滑 | 侧滑手势不经过页面事件，自绘弹层拦不住；结算与开局前自动放行 | 静默跳过 |
| `open-type="share"` + `onShareAppMessage` | 结算面板「晒战绩」、大厅「邀友」 | 原生按钮直接唤起转发面板，不用先调 API 再兜底 | 无 |
| `enablePullDownRefresh` | 战绩/排行榜 | 榜单实时变动，手势比找按钮自然 | 无 |
| `wx.getUpdateManager` | 启动检查新版本 | 体验版迭代频繁，用户不会主动杀进程 | 静默跳过 |
| `wx.onNetworkStatusChange` | 断网/恢复提示 | WS 心跳要 20s 才判定掉线，这期间玩家只觉得「点了没反应」；网络事件近乎即时 | 静默跳过 |
| `wx.showModal`（editable） | 大厅改服务器地址 | 内测期改地址不用重传体验版 | 无 |

**明确不做的几项**（评估过，收益不抵成本）：

- **Worker 跑引擎**：AI 决策是 `setTimeout` 分段 + 单步计算，实测不阻塞渲染；搬进 Worker 要处理结构化克隆与状态同步，风险大于收益。
- **canvas 战绩分享图**：要自绘字体、排版、二维码，还得处理 `canvasToTempFilePath` 的时机；先用「原生分享 + 文案带比分」覆盖。
- **`wx.showActionSheet` 替锦囊弹层**：它只能显示一行文本，而锦囊候选要带 `desc`（「八卦阵 · 抵挡一次攻击」），信息量不够。
- **`chooseAvatar` + `type="nickname"`**：需要服务端加资料更新接口与内容安全检测，等有正式 AppID 再做。
- **`wx.getSystemInfoSync`**：已废弃，统一用 `getWindowInfo`，并对老基础库做回退。

### 12.3 联机地址的三种形态

微信对小程序网络有硬性限制：域名必须 https/wss 且已 ICP 备案，不能填 IP 或 localhost；但**局域网 IP 自基础库 2.4.0 起被豁免**。据此确定三档：

| 形态 | 地址 | 适用 | 门槛 |
|---|---|---|---|
| 本机调试 | `127.0.0.1:3000` | 开发者工具 | 勾「不校验合法域名」 |
| 局域网内测 | `192.168.x.x:3000` | 真机 / 体验版，同一 Wi-Fi | 无（官方豁免，不必开调试） |
| 线上 | `game.example.com` | 体验版对任意用户、正式版 | ICP 备案 + 后台配 socket 合法域名 + 证书 |

补充两点易踩的坑：`zeabur.app` 这类默认二级域名未备案，填不进小程序后台；把已备案域名 CNAME 到境外节点会导致备案与实际接入不一致，存在被注销风险。免备案的正路是微信云托管（`connectContainer` 支持 WebSocket，官方文档明确无需配置通讯域名）。

实施中发现并顺手修正的两处文档错误：初始血量实为 **8 / 上限 12**（README 原写 6/10）；引擎测试项数随随机牌序在 90~92 浮动（原写死 92）。
