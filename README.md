# Cloudflare 音乐播放器

在线音乐播放器，运行于 Cloudflare Workers，音乐可保存到 Cloudflare R2 或自有 WebDAV。应用不依赖容器持久卷。支持 MP3、WAV、FLAC、M4A。

## 功能与存储选择

部署时配置 `STORAGE_BACKEND` 为 `r2`（默认）或 `webdav`。播放器的“歌曲管理 → 音乐存储”可以切换到已配置的后端；当前选项保存在 D1。切换只改变正在使用的后端，不复制或删除另一端的文件。测试音乐不会随部署迁移。

| 后端 | 配置 | 要求 |
|---|---|---|
| R2 | Wrangler 中 `MUSIC_BUCKET` binding | 首次部署时由 Wrangler 自动创建 bucket |
| WebDAV | secrets `WEBDAV_URL`、`WEBDAV_USERNAME`、`WEBDAV_PASSWORD` | HTTPS；支持 PROPFIND、HEAD、GET、PUT、DELETE。服务器应支持 Range GET 才能拖动播放进度 |

WebDAV 文件保存在 `WEBDAV_URL` 下的 `music-player/` 子目录中，首次使用时自动创建。原来直接放在 `WEBDAV_URL` 目录中的文件不会自动搬迁，也不会显示在播放器列表；如需继续使用，请手动移入 `music-player/`。

管理员密码必须配置为 Worker secret `ADMIN_PASSWORD`。未配置时管理操作失败关闭。不要把密码放到 URL；删除 API 兼容旧查询参数，但建议在 POST JSON body 中传入。

## 部署（Cloudflare Workers Builds）

需要 Node.js 与 npm。此分支使用 Cloudflare Worker `music-player`。`wrangler.toml` 只声明 D1/R2 binding，不硬编码账户中的数据库 ID、数据库名或 bucket 名；Wrangler 首次部署时会自动创建资源，生成的资源可在 Cloudflare Dashboard 查看。部署无需按账户修改 `wrangler.toml` 或 `package.json`。

### 首次配置与引导

1. 在 Cloudflare Dashboard 创建名为 `music-player` 的 Worker。部署前确认账户中没有同名 Worker，避免更新到其他项目。
2. 在 Worker **Settings → Variables and Secrets** 中设置运行时 secret `ADMIN_PASSWORD`。使用 WebDAV 时也设置 `WEBDAV_URL`、`WEBDAV_USERNAME` 和 `WEBDAV_PASSWORD`。不要把这些值放入仓库或 Build variables。使用 R2 时保持 `STORAGE_BACKEND = "r2"`；使用 WebDAV 时改为 `"webdav"`。
3. 在 Worker **Settings → Builds** 连接此 GitHub 仓库。连接时 Cloudflare 可能默认选择仓库的 `main` 分支；保存连接后，在 **Settings → Build(s) → Branch control** 将 Production branch 改为 `cf-deploy` 并保存。若分支列表中没有 `cf-deploy`，先确认该分支已推送到 GitHub。
4. 设置构建选项：
   - Root directory：仓库根目录
   - Build command：留空
   - Deploy command：首次使用 `npm run deploy:bootstrap`
   - 关闭 Preview deployments，直到为预览配置独立资源和 secrets。
5. 连接仓库不会自动构建连接前已有的提交。保存分支和构建设置后，向 `cf-deploy` 推送一个新 commit 以触发首次 Build。
6. 等首次 Build 成功后，将 Deploy command 改为 `npm run deploy:production`。这是一次性的 Dashboard 设置调整，后续无需改源码或部署命令。

Bootstrap 会先部署 Worker，以便 Wrangler 创建并绑定 D1 和 R2，然后应用远程 D1 migrations。首次部署到 migration 完成之间，Worker 可能暂时还不能正常处理依赖数据库的请求；等首次 Build 成功后再分享 Worker 地址。若 migration 失败，资源和 Worker 已创建，修复问题后重新运行 bootstrap。

Cloudflare Workers Builds 管理部署授权；不要在仓库中保存 Cloudflare API token。

### 后续自动部署

配置完成后，推送到 `cf-deploy` 会触发生产部署。`npm run deploy:production` 会先运行 `npm run db:migrate:remote`，再运行 `npm run deploy`；迁移失败时不会继续部署。D1 migrations 在 Worker 代码发布前生效，新增 migration 应兼容当前仍在运行的版本。

本地开发：

```sh
npm run db:migrate:local
npm run dev
```

## API

- `GET /api/music/list`：列出当前活动存储后端中的曲目。
- `GET /api/download?url=<音频URL>&name=<可选曲名>`：从 HTTP(S) 来源下载并流式写入当前后端。成功后返回播放地址；不是后台队列。
- `GET /music/<文件名>`：播放音乐，支持单一 byte Range 和 HEAD。
- `POST /api/delete/music`：删除歌曲。JSON body 示例：`{"password":"…","names":"歌曲名"}`、`{"password":"…","names":"曲名一,曲名二"}` 或 `{"password":"…","all":true}`。
- `GET /api/admin/storage`：查看活动后端和已配置后端（不含凭据）。
- `PUT /api/admin/storage`：JSON body `{"password":"…","backend":"webdav"}`，切换活动后端。
- `GET /stats`：当前 Worker 实例的流量计数，不是跨实例持久统计。

## 限制

- Cloudflare 请求体大小依账户计划限制；浏览器文件上传未实现。大文件可用 URL 导入，数据以流方式处理。
- URL 导入限制 HTTP(S)，拒绝常见本地/私网 IP 和本地主机名，并复检最多 4 次重定向。Worker 标准 Fetch 不提供 DNS pinning，因此不要把下载接口暴露给不受信任用户。
- WebDAV 的服务器实现各有差异；需确认 PROPFIND XML 与音频 Range GET 可用。无 Range 支持的服务可能不能拖动进度。
- D1 保存单一活动后端。切换后另一后端文件仍留在那里，须切回相应后端才能看到。
- 仓库不再包含 `music/` 测试音乐、Express 服务器或 Docker 持久卷部署配置。
