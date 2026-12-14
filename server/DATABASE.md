# Database Architecture

This document describes the database architecture and management system for the WA Plus Extension server.

## Overview

The database system is designed to align with the client-side IndexedDB schema (version 10) while providing additional server-side capabilities for multi-tenancy and cloud synchronization.

## Schema Version

**Current Version: 10** (matches client-side schema)

## Models

### Core Models

#### Tenant
Represents a customer workspace or organization.

```go
type Tenant struct {
    BaseModel
    ExternalID   string // Unique identifier from external systems
    Name         string // Display name
    Locale       string // Default locale
    IsActive     bool   // Active status
    BillingEmail string // Billing contact
}
```

#### User
Belongs to a tenant and has role-based permissions.

```go
type User struct {
    BaseModel
    TenantID     uint      // Foreign key to Tenant
    ExternalID   string    // Unique identifier from external systems
    Email        string    // User email
    Role         string    // User role (admin, user, etc.)
    DisplayName  string    // Display name
    Permissions  string    // JSON-encoded permissions
    // ... additional fields
}
```

### Cloud Sync Models

All cloud sync models follow a consistent pattern with:
- Multi-tenancy support (`TenantID`, `UserID`)
- Version control (`Version`, `DataUpdatedAt`)
- Soft deletion (`IsDeleted`)
- Source tracking (`Source`)

#### CloudContact
Stores WhatsApp contact information.

```go
type CloudContact struct {
    BaseModel
    TenantID          uint
    UserID            uint
    ContactExternalID string         // WhatsApp contact ID
    ContactInfo       datatypes.JSON // Complete WhatsApp contact data
    CustomData        datatypes.JSON // User-defined custom data
    IsActive          bool
    Version           uint
    DataUpdatedAt     time.Time
    Source            string
    IsDeleted         bool
}
```

#### CloudMessage
Stores message templates.

```go
type CloudMessage struct {
    BaseModel
    TenantID      uint
    UserID        uint
    MessageID     string         // Template identifier
    Template      string         // Template name
    Subject       string         // Message subject
    Content       string         // Message content
    IsActive      bool
    Version       uint
    DataUpdatedAt time.Time
    Source        string
    IsDeleted     bool
}
```

#### CloudCampaign
Stores bulk message campaigns.

```go
type CloudCampaign struct {
    BaseModel
    TenantID       uint
    UserID         uint
    CampaignID     string
    Name           string
    MessageID      *string        // Reference to CloudMessage
    ContactIDs     datatypes.JSON // Array of contact IDs
    Status         string         // draft, scheduled, running, completed, etc.
    ScheduledAt    *time.Time
    CompletedAt    *time.Time
    SuccessCount   int
    FailedCount    int
    MessageContent string
    MessageMedia   datatypes.JSON // Array of media attachments
    MessageDelay   int
    ContactResults datatypes.JSON // Results per contact
    // ... pause/resume fields
    Version        uint
    DataUpdatedAt  time.Time
    Source         string
    IsDeleted      bool
}
```

#### CloudTodo
Stores todo/task items.

```go
type CloudTodo struct {
    BaseModel
    TenantID      uint
    UserID        uint
    TodoID        string
    Title         string
    Completed     bool
    ContactIDs    datatypes.JSON // Associated contacts
    DueDate       *time.Time
    Version       uint
    DataUpdatedAt time.Time
    Source        string
    IsDeleted     bool
}
```

#### CloudKnowledgeEntry
Stores knowledge base entries for auto-replies.

```go
type CloudKnowledgeEntry struct {
    BaseModel
    TenantID      uint
    UserID        uint
    EntryID       string
    Title         string
    Answer        string
    Tags          datatypes.JSON // Array of tags
    Version       uint
    DataUpdatedAt time.Time
    Source        string
    IsDeleted     bool
}
```

### Additional Models

#### TimeBasedReply
Stores time-based auto-reply rules.

```go
type TimeBasedReply struct {
    ID         uint
    Name       string
    StartTime  string    // HH:MM format
    EndTime    string    // HH:MM format
    Message    string
    DaysOfWeek IntSlice  // Array of weekday numbers
    Enabled    bool
    TenantID   uint
    UserID     uint
    CreatedAt  time.Time
    UpdatedAt  time.Time
    DeletedAt  gorm.DeletedAt
}
```

