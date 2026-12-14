package repositories

import (
	"errors"
	"testing"

	mysql "github.com/go-sql-driver/mysql"
)

func TestIsDuplicateEntryError(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{
			name: "mysql duplicate entry",
			err:  &mysql.MySQLError{Number: 1062, Message: "Duplicate entry 'x' for key 'idx_chat_message_unique'"},
			want: true,
		},
		{
			name: "wrapped mysql duplicate entry",
			err:  errors.New("Error 1062 (23000): Duplicate entry 'x' for key 'idx_chat_message_unique'"),
			want: true,
		},
		{
			name: "other mysql error",
			err:  &mysql.MySQLError{Number: 1064, Message: "syntax error"},
			want: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := isDuplicateEntryError(tt.err); got != tt.want {
				t.Fatalf("isDuplicateEntryError() = %v, want %v", got, tt.want)
			}
		})
	}
}
