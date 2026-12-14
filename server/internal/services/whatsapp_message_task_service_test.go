package services

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// fakeWhatsAppMessageTaskRepo 是 WhatsAppMessageTaskRepository 的内存实现。
type fakeWhatsAppMessageTaskRepo struct {
	mu       sync.Mutex
	nextID   uint
	tasks    map[uint]*models.WhatsAppMessageTask
	failures []models.WhatsAppMessageTaskFailure
	sentID   uint
	failedID uint
}

func newFakeWhatsAppMessageTaskRepo() *fakeWhatsAppMessageTaskRepo {
	return &fakeWhatsAppMessageTaskRepo{
		nextID: 1,
		tasks:  make(map[uint]*models.WhatsAppMessageTask),
	}
}

func (f *fakeWhatsAppMessageTaskRepo) Create(ctx context.Context, task *models.WhatsAppMessageTask) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	task.ID = f.nextID
	f.nextID++
	f.tasks[task.ID] = task
	return nil
}

func (f *fakeWhatsAppMessageTaskRepo) FindDueTasks(ctx context.Context, limit int, now time.Time) ([]models.WhatsAppMessageTask, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var result []models.WhatsAppMessageTask
	for _, t := range f.tasks {
		if (t.Status == models.WhatsAppMessageTaskStatusPending || t.Status == models.WhatsAppMessageTaskStatusFailed) &&
			t.NextRetryAt.Before(now) &&
			(t.Attempts < t.MaxAttempts || (t.BusinessType == models.WhatsAppMessageTaskBusinessTypeRetryUntilOnline && t.WaitingOnline)) {
			result = append(result, *t)
		}
	}
	return result, nil
}

func (f *fakeWhatsAppMessageTaskRepo) MarkProcessing(ctx context.Context, taskID uint) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	t, ok := f.tasks[taskID]
	if !ok {
		return false, nil
	}
	if t.Status != models.WhatsAppMessageTaskStatusPending && t.Status != models.WhatsAppMessageTaskStatusFailed {
		return false, nil
	}
	t.Status = models.WhatsAppMessageTaskStatusProcessing
	return true, nil
}

func (f *fakeWhatsAppMessageTaskRepo) MarkSent(ctx context.Context, taskID uint, requestID string, sentUserID string, sentAt time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sentID = taskID
	if t, ok := f.tasks[taskID]; ok {
		t.Status = models.WhatsAppMessageTaskStatusSent
		t.RequestID = requestID
		t.SentUserID = sentUserID
	}
	return nil
}

func (f *fakeWhatsAppMessageTaskRepo) MarkFailed(ctx context.Context, taskID uint, attempts int, nextRetryAt time.Time, lastError string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failedID = taskID
	if t, ok := f.tasks[taskID]; ok {
		t.Status = models.WhatsAppMessageTaskStatusFailed
		t.Attempts = attempts
		t.NextRetryAt = nextRetryAt
		t.LastError = lastError
	}
	return nil
}

func (f *fakeWhatsAppMessageTaskRepo) FindWaitingOnlineTasksByUser(ctx context.Context, userID string, limit int) ([]models.WhatsAppMessageTask, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var result []models.WhatsAppMessageTask
	for _, t := range f.tasks {
		if t.Status != models.WhatsAppMessageTaskStatusFailed || !t.WaitingOnline || t.Attempts >= t.MaxAttempts {
			continue
		}
		if t.UserID == userID || alternateUserIDsContain(t.AlternateUserID, userID) {
			result = append(result, *t)
		}
	}
	return result, nil
}

func alternateUserIDsContain(alternateUserIDs string, userID string) bool {
	for _, stored := range splitCommaSeparatedValues(alternateUserIDs) {
		if stored == userID {
			return true
		}
	}
	return false
}

func (f *fakeWhatsAppMessageTaskRepo) MarkWaitingOnline(ctx context.Context, taskID uint, waiting bool) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if t, ok := f.tasks[taskID]; ok {
		t.WaitingOnline = waiting
	}
	return nil
}

func (f *fakeWhatsAppMessageTaskRepo) RecordFailure(ctx context.Context, taskID uint, attempt int, errMessage string, failedAt time.Time) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failures = append(f.failures, models.WhatsAppMessageTaskFailure{
		ID:       uint(len(f.failures) + 1),
		TaskID:   taskID,
		Attempt:  attempt,
		Error:    errMessage,
		FailedAt: failedAt,
	})
	return nil
}

