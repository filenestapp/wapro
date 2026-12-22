# 快速部署指南

> 部署脚本现在位于仓库的 `deployment` 目录，用法见 `../deployment/README.md`。本文提到的 `./deploy.sh`、`./scripts/deploy-helper.sh`、`./scripts/setup-server.sh` 和 `make deploy-*` 在 `server` 目录下已不可用。

## 一、首次部署

### 1. 准备工作

```bash
# 1.1 配置 SSH 免密登录
ssh-copy-id user@your-server.com

# 1.2 复制并编辑配置文件
cp deploy.config.example deploy.config
nano deploy.config
```

### 2. 设置远程服务器

```bash
# 自动设置远程服务器环境
./scripts/setup-server.sh -h user@your-server.com -d /opt/wa-plus-server

# 这个脚本会：
# - 创建安装目录
# - 配置服务用户
# - 安装 systemd 服务
# - 配置日志轮转
# - 配置防火墙（可选）
```

### 3. 初始化数据库

在能连接 MySQL 的电脑上，进入代码仓库的 `server` 目录执行。数据库本身要先建好（可以是空库）。

```bash
# 建表
DATABASE_DSN='user:pass@tcp(host:3306)/dbname' ./scripts/run-migrations.sh

# 创建首个平台管理员，要在客户可以注册之前完成（密码为 12 到 72 位字母、数字、- 或 _）
read -rs ADMIN_INITIAL_PASSWORD && export ADMIN_INITIAL_PASSWORD
DATABASE_DSN='user:pass@tcp(host:3306)/dbname?charset=utf8mb4&parseTime=True' go run ./cmd/migrate -action=create-admin
unset ADMIN_INITIAL_PASSWORD
```

### 4. 首次部署

```bash
cd ../deployment
./deploy.sh server -h user@your-server.com -d /opt/wa-plus-server -b -r
```

## 二、日常部署

### 快速部署到不同环境

```bash
# 部署到生产环境
make deploy-prod
# 或
./scripts/deploy-helper.sh prod

# 部署到测试环境
make deploy-staging
# 或
./scripts/deploy-helper.sh staging

# 部署到开发环境
make deploy-dev
# 或
./scripts/deploy-helper.sh dev
```

### 更新数据库结构

```bash
# 先备份数据库，再查看待执行的 SQL 迁移
DATABASE_DSN='user:pass@tcp(host:3306)/dbname' ./scripts/run-migrations.sh --dry-run

# 执行迁移
DATABASE_DSN='user:pass@tcp(host:3306)/dbname' ./scripts/run-migrations.sh
```

详见 `migrations/README.md`。`wa-plus-server-migrate-linux-amd64` 不修改数据库结构，只用于创建首个平台管理员（`-action=create-admin`）等操作。

## 三、常用操作

### 查看服务状态

```bash
ssh user@server.com "sudo systemctl status wa-plus-server"
```

### 查看日志

```bash
# 实时日志
ssh user@server.com "sudo journalctl -u wa-plus-server -f"

# 最近 100 行日志
ssh user@server.com "sudo journalctl -u wa-plus-server -n 100"

# 今天的日志
ssh user@server.com "sudo journalctl -u wa-plus-server --since today"
```

### 重启服务

```bash
ssh user@server.com "sudo systemctl restart wa-plus-server"
```

### 停止服务

```bash
ssh user@server.com "sudo systemctl stop wa-plus-server"
```

### 启动服务

```bash
ssh user@server.com "sudo systemctl start wa-plus-server"
```

## 四、回滚操作

```bash
# 1. 登录服务器
ssh user@server.com

# 2. 查看备份列表
ls -lh /opt/wa-plus-server/backups/

# 3. 停止服务
sudo systemctl stop wa-plus-server

# 4. 恢复备份（替换为实际的备份文件名）
cd /opt/wa-plus-server
tar -xzf backups/backup_20241010_120000.tar.gz

# 5. 重启服务
sudo systemctl start wa-plus-server
```

## 五、故障排查

### 部署失败

