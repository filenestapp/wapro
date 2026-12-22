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

The schema comes only from the SQL files in `migrations`. This command applies
the files that are not recorded yet, on an empty or an existing database. Back up first. See [migrations/README.md](migrations/README.md).

```bash
scripts/run-migrations.sh --env-file .env --dry-run
scripts/run-migrations.sh --env-file .env
```

It does not repair a schema that was changed in another way, because it skips recorded files. Earlier
versions of `cmd/migrate` could cause this: they dropped `uq_tenant_public_configs_tenant_id`, among other
changes. If that command was ever run on a database, compare its schema with one made from the SQL files
and plan the repair separately.

### CLI Tool

Pass the connection that the migration used, written without quotes in `.env`. Each command prints the database it uses before it does anything.

```bash
DSN="$(sed -n 's/^DATABASE_DSN=//p' .env)"

# Create the first platform administrator from ADMIN_INITIAL_PASSWORD
DATABASE_DSN="${DSN:?}" go run ./cmd/migrate -action=create-admin

# Check only that the main tables exist, not their columns or indexes
DATABASE_DSN="${DSN:?}" go run ./cmd/migrate -action=validate
```

The `seed` and `clear-seed` actions are for development. `seed` creates the workspace `default-tenant` with
sample data, or adds what is missing. `clear-seed` deletes that workspace and its sample data. It refuses
to run when the database has another workspace or any other data of this one. When an action fails, it
changes nothing. Stop the server before `clear-seed`.

## Indexes and Performance

The SQL migrations create indexes for:

- Multi-tenant queries (`tenant_id`, `user_id`)
- Status-based queries (`is_active`, `status`, `enabled`)
- Time-based queries (`data_updated_at`, `scheduled_at`, `due_date`)
- Sync operations (`version`, `is_deleted`)

## Migration Strategy

1. **Schema Changes**: Add a new SQL file in `migrations`. Never edit an applied one
2. **Data Migrations**: Add them as SQL files in the same directory
3. **Version Control**: Schema version tracks client-side compatibility
4. **Backwards Compatibility**: Maintain compatibility with existing clients

## Seed Data

The system provides default seed data including:
- Default tenant and admin user
- Sample message templates
- Default settings
- Sample knowledge base entries

## Testing

This runs the Go tests against a temporary MySQL server that it starts and removes itself:

```bash
bash scripts/run-mysql-integration.sh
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
2. **Schema Validation Errors**: Apply the pending SQL migrations
3. **Performance Issues**: Check index usage with `EXPLAIN` queries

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