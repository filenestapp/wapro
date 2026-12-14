package repositories

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

func newDryRunRepository(t *testing.T) *cloudChatMessageRepository {
	t.Helper()
	sqlDB, _, err := sqlmock.New()
	if err != nil {
		t.Fatalf("failed to create sqlmock: %v", err)
	}
	gormDB, err := gorm.Open(mysql.New(mysql.Config{
		Conn:                      sqlDB,
		SkipInitializeWithVersion: true,
	}), &gorm.Config{DryRun: true})
	if err != nil {
		t.Fatalf("failed to open dry-run gorm db: %v", err)
	}
	return &cloudChatMessageRepository{db: gormDB}
}

func TestSearchGroupMessagesBaseQueryFiltersGroupChatsByKeywordAndRange(t *testing.T) {
	repo := newDryRunRepository(t)

	var rows []dedupMessageRow
	query := repo.searchGroupMessagesBaseQuery(context.Background(), 3, "Gearbox Overhaul", 100, 200).
		Select("MIN(id) AS id, MIN(timestamp) AS dedup_timestamp").
		Group("tenant_id, chat_id, message_id").
		Order("dedup_timestamp ASC, id ASC").
		Limit(10).
		Offset(20)
	// GORM reports "dry run mode unsupported" for Scan while still building the statement SQL,
	// which is what this test inspects.
	_ = query.Scan(&rows).Error

	sql := strings.ToLower(query.Statement.SQL.String())
	t.Logf("generated sql: %s", sql)

	for _, fragment := range []string{
		"min(id)",
		"min(timestamp)",
		"group by tenant_id, chat_id, message_id",
		"chat_id like ?",
		"is_deleted = ?",
		"tenant_id = ?",
		"timestamp >= ?",
		"timestamp <= ?",
		"lower(body) like ?",
		"limit ?",
		"offset ?",
	} {
		if !strings.Contains(sql, fragment) {
			t.Fatalf("generated sql is missing %q: %s", fragment, sql)
		}
	}

	args := make([]string, 0, len(query.Statement.Vars))
	for _, value := range query.Statement.Vars {
		args = append(args, strings.ToLower(fmt.Sprint(value)))
	}
	joined := strings.Join(args, "|")
	for _, expected := range []string{"%@g.us", "%gearbox overhaul%"} {
		if !strings.Contains(joined, expected) {
			t.Fatalf("generated args are missing %q: %s", expected, joined)
		}
	}
}
