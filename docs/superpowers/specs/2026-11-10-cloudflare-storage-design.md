# Cloudflare Workers 与可选音乐存储设计

## 目标

将在线音乐播放器迁移到 Cloudflare Workers，部署时可选择 Cloudflare R2 或 WebDAV 保存音乐。运行中的 Worker 不依赖容器或本地持久卷。现有仓库测试音乐不迁移，并从部署产物中移除。

## 当前实现

`app.js` 是 Express 长期运行服务，`music/` 本地目录同时承担歌曲存储和列表索引。上传下载、播放 Range、列表扫描、批量删除均直接使用 Node 文件系统。前端位于 `public/`，调用 `/api/music/list`、`/api/download`、`/api/delete/music` 和 `/music/:filename`。

## 方案

以 Cloudflare Workers Module Worker 为运行入口，静态播放器由 Workers Static Assets 发布。将存储操作收敛为统一接口，并实现两个后端：

- **R2**：由 Worker 环境中的 R2 Bucket binding 提供对象存取、列表、删除和范围读取。
- **WebDAV**：由 Worker 使用 HTTPS、Fetch 和流式请求访问配置的 WebDAV 服务，凭据放在 Worker secrets。

`STORAGE_BACKEND` 部署变量确定当前后端，使用 `r2` 或 `webdav`。管理界面可在已配置可用后端中切换；当前选择保存在 D1。若 D1 尚未设置，则采用 `STORAGE_BACKEND` 默认值。后端配置与凭据均不由浏览器提交或读取；管理 API 只暴露可选后端、当前选择和无敏感信息的连接状态，并受管理员密码保护。R2 凭据不需要暴露，WebDAV URL、用户名与密码只保存在 Worker secrets/vars 中。

## 数据流与行为

- **播放**：`GET /music/:filename` 解析当前后端对象，支持单一 byte range、`206`、`Content-Range`、`416` 及正确的 MIME、长度和缓存头。存储适配层负责向后端取对象/范围并流式返回，避免将完整音频缓冲进 Worker 内存。
- **列表**：`GET /api/music/list` 使用后端分页枚举对象，返回兼容现有前端的文件名、URL、大小、扩展名和修改时间。
- **导入**：保留 `GET /api/download?url=...&name=...` 的参数与结果大体兼容；Worker 在同一请求生命周期中从来源 URL 流式拉取并写到选定后端后再响应，验证扩展名、名称、来源协议及重复对象。失败时返回明确错误，不提前谎报成功。
- **删除**：保留现有 POST 路由、密码校验、按歌名批量删除和 `all=true` 行为。分页枚举匹配对象，安全删除，不跨后端删除。
- **管理**：新增读取和设置存储后端的受保护 API，管理界面仅展示后端选项、选中状态和连接状态。切换只改变活动后端，不复制或删除任一后端的数据。
- **静态资源**：`public/` 由 Workers Static Assets 发布；音乐对象不进入静态资源构建包。

## 配置与安全

配置使用 Wrangler 配置文件声明 Worker、兼容日期、静态资源目录、R2 binding 和 D1 binding。敏感 WebDAV 凭据及管理员密码通过 Worker secret 设置。删除现有默认弱口令 `admin` 行为：未配置管理员密码时管理操作失败关闭。WebDAV 地址限制为 HTTPS；导入 URL 仅允许 HTTP(S)，并校验重定向目标，避免把 Worker 变成任意内网请求代理。文件名仅允许受支持音频扩展名，并对 URL 编码和路径分隔符做严格验证。

D1 只保存一条活动存储后端配置，不保存音乐目录索引；音乐列表以所选后端为准。D1 migration 初始化该配置，并由部署默认值回退。若管理 API 的管理员密码继续以查询参数兼容旧调用，应同时支持 POST body，并在文档中推荐 body，避免凭据进入 URL 日志。

## 限制和错误处理

大文件导入必须使用流，不将完整响应读入内存。用户浏览器直接上传受 Cloudflare 请求体上限约束，第一阶段保留来源 URL 导入，不实现浏览器上传或分段上传。WebDAV 服务须支持 PROPFIND 列表、GET/HEAD、PUT、DELETE；播放 Range 优先尝试 Range GET，无法满足时 Worker 可代理完整响应并明确不支持拖动，部署检查/连接状态应报告该能力。网络失败、认证失败、对象不存在、无效 Range、后端未配置均映射为稳定 HTTP 状态，不回显密钥或上游敏感响应。

下载来源和 WebDAV 均有 SSRF 风险：拒绝 loopback、私网、link-local、非 HTTP(S) 地址和重定向到禁止目标；不得允许客户端借下载 API 访问内网服务。

## 兼容与迁移

保持播放器现有 API 路径和列表字段兼容。旧的 Docker/Express 本地磁盘部署说明更新为 Cloudflare 部署说明；可删除不再使用的 Express 服务文件及容器部署文件，但由实施阶段根据依赖和发布方式确定删除范围。测试音乐从仓库和 Worker 上传包中移除。旧 `music/` 文件不自动迁移，用户确认其为测试数据且可移除。

## 验收标准

1. Wrangler 可本地启动 Worker 与静态播放器，构建产物不依赖 Express server 或 Node 本地文件存储。
2. 通过相同存储契约分别操作 R2 和 WebDAV：导入、列表、HEAD/GET/Range 播放、重复检测、单首/多首/全量删除。
3. 管理界面可在已配置的 R2/WebDAV 后端间切换，D1 持久保存选择；重启/重新部署后选择仍有效。
4. 未配置管理员密码、无效密码、危险导入目标、路径穿越、失效 Range、存储端认证错误均安全失败。
5. 前端播放器的列表、播放和删除流程可用，原 API 响应主要字段保持兼容。
6. README 提供 Cloudflare 部署步骤、R2/WebDAV 两套配置说明、D1 初始化、secrets 设置和限制说明。
7. 按仓库允许的命令完成针对性验证，并记录结果；不声称已在真实 Cloudflare 账户端部署。
