# Cloudflare 音乐播放器

在线音乐播放器，运行于 Cloudflare Workers，音乐可保存到 Cloudflare R2 或自有 WebDAV。应用不依赖容器持久卷。支持 MP3、WAV、FLAC、M4A。

## 功能与存储选择

部署时配置 `STORAGE_BACKEND` 为 `r2`（默认）或 `webdav`。播放器的“歌曲管理 → 音乐存储”可以切换到已配置的后端；当前选项保存在 D1。切换只改变正在使用的后端，不复制或删除另一端的文件。测试音乐不会随部署迁移。

| 后端 | 配置 | 要求 |
|---|---|---|
| R2 | Wrangler 中 `MUSIC_BUCKET` binding | 创建 R2 bucket |
| WebDAV | secrets `WEBDAV_URL`、`WEBDAV_USERNAME`、`WEBDAV_PASSWORD` | HTTPS；支持 PROPFIND、HEAD、GET、PUT、DELETE。服务器应支持 Range GET 才能拖动播放进度 |

管理员密码必须配置为 Worker secret `ADMIN_PASSWORD`。未配置时管理操作失败关闭。不要把密码放到 URL；删除 API 兼容旧查询参数，但建议在 POST JSON body 中传入。

## 部署

需要 Node.js 与 npm。

1. 安装依赖并登录 Cloudflare：

   ```sh
   npm install
   npx wrangler login
   ```

2. 创建资源：

   ```sh
   npx wrangler r2 bucket create music-player
   npx wrangler d1 create music-player-db
   ```

   把 D1 创建命令输出的 `database_id` 填入 `wrangler.toml` 的 `database_id`。

3. 设置密钥。管理员密码必须设置；WebDAV 模式还需设置三个 WebDAV secret：

   ```sh
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put WEBDAV_URL
   npx wrangler secret put WEBDAV_USERNAME
   npx wrangler secret put WEBDAV_PASSWORD
   ```

   使用 R2 时设置 `[vars] STORAGE_BACKEND = "r2"`；使用 WebDAV 时将其改成 `"webdav"`。运行时切换 UI 只能切换到已配置的后端。

4. 初始化 D1 并部署：

   ```sh
   npm run db:migrate:remote
   npm run deploy
   ```

本地开发：

```sh
npm run db:migrate:local
npm run dev
```

部署配置中 R2 和 D1 binding 可按自己的账户资源修改。R2 bucket 不需要公开访问，Worker 使用 binding 访问对象。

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
