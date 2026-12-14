/**
 * AuraNav 后端接口核心模块
 *
 * 生产环境（server.js）与开发环境（vite.config.ts）共用同一份实现，
 * 避免此前两处各维护 400+ 行几乎完全相同的逻辑。
 */
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { createZipBuffer, extractZipBuffer } from '../src/utils/serverZip.js'

const JSON_BODY_LIMIT = 12 * 1024 * 1024 // 12MB，图标/壁纸 base64 上传足够
const ZIP_BODY_LIMIT = 128 * 1024 * 1024 // 128MB，全量备份包
const LOGIN_MAX_FAILURES = 5
const LOGIN_LOCK_MS = 5 * 60 * 1000

const DATA_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
}

export const DEFAULT_CARDS_DATA = {
  version: '1.0',
  groups: ['开发', '娱乐', '阅读'],
  cards: [
    {
      id: '1',
      title: 'GitHub',
      url: 'https://github.com',
      description: '全球最大的开源软件代码托管与协同开发平台',
      icon: 'https://github.githubassets.com/favicons/favicon.svg',
      category: '开发',
      accent: '',
    },
    {
      id: '2',
      title: '哔哩哔哩 (Bilibili)',
      url: 'https://www.bilibili.com',
      description: '国内知名年轻人文化弹幕视频分享与学习社区',
      icon: 'https://www.bilibili.com/favicon.ico',
      category: '娱乐',
      accent: '',
    },
    {
      id: '3',
      title: '知乎 (Zhihu)',
      url: 'https://www.zhihu.com',
      description: '中文互联网高质量问答与知识创作者分享平台',
      icon: 'https://static.zhihu.com/heifetz/assets/apple-touch-icon-152.abcdef.png',
      category: '阅读',
      accent: '',
    },
  ],
}

/** 解析管理员账号，规则与旧版保持一致 */
export function resolveAdminCredentials(env = process.env) {
  const pick = (key) => (env[key] && String(env[key]).trim() ? String(env[key]).trim() : '')
  const adminUser =
    pick('ADMIN_USER') ||
    pick('admin_user') ||
    (pick('user') && pick('user') !== env.USERNAME ? pick('user') : '') ||
    'admin'
  const adminPassword =
    pick('ADMIN_PASSWORD') || pick('admin_password') || pick('password') || 'admin123'
  return { adminUser, adminPassword }
}

function createError(message, statusCode) {
  const err = new Error(message)
  err.statusCode = statusCode
  return err
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let tooLarge = false

    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        tooLarge = true
        chunks.length = 0
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (tooLarge) reject(createError('请求体过大，已拒绝', 413))
      else resolve(Buffer.concat(chunks))
    })
    req.on('error', reject)
  })
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8', ...extraHeaders })
  res.end(JSON.stringify(payload))
}

function sendBuffer(res, statusCode, buffer, headers = {}) {
  res.writeHead(statusCode, { 'Content-Length': buffer.length, ...headers })
  res.end(buffer)
}

/** 原子写入：先写临时文件再 rename，避免进程中断留下半个 JSON */
function writeFileAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, data)
    fs.renameSync(tmp, file)
  } catch (e) {
    try {
      fs.unlinkSync(tmp)
    } catch {}
    throw e
  }
}

function safeEqual(a = '', b = '') {
  const bufA = Buffer.from(String(a))
  const bufB = Buffer.from(String(b))
  if (bufA.length !== bufB.length) {
    // 长度不同也走一次恒定时间比较，避免通过耗时判断长度
    crypto.timingSafeEqual(bufA, bufA)
    return false
  }
  return crypto.timingSafeEqual(bufA, bufB)
}

