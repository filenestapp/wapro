# Chat Messages 数据修复脚本

## 问题描述
`cloud_chat_messages` 表中的 `chat_id` 和 `from` 字段需要基于 `message_id` 字段进行修复。

## 数据库支持
本脚本支持两种数据库：
- **MySQL** (推荐)
- **PostgreSQL**

## 修复逻辑

### 1. 群组消息 (包含 g.us)
- **格式**: `first_part_groupID_third_part_senderID_other_parts_g.us`
- **处理**:
  - `chat_id` = 第二部分 + `@g.us`
  - `from` = 第四部分

### 2. 非群组消息 (不包含 g.us)
- **格式**: `first_part_contactID_other_parts` (可能包含 `@c.us` 后缀)
- **处理**:
  - `chat_id` = 第二部分 (+ `@c.us` 如果没有后缀)
  - `from` = 保持不变

## 使用方法

### 方法1: SQL 脚本 (推荐)

#### MySQL:
1. **备份数据库** (重要！)
```bash
mysqldump -u username -p database_name > backup.sql
```

2. **执行修复脚本**
```bash
# 连接到 MySQL
mysql -u username -p database_name

# 执行 SQL 脚本
source scripts/fix_chat_messages_mysql.sql
```

#### PostgreSQL:
1. **备份数据库** (重要！)
```bash
pg_dump -U username -h localhost database_name > backup.sql
```

2. **执行修复脚本**
```bash
# 连接到 PostgreSQL
psql -U username -h localhost database_name

# 执行 SQL 脚本
\i scripts/fix_chat_messages.sql
```

### 方法2: Go 程序

1. **修改数据库连接字符串**
   编辑 `fix_chat_messages.go` 文件中的 `dbURL` 变量

   MySQL 格式示例：
   ```go
   dbURL := "username:password@tcp(localhost:3306)/database_name?charset=utf8mb4&parseTime=True&loc=Local"
   ```

2. **安装依赖**
```bash
# MySQL
go get github.com/go-sql-driver/mysql

# PostgreSQL
go get github.com/lib/pq
```

3. **运行修复程序**
```bash
cd scripts
go run fix_chat_messages.go
```

## 验证修复结果

执行以下 SQL 查询验证修复结果：

```sql
-- 查看修复后的数据
SELECT id, message_id, chat_id, "from"
FROM cloud_chat_messages
WHERE message_id IS NOT NULL
  AND message_id != ''
LIMIT 20;

-- 统计修复结果
SELECT
  COUNT(*) as total_messages,
  COUNT(CASE WHEN message_id LIKE '%g.us%' THEN 1 END) as group_messages,
  COUNT(CASE WHEN message_id NOT LIKE '%g.us%' THEN 1 END) as personal_messages,
  COUNT(CASE WHEN chat_id IS NOT NULL AND chat_id != '' THEN 1 END) as with_chat_id,
  COUNT(CASE WHEN "from" IS NOT NULL AND "from" != '' THEN 1 END) as with_from_field
FROM cloud_chat_messages
WHERE message_id IS NOT NULL AND message_id != '';
```

## 注意事项

1. **备份数据**: 在执行任何修改前，请务必备份数据库
2. **测试环境**: 建议先在测试环境中执行，验证结果正确后再在生产环境执行
3. **事务安全**: SQL 脚本使用事务，确保数据一致性
4. **回滚准备**: 如果发现问题，可以使用备份文件进行回滚

## 示例

### 修复前
| id | message_id | chat_id | from |
|----|------------|---------|------|
| 1 | false_1234567890_987654321_5555555555_g.us | NULL | NULL |
| 2 | true_5555555555_1234567890_c.us | NULL | NULL |

### 修复后
| id | message_id | chat_id | from |
|----|------------|---------|------|
| 1 | false_1234567890_987654321_5555555555_g.us | 1234567890@g.us | 987654321 |
| 2 | true_5555555555_1234567890_c.us | 5555555555@c.us | NULL |