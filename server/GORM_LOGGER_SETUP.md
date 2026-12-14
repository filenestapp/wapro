# GORM SQL 日志配置说明

## 概述
GORM 的所有 SQL 查询现在会自动输出到应用日志文件中，复用现有的 logger 系统。

## 实现文件

### 1. GORM Logger 适配器
**文件**: `internal/logger/gorm_logger.go`

实现了 GORM 的 `logger.Interface` 接口，将 GORM 日志路由到现有的 logger 系统。

**特性**:
- ✅ 记录所有 SQL 查询
- ✅ 记录执行时间和影响的行数
- ✅ 慢查询警告（默认 >200ms）
- ✅ 错误查询记录
- ✅ 自动忽略 RecordNotFound 错误

### 2. 数据库初始化配置
**文件**: `internal/db/database.go:23-28`

```go
// Use custom GORM logger that outputs to our logger system
customLogger := applogger.NewGormLogger(applogger.GetLogger())

gormCfg := &gorm.Config{
    Logger: customLogger,
}
```

## 日志输出位置

### SQL 专用日志文件
- **文件**: `./logs/sql-YYYY-MM-DD.log`（所有 SQL 查询，JSON 格式）
- **特点**:
  - 独立于主日志文件
  - 包含所有 SQL 查询（不受日志级别影响）
  - 便于性能分析和查询优化

### 主应用日志
#### 开发环境
- **控制台**: 彩色格式的人类可读日志（慢查询和错误）
- **文件**: `./logs/app-YYYY-MM-DD.log`（慢查询和错误，JSON 格式）

#### 生产环境
- **控制台**: JSON 格式（慢查询和错误）
- **文件**: `./logs/app-YYYY-MM-DD.log`（慢查询和错误，JSON 格式）

## 日志格式示例

### 控制台输出（开发环境）
```
[INFO] 2025-11-18 10:30:15.123 [gorm_logger.go:85] GORM query fields={"component":"gorm","elapsed":"2.5ms","rows":5,"sql":"SELECT * FROM `cloud_campaigns` WHERE user_id = 123 AND data_updated_at > '2025-11-18 02:00:51.804' ORDER BY data_updated_at ASC"}
```

### 文件输出（JSON 格式）
```json
{
  "timestamp": "2025-11-18T10:30:15.123Z",
  "level": "INFO",
  "message": "GORM query",
  "source": "gorm_logger.go:85",
  "function": "github.com/wa-plus/wa-plus-extension/server/internal/logger.(*GormLogger).Trace",
  "fields": {
    "component": "gorm",
    "elapsed": "2.5ms",
    "rows": 5,
    "sql": "SELECT * FROM `cloud_campaigns` WHERE user_id = 123 AND data_updated_at > '2025-11-18 02:00:51.804' ORDER BY data_updated_at ASC"
  }
}
```

### 慢查询警告
```json
{
  "timestamp": "2025-11-18T10:30:15.456Z",
  "level": "WARN",
  "message": "GORM slow query (>200ms)",
  "source": "gorm_logger.go:82",
  "fields": {
    "component": "gorm",
    "elapsed": "350ms",
    "rows": 1000,
    "sql": "SELECT * FROM `cloud_campaigns` WHERE ..."
  }
}
```

### 错误查询
```json
{
  "timestamp": "2025-11-18T10:30:15.789Z",
  "level": "ERROR",
  "message": "GORM query error",
  "source": "gorm_logger.go:76",
  "error": "Error 1054: Unknown column 'invalid_column' in 'field list'",
  "fields": {
    "component": "gorm",
    "elapsed": "1.2ms",
    "rows": -1,
    "sql": "SELECT invalid_column FROM `cloud_campaigns`",
    "error": {}
  },
  "stackTrace": "..."
}
```

## 日志级别配置

可以通过修改 `gorm_logger.go:25` 来调整日志级别：

```go
func NewGormLogger(logger *Logger) *GormLogger {
    return &GormLogger{
        logger:                    logger,
        LogLevel:                  gormlogger.Warn, // 可选: Silent, Error, Warn, Info
        SlowThreshold:             200 * time.Millisecond, // 慢查询阈值
        IgnoreRecordNotFoundError: true, // 忽略 RecordNotFound 错误
    }
}
```

**当前配置**: `gormlogger.Warn`

**日志行为**:
- **SQL 文件** (`sql-YYYY-MM-DD.log`): 记录所有 SQL 查询（不受级别限制）
- **控制台和主日志**: 只显示慢查询（>200ms）和错误

**如需在控制台和主日志中也显示所有查询**，将 `LogLevel` 改为 `gormlogger.Info`