#### Setting
Stores user/tenant-specific configuration.

```go
type Setting struct {
    Key       string
    Value     interface{} // JSON serialized
    TenantID  uint
    UserID    uint
    CreatedAt time.Time
    UpdatedAt time.Time
    DeletedAt gorm.DeletedAt
}
```

#### Log
Stores application logs.

```go
type Log struct {
    ID        uint
    Type      string         // 'info', 'warning', 'error'
    Message   string
    Data      datatypes.JSON // Additional log data
    TenantID  uint
    UserID    uint
    Timestamp time.Time
    CreatedAt time.Time
    UpdatedAt time.Time
    DeletedAt gorm.DeletedAt
}
```

## Database Management

### CLI Tool

Use the migration CLI tool for database operations:

```bash
# Initialize database (migrate + seed)
go run cmd/migrate/main.go -action=init

# Run migrations only
go run cmd/migrate/main.go -action=migrate

# Reset database (WARNING: deletes all data)
go run cmd/migrate/main.go -action=reset -force

# Seed with initial data
go run cmd/migrate/main.go -action=seed

# Validate schema
go run cmd/migrate/main.go -action=validate

# Clear seed data
go run cmd/migrate/main.go -action=clear-seed
```

### Makefile Commands

For convenience, use the Makefile:

```bash
# Show all available commands
make -f Makefile.db help

# Initialize database
make -f Makefile.db db-init

# Run migrations
make -f Makefile.db db-migrate

# Seed database
make -f Makefile.db db-seed

# Reset and reseed (fresh setup)
make -f Makefile.db db-fresh

# Development setup
make -f Makefile.db db-dev-setup
```

### Programmatic Usage

Initialize database in your application:

```go
package main

import (
    "log"

    "github.com/wa-plus/wa-plus-extension/server/internal/config"
    "github.com/wa-plus/wa-plus-extension/server/internal/db"
)

func main() {
    cfg, err := config.Load("config.yaml")
    if err != nil {
        log.Fatal(err)
    }

    database, err := db.Initialize(cfg)
    if err != nil {
        log.Fatal(err)
    }

    // Use database...
}
```

## Indexes and Performance

The system automatically creates indexes for:

- Multi-tenant queries (`tenant_id`, `user_id`)
- Status-based queries (`is_active`, `status`, `enabled`)
- Time-based queries (`data_updated_at`, `scheduled_at`, `due_date`)
- Sync operations (`version`, `is_deleted`)

## Migration Strategy

1. **Schema Changes**: Use GORM AutoMigrate for structural changes
2. **Data Migrations**: Add custom migration functions in `migrations/migrations.go`
3. **Version Control**: Schema version tracks client-side compatibility
4. **Backwards Compatibility**: Maintain compatibility with existing clients

## Seed Data

The system provides default seed data including:
- Default tenant and admin user
- Sample message templates
- Default settings
- Sample knowledge base entries
- Time-based reply templates

## Testing

For testing, use a separate test database:

```bash
# Set up test database
CONFIG_FILE=config.test.yaml make -f Makefile.db db-test-setup

# Clear test data
CONFIG_FILE=config.test.yaml make -f Makefile.db db-clear-seed
```

## Backup and Restore

*Note: Backup/restore functionality is planned but not yet implemented.*

## Security Considerations

- Multi-tenant isolation enforced at query level
- Soft deletion preserves audit trail
- User permissions stored as JSON for flexibility
- All timestamps stored in UTC
- External IDs used for API integration

## Troubleshooting

### Common Issues

1. **Migration Failures**: Check database permissions and connectivity
2. **Seed Data Conflicts**: Use `db-clear-seed` before re-seeding
3. **Schema Validation Errors**: Ensure all models are included in AutoMigrate
4. **Performance Issues**: Check index usage with `EXPLAIN` queries

### Debug Mode

Enable GORM debug logging in development:

```go
gormConfig := &gorm.Config{
    Logger: logger.Default.LogMode(logger.Info),
}
```

## Future Enhancements

- [ ] Database backup/restore functionality
- [ ] Migration rollback capability
- [ ] Performance monitoring and slow query logging
- [ ] Automatic schema version detection
- [ ] Cross-database compatibility (PostgreSQL, SQLite)