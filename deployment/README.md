# WA Plus 部署系统 (Deployment System)

统一的部署系统，用于部署后端服务器和前端管理门户。

## 📁 目录结构

```
deployment/
├── deploy.sh                          # 主部署入口
├── README.md                          # 本文档
│
├── config/                            # 配置文件
│   └── deploy.config.example          # 部署配置示例
│
├── scripts/                           # 部署脚本
│   ├── deploy-lib.sh                  # 公共函数库
│   ├── deploy-server.sh               # 后端服务器部署
│   ├── deploy-admin-portal.sh         # 管理门户部署
│   ├── deploy-website.sh              # 网站部署
│   └── deploy-wapro-app.sh            # Wapro App 部署 (Next.js SSR)
│
└── templates/                         # 配置模板
    └── nginx-admin-portal.conf        # Nginx 配置模板
```

## 🚀 快速开始

### 1. 初始化配置

```bash
cd deployment
cp config/deploy.config.example config/deploy.config
nano config/deploy.config
```

编辑配置文件，设置生产/测试/开发环境的服务器信息。

### 2. 设置 SSH 免密登录

```bash
ssh-copy-id user@your-server.com
```

### 3. 部署后端服务器

```bash
# 部署到生产环境
./deploy.sh server -e prod -b -r

# 部署到测试环境
./deploy.sh server -e staging -b -r
```

### 4. 部署管理门户

```bash
# 部署到生产环境
./deploy.sh admin-portal -e prod -b -n

# 部署到测试环境
./deploy.sh admin-portal -e staging -b -n
```

### 5. 部署 Wapro App (Next.js SSR)

```bash
# 部署到生产环境
./deploy.sh wapro-app -e prod -b -r

# 部署到测试环境
./deploy.sh wapro-app -e staging -b -r

# 直接使用脚本
cd deployment/scripts
./deploy-wapro-app.sh -e prod -b -r
```

### 6. 部署所有组件

```bash
# 一键部署所有组件到生产环境
./deploy.sh all -e prod -b -r -n
```

## 📋 命令参考

### 主部署命令

```bash
./deploy.sh [component] [options]
```

**组件 (component)**:
- `server` - 部署后端服务器
- `admin-portal` - 部署管理门户
- `all` - 部署所有组件

**通用选项**:
- `-e, --env ENV` - 环境: prod|staging|dev
- `-b, --build` - 部署前构建
- `--dry-run` - 模拟运行（不实际部署）
- `--help` - 显示帮助信息

### 后端服务器部署

```bash
./deploy.sh server [options]

选项:
  -e, --env ENV           环境配置
  -h, --host HOST         远程主机
  -p, --port PORT         SSH 端口
  -d, --dir DIR           远程部署目录
  -b, --build             部署前构建
  -t, --target TARGET     构建目标: linux|linux-arm64|migrate
  -r, --restart           部署后重启服务
  --service NAME          服务名称
  --dry-run               模拟运行
```

**示例**:

```bash
# 使用配置文件部署到生产环境
./deploy.sh server -e prod -b -r

# 手动指定服务器部署
./deploy.sh server -h user@server.com -d /opt/wa-plus -b -r

# 部署到 ARM64 服务器
./deploy.sh server -e prod -b -t linux-arm64 -r

# 只部署数据库管理工具（创建首个平台管理员；不修改数据库结构）
./deploy.sh server -e prod -b -t migrate

# 模拟运行
./deploy.sh server -e prod -b --dry-run
```

### 管理门户部署

```bash
./deploy.sh admin-portal [options]

选项:
  -e, --env ENV           环境配置
  -h, --host HOST         远程主机
  -p, --port PORT         SSH 端口
  -d, --dir DIR           Web 根目录
  -b, --build             部署前构建
  -n, --nginx             部署后重载 Nginx
  --nginx-config FILE     部署 Nginx 配置文件
  --dry-run               模拟运行
```

**示例**:

```bash
# 使用配置文件部署到生产环境
./deploy.sh admin-portal -e prod -b -n

# 手动指定服务器部署
./deploy.sh admin-portal -h user@server.com -d /var/www/admin -b -n

# 同时部署 Nginx 配置
./deploy.sh admin-portal -e prod -b \
  --nginx-config templates/nginx-admin-portal.conf -n

# 只构建和上传，不重载 Nginx
./deploy.sh admin-portal -e prod -b

# 模拟运行
./deploy.sh admin-portal -e prod -b --dry-run
```

## 🔧 配置文件

### deploy.config

配置不同环境的部署参数：

```bash
# 生产环境
PROD_HOST="user@production.example.com"
PROD_PORT="22"
PROD_DIR="/opt/wa-plus"                    # 后端部署目录
PROD_SERVICE="wa-plus-server"              # 后端服务名
PROD_WEB_ROOT="/var/www/wa-plus-admin"     # 前端部署目录

# 测试环境
STAGING_HOST="user@staging.example.com"
STAGING_PORT="22"
STAGING_DIR="/opt/wa-plus-staging"
STAGING_SERVICE="wa-plus-server-staging"
STAGING_WEB_ROOT="/var/www/wa-plus-admin-staging"

# 开发环境
DEV_HOST="user@dev.example.com"
DEV_PORT="22"
DEV_DIR="/home/user/wa-plus"
DEV_SERVICE="wa-plus-server-dev"
DEV_WEB_ROOT="/var/www/wa-plus-admin-dev"
```

## 📦 部署流程

### 后端服务器部署流程

1. **构建**（如果指定 `-b`）
   - 切换到 server 目录
   - 运行 `make build-linux` 或其他目标
   - 生成二进制文件到 `server/build/`