func (f *fakeWhatsAppMessageTaskRepo) ResetFailedTasksForRetry(ctx context.Context, userID string, now time.Time) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var count int64
	for _, t := range f.tasks {
		if t.Status != models.WhatsAppMessageTaskStatusFailed {
			continue
		}
		t.UserID = userID
		t.AlternateUserID = ""
		t.Status = models.WhatsAppMessageTaskStatusPending
		t.Attempts = 0
		t.WaitingOnline = false
		t.NextRetryAt = now
		t.LastError = ""
		t.SentUserID = ""
		count++
	}
	return count, nil
}

// newTestTaskService 创建任务服务。
func newTestTaskService(repo *fakeWhatsAppMessageTaskRepo, sender *fakeWhatsAppMessageSender) WhatsAppMessageTaskService {
	return NewWhatsAppMessageTaskService(repo, sender)
}

// fakeWhatsAppMessageSender 捕获发送入参的内存实现，可针对不同用户设置在线状态。
type fakeWhatsAppMessageSender struct {
	mu             sync.Mutex
	online         bool
	onlineByUser   map[string]bool
	sendErr        error
	captured       []map[string]interface{}
	sendUserIDs    []string // 实际发起发送请求的账号，按顺序记录
	checkedUserIDs []string // IsUserOnline 被查询的账号，按顺序记录
}

func newFakeWhatsAppMessageSender(online bool) *fakeWhatsAppMessageSender {
	return &fakeWhatsAppMessageSender{
		online:       online,
		onlineByUser: make(map[string]bool),
	}
}

func (f *fakeWhatsAppMessageSender) setOnline(online bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.online = online
}

func (f *fakeWhatsAppMessageSender) setUserOnline(userID string, online bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.onlineByUser[userID] = online
}

func (f *fakeWhatsAppMessageSender) setSendError(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sendErr = err
}

func (f *fakeWhatsAppMessageSender) IsUserOnline(userID string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.checkedUserIDs = append(f.checkedUserIDs, userID)
	if online, ok := f.onlineByUser[userID]; ok {
		return online
	}
	return f.online
}

func (f *fakeWhatsAppMessageSender) SendRequestToUserAndWait(userID string, action string, params map[string]interface{}) (interface{}, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	// 即使发送失败也记录发起发送的账号，便于断言“使用了哪个账号发送”。
	f.sendUserIDs = append(f.sendUserIDs, userID)
	if f.sendErr != nil {
		return nil, f.sendErr
	}
	f.captured = append(f.captured, params)
	return map[string]interface{}{"id": "msg123", "ack": 1}, nil
}

func (f *fakeWhatsAppMessageSender) lastParams() map[string]interface{} {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.captured) == 0 {
		return nil
	}
	return f.captured[len(f.captured)-1]
}

func TestEnqueueTextMessageSetsQuotedMessageID(t *testing.T) {
	svc := newTestTaskService(newFakeWhatsAppMessageTaskRepo(), newFakeWhatsAppMessageSender(true))

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "true_123@g.us_ABC", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	if task.QuotedMessageID != "true_123@g.us_ABC" {
		t.Errorf("QuotedMessageID = %q, want %q", task.QuotedMessageID, "true_123@g.us_ABC")
	}
	if task.ChatID != "group@broadcast" || task.BusinessType != "grn_created" || task.BusinessID != 42 {
		t.Errorf("unexpected task fields: %+v", task)
	}
}

func TestEnqueueTextMessageTrimsEmptyQuotedMessageID(t *testing.T) {
	svc := newTestTaskService(newFakeWhatsAppMessageTaskRepo(), newFakeWhatsAppMessageSender(true))

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "  ", "retry_until_online", 1)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}
	if task.QuotedMessageID != "" {
		t.Errorf("QuotedMessageID = %q, want empty", task.QuotedMessageID)
	}
}

func TestEnqueueTextMessageNormalizesAlternateUserIDs(t *testing.T) {
	svc := newTestTaskService(newFakeWhatsAppMessageTaskRepo(), newFakeWhatsAppMessageSender(true))

	task, err := svc.EnqueueTextMessage(context.Background(), "1", " 2 , 3 ,2 ", "group@broadcast", "hello", "", "retry_until_online", 1)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}
	if task.AlternateUserID != "2,3" {
		t.Errorf("AlternateUserID = %q, want %q", task.AlternateUserID, "2,3")
	}
	if task.MaxAttempts != whatsAppDefaultMaxAttempts {
		t.Errorf("MaxAttempts = %d, want %d", task.MaxAttempts, whatsAppDefaultMaxAttempts)
	}
}

