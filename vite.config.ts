import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
// @ts-ignore -- 项目未安装 @types/node，Node 内置模块按需忽略类型
import path from 'node:path'
// @ts-ignore -- 与生产环境 server.js 共用的接口实现（纯 ESM，无类型声明）
import { createApiHandler, resolveAdminCredentials } from './server/apiCore.js'

/**
 * 开发环境 /api 与 /data 接口。
 * 之前这里内联了 400+ 行与 server.js 重复的逻辑，现在统一走 server/apiCore.js。
 */
function apiPlugin() {
  return {
    name: 'auranav-api',
    configureServer(server: any) {
      const { adminUser, adminPassword } = resolveAdminCredentials()
      const handleApiRequest = createApiHandler({
        dataDir: path.resolve('./data'),
        adminUser,
        adminPassword,
      })

      server.middlewares.use((req: any, res: any, next: any) => {
        handleApiRequest(req, res)
          .then((handled: boolean) => {
            if (handled) return
            if ((req.url || '').startsWith('/api/')) {
              res.statusCode = 404
              res.setHeader('Content-Type', 'application/json; charset=utf-8')
              res.end(JSON.stringify({ success: false, error: '接口不存在' }))
              return
            }
            next()
          })
          .catch(next)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), apiPlugin()],
  build: {
    rollupOptions: {
      output: {
        // 按包名切分第三方依赖：原来写死的 vendor-react 命中不到 react-dom，
        // 实际产物只有 0.03kB，React 被塞进了业务 chunk，升级代码时会白白失效缓存。
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return
          if (id.includes('@dnd-kit')) return 'vendor-dnd'
          if (id.includes('react')) return 'vendor-react'
          return 'vendor'
        },
      },
    },
  },
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: false,
  },
})
