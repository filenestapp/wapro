package repositories

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/wa-plus/wa-plus-extension/server/internal/models"
)

// ErrIntegrationLimit means that the workspace already has the most items it may have.
var ErrIntegrationLimit = errors.New("integration limit reached")

// IntegrationRepository stores connections, actions and runs. Every read is limited to one workspace
// and to what the user may see: team items and the user's own. A missing row is gorm.ErrRecordNotFound.
type IntegrationRepository interface {
	ListConnections(ctx context.Context, tenantID, userID uint) ([]models.IntegrationConnection, error)
	FindConnection(ctx context.Context, tenantID, userID uint, id string) (*models.IntegrationConnection, error)
	CreateConnection(ctx context.Context, connection *models.IntegrationConnection, limit int) error
	// UpdateConnection saves the row if it still has the given version and reports whether it did.
	UpdateConnection(ctx context.Context, connection *models.IntegrationConnection, version uint) (bool, error)
	DeleteConnection(ctx context.Context, tenantID uint, id string) error

	// Actions are read together with their connection.
	ListActions(ctx context.Context, tenantID, userID uint) ([]models.IntegrationAction, error)
	FindAction(ctx context.Context, tenantID, userID uint, id string) (*models.IntegrationAction, error)
	CreateAction(ctx context.Context, action *models.IntegrationAction, limit int) error
	UpdateAction(ctx context.Context, action *models.IntegrationAction, version uint) (bool, error)
	DeleteAction(ctx context.Context, tenantID uint, id string) error

	CreateRun(ctx context.Context, run *models.IntegrationRun) error
	// SaveRun writes the end of a run, also when CreateRun failed before.
	SaveRun(ctx context.Context, run *models.IntegrationRun) error
	ListRuns(ctx context.Context, query IntegrationRunQuery) ([]models.IntegrationRun, error)
	DeleteRunsBefore(ctx context.Context, before time.Time) error
}

// IntegrationRunQuery selects a page of runs, newest first.
type IntegrationRunQuery struct {
	TenantID, UserID uint
	TeamRuns         bool   // also the runs of team actions by other users
	ActionID         string // optional
	Before           string // optional run id: only older runs
	Limit            int
}

type integrationRepository struct {
	db *gorm.DB
}

func NewIntegrationRepository(db *gorm.DB) IntegrationRepository {
	return &integrationRepository{db: db}
}

const visibleConnection = "integration_connections.tenant_id = ? AND (integration_connections.user_id IS NULL OR integration_connections.user_id = ?)"

func (r *integrationRepository) ListConnections(ctx context.Context, tenantID, userID uint) ([]models.IntegrationConnection, error) {
	var connections []models.IntegrationConnection
	err := r.db.WithContext(ctx).Where(visibleConnection, tenantID, userID).Order("name, id").Find(&connections).Error
	return connections, err
}

func (r *integrationRepository) FindConnection(ctx context.Context, tenantID, userID uint, id string) (*models.IntegrationConnection, error) {
	var connection models.IntegrationConnection
	if err := r.db.WithContext(ctx).Where(visibleConnection, tenantID, userID).Where("id = ?", id).Take(&connection).Error; err != nil {
		return nil, err
	}
	return &connection, nil
}

// inWorkspace runs the change while it holds the workspace row, so that two requests cannot both
// pass a limit and no action is added to a connection that is being deleted.
func (r *integrationRepository) inWorkspace(ctx context.Context, tenantID uint, change func(tx *gorm.DB) error) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var id uint
		if err := tx.Model(&models.Tenant{}).Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ?", tenantID).Select("id").Take(&id).Error; err != nil {
			return err
		}
		return change(tx)
	})
}

func belowLimit(tx *gorm.DB, model any, tenantID uint, limit int) error {
	var count int64
	if err := tx.Model(model).Where("tenant_id = ?", tenantID).Count(&count).Error; err != nil {
		return err
	}
	if count >= int64(limit) {
		return ErrIntegrationLimit
	}
	return nil
}

func (r *integrationRepository) CreateConnection(ctx context.Context, connection *models.IntegrationConnection, limit int) error {
	return r.inWorkspace(ctx, connection.TenantID, func(tx *gorm.DB) error {
		if err := belowLimit(tx, &models.IntegrationConnection{}, connection.TenantID, limit); err != nil {
			return err
		}
		return tx.Create(connection).Error
	})
}

func (r *integrationRepository) UpdateConnection(ctx context.Context, connection *models.IntegrationConnection, version uint) (bool, error) {
	result := r.db.WithContext(ctx).Model(&models.IntegrationConnection{}).
		Where("tenant_id = ? AND id = ? AND version = ?", connection.TenantID, connection.ID, version).
		Select("Name", "BaseURL", "AuthType", "AuthIn", "AuthName", "AuthUsername", "AuthSettings", "Secret", "Version", "UpdatedAt").
		Updates(connection)
	return result.RowsAffected == 1, result.Error
}