2. **备份**
   - 测试 SSH 连接
   - 创建远程目录
   - 备份现有部署（如果存在）

3. **上传**
   - 使用 rsync 同步文件
   - 设置可执行权限

4. **配置**
   - 可选：上传 .env 文件

5. **重启**（如果指定 `-r`）
   - 重启 systemd 服务
   - 显示服务状态

6. **清理**
   - 保留最近 5 个备份
   - 删除旧备份

### 管理门户部署流程

1. **构建**（如果指定 `-b`）
   - 切换到 admin-portal 目录
   - 安装依赖（如果需要）
   - 运行 `npm run build`
   - 生成静态文件到 `admin-portal/dist/`

2. **备份**
   - 测试 SSH 连接
   - 创建远程目录
   - 备份现有部署（如果存在）

3. **上传**
   - 使用 rsync 同步文件（排除不需要的文件）
   - 设置正确的文件权限（www-data:www-data）

4. **Nginx 配置**（如果指定 `--nginx-config`）
   - 备份现有配置
   - 上传新配置
   - 测试配置有效性
   - 如果失败，恢复备份

5. **重载**（如果指定 `-n`）
   - 测试 nginx 配置
   - 重载 nginx

6. **清理**
   - 保留最近 5 个备份
   - 删除旧备份

## 🔐 服务器配置

### 后端服务器

需要配置 systemd 服务。参考 `server/systemd/wa-plus-server.service`

```bash
# 创建服务文件
sudo nano /etc/systemd/system/wa-plus-server.service

# 重载 systemd
sudo systemctl daemon-reload

# 启用并启动服务
sudo systemctl enable wa-plus-server
sudo systemctl start wa-plus-server
```

### 前端管理门户

需要配置 Nginx。参考 `deployment/templates/nginx-admin-portal.conf`

```bash
# 复制配置文件
sudo cp deployment/templates/nginx-admin-portal.conf /etc/nginx/sites-available/wa-plus-admin

# 编辑配置（修改域名等）
sudo nano /etc/nginx/sites-available/wa-plus-admin

# 启用站点
sudo ln -s /etc/nginx/sites-available/wa-plus-admin /etc/nginx/sites-enabled/

# 测试配置
sudo nginx -t

# 重载 nginx
sudo systemctl reload nginx
```

## 📊 部署检查清单

### 首次部署

- [ ] SSH 免密登录已配置
- [ ] `deploy.config` 已创建并配置
- [ ] 远程服务器已安装必要软件（Go, Nginx, MySQL 等）
- [ ] systemd 服务文件已创建
- [ ] Nginx 配置已准备
- [ ] 数据库已创建
- [ ] 防火墙规则已配置

### 每次部署前

- [ ] 代码已提交到 Git
- [ ] 已测试本地构建
- [ ] 已备份重要数据（如需要）
- [ ] 已通知相关人员（生产环境）

### 每次部署后

- [ ] 服务运行正常
- [ ] API 接口响应正常
- [ ] 管理门户可访问
- [ ] 检查日志无错误
- [ ] 通知部署完成

## 🛠️ 故障排查

### SSH 连接失败

```bash
# 测试连接
ssh -v user@server.com

# 检查密钥
ssh-add -l

# 添加密钥
ssh-add ~/.ssh/id_rsa
```

### 构建失败

```bash
# 手动构建测试
cd server
make build-linux

cd admin-portal
npm run build
```

### 服务启动失败

```bash
# 检查服务状态
ssh user@server.com "sudo systemctl status wa-plus-server"

# 查看日志
ssh user@server.com "sudo journalctl -u wa-plus-server -n 50"

# 手动运行测试
ssh user@server.com
cd /opt/wa-plus/build
./wa-plus-server-linux-amd64
```

### Nginx 配置错误

```bash
# 测试配置
ssh user@server.com "sudo nginx -t"

# 查看错误日志
ssh user@server.com "sudo tail -f /var/log/nginx/error.log"

# 恢复备份配置
ssh user@server.com "sudo cp /etc/nginx/sites-available/wa-plus-admin.backup /etc/nginx/sites-available/wa-plus-admin"
ssh user@server.com "sudo systemctl reload nginx"
```

## 🔄 回滚部署

### 后端服务器回滚

```bash
# SSH 到服务器
ssh user@server.com

# 停止服务
sudo systemctl stop wa-plus-server

# 查看备份
ls -lh /opt/wa-plus/backups/

# 恢复备份
cd /opt/wa-plus
tar -xzf backups/backup_20241010_120000.tar.gz

# 重启服务
sudo systemctl start wa-plus-server
```

### 管理门户回滚

```bash
# SSH 到服务器
ssh user@server.com

# 查看备份
ls -lh /var/www/backups/admin-portal/

# 恢复备份
cd /var/www
sudo tar -xzf backups/admin-portal/backup_20241010_120000.tar.gz

# 重载 nginx
sudo systemctl reload nginx
```

## 📚 相关文档

- [服务器部署文档](../server/DEPLOY.md)
- [构建文档](../server/BUILD.md)
- [权限系统文档](../server/docs/PERMISSIONS.md)

## 💡 提示

1. **使用 dry-run 模式**：首次部署或重要更新前，先用 `--dry-run` 测试
2. **保留备份**：系统自动保留最近 5 个备份
3. **分步部署**：可以先部署后端，测试无误后再部署前端
4. **监控日志**：部署后监控日志，确保无错误
5. **环境隔离**：使用不同的配置和目录隔离不同环境
