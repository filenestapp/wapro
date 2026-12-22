# 快速部署指南

> 本文的 `./deploy.sh` 都在仓库的 `deployment` 目录下执行，完整用法见 `../deployment/README.md`。

## 一、首次部署

### 1. 准备工作

```bash
# 1.1 配置 SSH 免密登录
ssh-copy-id user@your-server.com

# 1.2 复制并编辑配置文件
cd deployment
cp config/deploy.config.example config/deploy.config
nano config/deploy.config
```

### 2. 设置远程服务器

仓库没有自动设置脚本，请在服务器上用 root 手动完成（以 Linux AMD64 为例）。部署用的 SSH 用户要能写入安装目录、执行 `chown` 并通过 `sudo` 重启服务，通常是 root。

```bash
useradd --system --shell /usr/sbin/nologin wapro
mkdir -p /opt/wa-plus/server/build
chown wapro:wapro /opt/wa-plus/server/build

# 服务从工作目录读取 .env，变量见第八节
nano /opt/wa-plus/server/build/.env
chown wapro:wapro /opt/wa-plus/server/build/.env
chmod 600 /opt/wa-plus/server/build/.env

cat > /etc/systemd/system/wa-plus-server.service <<'UNIT'
[Unit]
After=network.target

[Service]
User=wapro
Group=wapro
WorkingDirectory=/opt/wa-plus/server/build
ExecStart=/opt/wa-plus/server/build/wa-plus-server-linux-amd64
Restart=on-failure

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable wa-plus-server
```

此时先不要启动服务，下一步先建表。

安装目录和服务名要与 `config/deploy.config` 一致：`-e prod` 会部署到 `PROD_DIR` 下的 `server/build`，并重启 `PROD_SERVICE`。本文用的是示例值 `PROD_DIR=/opt/wa-plus` 和 `PROD_SERVICE=wa-plus-server`。测试和开发环境同理。

### 3. 初始化数据库

在能连接 MySQL 的电脑上，进入代码仓库的 `server` 目录执行。数据库本身要先建好（可以是空库）。

把正式库的连接写进只有自己能读的文件，不要把密码写在命令里，否则会留在终端历史中。

```bash
# 写入一行 DATABASE_DSN=...，格式见第八节
touch .env.prod && chmod 600 .env.prod
nano .env.prod   # 要与服务器 build/.env 指向同一个数据库

# 建表。env -u 会忽略终端里已有的 DATABASE_DSN，以免改到别的数据库
env -u DATABASE_DSN ./scripts/run-migrations.sh --env-file .env.prod

# 创建首个平台管理员，要在客户可以注册之前完成（密码为 12 到 72 位字母、数字、- 或 _）
read -rs ADMIN_INITIAL_PASSWORD && export ADMIN_INITIAL_PASSWORD
DATABASE_DSN="$(sed -n 's/^DATABASE_DSN=//p' .env.prod)" go run ./cmd/migrate -action=create-admin
unset ADMIN_INITIAL_PASSWORD
```

### 4. 首次部署

```bash
cd ../deployment
./deploy.sh server -e prod -b -r
```

## 二、日常部署

### 快速部署到不同环境

部署脚本不会执行数据库迁移。先备份数据库并完成下面的“更新数据库结构”，成功后再部署。

```bash
./deploy.sh server -e prod -b -r      # 生产环境
./deploy.sh server -e staging -b -r   # 测试环境
./deploy.sh server -e dev -b -r       # 开发环境
```

### 更新数据库结构

在仓库的 `server` 目录执行。如果新版本带有新的 SQL 迁移，要先执行迁移再部署。

```bash
# 先备份数据库，再查看待执行的 SQL 迁移
env -u DATABASE_DSN ./scripts/run-migrations.sh --env-file .env.prod --dry-run

# 执行迁移
env -u DATABASE_DSN ./scripts/run-migrations.sh --env-file .env.prod
```

`.env.prod` 的写法见“初始化数据库”。有些迁移有前提条件，例如先停止写入联系人，执行前请看 `migrations/README.md`。`wa-plus-server-migrate-linux-amd64` 不修改数据库结构，只用于创建首个平台管理员（`-action=create-admin`）等操作。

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

备份里只有旧的程序文件，回滚不会撤销数据库迁移。如果这次更新执行过迁移，先确认旧程序能配合新的数据库结构，否则要另外制定数据库恢复方案。

```bash
# 1. 登录服务器
ssh user@server.com

# 2. 查看备份列表
ls -lh /opt/wa-plus/server/backups/

# 3. 停止服务
sudo systemctl stop wa-plus-server

# 4. 恢复备份（替换为实际的备份文件名）
cd /opt/wa-plus/server
tar -xzf backups/backup_20241010_120000.tar.gz

# 5. 重启服务
sudo systemctl start wa-plus-server
```

## 五、故障排查

### 部署失败

```bash
# 使用 dry-run 模式检查
./deploy.sh server -e prod -b --dry-run

# 测试 SSH 连接
ssh -v user@server.com

# 检查远程目录权限
ssh user@server.com "ls -la /opt/wa-plus/server"
```

### 服务启动失败

```bash
# 查看详细错误信息
ssh user@server.com "sudo journalctl -u wa-plus-server -xe"

# 检查配置文件
ssh user@server.com "ls -l /opt/wa-plus/server/build/.env"

# 手动运行（调试）
ssh user@server.com "cd /opt/wa-plus/server/build && ./wa-plus-server-linux-amd64"
```

### 数据库连接失败

```bash
# 检查数据库配置
ssh user@server.com "grep -c ^DATABASE_DSN= /opt/wa-plus/server/build/.env"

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

按“一、首次部署”的 1 到 4 步依次执行，然后验证：

```bash
ssh deploy@production.example.com "sudo systemctl status wa-plus-server"
ssh deploy@production.example.com "curl http://localhost:8080/health"
```

### 日常更新部署

```bash
# 1. 拉取最新代码
git pull

# 2. 备份数据库，并确认备份可以恢复。没有可用的备份就不要继续

# 3. 查看待执行的迁移（在 server 目录，见“更新数据库结构”）
env -u DATABASE_DSN ./scripts/run-migrations.sh --env-file .env.prod --dry-run

# 4. 执行迁移，成功后才部署（自动构建、上传、重启）
env -u DATABASE_DSN ./scripts/run-migrations.sh --env-file .env.prod && (cd ../deployment && ./deploy.sh server -e prod -b -r)

# 5. 验证
ssh deploy@production.example.com "sudo journalctl -u wa-plus-server -n 20"
```

## 八、环境变量配置

最小配置示例 (.env)：

```bash
# 应用配置
ENVIRONMENT=production
APP_PORT=8080

# 数据库
DATABASE_DSN=wa_plus_user:your_secure_password@tcp(localhost:3306)/wa_plus?charset=utf8mb4&parseTime=True&loc=Local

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

在仓库的 `server` 目录执行。

```bash
# 构建
make build              # 当前系统
make build-linux        # Linux AMD64
make build-linux-arm64  # Linux ARM64
make migrate-linux      # 数据库管理工具（创建首个平台管理员）
make build-all          # 全部构建

# 清理
make clean              # 清理构建目录
```

## 十、获取帮助

```bash
# 查看部署脚本帮助
./deploy.sh --help

# 查看完整部署文档
cat ../deployment/README.md
```
