# 部署快速指南 (Deployment Quick Start)

## 🎯 5 分钟快速部署

### 1. 配置环境（首次）

```bash
cd deployment
cp config/deploy.config.example config/deploy.config
nano config/deploy.config
```

最少配置：
```bash
PROD_HOST="user@your-server.com"
PROD_DIR="/opt/wa-plus"
PROD_WEB_ROOT="/var/www/wa-plus-admin"
```

### 2. 设置 SSH

```bash
ssh-copy-id user@your-server.com
```

### 3. 一键部署所有组件

```bash
./deploy.sh all -e prod -b -r -n
```

完成！🎉

---

## 📝 常用命令

### 部署后端服务器

```bash
# 生产环境
./deploy.sh server -e prod -b -r

# 测试环境
./deploy.sh server -e staging -b -r

# 开发环境
./deploy.sh server -e dev -b -r
```

### 部署管理门户

```bash
# 生产环境
./deploy.sh admin-portal -e prod -b -n

# 测试环境
./deploy.sh admin-portal -e staging -b -n

# 开发环境
./deploy.sh admin-portal -e dev -b -n
```

### 部署所有组件

```bash
# 生产环境
./deploy.sh all -e prod -b -r -n

# 测试环境
./deploy.sh all -e staging -b -r -n
```

### 模拟运行（不实际部署）

```bash
./deploy.sh all -e prod -b --dry-run
```

---

## 🔧 参数说明

| 参数 | 说明 | 示例 |
|------|------|------|
| `-e, --env` | 环境 | `-e prod` |
| `-b, --build` | 构建后部署 | `-b` |
| `-r, --restart` | 重启服务 | `-r` |
| `-n, --nginx` | 重载 Nginx | `-n` |
| `--dry-run` | 模拟运行 | `--dry-run` |

**环境选项**：
- `prod` / `production` - 生产环境
- `staging` / `stage` - 测试环境
- `dev` / `development` - 开发环境

---

## 🚨 首次部署检查清单

### 服务器准备

- [ ] 服务器已安装 Go、Nginx、MySQL
- [ ] SSH 免密登录已配置
- [ ] 防火墙端口已开放（80, 443, 8080）

### 后端配置

- [ ] 创建 systemd 服务文件
  ```bash
  sudo nano /etc/systemd/system/wa-plus-server.service
  ```

- [ ] 创建数据库
  ```bash
  mysql -u root -p -e "CREATE DATABASE wa_plus CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
  ```

- [ ] 配置 .env 文件（在服务器上）
  ```bash
  nano /opt/wa-plus/.env
  ```

### 前端配置

- [ ] 配置环境变量（本地）
  ```bash
  cd admin-portal
  # 查看环境配置文件
  cat .env.production
  cat .env.staging
  cat .env.development
  # 根据需要修改 API 地址
  ```

- [ ] 配置 Nginx
  ```bash
  sudo cp deployment/templates/nginx-admin-portal.conf /etc/nginx/sites-available/wa-plus-admin
  sudo nano /etc/nginx/sites-available/wa-plus-admin  # 修改域名
  sudo ln -s /etc/nginx/sites-available/wa-plus-admin /etc/nginx/sites-enabled/
  sudo nginx -t
  ```

---

## 📊 部署后验证

### 检查后端服务

```bash
# SSH 到服务器
ssh user@your-server.com

# 检查服务状态
sudo systemctl status wa-plus-server

# 查看日志
sudo journalctl -u wa-plus-server -f

# 测试 API
curl http://localhost:8080/health
```

### 检查前端

```bash
# 测试 Nginx
sudo nginx -t

# 查看 Nginx 状态
sudo systemctl status nginx

# 访问管理门户
curl http://your-domain.com
```

---

## 🔄 日常部署流程

### 标准部署流程

```bash
# 1. 拉取最新代码
git pull origin main

# 2. 部署到测试环境测试
./deployment/deploy.sh all -e staging -b -r -n

# 3. 测试通过后，部署到生产环境
./deployment/deploy.sh all -e prod -b -r -n

# 4. 验证部署
# - 检查服务状态
# - 访问管理门户
# - 测试主要功能
```

### 只更新前端

```bash
./deployment/deploy.sh admin-portal -e prod -b -n
```

### 只更新后端

```bash
./deployment/deploy.sh server -e prod -b -r
```

---

## 🆘 常见问题

### Q: SSH 连接失败
```bash
# 解决方案
ssh-copy-id user@server.com
ssh user@server.com  # 测试连接
```

### Q: 构建失败
```bash
# 后端
cd server
make clean
make build-linux

# 前端
cd admin-portal
rm -rf node_modules dist
npm install
npm run build
```

### Q: 服务启动失败
```bash
# 查看详细错误
ssh user@server.com "sudo journalctl -u wa-plus-server -xe"

# 手动运行测试
ssh user@server.com
cd /opt/wa-plus/build
./wa-plus-server-linux-amd64
```

### Q: 前端页面空白
```bash
# 检查文件是否上传
ssh user@server.com "ls -la /var/www/wa-plus-admin"

# 检查 Nginx 错误日志
ssh user@server.com "sudo tail -f /var/log/nginx/error.log"

# 检查文件权限
ssh user@server.com "sudo chown -R www-data:www-data /var/www/wa-plus-admin"
```

### Q: API 请求失败
```bash
# 检查环境配置
cat admin-portal/.env.production

# 确认 API URL 正确
# VITE_API_URL=https://api.wapro.ai

# 重新构建并部署
./deployment/deploy.sh admin-portal -e prod -b -n
```

---

## 💡 最佳实践

1. **使用 dry-run**: 重要更新前先 `--dry-run`
2. **先测试后生产**: 先部署到 staging，测试后再 prod
3. **监控日志**: 部署后实时监控日志
4. **保留备份**: 系统自动保留 5 个备份
5. **定时部署**: 避开业务高峰期

---

## 📞 获取帮助

```bash
# 查看帮助
./deployment/deploy.sh --help
./deployment/deploy.sh server --help
./deployment/deploy.sh admin-portal --help

# 查看详细文档
cat deployment/README.md
```