func TestEnqueueTextMessageWithoutAlternateUserIDsKeepsDefaultMaxAttempts(t *testing.T) {
	svc := newTestTaskService(newFakeWhatsAppMessageTaskRepo(), newFakeWhatsAppMessageSender(true))

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "retry_until_online", 1)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}
	if task.MaxAttempts != whatsAppDefaultMaxAttempts {
		t.Errorf("MaxAttempts = %d, want %d", task.MaxAttempts, whatsAppDefaultMaxAttempts)
	}
	if task.AlternateUserID != "" {
		t.Errorf("AlternateUserID = %q, want empty", task.AlternateUserID)
	}
}

func TestProcessTaskSendsWithQuotedMsgOption(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "true_123@g.us_ABC", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	params := sender.lastParams()
	if params == nil {
		t.Fatal("no params captured by sender")
	}
	if params["namespace"] != "chat" || params["function"] != "sendTextMessage" {
		t.Errorf("unexpected namespace/function: %+v", params)
	}
	sendParams, ok := params["params"].(map[string]interface{})
	if !ok {
		t.Fatalf("params[params] is not a map: %+v", params)
	}
	options, ok := sendParams["options"].(map[string]interface{})
	if !ok {
		t.Fatalf("send params missing options: %+v", sendParams)
	}
	if options["quotedMsg"] != "true_123@g.us_ABC" {
		t.Errorf("options.quotedMsg = %v, want %q", options["quotedMsg"], "true_123@g.us_ABC")
	}
	if repo.sentID != task.ID {
		t.Errorf("task %d was not marked as sent (sentID=%d)", task.ID, repo.sentID)
	}
}

func TestProcessTaskOfflineFailureMarksWaitingOnline(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(false)
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusFailed {
		t.Fatalf("status = %s, want failed", updated.Status)
	}
	if !updated.WaitingOnline {
		t.Errorf("WaitingOnline = false, want true for offline failure")
	}
	if updated.Attempts != 1 {
		t.Errorf("Attempts = %d, want 1", updated.Attempts)
	}
}

func TestProcessTaskTimeoutFailureMarksWaitingOnline(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	sender.setSendError(errors.New("request timeout after 30 seconds"))
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if !updated.WaitingOnline {
		t.Errorf("WaitingOnline = false, want true for timeout failure")
	}
	if repo.sentID == task.ID {
		t.Errorf("task %d should not be marked sent", task.ID)
	}
}

func TestProcessTaskGenericFailureNotWaitingOnline(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	sender.setSendError(errors.New("extension error: invalid chat id"))
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if updated.WaitingOnline {
		t.Errorf("WaitingOnline = true, want false for generic failure")
	}
}

func TestHandleUserOnlineRetriesWaitingTasksImmediately(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(false)
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	// Simulate an offline failure that leaves the task waiting for online.
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)
	if !repo.tasks[task.ID].WaitingOnline {
		t.Fatalf("precondition: task should be waiting for online")
	}

	// Account comes online: waiting tasks must be retried immediately.
	sender.setOnline(true)
	svc.HandleUserOnline(context.Background(), "1")

	if repo.sentID != task.ID {
		t.Errorf("waiting task %d was not retried immediately (sentID=%d)", task.ID, repo.sentID)
	}
	if repo.tasks[task.ID].Status != models.WhatsAppMessageTaskStatusSent {
		t.Errorf("status = %s, want sent", repo.tasks[task.ID].Status)
	}
}

func TestHandleUserOnlineMatchesAlternateUserID(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(false)
	svc := newTestTaskService(repo, sender)

	// 主账号为 1，备用账号 2、3；全部离线失败。
	task, err := svc.EnqueueTextMessage(context.Background(), "1", "2,3", "group@broadcast", "hello", "", "retry_until_online", 1)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)
	if !repo.tasks[task.ID].WaitingOnline {
		t.Fatalf("precondition: task should be waiting for online")
	}

	// 备用账号 3 上线：应命中该任务并立即重试发送。
	sender.setUserOnline("3", true)
	svc.HandleUserOnline(context.Background(), "3")

	updated := repo.tasks[task.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusSent {
		t.Fatalf("status = %s, want sent via alternate account 3", updated.Status)
	}
	if updated.SentUserID != "3" {
		t.Errorf("SentUserID = %q, want %q", updated.SentUserID, "3")
	}
}