func (r *integrationRepository) DeleteConnection(ctx context.Context, tenantID uint, id string) error {
	return r.inWorkspace(ctx, tenantID, func(tx *gorm.DB) error {
		return tx.Where("tenant_id = ? AND id = ?", tenantID, id).Delete(&models.IntegrationConnection{}).Error
	})
}

func (r *integrationRepository) visibleActions(ctx context.Context, tenantID, userID uint) *gorm.DB {
	return r.db.WithContext(ctx).
		Joins("JOIN integration_connections ON integration_connections.id = integration_actions.connection_id").
		Where(visibleConnection, tenantID, userID).
		Preload("Connection")
}

func (r *integrationRepository) ListActions(ctx context.Context, tenantID, userID uint) ([]models.IntegrationAction, error) {
	var actions []models.IntegrationAction
	err := r.visibleActions(ctx, tenantID, userID).Order("integration_actions.name, integration_actions.id").Find(&actions).Error
	return actions, err
}

func (r *integrationRepository) FindAction(ctx context.Context, tenantID, userID uint, id string) (*models.IntegrationAction, error) {
	var action models.IntegrationAction
	if err := r.visibleActions(ctx, tenantID, userID).Where("integration_actions.id = ?", id).Take(&action).Error; err != nil {
		return nil, err
	}
	if action.Connection == nil { // deleted between the two reads
		return nil, gorm.ErrRecordNotFound
	}
	return &action, nil
}

// connectionExists checks that the action's connection is still there. The caller holds the workspace.
func connectionExists(tx *gorm.DB, action *models.IntegrationAction) error {
	return tx.Select("id").Where("tenant_id = ? AND id = ?", action.TenantID, action.ConnectionID).
		Take(&models.IntegrationConnection{}).Error
}

func (r *integrationRepository) CreateAction(ctx context.Context, action *models.IntegrationAction, limit int) error {
	return r.inWorkspace(ctx, action.TenantID, func(tx *gorm.DB) error {
		if err := connectionExists(tx, action); err != nil {
			return err
		}
		if err := belowLimit(tx, &models.IntegrationAction{}, action.TenantID, limit); err != nil {
			return err
		}
		return tx.Omit(clause.Associations).Create(action).Error
	})
}

func (r *integrationRepository) UpdateAction(ctx context.Context, action *models.IntegrationAction, version uint) (bool, error) {
	var saved bool
	err := r.inWorkspace(ctx, action.TenantID, func(tx *gorm.DB) error {
		if err := connectionExists(tx, action); err != nil {
			return err
		}
		result := tx.Model(&models.IntegrationAction{}).
			Where("tenant_id = ? AND id = ? AND version = ?", action.TenantID, action.ID, version).
			Select("ConnectionID", "Name", "Kind", "Request", "Output", "TimeoutSeconds", "Version", "UpdatedAt").
			Updates(action)
		saved = result.RowsAffected == 1
		return result.Error
	})
	return saved, err
}

func (r *integrationRepository) DeleteAction(ctx context.Context, tenantID uint, id string) error {
	return r.db.WithContext(ctx).Where("tenant_id = ? AND id = ?", tenantID, id).Delete(&models.IntegrationAction{}).Error
}

func (r *integrationRepository) CreateRun(ctx context.Context, run *models.IntegrationRun) error {
	return r.db.WithContext(ctx).Create(run).Error
}

func (r *integrationRepository) SaveRun(ctx context.Context, run *models.IntegrationRun) error {
	return r.db.WithContext(ctx).Save(run).Error
}

func (r *integrationRepository) ListRuns(ctx context.Context, q IntegrationRunQuery) ([]models.IntegrationRun, error) {
	visible := func() *gorm.DB {
		tx := r.db.WithContext(ctx).Where("tenant_id = ?", q.TenantID)
		if q.TeamRuns {
			return tx.Where("(user_id = ? OR team)", q.UserID)
		}
		return tx.Where("user_id = ?", q.UserID)
	}
	query := visible()
	if q.ActionID != "" {
		query = query.Where("action_id = ?", q.ActionID)
	}
	if q.Before != "" {
		var last models.IntegrationRun
		if err := visible().Where("id = ?", q.Before).Take(&last).Error; err != nil {
			return nil, err
		}
		query = query.Where("(started_at < ? OR (started_at = ? AND id < ?))", last.StartedAt, last.StartedAt, last.ID)
	}
	runs := []models.IntegrationRun{}
	err := query.Order("started_at DESC, id DESC").Limit(q.Limit).Find(&runs).Error
	return runs, err
}

// DeleteRunsBefore deletes in small steps, so that it never locks many rows at once.
func (r *integrationRepository) DeleteRunsBefore(ctx context.Context, before time.Time) error {
	const step = 5000
	for {
		result := r.db.WithContext(ctx).Exec("DELETE FROM integration_runs WHERE started_at < ? LIMIT ?", before, step)
		if result.Error != nil || result.RowsAffected < step {
			return result.Error
		}
	}
}
