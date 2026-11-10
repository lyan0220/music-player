# Cloudflare Workers 音乐存储迁移实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将播放器部署到 Cloudflare Workers，并允许以 Wrangler 配置选择 R2 或 WebDAV，保留播放/API 功能且不依赖本地持久卷。

**Architecture:** 使用 Module Worker 路由 API 和 `/music/:filename`，Workers Static Assets 发布 `public/`。定义异步音乐存储契约，由 R2 binding 或 HTTPS WebDAV 实现。D1 保存管理员在界面选择的活动后端；`STORAGE_BACKEND` 是 D1 初始值/回退值。WebDAV 与管理员密码机密只由 Worker secrets 提供。

**Tech Stack:** JavaScript ES modules、Cloudflare Workers、Wrangler、R2 Workers API、D1、WebDAV PROPFIND/GET/HEAD/PUT/DELETE、Workers Static Assets。

## Global Constraints

- 默认兼容既有 API 路径和播放器使用方式。
- 音频读写必须流式处理；不可依赖 Worker 本地文件系统持久化或缓冲完整音频。
- 只操作活动后端；切换后端不迁移、不删除另一端文件。
- 浏览器不可读取/提交 WebDAV 密码、管理员密码或 R2 凭据。
- 未配置管理员密码时管理操作失败关闭；WebDAV 使用 HTTPS；URL 导入限制协议、校验重定向目标并拒绝私网目标。
- 用户确认仓库音乐仅为测试数据，可以移除，无需迁移。
- 不在本计划中声称已连接用户 Cloudflare 账户或完成线上部署。

---

## 文件职责图

| 路径 | 职责 |
|---|---|
| `src/index.js` | Workers fetch 入口、静态资源 fallback、API 路由分发 |
| `src/http.js` | 统一 JSON/错误响应、CORS、管理员鉴权、Range 解析与媒体头 |
| `src/storage/index.js` | 根据 D1 当前设置与 env fallback 选择 backend |
| `src/storage/r2.js` | R2 binding 的 list/get/put/delete |
| `src/storage/webdav.js` | WebDAV XML PROPFIND 与流式 HTTP 方法、错误映射 |
| `src/routes/music.js` | 兼容列表、下载、媒体、删除 API 的业务逻辑 |
| `src/routes/storage-settings.js` | 受保护的后端设置查询和更新 |
| `src/validation.js` | 音频名称、扩展、路径、远端 URL 和安全检查 |
| `migrations/0001_storage_settings.sql` | D1 活动后端单行设置表及初始化 |
| `wrangler.toml` | Worker、静态资源、R2/D1 bindings、环境变量 |
| `public/...` | 保留播放器；增加存储设置管理区与设置请求逻辑 |
| `package.json` | Wrangler 本地开发、部署和 migration 脚本 |
| `README.md` | Cloudflare 创建资源、绑定、secrets、部署和限制说明 |
| `tests/...` | Worker、storage adapter、range、security 与 UI API 行为验证 |

## Task 1: Worker 骨架与兼容路由

**Files:** Create `src/index.js`, `src/http.js`, `src/routes/music.js`, `src/validation.js`; Modify `package.json`, create `wrangler.toml`; preserve `public/` as static assets.

- [ ] 配置 ES module Worker entry、`assets.directory = "./public"`，assets binding 使用 `ASSETS`，`run_worker_first = ["/api/*", "/music/*", "/stats"]`。
- [ ] 把 Express 路由改写为标准 `fetch(request, env, ctx)` 与 Web `Response`；静态路径交给 ASSETS。
- [ ] 保持 `/api/music/list`、`/api/download`、`/api/delete/music`、`/music/:filename` 和 `/stats` 路径。
- [ ] 把 JSON、query/form 参数解析和错误响应集中到 http helper；配置合法 CORS OPTIONS。
- [ ] 运行 `npx wrangler dev --local`，确认 Worker 可启动并 `/` 返回播放器 HTML。

## Task 2: 存储契约和 R2 backend

**Files:** Create `src/storage/index.js`, `src/storage/r2.js`。

- [ ] 定义 `list({ cursor, limit }) -> { items: [{ key, size, uploaded, etag }], cursor }`、`head(key)`、`get(key, range?)`、`put(key, stream, metadata)`、`delete(key)`。
- [ ] R2 list 分页读取；只返回受支持扩展名对象。
- [ ] R2 put 接收 ReadableStream 并写音频 MIME/custom metadata；禁止先转换 ArrayBuffer。
- [ ] R2 get 将 `Range` 请求交给 binding 的 range 选项；head/get 取回 size、etag、uploaded 元数据。
- [ ] 增加 fake binding 驱动的测试，验证每个契约方法、分页和 stream 透传。

## Task 3: WebDAV backend

**Files:** Create `src/storage/webdav.js`, update `src/storage/index.js`。

- [ ] WebDAV 配置取 `WEBDAV_URL`、`WEBDAV_USERNAME`、`WEBDAV_PASSWORD`；启动请求前校验 URL 为 HTTPS 且无用户信息片段。
- [ ] PROPFIND Depth 1，解析有限 XML namespace 下的 href、getcontentlength、getlastmodified、resourcetype；分页由服务能力决定，若结果超过安全上限返回明确错误，不静默截断。
- [ ] 实现 HEAD/GET/Range GET/PUT/DELETE；Authorization 使用 Basic，PUT body 直传 ReadableStream 并启用 `duplex: "half"`（若 Workers runtime 支持要求）。
- [ ] XML 与 URL href 解码后只允许目标 collection 内单层音频文件名；拒绝路径越界和其他 host。
- [ ] 上游网络/状态码错误映射为稳定 API 错误；响应不包含认证头或上游响应正文。
- [ ] fake Fetch 测试 PROPFIND XML、Range header、流式 PUT 和 401/404/500 错误映射。

