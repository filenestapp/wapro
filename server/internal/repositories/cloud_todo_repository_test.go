package repositories

import (
	"context"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

func TestTodosSinceIncludeDeletedOnesAndUseTheTimeOfTheWrite(t *testing.T) {
	sqlDB, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: sqlDB, SkipInitializeWithVersion: true}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	since := time.Date(2026, 12, 23, 1, 0, 0, 0, time.UTC)
	mock.ExpectQuery("^SELECT \\* FROM `cloud_todos` WHERE user_id = \\? AND updated_at > \\? ORDER BY data_updated_at DESC$").
		WithArgs(3, since).WillReturnRows(sqlmock.NewRows([]string{"todo_id", "is_deleted"}).AddRow("a", true))
	todos, err := NewCloudTodoRepository(db).ListByUserIDAndSince(context.Background(), 3, since)
	if err != nil || len(todos) != 1 || !todos[0].IsDeleted {
		t.Fatalf("%v %+v", err, todos)
	}
}
