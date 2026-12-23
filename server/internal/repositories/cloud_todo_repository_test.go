package repositories

import (
	"context"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
)

func todoTestDB(t *testing.T) (*gorm.DB, sqlmock.Sqlmock) {
	t.Helper()
	sqlDB, mock, err := sqlmock.New()
	if err != nil {
		t.Fatal(err)
	}
	db, err := gorm.Open(mysql.New(mysql.Config{Conn: sqlDB, SkipInitializeWithVersion: true}), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	return db, mock
}

func TestTodosSinceIncludeDeletedOnesAndUseTheTimeOfTheWrite(t *testing.T) {
	db, mock := todoTestDB(t)
	since := time.Date(2026, 12, 23, 1, 0, 0, 0, time.UTC)
	mock.ExpectQuery("^SELECT \\* FROM `cloud_todos` WHERE user_id = \\? AND updated_at >= \\? ORDER BY data_updated_at DESC$").
		WithArgs(3, since).WillReturnRows(sqlmock.NewRows([]string{"todo_id", "is_deleted"}).AddRow("a", true))
	todos, err := NewCloudTodoRepository(db).ListByUserIDAndSince(context.Background(), 3, since)
	if err != nil || len(todos) != 1 || !todos[0].IsDeleted {
		t.Fatalf("%v %+v", err, todos)
	}
}

func TestTodosWithoutATimeLeaveOutDeletedOnes(t *testing.T) {
	db, mock := todoTestDB(t)
	mock.ExpectQuery("^SELECT \\* FROM `cloud_todos` WHERE user_id = \\? AND is_deleted = \\? ORDER BY data_updated_at DESC$").
		WithArgs(3, false).WillReturnRows(sqlmock.NewRows([]string{"todo_id"}))
	if _, err := NewCloudTodoRepository(db).ListByUserIDAndSince(context.Background(), 3, time.Time{}); err != nil {
		t.Fatal(err)
	}
}

func TestFindTodoFindsADeletedOne(t *testing.T) {
	db, mock := todoTestDB(t)
	mock.ExpectQuery("^SELECT \\* FROM `cloud_todos` WHERE user_id = \\? AND todo_id = \\? ORDER BY `cloud_todos`.`id` LIMIT \\?$").
		WithArgs(3, "a", 1).WillReturnRows(sqlmock.NewRows([]string{"todo_id", "is_deleted"}).AddRow("a", true))
	todo, err := NewCloudTodoRepository(db).FindByUserIDAndTodoID(context.Background(), 3, "a")
	if err != nil || !todo.IsDeleted {
		t.Fatalf("%v %+v", err, todo)
	}
}

func TestAdminDeletionIsAChangeForTheDevices(t *testing.T) {
	db, mock := todoTestDB(t)
	mock.ExpectBegin()
	mock.ExpectExec("^UPDATE `cloud_todos` SET `data_updated_at`=\\?,`is_deleted`=\\?,`version`=version \\+ 1,`updated_at`=\\? WHERE id = \\? AND is_deleted = \\?$").
		WithArgs(sqlmock.AnyArg(), true, sqlmock.AnyArg(), "7", false).WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()
	if err := NewAdminTodoRepository(db).DeleteTodo(context.Background(), "7"); err != nil {
		t.Fatal(err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatal(err)
	}
}