function compareSemver(v1 = '', v2 = '') {
  const parse = (v) => String(v).replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0)
  const p1 = parse(v1)
  const p2 = parse(v2)
  const len = Math.max(p1.length, p2.length)
  for (let i = 0; i < len; i++) {
    const a = p1[i] || 0
    const b = p2[i] || 0
    if (a > b) return 1
    if (a < b) return -1
  }
  return 0
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'AuraNav-Server', Accept: 'application/json, text/plain, */*' },
    signal: AbortSignal.timeout(6000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

async function checkLatestVersion() {
  // 1. GitHub Release
  try {
    const ghRelease = await fetchJson('https://api.github.com/repos/kuangru52/AuraNav/releases/latest')
    if (ghRelease?.tag_name) {
      return { success: true, latestVersion: ghRelease.tag_name.replace(/^v/i, ''), source: 'GitHub' }
    }
  } catch {}

  // 2. jsDelivr 国内镜像
  try {
    const cdnData = await fetchJson('https://cdn.jsdelivr.net/gh/kuangru52/AuraNav@main/package.json')
    if (cdnData?.version) {
      return { success: true, latestVersion: cdnData.version, source: 'GitHub (jsDelivr镜像)' }
    }
  } catch {}

  // 3. GitHub Raw
  try {
    const rawData = await fetchJson('https://raw.githubusercontent.com/kuangru52/AuraNav/main/package.json')
    if (rawData?.version) {
      return { success: true, latestVersion: rawData.version, source: 'GitHub Raw' }
    }
  } catch {}

  // 4. Docker Hub
  try {
    const dockerData = await fetchJson('https://hub.docker.com/v2/repositories/kuangru52/auranav/tags?page_size=25')
    if (Array.isArray(dockerData?.results)) {
      let highestTag = ''
      for (const tag of dockerData.results) {
        if (tag.name && tag.name !== 'latest' && /^\d+\.\d+/.test(tag.name)) {
          if (!highestTag || compareSemver(tag.name, highestTag) > 0) highestTag = tag.name
        }
      }
      if (highestTag) return { success: true, latestVersion: highestTag, source: 'Docker Hub' }
    }
  } catch {}

  return { success: false, error: '无法连接 GitHub 或 Docker Hub 检查更新' }
}

function parseBase64Payload(raw) {
  const matched = /^data:([A-Za-z-+/]+);base64,([\s\S]+)$/.exec(raw)
  if (!matched) {
    return { mime: 'image/png', data: raw.replace(/^data:image\/\w+;base64,/, '') }
  }
  return { mime: matched[1], data: matched[2] }
}

function extensionForMime(mime) {
  if (mime === 'image/jpeg') return '.jpg'
  if (mime === 'image/webp') return '.webp'
  if (mime === 'image/gif') return '.gif'
  if (mime === 'image/svg+xml') return '.svg'
  return '.png'
}

function zipped(dir, prefix = '') {
  const entries = []
  if (!fs.existsSync(dir)) return entries
  for (const name of fs.readdirSync(dir)) {
    const fullPath = path.join(dir, name)
    if (fs.statSync(fullPath).isFile()) {
      entries.push({ filename: `${prefix}${name}`, data: fs.readFileSync(fullPath) })
    }
  }
  return entries
}

function zipResponse(res, entries, filename) {
  const zipBuf = createZipBuffer(entries)
  sendBuffer(res, 200, zipBuf, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${filename}"`,
  })
}

function readJsonFile(file, fallback) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : fallback
}

function resolveDataFile(dataDir, requestPath) {
  let decoded
  try {
    decoded = decodeURIComponent(requestPath)
  } catch {
    return null
  }
  const target = path.resolve(dataDir, decoded)
  if (target !== dataDir && !target.startsWith(dataDir + path.sep)) return null
  return target
}

/**
 * 创建 API 处理器。
 * @param {{ dataDir: string, adminUser: string, adminPassword: string }} options
 * @returns {(req: any, res: any) => Promise<boolean>} 返回 true 表示该请求已被处理
 */
