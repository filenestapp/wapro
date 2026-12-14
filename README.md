# WAPro Monorepo

WAPro 是一个围绕 WhatsApp Extension、SaaS 后端、Admin Portal、官网和 Web App 的多项目仓库。仓库采用 monorepo 组织，各子项目独立安装依赖、启动、构建和部署。

## 项目结构

| 路径 | 项目 | 技术栈 | 说明 |
| --- | --- | --- | --- |
| `server/` | Backend API | Go, Gin, GORM, MySQL, Redis | 多租户后端服务，提供 extension API、admin API、RBAC、云同步、媒体、AI、Zoho/n8n 等集成。 |
| `admin-portal/` | Admin Portal | React, Vite, Ant Design | 管理后台，包含租户、用户、联系人、聊天记录、RBAC、API Key、Swagger 等管理页面。 |
| `extension/` | Chrome Extension | React, Vite, Chrome Extension | WhatsApp Web 扩展，提供群发、知识库、插件、工作流、AI、自动回复、云同步等功能。 |
| `website/` | Website | Next.js | 官网，默认 Next.js 端口 `3000`。 |
| `desktop/` | Desktop App | Electron | 桌面客户端，加载 extension 的 desktop 构建并通过服务端分发更新。 |
| `wapro-app/` | Wapro App | Next.js SSR | 面向用户的 Web App，默认端口 `3002`。 |
| `deployment/` | Deployment System | Bash, rsync, systemd, nginx | 统一部署脚本，用于部署后端、Admin Portal、官网和 Wapro App。 |

## 环境要求

- Node.js：建议使用当前项目 lockfile 对应的 LTS 版本。
- npm：各前端项目使用 npm scripts。
- Go：`server/` 需要 Go，建议使用项目当前 `go.mod` 兼容版本。
- MySQL：后端主数据库。
- Redis：部分缓存、在线状态、同步和临时数据需要 Redis。
- Chrome：本地调试 extension 需要 Chrome/Chromium。
- SSH/rsync：远程部署需要 SSH 免密和 rsync。

## 初始化

每个子项目独立安装依赖：

```bash
cd admin-portal && npm install
cd ../extension && npm install
cd ../public-site && npm install
cd ../website && npm install
cd ../wapro-app && npm install
```

后端初始化：

```bash
cd server
cp .env.example .env
go mod tidy
```

前端环境文件：

```bash
cd admin-portal
cp .env.example .env.development
```

`admin-portal/.env.development` 至少需要配置：

```env
VITE_API_URL=http://localhost:8080
VITE_ENV=development
```

`server/.env` 至少需要配置：

```env
APP_PORT=8080
DATABASE_DSN=root:password@tcp(localhost:3306)/wa_plus?charset=utf8mb4&parseTime=True&loc=Local
JWT_SECRET=change-me
ALLOWED_ORIGINS=*
```

如果启用媒体、AI、Zoho、N8N 等功能，请继续补充 `server/.env.example` 中对应变量。

## 本地启动

### 1. Backend API

```bash
cd server
make dev
```

服务默认监听：

```text
http://localhost:8080
```

常用命令：

```bash
make build              # 构建当前系统二进制
make run                # 后台运行构建后的服务
make restart            # 重启本地后台服务
make log                # 查看本地后台服务日志
make sync-permissions   # 根据 admin routes 补齐权限数据
go test ./...           # 运行后端测试
```

### 2. Admin Portal

```bash
cd admin-portal
npm run dev
```

Vite 默认地址通常为：

```text
http://localhost:5173
```

常用命令：

```bash
npm run build       # 生产构建
npm run build:dev   # development mode 构建
npm run preview     # 预览 dist
```

Swagger 独立页：

```text
http://localhost:5173/swagger
```

生产环境独立页：

```text
https://admin-portal.wapro.ai/swagger
```

Swagger 页面本身不需要登录；受保护 API 仍需要在 Swagger 的 `Authorize` 中手动配置 Bearer token 或 `X-Admin-API-Key`。

### 3. Chrome Extension

开发 watch：

```bash
cd extension
npm run dev
```

完整开发包：

```bash
cd extension
npm run build:dev
```

生产包：

```bash
cd extension
npm run build:prod
```

产物：

```text
extension/dist/
extension/wa-plus-extension-dev.zip
extension/wa-plus-extension-prod.zip
```

Chrome 本地加载：

1. 打开 `chrome://extensions/`
2. 开启 Developer mode
3. 点击 Load unpacked
4. 选择 `extension/dist/`
5. 打开或刷新 `https://web.whatsapp.com`

测试：