func TestHandleUserOnlineSkipsWhenNoWaitingTasks(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	svc := newTestTaskService(repo, sender)

	svc.HandleUserOnline(context.Background(), "1")

	sender.mu.Lock()
	captured := len(sender.captured)
	sender.mu.Unlock()
	if captured != 0 {
		t.Errorf("expected no sends when there are no waiting tasks, got %d", captured)
	}
}

func TestProcessTaskRecordsFailureWhenOffline(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(false)
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	if len(repo.failures) != 1 {
		t.Fatalf("expected 1 failure record, got %d", len(repo.failures))
	}
	f := repo.failures[0]
	if f.TaskID != task.ID {
		t.Errorf("failure TaskID = %d, want %d", f.TaskID, task.ID)
	}
	if f.Attempt != 1 {
		t.Errorf("failure Attempt = %d, want 1", f.Attempt)
	}
	if f.Error != "WhatsApp extension is not connected" {
		t.Errorf("failure Error = %q, want %q", f.Error, "WhatsApp extension is not connected")
	}
	if f.FailedAt.IsZero() {
		t.Error("failure FailedAt should not be zero")
	}
}

func TestProcessTaskRecordsFailureOnSendError(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	sender.setSendError(errors.New("extension error: invalid chat id"))
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	if len(repo.failures) != 1 {
		t.Fatalf("expected 1 failure record, got %d", len(repo.failures))
	}
	f := repo.failures[0]
	if f.Error != "extension error: invalid chat id" {
		t.Errorf("failure Error = %q, want %q", f.Error, "extension error: invalid chat id")
	}
}

func TestProcessTaskRecordsMultipleFailures(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(false)
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	// 第一次：账号离线失败
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)
	// 第二次：账号在线但发送报错
	sender.setOnline(true)
	sender.setSendError(errors.New("request timeout after 30 seconds"))
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	if len(repo.failures) != 2 {
		t.Fatalf("expected 2 failure records, got %d", len(repo.failures))
	}
	if repo.failures[0].Attempt != 1 || repo.failures[1].Attempt != 2 {
		t.Errorf("unexpected attempts: %+v", repo.failures)
	}
	if repo.failures[0].Error != "WhatsApp extension is not connected" || repo.failures[1].Error != "request timeout after 30 seconds" {
		t.Errorf("unexpected failure reasons: %+v", repo.failures)
	}
	if !repo.failures[0].FailedAt.Before(repo.failures[1].FailedAt) {
		t.Error("first failure time should be before second failure time")
	}
}

func TestProcessTaskSuccessRecordsNoFailure(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "grn_created", 42)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	if len(repo.failures) != 0 {
		t.Errorf("expected no failure records on success, got %d", len(repo.failures))
	}
}

func TestProcessTaskSendsWithoutQuoteWhenQuotedMessageIDEmpty(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	svc := newTestTaskService(repo, sender)

	task, err := svc.EnqueueTextMessage(context.Background(), "1", "", "group@broadcast", "hello", "", "retry_until_online", 1)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}

	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	params := sender.lastParams()
	if params == nil {
		t.Fatal("no params captured by sender")
	}
	sendParams, ok := params["params"].(map[string]interface{})
	if !ok {
		t.Fatalf("params[params] is not a map: %+v", params)
	}
	if _, hasOptions := sendParams["options"]; hasOptions {
		t.Errorf("send params should not include options when quotedMessageId is empty: %+v", sendParams)
	}
	if repo.sentID != task.ID {
		t.Errorf("task %d was not marked as sent (sentID=%d)", task.ID, repo.sentID)
	}
}

// enqueueWithAlternateUserIDs 入队一条带备用账号的任务。
func enqueueWithAlternateUserIDs(t *testing.T, svc WhatsAppMessageTaskService, primary, alternateUserIDs string) *models.WhatsAppMessageTask {
	t.Helper()
	task, err := svc.EnqueueTextMessage(context.Background(), primary, alternateUserIDs, "group@broadcast", "hello", "", "retry_until_online", 1)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}
	return task
}

