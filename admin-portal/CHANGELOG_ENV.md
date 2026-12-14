# 多环境配置更新日志

## 📅 更新日期：2024-10-10

## 🎯 更新内容

为 admin-portal 添加了完整的多环境配置支持，现在可以为不同的部署环境（开发、测试、生产）配置不同的 API 地址和环境变量。

## 📦 新增文件

### 环境配置文件
- `.env.development` - 开发环境配置
- `.env.staging` - 测试环境配置
- `.env.production` - 生产环境配置
- `.env.example` - 配置模板文件
- `ENV.md` - 环境配置详细文档
- `CHANGELOG_ENV.md` - 本更新日志

## 🔧 修改文件

### package.json
添加了新的构建脚本：
```json
{
  "scripts": {
    "dev": "vite --mode development",
    "build": "vite build",
    "build:dev": "vite build --mode development",
    "build:staging": "vite build --mode staging",
    "build:prod": "vite build --mode production",
    "preview": "vite preview"
  }
}
```

### .gitignore
更新了环境文件的忽略规则，确保多环境配置文件可以提交到代码库。

### deployment/scripts/deploy-admin-portal.sh
部署脚本现在支持根据环境自动选择对应的构建命令：
- `-e prod` → `npm run build:prod` → 使用 `.env.production`
- `-e staging` → `npm run build:staging` → 使用 `.env.staging`
- `-e dev` → `npm run build:dev` → 使用 `.env.development`

### deployment/QUICKSTART.md
添加了前端环境配置和 API 请求故障排查的说明。

## 🚀 使用方法

### 本地开发
```bash
cd admin-portal
npm run dev  # 使用 .env.development
```

### 构建不同环境
```bash
# 开发环境
npm run build:dev

# 测试环境
npm run build:staging

# 生产环境
npm run build:prod
```

### 部署到服务器
```bash
cd deployment

# 部署到开发环境
./deploy.sh admin-portal -e dev -b -n

# 部署到测试环境
./deploy.sh admin-portal -e staging -b -n

# 部署到生产环境
./deploy.sh admin-portal -e prod -b -n
```

## 📝 配置说明

### 开发环境 (.env.development)
```bash
VITE_API_URL=http://localhost:8080
VITE_ENV=development
```

### 测试环境 (.env.staging)
```bash
VITE_API_URL=https://staging-api.wapro.ai
VITE_ENV=staging
```

### 生产环境 (.env.production)
```bash
VITE_API_URL=https://api.wapro.ai
VITE_ENV=production
```

## 🔍 如何修改配置

1. **修改 API 地址**
   ```bash
   # 编辑对应环境的配置文件
   nano admin-portal/.env.production

   # 修改 VITE_API_URL
   VITE_API_URL=https://your-api-domain.com
   ```

2. **添加新的环境变量**
   ```bash
   # 在配置文件中添加（必须以 VITE_ 开头）
   VITE_YOUR_VAR=your_value
   ```

3. **在代码中使用**
   ```typescript
   const apiUrl = import.meta.env.VITE_API_URL;
   const env = import.meta.env.VITE_ENV;
   ```

## ⚡ 自动化部署流程

部署脚本现在会自动完成以下步骤：

1. **环境检测** - 根据 `-e` 参数识别目标环境
2. **配置选择** - 自动选择对应的 `.env.*` 文件
3. **构建应用** - 执行对应的 `npm run build:*` 命令
4. **文件上传** - 使用 rsync 同步到服务器
5. **权限设置** - 自动配置正确的文件权限
6. **Nginx 重载** - 可选重载 Nginx 配置

示例流程：
```bash
./deploy.sh admin-portal -e prod -b -n
# ↓
# 1. 检测环境: production
# 2. 选择配置: .env.production
# 3. 执行构建: npm run build:prod
# 4. 上传文件: rsync dist/ → server:/www/wwwroot/...
# 5. 设置权限: chown -R wapro:wapro
# 6. 重载 Nginx: nginx -s reload
```

## 🎯 优势

1. **环境隔离** - 每个环境独立配置，避免混淆
2. **自动化** - 部署时自动选择正确的配置
3. **版本控制** - 环境配置可以纳入 Git 管理
4. **易于维护** - 统一的配置格式，便于团队协作
5. **灵活性** - 支持任意数量的环境变量

## 📚 相关文档

- [ENV.md](./ENV.md) - 详细的环境配置文档
- [../deployment/README.md](../deployment/README.md) - 完整部署文档
- [../deployment/QUICKSTART.md](../deployment/QUICKSTART.md) - 快速开始指南

## ⚠️ 注意事项

1. **安全性**
   - 环境变量在前端是公开的
   - 不要存储敏感信息（密钥、密码等）
   - 仅用于非敏感的配置信息

2. **修改生效**
   - 修改环境文件后需要重新构建
   - 部署时使用 `-b` 参数确保最新配置生效

3. **API 地址**
   - 确保 API 地址正确且可访问
   - 注意 CORS 配置是否允许跨域请求

## 🔄 迁移指南

如果您之前使用单一的 `.env` 文件，请按以下步骤迁移：

1. **备份现有配置**
   ```bash
   cp .env .env.backup
   ```

2. **更新环境文件**
   ```bash
   # 将现有配置复制到开发环境
   cp .env .env.development

   # 为其他环境创建配置
   cp .env.example .env.staging
   cp .env.example .env.production
   ```

3. **修改各环境的 API 地址**
   ```bash
   nano .env.staging
   nano .env.production
   ```

4. **测试构建**
   ```bash
   npm run build:dev
   npm run build:staging
   npm run build:prod
   ```

5. **更新部署命令**
   ```bash
   # 旧的部署命令（仍然可用）
   ./deploy.sh admin-portal -h user@server -b -n

   # 新的部署命令（推荐）
   ./deploy.sh admin-portal -e prod -b -n
   ```

## 🎉 总结

通过本次更新，admin-portal 现在具备了完整的多环境支持能力，使得开发、测试、生产环境的管理更加清晰和自动化。配合部署脚本使用，可以大大简化部署流程，减少人为错误。
