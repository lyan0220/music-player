const express = require('express');
const path = require('path');
const fs = require('fs');
const rangeParser = require('range-parser');
const bytes = require('bytes');
const NodeCache = require('node-cache');
const axios = require('axios');
const { S3Client } = require('@aws-sdk/client-s3');
const serviceModule = require('./service.mjs');
const { createMusicStorage } = require('./music-storage');
const service = serviceModule.default ?? serviceModule;
const app = express();
const PORT = service.port();

const musicDir = path.join(__dirname, 'music');
const musicBucket = service.load().music;
const storage = createMusicStorage({
  client: new S3Client({
    endpoint: musicBucket.url,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: musicBucket.accessKeyId,
      secretAccessKey: musicBucket.secretAccessKey
    }
  }),
  bucketName: musicBucket.bucket,
  seedDirectory: musicDir
});

// 管理密码
const ADMIN_PASSWORD = service.input().adminPassword.expose();

function getContentType(ext) {
  const contentTypes = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4'
  };
  return contentTypes[ext] || 'application/octet-stream';
}

// 创建缓存实例，TTL 设置为1小时
const cache = new NodeCache({ 
  stdTTL: 7200,
  checkperiod: 120,
  maxKeys: 500  // 最多缓存500个文件的信息
});

// 流量统计
const stats = {
  totalBytes: 0,
  requests: 0
};

// JSON 格式化
app.set('json spaces', 2);

// 解析请求体的中间件
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// CORS 中间件
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  next();
});

// 前端静态文件服务
app.use(express.static(path.join(__dirname, 'public')));

app.get('/static/:filename', (req, res) => {
  res.redirect(307, `/music/${encodeURIComponent(req.params.filename)}`);
});

// 直链生成
app.get('/music/:filename', async (req, res) => {
  const filename = req.params.filename;
  
  // 检查文件名是否合法
  if (!filename.match(/^[\w\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fa5\uac00-\ud7af\u0e00-\u0e7f][\w\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fa5\uac00-\ud7af\u0e00-\u0e7f\s\-_.(),，（）+]+\.(mp3|wav|flac|m4a)$/i)) {
    return res.status(400).send('Invalid filename');
  }

  const normalizedPath = path.normalize(filename);
  if (normalizedPath.includes('..')) {
    return res.status(403).send('Access denied');
  }

  try {
    let fileInfo = cache.get(filename);
    if (!fileInfo) {
      const object = await storage.head(filename);
      if (!object) {
        return res.status(404).send('File not found');
      }
      fileInfo = {
        size: object.ContentLength,
        mtime: object.LastModified.toUTCString()
      };
      cache.set(filename, fileInfo);
    }

    const range = req.headers.range;
    let contentLength = fileInfo.size;
    let statusCode = 200;
    let objectRange;

    if (range) {
      const ranges = rangeParser(fileInfo.size, range);
      if (ranges === -1 || ranges === -2 || ranges.length === 0) {
        return res.status(416).send('Range not satisfiable');
      }

      const { start, end } = ranges[0];
      contentLength = end - start + 1;
      statusCode = 206;
      objectRange = `bytes=${start}-${end}`;
      res.set('Content-Range', `bytes ${start}-${end}/${fileInfo.size}`);
    }

    res.status(statusCode).set({
      'Cache-Control': 'public, max-age=3600',
      'Last-Modified': fileInfo.mtime,
      'Accept-Ranges': 'bytes',
      'Content-Type': getContentType(path.extname(filename).toLowerCase()),
      'Content-Disposition': 'inline; filename*=UTF-8\'\'' + encodeURIComponent(filename),
      'X-Content-Type-Options': 'nosniff',
      'Content-Length': contentLength
    });

    const object = await storage.get(filename, objectRange);
    stats.totalBytes += contentLength;
    stats.requests += 1;
    object.Body.on('error', (error) => {
      console.error(`Stream error for ${filename}:`, error);
      if (!res.headersSent) {
        res.status(500).send('Internal server error');
      }
    });
    object.Body.pipe(res);
  } catch (error) {
    console.error(`Failed to read ${filename}:`, error);
    if (!res.headersSent) {
      res.status(500).send('Internal server error');
    }
  }
});

// 统计接口
app.get('/stats', (req, res) => {
  res.json({
    totalTransferred: bytes(stats.totalBytes),
    totalRequests: stats.requests
  });
});

