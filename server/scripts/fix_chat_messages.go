package main

import (
	"database/sql"
	"fmt"
	"log"
	"strings"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

// updateRecord 定义需要更新的记录结构
type updateRecord struct {
	id        string
	messageID string
	newChatID string
	newFrom   string
}

func main() {
	// 数据库连接字符串 - 请根据您的实际情况修改
	dbURL := "root:123456@tcp(127.0.0.1:3306)/wa_plus?charset=utf8mb4&parseTime=True&loc=Local&timeout=30s&readTimeout=60s&writeTimeout=60s"

	// 连接数据库
	db, err := sql.Open("mysql", dbURL)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}
	defer db.Close()

	// 设置连接池参数
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(5 * time.Minute)

	// 测试连接
	if err := db.Ping(); err != nil {
		log.Fatalf("Failed to ping database: %v", err)
	}

	fmt.Println("Connected to database successfully")

	// 首先查询总记录数
	var totalCount int
	countQuery := "SELECT COUNT(*) FROM cloud_chat_messages WHERE message_id IS NOT NULL AND message_id != ''"
	if err := db.QueryRow(countQuery).Scan(&totalCount); err != nil {
		log.Fatalf("Failed to count records: %v", err)
	}

	fmt.Printf("Found %d records to process\n", totalCount)

	// 分批处理以避免内存问题
	batchSize := 1000
	offset := 0
	var updatedCount int
	var errorCount int

	for offset < totalCount {
		fmt.Printf("Processing batch %d (offset %d)...\n", (offset/batchSize)+1, offset)

		// 使用单独的连接进行查询，避免事务中的命令冲突
		// 查询当前批次的记录
		query := `
			SELECT id, message_id, chat_id, ` + "`from`" + `
			FROM cloud_chat_messages
			WHERE message_id IS NOT NULL
			AND message_id != ''
			ORDER BY id
			LIMIT ? OFFSET ?
		`

		rows, err := db.Query(query, batchSize, offset)
		if err != nil {
			log.Printf("Failed to query batch at offset %d: %v", offset, err)
			errorCount++
			offset += batchSize
			continue
		}

		// 收集需要更新的记录
		var recordsToUpdate []updateRecord

		for rows.Next() {
			var id string
			var messageID, currentChatID, currentFrom sql.NullString

			if err := rows.Scan(&id, &messageID, &currentChatID, &currentFrom); err != nil {
				log.Printf("Error scanning row %s: %v", id, err)
				errorCount++
				continue
			}

			if !messageID.Valid || messageID.String == "" {
				continue
			}

			// 解析 message_id
			newChatID, newFrom := parseMessageID(messageID.String)

			if newChatID == "" {
				log.Printf("Could not parse message_id for record %s: %s", id, messageID.String)
				errorCount++
				continue
			}

			// 检查是否需要更新
			needUpdate := false
			actualNewFrom := newFrom

			if !currentChatID.Valid || currentChatID.String != newChatID {
				needUpdate = true
			}

			// 对于个人消息，newFrom 为 "NO_UPDATE"，表示不更新 from 字段
			if newFrom != "NO_UPDATE" && newFrom != "" && (!currentFrom.Valid || currentFrom.String != newFrom) {
				needUpdate = true
			} else if newFrom == "NO_UPDATE" {
				// 个人消息不更新 from 字段
				actualNewFrom = ""
			}

			if needUpdate {
				recordsToUpdate = append(recordsToUpdate, updateRecord{
					id:        id,
					messageID: messageID.String,
					newChatID: newChatID,
					newFrom:   actualNewFrom,
				})
			}
		}

		// 关闭查询结果集
		if err := rows.Close(); err != nil {
			log.Printf("Error closing rows: %v", err)
		}

		// 等待确保所有结果都已读取
		time.Sleep(100 * time.Millisecond)

		// 执行更新操作
		if len(recordsToUpdate) > 0 {
			if err := updateRecords(db, recordsToUpdate); err != nil {
				log.Printf("Failed to update batch: %v", err)
				errorCount += len(recordsToUpdate)
			} else {
				updatedCount += len(recordsToUpdate)
				fmt.Printf("Updated %d records in this batch\n", len(recordsToUpdate))
			}
		} else {
			fmt.Println("No records needed updating in this batch")
		}

		offset += batchSize

		// 添加小延迟以避免数据库压力
		time.Sleep(500 * time.Millisecond)
	}

	fmt.Printf("\nFix completed!\n")
	fmt.Printf("Total records updated: %d\n", updatedCount)
	fmt.Printf("Total errors: %d\n", errorCount)
}

// updateRecords 批量更新记录
func updateRecords(db *sql.DB, records []updateRecord) error {
	// 开始事务
	tx, err := db.Begin()
	if err != nil {
		return fmt.Errorf("failed to begin transaction: %v", err)
	}

	// 确保在出错时回滚
	defer func() {
		if err != nil {
			tx.Rollback()
		}
	}()

	// 准备更新语句 - 需要根据是否更新 from 字段来动态构建SQL
	for _, record := range records {
		var updateQuery string
		var args []interface{}

		if record.newFrom != "" {
			// 群组消息：更新 chat_id 和 from
			updateQuery = "UPDATE cloud_chat_messages SET chat_id = ?, " + "`from`" + " = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
			args = []interface{}{record.newChatID, record.newFrom, record.id}
		} else {
			// 个人消息：只更新 chat_id，不更新 from
			updateQuery = "UPDATE cloud_chat_messages SET chat_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?"
			args = []interface{}{record.newChatID, record.id}
		}

		_, err := tx.Exec(updateQuery, args...)
		if err != nil {
			return fmt.Errorf("failed to update record %s: %v", record.id, err)
		}

		fmt.Printf("Updated record %s: message_id='%s' -> chat_id='%s'%s\n",
			record.id, record.messageID, record.newChatID,
			func() string {
				if record.newFrom != "" {
					return fmt.Sprintf(", from='%s'", record.newFrom)
				}
				return " (from unchanged)"
			}())
	}

	// 提交事务
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("failed to commit transaction: %v", err)
	}

	return nil
}

// parseMessageID 解析 message_id 并返回新的 chat_id 和 from 值
func parseMessageID(messageID string) (chatID string, from string) {
	// 去除可能的空白字符
	messageID = strings.TrimSpace(messageID)

	// 按 _ 分割
	parts := strings.Split(messageID, "_")

	if len(parts) < 2 {
		return "", ""
	}

	// 检查是否是群组消息 (包含 g.us)
	isGroupMessage := strings.Contains(messageID, "g.us")

	var chatIDPart, fromPart string

	if isGroupMessage {
		// 群组消息：第二部分是 chat_id，第四部分是 from
		chatIDPart = parts[1]
		if len(parts) >= 4 {
			fromPart = parts[3]
		}
	} else {
		// 非群组消息：第二部分是 chat_id
		chatIDPart = parts[1]
		// 个人消息不更新 from 字段，返回特殊标记表示不更新
		fromPart = "NO_UPDATE"
	}

	// 为 chat_id 添加 WhatsApp 后缀
	if chatIDPart != "" {
		if isGroupMessage {
			// 检查是否已经包含 @g.us 后缀
			if !strings.HasSuffix(chatIDPart, "@g.us") {
				chatID = chatIDPart + "@g.us"
			} else {
				chatID = chatIDPart
			}
		} else {
			// 检查是否已经包含后缀
			if !strings.Contains(chatIDPart, "@") {
				chatID = chatIDPart + "@c.us"
			} else {
				chatID = chatIDPart
			}
		}
	}

	return chatID, fromPart
}