## Task 4: D1 设置和管理 API

**Files:** Create `migrations/0001_storage_settings.sql`, `src/routes/storage-settings.js`; update `src/index.js`, `src/storage/index.js`, `wrangler.toml`。

- [ ] migration 建立 singleton `app_settings`，`storage_backend` 限定 `r2`/`webdav`，初始化 `STORAGE_BACKEND` 的 schema 默认值为 `r2`。
- [ ] 读取设置优先使用 D1 值；初始值缺失时采用 env `STORAGE_BACKEND`，并在首次访问写入 D1。
- [ ] `GET /api/admin/storage` 返回 `activeBackend`、已配置 backend 列表和不含凭据的检查状态。
- [ ] `PUT /api/admin/storage` 校验密码与目标 backend 已配置，使用 D1 更新后端；错误不泄漏 secrets。
- [ ] 管理密码只接受 POST/PUT body 或 Authorization header；旧 delete URL password 暂时兼容，但文档建议迁移到 body。
- [ ] 测试未设置密码、密码错误、缺失 binding/secret、非法后端、切换持久化和 D1 读取失败。

## Task 5: 音乐 API、Range 与导入安全

**Files:** Update `src/routes/music.js`, `src/http.js`, `src/validation.js`。

- [ ] List 使用 storage pagination，输出既有 `{ total, data }` 和 `filename/url/size/extension/lastModified` 字段。
- [ ] 媒体 GET/HEAD 支持单一 Range（含 suffix range），错误 Range 返回 416 和 `Content-Range: bytes */size`；合法 Range 返回 206、准确长度、`Accept-Ranges` 和 `Content-Range`，body 流式返回。
- [ ] `/api/download` 校验 URL 仅 HTTP(S)，拒绝 localhost、私网、link-local、非公网 DNS 地址；每次 redirect 后重新校验 destination，限制 redirect 次数。
- [ ] 来源 body 流式传入后端；请求完成后才返回成功和兼容的 futureUrl；后端写入失败须返回错误并清理临时/部分对象（按 backend 能力实现安全策略）。
- [ ] 重复对象返回既有 warning/url 语义；名称仅有音频扩展名，无路径分隔符、控制字符及 traversal。
- [ ] Delete 保持单首/多首/all 语义，先通过后端列表找匹配对象，再分页安全删除；未设置管理员密码时拒绝操作。
- [ ] 测试 Range 边界、HEAD、重复导入、恶意 URL/redirect、错误 MIME/扩展、删除权限和 WebDAV/R2 错误。

## Task 6: 前端存储后端设置

**Files:** Modify `public/index.html`, `public/static/js/player.js` 或新增 `public/static/js/storage-settings.js`，必要时新增 CSS。

- [ ] 新增明确的管理员设置入口，显示 R2/WebDAV 当前后端与已配置状态。
- [ ] 切换前要求输入管理员密码；请求 PUT 管理 API，不在浏览器 localStorage 保存密码。
- [ ] 切换成功后重新拉取歌曲列表并显示成功；失败时显示通用错误，不展示服务端 secrets。
- [ ] 保持原播放器布局、播放控件和删除交互正常；设置 UI 对窄屏可操作。
- [ ] 手工验证无管理密码、错误密码、未配置 backend、切换成功后播放器刷新行为。

## Task 7: 删除旧服务器部署与测试音乐，补 Cloudflare 文档

**Files:** Modify `README.md`, `package.json`; delete `app.js`, `Dockerfile`, `music/` 测试音频文件（仅确认 music 目录内均为已授权删除的测试数据后执行）。

- [ ] npm scripts 增加 `dev`、`deploy`、`db:migrate:local`、`db:migrate:remote`。
- [ ] 文档列出 Worker 创建、R2 bucket 和 binding、D1 建库/migration、WebDAV secrets、管理员密码、dev/deploy 命令。
- [ ] 文档解释后端切换不迁移文件、URL 下载不是后台队列、Workers 上传限制、大文件流式限制和 WebDAV Range 条件。
- [ ] 删除旧 Docker/Express 本地卷部署说明和测试音乐目录；保留必要许可证及前端资源。
- [ ] 检查 git diff 与 README 路径/变量/命令是否一致。

## Task 8: 验收和最终审查

**Files:** Update test files and documentation only if verification finds issues.

- [ ] 执行项目测试、Wrangler dry-run/部署构建检查；若依赖安装需要网络，按环境授权流程处理。
- [ ] 使用 Worker 本地运行环境与模拟 R2/D1/Fetch 测试完整 API 和前端静态 fallback。
- [ ] 验证 R2 Range 与 WebDAV Range 两种播放路径、单/多/全量删除、D1 切换跨重启持久化。
- [ ] 扫描代码和构建产物中是否引用 fs、Express app.listen、硬编码 admin 密码或本地 music 持久目录。
- [ ] 整理已通过检查与未能在无 Cloudflare 账户环境验证的内容；不要把本地模拟称为线上部署。
