package repositories

import (
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func TestLikePatternNormalizesKeyword(t *testing.T) {
	tests := []struct {
		name    string
		keyword string
		want    string
	}{
		{name: "default keyword", keyword: "  Gearbox Overhaul ", want: "%gearbox overhaul%"},
		{name: "escapes wildcards", keyword: `100%_done\ok`, want: `%100\%\_done\\ok%`},
		{name: "blank keyword", keyword: "   ", want: ""},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := likePattern(tt.keyword); got != tt.want {
				t.Fatalf("likePattern(%q) = %q, want %q", tt.keyword, got, tt.want)
			}
		})
	}
}

func TestDedupeMessagesByMessageIDKeepsEarliestCopy(t *testing.T) {
	messages := []*models.CloudChatMessage{
		{BaseModel: models.BaseModel{ID: 1}, MessageID: "msg-1", UserID: 10},
		nil,
		{BaseModel: models.BaseModel{ID: 2}, MessageID: "msg-1", UserID: 11},
		{BaseModel: models.BaseModel{ID: 3}, MessageID: "msg-2", UserID: 10},
	}

	deduped := dedupeMessagesByMessageID(messages)

	if len(deduped) != 2 {
		t.Fatalf("expected 2 deduplicated messages, got %d", len(deduped))
	}
	if deduped[0].ID != 1 || deduped[0].UserID != 10 {
		t.Fatalf("expected the earliest copy of msg-1, got %#v", deduped[0])
	}
	if deduped[1].MessageID != "msg-2" {
		t.Fatalf("expected msg-2 in second position, got %q", deduped[1].MessageID)
	}
}

func TestSortMessagesAscendingBreaksTimestampTiesByID(t *testing.T) {
	messages := []*models.CloudChatMessage{
		{BaseModel: models.BaseModel{ID: 5}, Timestamp: 200},
		{BaseModel: models.BaseModel{ID: 3}, Timestamp: 200},
		{BaseModel: models.BaseModel{ID: 4}, Timestamp: 100},
	}

	sortMessagesAscending(messages)

	want := []uint{4, 3, 5}
	for index, id := range want {
		if messages[index].ID != id {
			t.Fatalf("unexpected order at %d: got %d, want %d", index, messages[index].ID, id)
		}
	}
}