func TestProcessTaskSendsWithPrimaryFirstAndRecordsNoPhone(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	sender.setUserOnline("1", true)
	sender.setUserOnline("2", false)
	svc := newTestTaskService(repo, sender)

	task := enqueueWithAlternateUserIDs(t, svc, "1", "2")
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusSent {
		t.Fatalf("status = %s, want sent by primary account", updated.Status)
	}
	if len(sender.sendUserIDs) != 1 || sender.sendUserIDs[0] != "1" {
		t.Errorf("message should be sent by primary account first, got senders %v", sender.sendUserIDs)
	}
	// 由主账号（user id）发送成功时不记录手机号。
	if updated.SentUserID != "" {
		t.Errorf("SentUserID = %q, want empty when primary account sent", updated.SentUserID)
	}
}

func TestProcessTaskUsesAlternateAccountWhenPrimaryOffline(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	sender.setUserOnline("1", false)
	sender.setUserOnline("2", true)
	svc := newTestTaskService(repo, sender)

	task := enqueueWithAlternateUserIDs(t, svc, "1", "2")
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusSent {
		t.Fatalf("status = %s, want sent via alternate account", updated.Status)
	}
	if len(sender.sendUserIDs) != 1 || sender.sendUserIDs[0] != "2" {
		t.Errorf("message should be sent by alternate account once, got senders %v", sender.sendUserIDs)
	}
	// sent_user_id 记录发送成功的备用账号 user_id。
	if updated.SentUserID != "2" {
		t.Errorf("SentUserID = %q, want %q", updated.SentUserID, "2")
	}
}

func TestProcessTaskTriesAlternateAccountsInOrder(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	sender.setUserOnline("1", false)
	sender.setUserOnline("2", false)
	sender.setUserOnline("3", true)
	svc := newTestTaskService(repo, sender)

	task := enqueueWithAlternateUserIDs(t, svc, "1", "2,3")
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusSent {
		t.Fatalf("status = %s, want sent via third account", updated.Status)
	}
	wantChecked := []string{"1", "2", "3"}
	if len(sender.checkedUserIDs) != len(wantChecked) {
		t.Fatalf("checked accounts = %v, want %v", sender.checkedUserIDs, wantChecked)
	}
	for i, want := range wantChecked {
		if sender.checkedUserIDs[i] != want {
			t.Errorf("attempt %d checked %q, want %q", i+1, sender.checkedUserIDs[i], want)
		}
	}
	if updated.SentUserID != "3" {
		t.Errorf("SentUserID = %q, want %q", updated.SentUserID, "3")
	}
}

func TestProcessTaskAllOfflineMarksWaitingOnlineWithFiveSecondRetry(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(false)
	svc := newTestTaskService(repo, sender)

	task := enqueueWithAlternateUserIDs(t, svc, "1", "2")
	before := time.Now()
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusFailed {
		t.Fatalf("status = %s, want failed", updated.Status)
	}
	if updated.Attempts != 1 {
		t.Errorf("Attempts = %d, want 1", updated.Attempts)
	}
	if !updated.WaitingOnline {
		t.Error("WaitingOnline = false, want true after offline failures")
	}
	if len(sender.sendUserIDs) != 0 {
		t.Errorf("no real send should happen when all accounts offline, got %v", sender.sendUserIDs)
	}
	// 仍处于离线等待：应约每 5 秒重试，而不是 24 小时退避。
	expected := before.Add(whatsAppOfflineRetryInterval)
	if updated.NextRetryAt.Before(expected.Add(-time.Second)) || updated.NextRetryAt.After(expected.Add(time.Second)) {
		t.Errorf("NextRetryAt = %v, want around %v (5s interval)", updated.NextRetryAt, expected)
	}
	if len(repo.failures) != 1 || repo.failures[0].Attempt != 1 {
		t.Errorf("expected a single failure record for the round, got %+v", repo.failures)
	}
}