```bash
cd extension
npm test
```

### 4. Public Site

```bash
cd public-site
npm run dev
```

默认地址：

```text
http://localhost:3001
```

构建和运行：

```bash
npm run build
npm run start
```

### 5. Website

```bash
cd website
npm run dev
```

默认地址：

```text
http://localhost:3000
```

构建和运行：

```bash
npm run build
npm run start
```

### 6. Wapro App

```bash
cd wapro-app
npm run dev
```

默认地址：

```text
http://localhost:3002
```

构建和运行：

```bash
npm run build
npm run start
```

## 数据库迁移和权限

后端迁移 SQL 位于：

```text
server/internal/db/migrations/
server/migrations/
```

权限补齐：

```bash
cd server
make sync-permissions
```

注意：

- 不要依赖 GORM auto migration 修改生产库结构。
- 新增表结构时应新增可重入 migration SQL。
- 生产执行 migration 前先备份数据库，并在 staging 验证。

## 构建和测试

建议提交前执行：

```bash
cd server
go test ./internal/repositories ./internal/services ./internal/api ./internal/api/handlers/admin .
```

```bash
cd admin-portal
npm run build
```

```bash
cd extension
npm test
```

按需构建站点：

```bash
cd public-site && npm run build
cd ../website && npm run build
cd ../wapro-app && npm run build
```

## 部署

统一部署入口在 `deployment/`。

### 初始化部署配置

```bash
cd deployment
cp config/deploy.config.example config/deploy.config
```

编辑：

```text
deployment/config/deploy.config
```

配置生产、测试或开发环境的 SSH 主机、端口、部署目录、systemd 服务名、Web 根目录等。

### 部署后端

```bash
cd deployment
./deploy.sh server -e prod -b -r
```

含义：

- `server`：部署后端服务
- `-e prod`：使用生产环境配置
- `-b`：部署前构建
- `-r`：部署后重启 systemd 服务

常用变体：

```bash
./deploy.sh server -e staging -b -r
./deploy.sh server -e prod -b -t linux-arm64 -r
./deploy.sh server -e prod -b --dry-run
```

### 部署 Admin Portal

```bash
cd deployment
./deploy.sh admin-portal -e prod -b -n
```

含义：

- `admin-portal`：部署管理后台静态资源
- `-b`：部署前执行构建
- `-n`：部署后 reload nginx

如需同时部署 nginx 配置：

```bash
./deploy.sh admin-portal -e prod -b --nginx-config templates/nginx-admin-portal.conf -n
```

### 部署 Website / Public Site

部署脚本位于：

```text
deployment/scripts/deploy-website.sh
```

可通过统一入口或直接脚本部署，具体配置见：

```text
deployment/docs/WEBSITE_DEPLOYMENT.md
deployment/README.md
```

### 部署 Wapro App

```bash
cd deployment
./deploy.sh wapro-app -e prod -b -r
```

也可以直接使用脚本：

```bash
cd deployment/scripts
./deploy-wapro-app.sh -e prod -b -r
```

### 一键部署

```bash
cd deployment
./deploy.sh all -e prod -b -r -n
```

## Git 远程仓库

当前配置了两个远程：

```bash
git remote -v
```

```text
origin  git@gitee.com:shenzhe/wapro.git
codeup  git@codeup.aliyun.com:68635dd346058dcc0bffbaff/ai/wapro.git
```

推送到 Gitee：

```bash
git push origin master
```

推送到阿里云 Codeup：

```bash
git push codeup master
```

## 常见问题

### Admin Portal 请求后端失败

检查：

- `admin-portal/.env.development` 的 `VITE_API_URL`
- `server/.env` 的 `ALLOWED_ORIGINS`
- 后端是否在 `APP_PORT` 对应端口运行

### Swagger 页面不需要登录但 Try it out 失败

Swagger 文档页面公开访问，但业务 API 仍受保护。点击 Swagger UI 的 `Authorize`，填写：

```text
Bearer <admin-token>
```

或填写 Admin API Key：

```text
X-Admin-API-Key: wak_xxx
```

### Extension 没有加载最新代码

重新构建并在 Chrome Extensions 页面刷新扩展：

```bash
cd extension
npm run build:dev
```

然后刷新 `web.whatsapp.com`。

### 数据库字段缺失或权限缺失

先检查 migration 是否执行，再同步权限：

```bash
cd server
make sync-permissions
```

## 参考文档

- `server/README.md`
- `admin-portal/README.md`
- `extension/README.md`
- `public-site/README.md`
- `deployment/README.md`
- `deployment/QUICKSTART.md`
