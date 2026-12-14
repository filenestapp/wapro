package services

import (
	"testing"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

func searchTestMessage(id uint, messageID, chatID string, timestamp int64, quotedMessageID string) *models.CloudChatMessage {
	return &models.CloudChatMessage{
		BaseModel:       models.BaseModel{ID: id},
		MessageID:       messageID,
		ChatID:          chatID,
		Body:            "gearbox overhaul",
		Timestamp:       timestamp,
		QuotedMessageID: quotedMessageID,
	}
}

func TestBuildGroupMessageSearchItemsReturnsBidirectionalRelations(t *testing.T) {
	hit := searchTestMessage(10, "hit-1", "1203@g.us", 1000, "quoted-1")
	quoted := searchTestMessage(5, "quoted-1", "1203@g.us", 900, "")
	referencing := searchTestMessage(12, "ref-1", "1203@g.us", 1100, "hit-1")

	service := &cloudChatMessageService{}
	items := service.buildGroupMessageSearchItems([]*models.CloudChatMessage{hit}, groupMessageRelatedData{
		QuotedByHit:      map[uint]*models.CloudChatMessage{10: quoted},
		ReferencingByHit: map[uint][]*models.CloudChatMessage{10: {referencing}},
	})

	if len(items) != 1 {
		t.Fatalf("expected 1 item, got %d", len(items))
	}
	item := items[0]
	if item.ContextMode != GroupMessageContextModeRelated {
		t.Fatalf("expected context mode %q, got %q", GroupMessageContextModeRelated, item.ContextMode)
	}
	if item.Message.ID != "hit-1" {
		t.Fatalf("expected hit message id hit-1, got %q", item.Message.ID)
	}
	if len(item.RelatedMessages) != 2 {
		t.Fatalf("expected 2 related messages, got %d", len(item.RelatedMessages))
	}
	if item.RelatedMessages[0].ID != "quoted-1" || item.RelatedMessages[0].Relation != GroupMessageRelationQuoted {
		t.Fatalf("unexpected first related message: %#v", item.RelatedMessages[0])
	}
	if item.RelatedMessages[1].ID != "ref-1" || item.RelatedMessages[1].Relation != GroupMessageRelationReferencing {
		t.Fatalf("unexpected second related message: %#v", item.RelatedMessages[1])
	}
}

func TestBuildGroupMessageSearchItemsSkipsSelfAndDuplicates(t *testing.T) {
	hit := searchTestMessage(10, "hit-1", "1203@g.us", 1000, "")
	quoting := searchTestMessage(12, "ref-1", "1203@g.us", 1100, "hit-1")
	quotingCopy := searchTestMessage(13, "ref-1", "1203@g.us", 1100, "hit-1")
	quoted := searchTestMessage(10, "hit-1", "1203@g.us", 1000, "")

	service := &cloudChatMessageService{}
	items := service.buildGroupMessageSearchItems([]*models.CloudChatMessage{hit}, groupMessageRelatedData{
		QuotedByHit:      map[uint]*models.CloudChatMessage{10: quoted},
		ReferencingByHit: map[uint][]*models.CloudChatMessage{10: {quoting, quotingCopy}},
	})

	if len(items[0].RelatedMessages) != 1 {
		t.Fatalf("expected deduplicated related messages, got %#v", items[0].RelatedMessages)
	}
	if items[0].RelatedMessages[0].ID != "ref-1" {
		t.Fatalf("expected ref-1 as related message, got %q", items[0].RelatedMessages[0].ID)
	}
}

func TestBuildGroupMessageSearchItemsFallsBackToPrecedingMessages(t *testing.T) {
	hit := searchTestMessage(10, "hit-1", "1203@g.us", 1000, "")
	preceding := []*models.CloudChatMessage{
		searchTestMessage(1, "before-1", "1203@g.us", 800, ""),
		searchTestMessage(2, "before-2", "1203@g.us", 900, ""),
	}

	service := &cloudChatMessageService{}
	items := service.buildGroupMessageSearchItems([]*models.CloudChatMessage{hit}, groupMessageRelatedData{
		PrecedingByHit: map[uint][]*models.CloudChatMessage{10: preceding},
	})

	item := items[0]
	if item.ContextMode != GroupMessageContextModePreceding {
		t.Fatalf("expected context mode %q, got %q", GroupMessageContextModePreceding, item.ContextMode)
	}
	if item.RelatedTruncated {
		t.Fatalf("preceding context must not be marked truncated")
	}
	if len(item.RelatedMessages) != 2 {
		t.Fatalf("expected 2 preceding messages, got %d", len(item.RelatedMessages))
	}
	for _, related := range item.RelatedMessages {
		if related.Relation != GroupMessageRelationPreceding {
			t.Fatalf("expected preceding relation, got %q", related.Relation)
		}
	}
}

func TestBuildGroupMessageSearchItemsKeepsRelatedWhenPrecedingAlsoPresent(t *testing.T) {
	hit := searchTestMessage(10, "hit-1", "1203@g.us", 1000, "")
	preceding := []*models.CloudChatMessage{searchTestMessage(1, "before-1", "1203@g.us", 800, "")}

	service := &cloudChatMessageService{}
	items := service.buildGroupMessageSearchItems([]*models.CloudChatMessage{hit}, groupMessageRelatedData{
		PrecedingByHit: map[uint][]*models.CloudChatMessage{10: preceding},
		TruncatedByHit: map[uint]bool{10: true},
	})

	if items[0].ContextMode != GroupMessageContextModePreceding {
		t.Fatalf("expected preceding context for hit without relations, got %q", items[0].ContextMode)
	}
	if items[0].RelatedTruncated {
		t.Fatalf("truncation only applies to related messages")
	}
}

func TestBuildGroupMessageSearchItemsMarksTruncationForRelatedMessages(t *testing.T) {
	hit := searchTestMessage(10, "hit-1", "1203@g.us", 1000, "")
	referencing := []*models.CloudChatMessage{searchTestMessage(12, "ref-1", "1203@g.us", 1100, "hit-1")}

	service := &cloudChatMessageService{}
	items := service.buildGroupMessageSearchItems([]*models.CloudChatMessage{hit}, groupMessageRelatedData{
		ReferencingByHit: map[uint][]*models.CloudChatMessage{10: referencing},
		TruncatedByHit:   map[uint]bool{10: true},
	})

	if !items[0].RelatedTruncated {
		t.Fatalf("expected truncated related messages to be reported")
	}
	if items[0].ContextMode != GroupMessageContextModeRelated {
		t.Fatalf("expected related context, got %q", items[0].ContextMode)
	}
}

func TestBuildGroupMessageSearchItemsWithoutContext(t *testing.T) {
	hit := searchTestMessage(10, "hit-1", "1203@g.us", 1000, "")

	service := &cloudChatMessageService{}
	items := service.buildGroupMessageSearchItems([]*models.CloudChatMessage{hit}, groupMessageRelatedData{})

	if items[0].ContextMode != GroupMessageContextModeNone {
		t.Fatalf("expected context mode %q, got %q", GroupMessageContextModeNone, items[0].ContextMode)
	}
	if len(items[0].RelatedMessages) != 0 {
		t.Fatalf("expected empty related messages, got %#v", items[0].RelatedMessages)
	}
}