### 日志级别说明
- `gormlogger.Silent`: SQL 文件记录所有，控制台/主日志不记录
- `gormlogger.Error`: SQL 文件记录所有，控制台/主日志只记录错误
- `gormlogger.Warn`: SQL 文件记录所有，控制台/主日志记录错误和慢查询（**当前配置**）
- `gormlogger.Info`: SQL 文件记录所有，控制台/主日志也记录所有查询

**注意**: 无论日志级别如何，所有 SQL 查询都会写入 `sql-YYYY-MM-DD.log` 文件

## 查看日志

### 使用快捷脚本（推荐）
```bash
./scripts/view_sql_logs.sh
```

这个脚本提供交互式菜单：
1. 实时查看所有 SQL 查询
2. 只查看慢查询 (>200ms)
3. 只查看错误查询
4. 查看最慢的 10 个查询
5. 统计查询数量
6. 查看原始 JSON

### 手动命令

#### 实时查看所有 SQL 查询
```bash
tail -f logs/sql-$(date +%Y-%m-%d).log | jq
```

#### 只查看慢查询
```bash
tail -f logs/sql-$(date +%Y-%m-%d).log | jq 'select(.level == "WARN")'
```

#### 只查看错误查询
```bash
tail -f logs/sql-$(date +%Y-%m-%d).log | jq 'select(.level == "ERROR")'
```

#### 查看特定时间范围的 SQL
```bash
cat logs/sql-2025-11-18.log | jq 'select(.timestamp > "2025-11-18T10:00:00Z")'
```

#### 统计查询数量
```bash
cat logs/sql-2025-11-18.log | wc -l
```

#### 分析最慢的 10 个查询
```bash
cat logs/sql-2025-11-18.log | jq -r '"\(.fields.elapsed)\t\(.fields.sql)"' | sort -rn | head -10
```

#### 查看主应用日志（慢查询和错误）
```bash
tail -f logs/app-$(date +%Y-%m-%d).log | jq 'select(.fields.component == "gorm")'
```

## 性能影响

- 日志输出是异步的，对应用性能影响很小
- 文件写入有缓冲，不会阻塞数据库查询
- JSON 格式便于后续日志分析和监控集成

## 与现有 Logger 的集成

GORM logger 完全复用了现有的 logger 系统（`internal/logger/logger.go`），享有所有特性：

- ✅ 自动按日期切分日志文件
- ✅ 错误日志单独文件（`error-YYYY-MM-DD.log`）
- ✅ 结构化 JSON 格式
- ✅ 调用栈追踪（ERROR 级别）
- ✅ 彩色控制台输出（开发环境）
- ✅ 支持数据库持久化（如果启用）

## 故障排查

### 如果没有看到 SQL 日志
1. 检查日志级别配置（应该是 `gormlogger.Info`）
2. 检查 logger 初始化（`logger.Initialize()` 是否被调用）
3. 检查日志目录权限（`./logs` 是否可写）

### 如果 SQL 日志文件过大
**SQL 日志文件会记录所有查询，文件可能较大**

1. 定期归档旧的 SQL 日志文件
2. 增加慢查询阈值（如 `500 * time.Millisecond`）
3. 实施日志轮转策略（使用 logrotate 或类似工具）
4. 考虑只在需要时启用详细 SQL 日志

**临时禁用 SQL 文件日志**:
```go
// 在 gorm_logger.go:117 前添加
if l.LogLevel <= gormlogger.Warn {
    return // 不写入 SQL 文件
}
```

## 故障修复记录

### 修复: 无限输出反斜杠问题 (2025-11-18)

**问题**: 运行 `make run` 后控制台一直输出 `\\\\\...`

**原因**: logger.go 中 error 对象被保留在 fields 中，JSON.Marshal 序列化时导致问题

**修复**:
- `logger.go:196` - 删除原始 error 对象，只保留字符串表示
- `gorm_logger.go:25` - 降低默认日志级别为 Warn，减少控制台输出
- `logger.go:330` - 新增 `WriteToSQLFile()` 方法
- `gorm_logger.go:117` - 所有 SQL 查询写入单独的 SQL 日志文件

**修改文件**:
1. `internal/logger/logger.go:196` - 添加 `delete(fields, "error")`
2. `internal/logger/logger.go:330-349` - 新增 `WriteToSQLFile()` 方法
3. `internal/logger/gorm_logger.go:25` - 改为 `gormlogger.Warn`
4. `internal/logger/gorm_logger.go:66-118` - 重构 Trace 方法，写入单独的 SQL 文件

## 下一步优化建议

1. **日志轮转**: 实施自动日志归档和清理策略
2. **日志聚合**: 集成 ELK、Loki 或其他日志聚合平台
3. **性能监控**: 基于慢查询日志设置告警
4. **查询分析**: 定期分析日志优化常见查询
5. **调整日志级别**: 确认系统稳定后可将级别改为 Info 记录所有查询