// 下载音乐API
app.get('/api/download', async (req, res) => {
  const { url, name } = req.query;
  
  if (!url) {
    return res.status(400).json({ error: 'Please provide a music url' });
  }

  // 从 URL 中获取文件名和扩展名,解析带查询参数的URL
  const urlObj = new URL(url);
  let urlFileName = path.basename(urlObj.pathname);
  urlFileName = decodeURIComponent(urlFileName);
  const urlExt = path.extname(urlFileName).toLowerCase();

  if (!['.mp3', '.wav', '.flac', '.m4a'].includes(urlExt)) {
    return res.status(400).json({ error: 'Unsupported file format' });
  }

  // 使用提供的文件名或 URL 中的文件名
  const fullName = name ? (name + urlExt) : urlFileName;

  // 验证文件名格式
  if (!fullName.match(/^[\w\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fa5\uac00-\ud7af\u0e00-\u0e7f][\w\u3040-\u309f\u30a0-\u30ff\u4e00-\u9fa5\uac00-\ud7af\u0e00-\u0e7f\s\-_.(),，（）+]+\.(mp3|wav|flac|m4a)$/i)) {
    return res.status(400).json({ error: 'filename is wrong' });
  }

  // 检查文件是否已存在
  if (await storage.exists(fullName)) {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol;
    const host = req.get('host');
    const fileUrl = `${protocol}://${host}/music/${encodeURIComponent(fullName)}`;
    
    return res.status(200).json({
      warning: 'The song already exists',
      url: fileUrl
    });
  }

  // api返回响应
  const protocol = req.headers['x-forwarded-proto'] || req.protocol;
  const host = req.get('host');

  res.json({
    success: true,
    message: 'The song added to download list successfully',
    filename: fullName,
    futureUrl: `${protocol}://${host}/music/${encodeURIComponent(fullName)}`,
  });

  // 将音乐加入后台异步下载
  try {
    const response = await axios({
      method: 'GET',
      url: url,
      timeout: 300000,
      responseType: 'stream'
    });

    await storage.put(fullName, response.data, response.headers['content-type']);
    console.log(`Download finished ${fullName}`);
  } catch (error) {
    console.error(`Download failed for ${fullName}:`, error.message);
  }
});

// 获取音乐文件大小
function formatFileSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIndex = 0;
  
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }
  
  return `${size.toFixed(2)}${units[unitIndex]}`;
}

// 获取音乐列表 API
app.get('/api/music/list', async (req, res) => {
  try {
    const musicFiles = await storage.list();

    // 获取当前请求的完整URL
    const currentUrl = `${req.protocol}://${req.get('host')}${req.originalUrl}`;
    const urlObj = new URL(currentUrl);
    // 使用 x-forwarded-proto 头来判断实际协议
    const protocol = req.headers['x-forwarded-proto'] || urlObj.protocol;
    const host = urlObj.host;

    const musicList = musicFiles.map(file => ({
        filename: file.filename,
        url: `${protocol}://${host}/music/${encodeURIComponent(file.filename)}`,
        size: formatFileSize(file.size),
        extension: path.extname(file.filename).slice(1).toUpperCase(),
        lastModified: new Date(file.lastModified).toLocaleString()
      }));

    res.json({
      total: musicList.length,
      data: musicList
    });
  } catch (error) {
    res.status(500).json({
      error: 'Get music list failed',
      details: error.message
    });
  }
});

// 删除音乐API
app.post('/api/delete/music', async (req, res) => {
  const names = req.body.names || req.query.names;
  const password = req.body.password || req.query.password;
  const all = req.body.all || req.query.all;

  // 验证管理密码
  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({ error: 'Unauthorized: Invalid password' });
  }

  try {
    let filesToDelete = [];
    
    // 情况1: 删除所有音乐文件
    if (all === 'true') {
      filesToDelete = (await storage.list()).map(file => file.filename);
    } 
    // 情况2: 批量删除指定名称的音乐文件
    else if (names) {
      const nameList = typeof names === 'string' ? names.split(',') : names;
      const files = (await storage.list()).map(file => file.filename);
      
      filesToDelete = files.filter(file => {
        const filenameWithoutExt = path.basename(file, path.extname(file));
        const songNamePart = filenameWithoutExt.split('-')[0].trim().toLowerCase();
        return nameList.some(name => 
          songNamePart === name.trim().toLowerCase() && 
          ['.mp3', '.wav', '.flac', '.m4a'].includes(path.extname(file).toLowerCase())
        );
      });
    } 
    else {
      return res.status(400).json({ error: 'Please provide names parameter or set all=true' });
    }

    if (filesToDelete.length === 0) {
      return res.status(404).json({ error: 'No matching songs found' });
    }

    // 删除所有匹配的文件
    await Promise.all(filesToDelete.map(async file => {
      await storage.delete(file);
      cache.del(file);
    }));

    res.json({
      success: true,
      message: `Deleted ${filesToDelete.length} song(s)`,
      deletedFiles: filesToDelete
    });
  } catch (error) {
    res.status(500).json({
      error: 'Failed to delete song(s)',
      details: error.message
    });
  }
});

// 初始化示例曲目到持久化存储后再接收请求
storage.initialize().then(() => {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`music service is running on port ${PORT}`);
  });
}).catch(error => {
  console.error('Failed to initialize music storage:', error);
  process.exitCode = 1;
});
