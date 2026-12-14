# 权限系统快速参考 (Permissions Quick Reference)

## 🚀 快速开始

### 同步权限到数据库

```bash
make sync-permissions
```

### 查看当前权限

```bash
mysql -u root -p wa_plus -e "SELECT name, display_name, resource, action FROM admin_permissions ORDER BY resource;"
```

## 📝 添加新权限（3步）

### 1. 在路由中添加权限检查

编辑 `internal/api/routes_admin.go`：

```go
// 新资源组
reports := protected.Group("/reports")
reports.Use(middleware.AdminPermissionRequired(deps.AdminAuthService, "reports:read"))
{
    reports.GET("", adminReport.List)

    // 写操作需要额外权限
    reports.POST("",
        middleware.AdminPermissionRequired(deps.AdminAuthService, "reports:create"),
        adminReport.Create,
    )
    reports.PUT("/:id",
        middleware.AdminPermissionRequired(deps.AdminAuthService, "reports:update"),
        adminReport.Update,
    )
    reports.DELETE("/:id",
        middleware.AdminPermissionRequired(deps.AdminAuthService, "reports:delete"),
        adminReport.Delete,
    )
}
```

### 2. 运行同步

```bash
make sync-permissions
```

### 3. 分配权限给角色

通过 API 或数据库：

```bash
# 通过 API
curl -X PUT "http://localhost:8080/admin/roles/1" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"permissions": ["reports:read", "reports:create"]}'
```

## 🎯 权限命名规范

```
格式：resource:action

资源名称：
- 使用 snake_case
- 复数形式（users, not user）
- 描述性（admin_users, whatsapp_roles）

动作类型：
- read    → 查看/列表
- create  → 创建
- update  → 更新
- delete  → 删除
```

## 📊 常用命令

| 命令 | 说明 |
|------|------|
| `make sync-permissions` | 同步权限到数据库 |
| `make run` | 启动服务器（会自动同步） |
| `go run cmd/sync-permissions/main.go` | 直接运行同步工具 |

## 🔍 权限检查示例

### 组级别权限

```go
users := protected.Group("/users")
users.Use(middleware.AdminPermissionRequired(deps.AdminAuthService, "users:read"))
```

**效果**：该组下所有路由都需要 `users:read` 权限

### 路由级别权限

```go
users.POST("",
    middleware.AdminPermissionRequired(deps.AdminAuthService, "users:create"),
    adminUser.Create,
)
```

**效果**：该路由需要 `users:create` 权限（额外的）

### 多重权限

```go
users := protected.Group("/users")
users.Use(middleware.AdminPermissionRequired(deps.AdminAuthService, "users:read"))
{
    // 需要 users:read
    users.GET("", adminUser.List)

    // 需要 users:read + users:create
    users.POST("",
        middleware.AdminPermissionRequired(deps.AdminAuthService, "users:create"),
        adminUser.Create,
    )
}
```

## 📋 当前系统权限列表

运行以下命令查看：

```bash
make sync-permissions
```

主要权限类别：

- **admin_users** - 管理员用户管理
- **users** - WhatsApp 用户管理
- **tenants** - 租户管理
- **contacts** - 联系人管理
- **messages** - 消息管理
- **todos** - 待办事项管理
- **campaigns** - 营销活动管理
- **knowledge** - 知识库管理
- **analytics** - 数据分析
- **settings** - 系统设置
- **permissions** - 权限管理
- **roles** - 角色管理
- **sessions** - 会话管理
- **actions** - 动作管理
- **whatsapp_roles** - WhatsApp 角色管理

## 🛠️ 故障排查

### 权限同步失败

```bash
# 检查路由文件
ls -l internal/api/routes_admin.go

# 从项目根目录运行
cd /path/to/server
make sync-permissions
```

### 403 Forbidden 错误

```sql
-- 检查用户角色
SELECT u.username, r.name FROM admin_users u
LEFT JOIN admin_roles r ON u.role_id = r.id;

-- 检查角色权限
SELECT r.name, p.name FROM admin_roles r
JOIN admin_role_permissions rp ON r.id = rp.role_id
JOIN admin_permissions p ON rp.permission_id = p.id
WHERE r.id = YOUR_ROLE_ID;
```

### 权限未生效

1. 重启服务器
2. 清除 JWT token 缓存
3. 重新登录

## 🔐 安全最佳实践

1. ✅ **最小权限原则**：只授予必要的权限
2. ✅ **定期审查**：定期检查角色权限分配
3. ✅ **细粒度控制**：使用具体的权限（避免通配符）
4. ✅ **权限分离**：不同角色有不同的权限集
5. ❌ **避免**：直接修改数据库（使用 API）

## 📚 详细文档

- [完整权限文档](docs/PERMISSIONS.md)
- [同步工具文档](cmd/sync-permissions/README.md)
- [部署文档](DEPLOY.md)

## 💡 提示

- 每次修改路由后运行 `make sync-permissions`
- 权限同步是幂等的，可以重复运行
- 服务器启动时会自动同步权限
- 自定义权限不会被删除
