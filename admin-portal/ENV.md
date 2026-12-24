# 环境配置说明 (Environment Configuration)

## 📋 概述

本项目支持多环境配置，可以为不同的部署环境（开发、测试、生产）配置不同的 API 地址和其他环境变量。

## 🗂️ 环境配置文件

项目包含以下环境配置文件：

```
admin-portal/
├── .env.development      # 开发环境配置
├── .env.staging         # 测试环境配置
├── .env.production      # 生产环境配置
└── .env.example         # 配置模板（参考）
```

## 🔧 配置文件内容

### .env.development
```bash
VITE_API_URL=http://localhost:8080
VITE_ENV=development
```

### .env.staging
```bash
VITE_API_URL=https://staging-api.wapro.ai
VITE_ENV=staging
```

### .env.production
```bash
VITE_API_URL=https://api.wapro.ai
VITE_ENV=production
```

## 🚀 使用方法

### 本地开发

```bash
# 使用开发环境配置
npm run dev
```

### 构建不同环境

```bash
# 构建开发环境版本
npm run build:dev

# 构建测试环境版本
npm run build:staging

# 构建生产环境版本
npm run build:prod

# 默认构建（使用 .env）
npm run build
```

### 部署到服务器

```bash
# 部署到开发环境
cd ../deployment
./deploy.sh admin-portal -e dev -b -n

# 部署到测试环境
./deploy.sh admin-portal -e staging -b -n

# 部署到生产环境
./deploy.sh admin-portal -e prod -b -n
```

## 📝 如何修改配置

1. **修改现有环境的配置**
   - 直接编辑对应的 `.env.*` 文件
   - 修改 `VITE_API_URL` 为实际的 API 地址

2. **添加新的环境变量**
   - 在对应的 `.env.*` 文件中添加新变量
   - 变量名必须以 `VITE_` 开头才能在前端代码中访问
   - 在代码中使用：`import.meta.env.VITE_YOUR_VAR`

## 💡 在代码中使用环境变量

### TypeScript/JavaScript
```typescript
// 获取 API URL
const apiUrl = import.meta.env.VITE_API_URL;

// 获取当前环境
const env = import.meta.env.VITE_ENV;

// 判断是否为生产环境
const isProd = import.meta.env.PROD;
const isDev = import.meta.env.DEV;

// 获取构建模式
const mode = import.meta.env.MODE; // 'development' | 'staging' | 'production'
```

### 示例：配置 Axios
```typescript
import axios from 'axios';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL,
  timeout: 10000,
});

export default api;
```

## 🔒 安全注意事项

1. **不要在环境文件中存储敏感信息**
   - API 密钥
   - 密码
   - 私钥等

2. **敏感配置应该：**
   - 存储在服务器端
   - 使用服务器环境变量
   - 通过 API 动态获取

3. **前端环境变量是公开的**
   - 所有 `VITE_` 变量会被打包到前端代码中
   - 用户可以在浏览器开发者工具中看到这些值
   - 仅用于非敏感的配置信息

## 📦 部署流程说明

当使用部署脚本时，会自动根据指定的环境选择对应的配置文件进行构建：

```bash
# 1. 部署脚本会根据 -e 参数选择环境
./deploy.sh admin-portal -e prod -b

# 2. 脚本内部会执行对应的构建命令
npm run build:prod  # 使用 .env.production

# 3. 构建产物会部署到服务器
rsync dist/ remote-server:/var/www/...
```

### 环境映射关系

| 部署参数 | 构建命令 | 配置文件 |
|---------|---------|---------|
| `-e prod` | `npm run build:prod` | `.env.production` |
| `-e staging` | `npm run build:staging` | `.env.staging` |
| `-e dev` | `npm run build:dev` | `.env.development` |
| 无参数 | `npm run build` | `.env` |

## 🛠️ 故障排查

### 环境变量未生效

1. **检查变量名前缀**
   ```bash
   # ✅ 正确
   VITE_API_URL=http://localhost:8080

   # ❌ 错误（缺少 VITE_ 前缀）
   API_URL=http://localhost:8080
   ```

2. **重新构建**
   - 环境变量在构建时注入，修改后需要重新构建
   ```bash
   npm run build:prod
   ```

3. **检查文件是否存在**
   ```bash
   ls -la .env.*
   ```

### API 请求失败

1. **检查 API URL 配置**
   ```bash
   cat .env.production
   ```

2. **检查 CORS 配置**
   - 确保后端允许前端域名的跨域请求

3. **检查网络连接**
   - 确保服务器可以访问 API 地址

## 📚 相关文档

- [Vite 环境变量文档](https://vitejs.dev/guide/env-and-mode.html)
- [部署文档](../deployment/README.md)
- [快速开始](../deployment/QUICKSTART.md)

## Google 登录 (VITE_GOOGLE_CLIENT_ID)

`VITE_GOOGLE_CLIENT_ID` is the Google OAuth **web** client ID used by "Continue with Google" on the login and register pages. Leave it empty to hide the button. It can be set at build time (`.env.*`) or at container start (runtime config, written to `runtime-config.js`).

- The same ID must be in the server's `GOOGLE_OAUTH_CLIENT_ID` or `GOOGLE_OAUTH_CLIENT_IDS`, or the server rejects the token (`GOOGLE_TOKEN_INVALID`).
- Add the portal's origin (for example `https://admin-portal.wapro.ai`; for `npm run dev` add both `http://localhost` and `http://localhost:5175`, as Google requires) to the client's **Authorized JavaScript origins** in Google Cloud Console.
- In the container, an empty `VITE_GOOGLE_CLIENT_ID` hides the button even if a build-time value exists; leave the variable unset to keep the build-time value.

## 登录与找回密码接口 (auth API routing)

Sign-in, registration codes and password reset call the server's public `/api/auth/*` endpoints as well as `/admin/*`.

- `npm run dev` proxies both `/admin` and `/api/` to `VITE_API_URL` (see `vite.config.ts`), or to `http://localhost:8080`, the default port of `server/`, when it is not set. For a server on another port, set it in `.env.development.local`, for example `VITE_API_URL=http://localhost:8088`, and restart `npm run dev`.
- The container serves only the SPA. Set `VITE_API_URL` on the container to the API origin (for example `https://api.wapro.ai`), or put a reverse proxy in front that forwards `/admin` and `/api/` to the server. An empty `VITE_API_URL` means "same origin" and only works behind such a proxy.
- The API URL is read from `runtime-config.js` first. The shipped `public/runtime-config.js` sets it to empty, which overrides a build-time `VITE_API_URL`. A static deployment without the container's start script must therefore either edit `runtime-config.js` to the API origin or serve the SPA behind a proxy for `/admin` and `/api/`.