export function createApiHandler({ dataDir, adminUser = 'admin', adminPassword = 'admin123' }) {
  const iconsDir = path.join(dataDir, 'icons')
  const wallpapersDir = path.join(dataDir, 'wallpapers')
  const configFile = path.join(dataDir, 'config.json')
  const syncFile = path.join(dataDir, 'sync.json')

  for (const dir of [dataDir, iconsDir, wallpapersDir]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  }

  /** 登录失败限速：防止弱口令被在线爆破 */
  const loginFailures = new Map()
  const isLocked = (ip) => {
    const record = loginFailures.get(ip)
    if (!record) return false
    if (Date.now() - record.firstAt > LOGIN_LOCK_MS) {
      loginFailures.delete(ip)
      return false
    }
    return record.count >= LOGIN_MAX_FAILURES
  }
  const recordFailure = (ip) => {
    const record = loginFailures.get(ip)
    if (!record || Date.now() - record.firstAt > LOGIN_LOCK_MS) {
      loginFailures.set(ip, { count: 1, firstAt: Date.now() })
    } else {
      record.count += 1
    }
  }

  async function handleBackup(req, res, kind, method) {
    const today = new Date().toISOString().slice(0, 10)

    if (method === 'GET') {
      if (kind === 'cards') {
        const data = readJsonFile(syncFile, JSON.stringify(DEFAULT_CARDS_DATA, null, 2))
        sendBuffer(res, 200, Buffer.from(data, 'utf-8'), {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="auranav-cards-${today}.json"`,
        })
        return
      }
      if (kind === 'config') {
        const data = readJsonFile(configFile, '{}')
        sendBuffer(res, 200, Buffer.from(data, 'utf-8'), {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="auranav-config-${today}.json"`,
        })
        return
      }
      if (kind === 'icons') {
        zipResponse(res, zipped(iconsDir), `auranav-icons-${today}.zip`)
        return
      }
      if (kind === 'wallpapers') {
        zipResponse(res, zipped(wallpapersDir), `auranav-wallpapers-${today}.zip`)
        return
      }
      // full
      const entries = []
      if (fs.existsSync(syncFile)) entries.push({ filename: 'sync.json', data: fs.readFileSync(syncFile) })
      if (fs.existsSync(configFile)) entries.push({ filename: 'config.json', data: fs.readFileSync(configFile) })
      entries.push(...zipped(iconsDir, 'icons/'))
      entries.push(...zipped(wallpapersDir, 'wallpapers/'))
      zipResponse(res, entries, `auranav-full-backup-${today}.zip`)
      return
    }

    // POST：还原
    const buf = await readBody(req, ZIP_BODY_LIMIT)

    if (kind === 'cards') {
      let json
      try {
        json = JSON.parse(buf.toString('utf-8') || '{}')
      } catch {
        throw createError('无效的网站卡片数据格式', 400)
      }
      if (!json || (!Array.isArray(json.cards) && !Array.isArray(json))) {
        throw createError('无效的网站卡片数据格式', 400)
      }
      writeFileAtomic(syncFile, buf)
      sendJson(res, 200, { success: true, message: '网站卡片还原成功' })
      return
    }

    if (kind === 'config') {
      try {
        JSON.parse(buf.toString('utf-8') || '{}')
      } catch {
        throw createError('无效的配置数据格式', 400)
      }
      writeFileAtomic(configFile, buf)
      sendJson(res, 200, { success: true, message: '系统配置还原成功' })
      return
    }

    if (kind === 'icons' || kind === 'wallpapers') {
      const targetDir = kind === 'icons' ? iconsDir : wallpapersDir
      const count = extractZipBuffer(buf, targetDir)
      sendJson(res, 200, {
        success: true,
        count,
        message: kind === 'icons' ? `成功恢复 ${count} 个图标` : `成功恢复 ${count} 张壁纸`,
      })
      return
    }

    // full：sync.json / config.json / icons/* / wallpapers/* 都还原到 data 目录
    const count = extractZipBuffer(buf, dataDir)
    sendJson(res, 200, { success: true, count, message: '全量数据还原成功！' })
  }

  return async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://localhost')
    const pathname = url.pathname
    const method = req.method || 'GET'

    // A. 静态资源：data/icons、data/wallpapers
    if (pathname.startsWith('/data/')) {
      const targetPath = resolveDataFile(dataDir, pathname.slice('/data/'.length))
      if (!targetPath || !fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
        sendJson(res, 404, { success: false, error: '文件不存在' })
        return true
      }
      const ext = path.extname(targetPath).toLowerCase()
      sendBuffer(res, 200, fs.readFileSync(targetPath), {
        'Content-Type': DATA_MIME_TYPES[ext] || 'application/octet-stream',
        // 文件名带时间戳，内容不会变，可以长期强缓存
        'Cache-Control': 'public, max-age=31536000, immutable',
      })
      return true
    }

    if (!pathname.startsWith('/api/')) return false

    try {
      // B. 版本检查
      if (pathname === '/api/check-update') {
        const result = await checkLatestVersion()
        sendJson(res, 200, result)
        return true
      }

      // C. Bing 每日壁纸代理
      if (pathname === '/api/bing-wallpaper') {
        const query = url.searchParams.toString() || 'format=js&idx=0&n=1&mkt=zh-CN'
        try {
          const bingRes = await fetch(`https://www.bing.com/HPImageArchive.aspx?${query}`, {
            headers: { 'User-Agent': 'AuraNav-Server', Accept: 'application/json' },
            signal: AbortSignal.timeout(8000),
          })
          const text = await bingRes.text()
          sendBuffer(res, 200, Buffer.from(text, 'utf-8'), {
            'Content-Type': 'application/json; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=1800',
          })
        } catch (e) {
          sendJson(res, 502, { error: e.message })
        }
        return true
      }

      // D. 登录
      if (pathname === '/api/login' && method === 'POST') {
        const ip = req.socket?.remoteAddress || 'unknown'
        if (isLocked(ip)) {
          sendJson(res, 429, { success: false, error: '登录失败次数过多，请 5 分钟后再试' })
          return true
        }
        let payload
        try {
          payload = JSON.parse((await readBody(req, 64 * 1024)).toString('utf-8') || '{}')
        } catch {
          sendJson(res, 400, { success: false, error: '请求格式错误' })
          return true
        }
        const inputUser = String(payload?.username || '').trim()
        const inputPass = String(payload?.password || '').trim()

        const userOk = safeEqual(inputUser.toLowerCase(), adminUser.toLowerCase())
        const passOk = safeEqual(inputPass, adminPassword)
        if (userOk && passOk) {
          loginFailures.delete(ip)
          sendJson(res, 200, { success: true, user: { username: adminUser, isAdmin: true } })
        } else {
          recordFailure(ip)
          sendJson(res, 401, { success: false, error: '用户名或密码错误' })
        }
        return true
      }

      // E. 卡片与分组同步
      if (pathname === '/api/sync') {
        if (method === 'POST') {
          const body = await readBody(req, JSON_BODY_LIMIT)
          try {
            JSON.parse(body.toString('utf-8') || '{}')
          } catch {
            throw createError('数据格式不是合法 JSON', 400)
          }
          writeFileAtomic(syncFile, body)
          sendJson(res, 200, { success: true, message: 'sync.json 保存成功' })
          return true
        }
        if (method === 'GET') {
          if (fs.existsSync(syncFile)) {
            sendBuffer(res, 200, fs.readFileSync(syncFile), { 'Content-Type': 'application/json; charset=utf-8' })
          } else {
            const data = JSON.stringify(DEFAULT_CARDS_DATA, null, 2)
            writeFileAtomic(syncFile, data)
            sendJson(res, 200, DEFAULT_CARDS_DATA)
          }
          return true
        }
      }

      // F. 外观配置同步
      if (pathname === '/api/config') {
        if (method === 'POST') {
          const body = await readBody(req, JSON_BODY_LIMIT)
          try {
            JSON.parse(body.toString('utf-8') || '{}')
          } catch {
            throw createError('数据格式不是合法 JSON', 400)
          }
          writeFileAtomic(configFile, body)
          sendJson(res, 200, { success: true, message: 'config.json 保存成功' })
          return true
        }
        if (method === 'GET') {
          if (fs.existsSync(configFile)) {
            sendBuffer(res, 200, fs.readFileSync(configFile), { 'Content-Type': 'application/json; charset=utf-8' })
          } else {
            sendJson(res, 200, {})
          }
          return true
        }
      }

      // G. 上传图标 / 壁纸
      if (pathname === '/api/upload' && method === 'POST') {
        const body = await readBody(req, JSON_BODY_LIMIT)
        let payload
        try {
          payload = JSON.parse(body.toString('utf-8') || '{}')
        } catch {
          throw createError('请求格式错误', 400)
        }
        if (!payload?.base64) throw createError('缺少图片数据', 400)

        const { mime, data } = parseBase64Payload(String(payload.base64))
        const buffer = Buffer.from(data, 'base64')
        if (!buffer.length) throw createError('图片数据为空', 400)

        const isWallpaper = payload.type === 'wallpaper'
        const targetDir = isWallpaper ? wallpapersDir : iconsDir
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true })

        const fileName = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}${extensionForMime(mime)}`
        fs.writeFileSync(path.join(targetDir, fileName), buffer)

        sendJson(res, 200, {
          success: true,
          url: `/data/${isWallpaper ? 'wallpapers' : 'icons'}/${fileName}`,
        })
        return true
      }

      // H. 备份 / 还原
      const backupMatch = /^\/api\/(backup|restore)\/(cards|config|icons|wallpapers|full)$/.exec(pathname)
      if (backupMatch) {
        const isBackup = backupMatch[1] === 'backup'
        if ((isBackup && method === 'GET') || (!isBackup && method === 'POST')) {
          await handleBackup(req, res, backupMatch[2], method)
          return true
        }
      }

      return false
    } catch (e) {
      const statusCode = e?.statusCode || 500
      if (!res.headersSent) {
        sendJson(res, statusCode, { success: false, error: e?.message || '服务器内部错误' })
      } else {
        res.end()
      }
      return true
    }
  }
}