```bash
# 使用 dry-run 模式检查
./deploy.sh -h user@server.com -d /opt/wa-plus-server --dry-run

# 测试 SSH 连接
ssh -v user@server.com

# 检查远程目录权限
ssh user@server.com "ls -la /opt/wa-plus-server"
```

### 服务启动失败

```bash
# 查看详细错误信息
ssh user@server.com "sudo journalctl -u wa-plus-server -xe"

# 检查配置文件
ssh user@server.com "cat /opt/wa-plus-server/.env"

# 手动运行（调试）
ssh user@server.com "cd /opt/wa-plus-server/build && ./wa-plus-server-linux-amd64"
```

### 数据库连接失败

```bash
# 检查数据库配置
ssh user@server.com "cat /opt/wa-plus-server/.env | grep DB_"

# 测试数据库连接
ssh user@server.com "mysql -h localhost -u wa_plus_user -p wa_plus"
```

## 六、安全检查清单

部署前确认：
- [ ] SSH 密钥已配置
- [ ] 防火墙规则已设置
- [ ] .env 文件已正确配置
- [ ] 数据库密码已更改
- [ ] JWT_SECRET 已设置为强密码
- [ ] 服务用户权限已正确设置

部署后确认：
- [ ] 服务正常运行
- [ ] 端口可访问
- [ ] 日志正常输出
- [ ] API 接口响应正常
- [ ] 备份已创建

## 七、完整部署流程示例

### 第一次部署到新服务器

```bash
# 1. 配置 SSH
ssh-copy-id deploy@production.example.com

# 2. 设置服务器
./scripts/setup-server.sh -h deploy@production.example.com -d /opt/wa-plus-server

# 3. 登录服务器配置环境变量
ssh deploy@production.example.com
cd /opt/wa-plus-server
sudo cp .env.example .env
sudo nano .env
# 编辑数据库、JWT 等配置
exit

# 4. 建表并创建首个平台管理员：见“一、首次部署”的第 3 步

# 5. 执行部署（在仓库的 deployment 目录）
./deploy.sh server -h deploy@production.example.com -d /opt/wa-plus-server -b -r

# 6. 验证部署
ssh deploy@production.example.com "sudo systemctl status wa-plus-server"
ssh deploy@production.example.com "curl http://localhost:8080/health"
```

### 日常更新部署

```bash
# 1. 拉取最新代码
git pull

# 2. 部署（自动构建、上传、重启）
make deploy-prod

# 3. 验证
ssh deploy@production.example.com "sudo journalctl -u wa-plus-server -n 20"
```

## 八、环境变量配置

最小配置示例 (.env)：

```bash
# 应用配置
APP_ENV=production
APP_PORT=8080

# 数据库
DB_HOST=localhost
DB_PORT=3306
DB_NAME=wa_plus
DB_USER=wa_plus_user
DB_PASSWORD=your_secure_password

# 安全
JWT_SECRET=your_very_long_and_secure_random_string_here

# OpenAI
OPENAI_API_KEY=sk-...
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-3.5-turbo

# S3/Cloudflare R2
S3_ACCESS_KEY_ID=your_access_key
S3_SECRET_ACCESS_KEY=your_secret_key
S3_REGION=auto
S3_ENDPOINT=https://your-account.r2.cloudflarestorage.com
S3_BUCKET_NAME=wa-plus
S3_PUBLIC_URL=https://your-cdn-url.com
```

## 九、Makefile 命令速查

```bash
# 构建
make build              # 当前系统
make build-linux        # Linux AMD64
make build-linux-arm64  # Linux ARM64
make migrate-linux      # 数据库管理工具（创建首个平台管理员）
make build-all          # 全部构建

# 部署
make deploy-prod        # 生产环境
make deploy-staging     # 测试环境
make deploy-dev         # 开发环境
make deploy-helper      # 交互式菜单

# 清理
make clean              # 清理构建目录
```

## 十、获取帮助

```bash
# 查看部署脚本帮助
./deploy.sh --help

# 查看服务器设置脚本帮助
./scripts/setup-server.sh --help

# 查看完整部署文档
cat DEPLOY.md
```
