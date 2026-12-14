# 权限同步工具 (Permission Sync Tool)

自动从 `routes_admin.go` 提取权限并同步到数据库。

## 功能

- 自动扫描 `internal/api/routes_admin.go`
- 提取所有 `AdminPermissionRequired` 中间件中的权限
- 自动生成权限的 DisplayName 和 Description
- 同步到数据库（创建新权限、更新已存在的权限）
- 显示详细的权限列表

## 使用方法

### 方式一：使用 Makefile（推荐）

```bash
make sync-permissions
```

### 方式二：直接运行

```bash
go run cmd/sync-permissions/main.go
```

### 方式三：构建后运行

```bash
go build -o sync-permissions cmd/sync-permissions/main.go
./sync-permissions
```

## 输出示例

```
======================================================================
  Syncing Admin Permissions from routes_admin.go
======================================================================

Extracting permissions from: internal/api/routes_admin.go
  Found permission at line 48: admin_users:read
  Found permission at line 54: admin_users:create
  Found permission at line 55: admin_users:update
  Found permission at line 56: admin_users:delete
  Found permission at line 61: users:read
  ...
Extracted 35 unique permissions from routes
Found 35 permissions to sync

Created 2 new admin permissions
  + chat_messages:read (View Chat Messages)
  + custom_tags:delete (Delete Custom Tags)

Updated 0 admin permissions

Admin permissions are up to date

======================================================================
  Permission Sync Completed Successfully!
======================================================================

Total Permissions in Database: 35

Permission                               Display Name                   Resource             Action
----------------------------------------------------------------------------------------------------

admin_users:create                       Create Admin Users             admin_users          create
admin_users:delete                       Delete Admin Users             admin_users          delete
admin_users:read                         View Admin Users               admin_users          read
admin_users:update                       Update Admin Users             admin_users          update

actions:create                           Create Actions                 actions              create
actions:delete                           Delete Actions                 actions              delete
actions:read                             View Actions                   actions              read
actions:update                           Update Actions                 actions              update

analytics:read                           View Analytics                 analytics            read

...
```

## 工作原理

1. **扫描文件**：读取 `internal/api/routes_admin.go`
2. **正则提取**：使用正则表达式匹配权限字符串
   ```regex
   AdminPermissionRequired\([^,]+,\s*"([^"]+)"\)
   ```
3. **去重**：使用 map 去除重复的权限
4. **生成信息**：
   - 解析资源和动作：`admin_users:read` → resource=`admin_users`, action=`read`
   - 生成 DisplayName：`admin_users` + `read` → `View Admin Users`
   - 生成 Description：根据动作生成描述
5. **数据库同步**：
   - 对比数据库中已存在的权限
   - 创建新权限
   - 更新已修改的权限
   - 不删除额外的权限（保护自定义权限）

## 配置要求

需要有效的数据库连接配置（`.env` 文件或环境变量）：

```bash
DB_HOST=localhost
DB_PORT=3306
DB_NAME=wa_plus
DB_USER=wa_plus_user
DB_PASSWORD=your_password
```

## 何时运行

建议在以下情况运行权限同步：

1. **添加新的管理路由**后
2. **修改权限要求**后
3. **数据库迁移**后
4. **部署到新环境**前
5. **定期维护**时（确保权限最新）

## 自定义权限

如果需要自定义权限的 DisplayName 或 Description：

1. 运行同步工具创建基础权限
2. 手动更新数据库中的记录
3. 下次运行时，如果权限名称未变，不会被覆盖

## 故障排查

### routes_admin.go not found

**问题**：找不到路由文件

**解决**：
```bash
# 确保从项目根目录运行
cd /path/to/wa-plus-extension/server
make sync-permissions
```

### 数据库连接失败

**问题**：无法连接到数据库

**解决**：
```bash
# 检查 .env 文件
cat .env | grep DB_

# 测试数据库连接
mysql -h localhost -u wa_plus_user -p wa_plus
```

### 权限未创建

**问题**：运行后权限未出现在数据库

**解决**：
1. 检查路由文件中是否使用了 `AdminPermissionRequired`
2. 查看输出日志，确认权限被提取
3. 检查数据库表是否存在：`admin_permissions`

## 相关文档

- [权限管理系统文档](../../docs/PERMISSIONS.md)
- [管理路由代码](../../internal/api/routes_admin.go)
- [权限同步服务](../../internal/services/permission_sync_service.go)
