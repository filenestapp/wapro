package main

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
	"github.com/wa-plus/wa-plus-extension/server/internal/repositories"
	"github.com/wa-plus/wa-plus-extension/server/internal/services/integrations"
)

// runRecords has one action, whose run goes on until release is closed.
type runRecords struct {
	repositories.IntegrationRepository
	started, release chan struct{}
	save             func()
}

func (r *runRecords) FindAction(context.Context, uint, uint, string) (*models.IntegrationAction, error) {
	return &models.IntegrationAction{ID: "act_1", Name: "Order", Kind: "read", TimeoutSeconds: 30, Request: `{"method":"GET","path":"/"}`, Output: `{}`,
		Connection: &models.IntegrationConnection{ID: "con_1", BaseURL: "https://example.com", AuthType: "bearer"}}, nil
}
func (r *runRecords) CreateRun(context.Context, *models.IntegrationRun) error {
	r.started <- struct{}{}
	<-r.release
	return nil
}
func (r *runRecords) SaveRun(context.Context, *models.IntegrationRun) error { r.save(); return nil }

func TestShutdownRecordsARunBeforeTheDatabaseCloses(t *testing.T) {
	// Never connects: only whether it was closed matters.
	db, err := gorm.Open(mysql.New(mysql.Config{DSN: "nobody@tcp(127.0.0.1:1)/none", SkipInitializeWithVersion: true}), &gorm.Config{DisableAutomaticPing: true})
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	closed := func() bool { return strings.Contains(pool.Ping().Error(), "database is closed") }

	saved := false
	records := &runRecords{started: make(chan struct{}, 1), release: make(chan struct{}), save: func() {
		saved = true
		if closed() {
			t.Error("the database was closed before the run was recorded")
		}
	}}
	keys, err := integrations.ParseKeyring("a:MTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTE=")
	if err != nil {
		t.Fatal(err)
	}
	service := integrations.NewService(records, keys)
	run := func() error {
		_, err := service.Run(context.Background(), integrations.Caller{TenantID: 1, UserID: 1}, "act_1", nil, nil)
		return err
	}
	go run() // not part of an HTTP request, like one that came over the WebSocket
	<-records.started

	app := &App{srv: &http.Server{}, database: db, integrations: service}
	stopped := make(chan struct{})
	go func() { app.shutdown(); close(stopped) }()
	select {
	case <-stopped:
		t.Fatal("the server did not wait for the run")
	case <-time.After(200 * time.Millisecond):
	}
	if err := run(); !errors.Is(err, integrations.ErrStopping) {
		t.Errorf("a new run: %v", err)
	}
	close(records.release)
	<-stopped
	if !saved || !closed() {
		t.Errorf("saved %v, closed %v", saved, closed())
	}
}
