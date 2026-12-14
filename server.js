import http from 'http'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { fileURLToPath } from 'url'
import { createApiHandler, resolveAdminCredentials } from './server/apiCore.js'

// 兜底：任何未捕获异常都不应让容器直接退出
process.on('uncaughtException', (err) => {
  console.error('[AuraNav Error] Uncaught Exception:', err)
})
process.on('unhandledRejection', (reason) => {
  console.error('[AuraNav Error] Unhandled Rejection:', reason)
})

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT) || 5173
const HOST = process.env.HOST || '0.0.0.0'
const PUBLIC_DIR = path.join(__dirname, 'dist')
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, 'data')

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.webmanifest'])

// gzip 结果按「文件 + mtime」缓存，避免每次请求重复压缩
const gzipCache = new Map()
function gzipFile(filePath, stat) {
  const cacheKey = `${filePath}:${stat.mtimeMs}:${stat.size}`
  const cached = gzipCache.get(cacheKey)
  if (cached) return cached
  const compressed = zlib.gzipSync(fs.readFileSync(filePath), { level: 6 })
  if (gzipCache.size > 64) gzipCache.clear()
  gzipCache.set(cacheKey, compressed)
  return compressed
}

const { adminUser, adminPassword } = resolveAdminCredentials()
const handleApiRequest = createApiHandler({ dataDir: DATA_DIR, adminUser, adminPassword })

function sendBuffer(req, res, statusCode, buffer, headers = {}) {
  res.writeHead(statusCode, headers)
  res.end(req.method === 'HEAD' ? undefined : buffer)
}

function serveStatic(req, res, pathname) {
  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname)
  let isHtml = pathname === '/' || pathname.endsWith('.html')

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // 缺失的静态资源必须返回 404：否则浏览器会把 index.html 当 JS/CSS 解析，
    // 得到难以定位的 MIME 报错（尤其是发版后旧 chunk 已被清理的情况）。
    if (pathname.startsWith('/assets/') || path.extname(pathname) !== '') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end('404 Not Found')
      return
    }
    filePath = path.join(PUBLIC_DIR, 'index.html')
    isHtml = true
  }

  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('404 Not Found')
    return
  }

  const ext = path.extname(filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] || 'application/octet-stream'
  const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs).toString(16)}"`
  const cacheControl = isHtml
    ? 'no-cache'
    : pathname.startsWith('/assets/')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=86400'

  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'SAMEORIGIN',
  }

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers)
    res.end()
    return
  }

  const acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))
  if (acceptsGzip && COMPRESSIBLE.has(ext) && stat.size > 1024) {
    const compressed = gzipFile(filePath, stat)
    headers['Content-Encoding'] = 'gzip'
    headers['Vary'] = 'Accept-Encoding'
    headers['Content-Length'] = compressed.length
    sendBuffer(req, res, 200, compressed, headers)
    return
  }

  headers['Content-Length'] = stat.size
  sendBuffer(req, res, 200, fs.readFileSync(filePath), headers)
}

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`).pathname

  try {
    if (await handleApiRequest(req, res)) return
    // 未实现的 /api 路径返回 JSON 404，而不是把首页 HTML 当成接口结果
    if (pathname.startsWith('/api/')) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ success: false, error: '接口不存在' }))
      return
    }
    serveStatic(req, res, pathname)
  } catch (e) {
    console.error('[AuraNav Error] Request failed:', e)
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ success: false, error: e?.message || '服务器内部错误' }))
    } else {
      res.end()
    }
  }
})

server.on('error', (e) => {
  if (e.code === 'EACCES' || e.code === 'EADDRINUSE') {
    console.warn(`端口 ${PORT} 不可用（${e.code}），尝试仅绑定 127.0.0.1:${PORT}`)
    server.listen(PORT, '127.0.0.1')
  } else {
    console.error('Server Listen Error:', e)
  }
})

server.listen(PORT, HOST, () => {
  console.log(`AuraNav Server running at http://localhost:${PORT}/`)
  console.log(`Admin User: ${adminUser}`)
  console.log(`Data Dir: ${DATA_DIR}`)
})