func TestProcessTaskGenericFailureWithAlternatesDoesNotWaitOnline(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	sender.setSendError(errors.New("extension error: something wrong"))
	svc := newTestTaskService(repo, sender)

	task := enqueueWithAlternateUserIDs(t, svc, "1", "2,3")
	svc.(*whatsAppMessageTaskService).processTask(context.Background(), task)

	updated := repo.tasks[task.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusFailed {
		t.Fatalf("status = %s, want failed", updated.Status)
	}
	if updated.WaitingOnline {
		t.Error("WaitingOnline = true, want false when failures are not offline-related")
	}
	// 主账号 + 两个备用账号各尝试一次。
	wantSenders := []string{"1", "2", "3"}
	if len(sender.sendUserIDs) != len(wantSenders) {
		t.Fatalf("send attempts = %v, want %v", sender.sendUserIDs, wantSenders)
	}
	for i, want := range wantSenders {
		if sender.sendUserIDs[i] != want {
			t.Errorf("send attempt %d used user %q, want %q", i+1, sender.sendUserIDs[i], want)
		}
	}
}

func TestRetryFailedTasksWithSenderResetsOnlyFailedTasks(t *testing.T) {
	repo := newFakeWhatsAppMessageTaskRepo()
	sender := newFakeWhatsAppMessageSender(true)
	svc := newTestTaskService(repo, sender)
	ctx := context.Background()

	failedTask, err := svc.EnqueueTextMessage(ctx, "1", "2", "group@broadcast", "hello", "", "retry_until_online", 1)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}
	if err := repo.MarkFailed(ctx, failedTask.ID, 3, time.Now(), "boom"); err != nil {
		t.Fatalf("MarkFailed returned error: %v", err)
	}
	if err := repo.MarkWaitingOnline(ctx, failedTask.ID, true); err != nil {
		t.Fatalf("MarkWaitingOnline returned error: %v", err)
	}

	sentTask, err := svc.EnqueueTextMessage(ctx, "1", "", "group@broadcast", "already sent", "", "grn_created", 2)
	if err != nil {
		t.Fatalf("EnqueueTextMessage returned error: %v", err)
	}
	if err := repo.MarkSent(ctx, sentTask.ID, "req-1", "", time.Now()); err != nil {
		t.Fatalf("MarkSent returned error: %v", err)
	}

	count, err := svc.RetryFailedTasksWithSender(ctx, "99")
	if err != nil {
		t.Fatalf("RetryFailedTasksWithSender returned error: %v", err)
	}
	if count != 1 {
		t.Fatalf("retried count = %d, want 1", count)
	}

	updated := repo.tasks[failedTask.ID]
	if updated.Status != models.WhatsAppMessageTaskStatusPending {
		t.Errorf("status = %s, want pending", updated.Status)
	}
	if updated.UserID != "99" {
		t.Errorf("userId = %s, want 99", updated.UserID)
	}
	if updated.AlternateUserID != "" {
		t.Errorf("alternateUserId = %q, want empty", updated.AlternateUserID)
	}
	if updated.Attempts != 0 {
		t.Errorf("attempts = %d, want 0", updated.Attempts)
	}
	if updated.WaitingOnline {
		t.Error("waitingOnline = true, want false")
	}
	if updated.LastError != "" {
		t.Errorf("lastError = %q, want empty", updated.LastError)
	}
	if got := repo.tasks[sentTask.ID]; got.Status != models.WhatsAppMessageTaskStatusSent {
		t.Errorf("sent task status = %s, want sent (must not be reset)", got.Status)
	}

	// 重置后的任务应被队列 worker 取出，并使用新账号发送。
	svc.(*whatsAppMessageTaskService).processDueTasks(ctx)
	if len(sender.sendUserIDs) != 1 || sender.sendUserIDs[0] != "99" {
		t.Fatalf("send accounts = %v, want [99]", sender.sendUserIDs)
	}
	if repo.tasks[failedTask.ID].Status != models.WhatsAppMessageTaskStatusSent {
		t.Errorf("status = %s, want sent after retry", repo.tasks[failedTask.ID].Status)
	}
}

func TestRetryFailedTasksWithSenderRequiresUserID(t *testing.T) {
	svc := newTestTaskService(newFakeWhatsAppMessageTaskRepo(), newFakeWhatsAppMessageSender(true))

	if _, err := svc.RetryFailedTasksWithSender(context.Background(), "  "); err == nil {
		t.Fatal("expected error for empty sender user id")
	}
}

func TestSplitCommaSeparatedValuesTrimsAndDeduplicates(t *testing.T) {
	got := splitCommaSeparatedValues(" 3 , 4 ,, 3 ")
	want := []string{"3", "4"}
	if len(got) != len(want) {
		t.Fatalf("splitCommaSeparatedValues = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("splitCommaSeparatedValues[%d] = %q, want %q", i, got[i], want[i])
		}
	}
	if joined := joinCommaSeparatedValues(want); joined != strings.Join(want, ",") {
		t.Errorf("joinCommaSeparatedValues = %q, want %q", joined, strings.Join(want, ","))
	}
}
