# Changelog

本项目自 `3.3.0` 起维护本文件，格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [3.3.0] - 2026-12-14

后端架构重整 + 缺陷修复 + 部署加固。功能行为不变，无破坏性变更。

### Added

- `server/apiCore.js`：开发（Vite 插件）与生产（`server.js`）共用的唯一 API 实现，消灭两份已开始分叉的重复代码。
- 请求体上限：JSON 12MB、ZIP 128MB，超限直接 `413`，不再无限读入内存。
- 登录失败限速：同一 IP 连续 5 次失败后锁 5 分钟。
- 生产服务新增 gzip（按 `文件路径:mtime:size` 缓存压缩结果）、`ETag` / `304`、`/assets/*` 一年 immutable、HTML `no-cache`。
- 安全响应头：`X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options: SAMEORIGIN`。
- `npm start` 脚本与 `engines.node >= 20` 声明。
- `public/favicon.svg`（`index.html` 原先引用的 `/vite.svg` 实际不存在）。
- `deploy/`：nginx 加密码的完整配置、只绑本机的 `docker-compose.yml`、以及照着做的部署说明。

### Fixed

- **全量还原备份丢图片**：解压时用 `path.basename` 把 `icons/x.png` 拍平到 data 根目录，还原后图标全部失效。
- **批量抓取站点图标后提示"更新 0 个"**：计数写在 `setState` 的更新函数里，`alert` 读到的是闭包旧值。
- **ZIP 解析死循环**：跳过条目时游标未推进（本次重构中引入并已修正），现以 `nextOffset <= offset` 作为护底。
- **`manualChunks` 失效**：写死 `react` / `react-dom` 导致 React 被并进业务包，`vendor-react` 只有 0.03kB，现已改为按模块路径切分（0.03kB → 137.64kB）。

### Changed

- `server.js` 796 → 162 行，只负责静态资源与启动；`vite.config.ts` 598 → 63 行，改为复用 `apiCore`。
- `/data/*` 从普通缓存改为 `immutable` 强缓存。
- 轮询从"定时覆盖 state"改为比对响应原文，且在 `document.visibilityState === 'hidden'` 时暂停，切回前台立即补拉。
- 批量同步多个数据文件由串行改为 `Promise.all`。

### Security

- 路径穿越防护：`decodeURIComponent` + `path.resolve` 前缀校验，`/data/%2e%2e%2fserver.js` 返回 `404`。
- 凭据比较改用 `crypto.timingSafeEqual`，避免逐字节提前返回。
- 数据落盘改为 tmp + rename 原子写，断电/并发不会留下半截 JSON。
- **仍需注意**：应用内登录只是前端门槛（`localStorage` 标记可被改写），`/api/sync`、`/api/config`、`/api/upload`、`/api/restore/*` 本身不校验身份。**公网部署必须在反代层加认证**，配置见 [`deploy/README.md`](deploy/README.md)。

### 升级说明

1. 默认口令仍是 `admin / admin123`，请用 `ADMIN_PASSWORD` 环境变量覆盖。
2. 暴露到公网的话，按 `deploy/README.md` 在 nginx 上加 Basic Auth，并把容器端口绑到 `127.0.0.1`。
3. 上传壁纸、还原备份会超过反代默认的 1MB 限制，需放开 `client_max_body_size`（配置里已含 `160m`）。
