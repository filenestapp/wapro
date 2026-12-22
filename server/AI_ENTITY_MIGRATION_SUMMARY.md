# AI Entity Migration Summary

> Historical record. Its migration steps no longer apply. See `migrations/README.md`.

## Overview

Completed migration of AI entity tables from JSON payload structure to expanded field structure for better performance, type safety, and queryability.

## Files Modified

### Model Files
1. ✅ `internal/models/cloud_ai_prompt.go`
   - Removed: `Payload string` field
   - Added: `Name`, `Content`, `Type`, `Description`, `IsBuiltIn`, `IsActive`, `UsageCount` fields

2. ✅ `internal/models/cloud_ai_analysis_report.go`
   - Removed: `Payload string` field
   - Added: `Title`, `Description`, `PromptID`, `PromptName`, `PromptType`, `MessageCount`, `Status`, `Error` fields
   - Added: `Contacts`, `Results`, `ContactDetails` as JSONB fields
   - Added: Custom `JSON` type with `Scan()` and `Value()` methods for PostgreSQL JSONB support

### Migration Scripts Created

1. ✅ `internal/db/migrations/20251111_create_ai_entities.sql`
   - **Purpose**: Fresh installation script
   - **Use Case**: New deployments without existing data
   - **Features**:
     - Creates both tables with expanded schema
     - Creates all necessary indexes
     - Includes GIN indexes for JSONB fields

2. ✅ `internal/db/migrations/20251111_expand_ai_entity_payload.sql`
   - **Purpose**: Migrate existing data
   - **Use Case**: Existing deployments with payload-based data
   - **Features**:
     - Backs up existing tables automatically
     - Migrates data from payload JSON to expanded fields
     - Preserves all existing data
     - Retains backup tables for verification

3. ✅ `internal/db/migrations/20251111_rollback_to_payload.sql`
   - **Purpose**: Rollback to previous structure
   - **Use Case**: Emergency rollback if issues arise
   - **Features**:
     - Backs up expanded structure
     - Converts expanded fields back to JSON payload
     - Maintains data integrity

### Documentation Created

1. ✅ `internal/db/migrations/README.md`
   - Complete migration guide
   - Usage instructions for each scenario
   - Verification queries
   - Troubleshooting section

2. ✅ `internal/services/SERVICE_REFACTOR_GUIDE.md`
   - Service layer refactoring instructions
   - Helper function examples
   - Method update patterns
   - Testing guidelines

## Schema Comparison

### cloud_ai_prompts

| Field | Before | After | Type |
|-------|--------|-------|------|
| payload | TEXT (JSON) | ❌ Removed | - |
| name | (in payload) | ✅ Added | VARCHAR(255) NOT NULL |
| content | (in payload) | ✅ Added | TEXT NOT NULL |
| type | (in payload) | ✅ Added | VARCHAR(50) DEFAULT 'custom' |
| description | (in payload) | ✅ Added | TEXT |
| is_built_in | (in payload) | ✅ Added | BOOLEAN DEFAULT FALSE |
| is_active | (in payload) | ✅ Added | BOOLEAN DEFAULT TRUE |
| usage_count | (in payload) | ✅ Added | INTEGER DEFAULT 0 |

**New Indexes:**
- `idx_cloud_ai_prompts_type`
- `idx_cloud_ai_prompts_is_active`

### cloud_ai_analysis_reports

| Field | Before | After | Type |
|-------|--------|-------|------|
| payload | TEXT (JSON) | ❌ Removed | - |
| title | (in payload) | ✅ Added | VARCHAR(255) NOT NULL |
| description | (in payload) | ✅ Added | TEXT |
| prompt_id | (in payload) | ✅ Added | VARCHAR(191) |
| prompt_name | (in payload) | ✅ Added | VARCHAR(255) |
| prompt_type | (in payload) | ✅ Added | VARCHAR(50) |
| contacts | (in payload) | ✅ Added | JSONB |
| message_count | (in payload) | ✅ Added | INTEGER DEFAULT 0 |
| results | (in payload) | ✅ Added | JSONB |
| contact_details | (in payload) | ✅ Added | JSONB |
| status | (in payload) | ✅ Added | VARCHAR(50) DEFAULT 'completed' |
| error | (in payload) | ✅ Added | TEXT |

**New Indexes:**
- `idx_cloud_ai_analysis_reports_prompt_id`
- `idx_cloud_ai_analysis_reports_status`
- `idx_cloud_ai_analysis_reports_contacts_gin` (JSONB GIN)
- `idx_cloud_ai_analysis_reports_results_gin` (JSONB GIN)
- `idx_cloud_ai_analysis_reports_contact_details_gin` (JSONB GIN)

## Benefits

### Performance
- ⚡ **Faster Queries**: Direct field access without JSON parsing
- ⚡ **Better Indexing**: Individual field indexes for common queries
- ⚡ **Query Optimization**: Database can optimize queries better with explicit fields

### Maintainability
- 📝 **Self-Documenting**: Schema clearly shows data structure
- 🔍 **Easier Debugging**: Clear field names in SQL logs and tools
- 🛠️ **Better IDE Support**: Autocomplete and type hints work properly

### Data Integrity
- ✅ **Type Safety**: Database enforces field types
- ✅ **Constraints**: NOT NULL and DEFAULT constraints
- ✅ **Validation**: Database-level validation

### Analytics
- 📊 **Easier Reporting**: Direct SQL queries without JSON extraction
- 📈 **Better Aggregation**: Native database aggregation functions work
- 🔎 **Advanced Filtering**: Complex WHERE clauses simplified

## Next Steps

### Required Actions

1. **Choose Migration Path**:
   ```bash
   # Fresh install (no existing data)
   psql -U user -d db -f internal/db/migrations/20251111_create_ai_entities.sql

   # OR

   # Migrate existing data
   psql -U user -d db -f internal/db/migrations/20251111_expand_ai_entity_payload.sql
   ```

2. **Update Service Layer** (⚠️ Required):
   - Follow guide: `internal/services/SERVICE_REFACTOR_GUIDE.md`
   - Update `cloud_ai_prompt_service.go`
   - Update `cloud_ai_analysis_report_service.go`
   - Remove encode/decode payload functions
   - Add modelToDTO conversion functions

3. **Test Thoroughly**:
   ```bash
   # Run application
   go run main.go

   # Test CRUD operations via API
   curl -X POST http://localhost:8080/api/cloud/ai-prompts/push

   # Verify data
   psql -U user -d db -c "SELECT * FROM cloud_ai_prompts LIMIT 5;"
   ```

4. **Verify Migration**:
   ```sql
   -- Check counts match
   SELECT COUNT(*) FROM cloud_ai_prompts;
   SELECT COUNT(*) FROM cloud_ai_prompts_backup;  -- If exists

   -- Spot check data
   SELECT id, name, type, is_built_in FROM cloud_ai_prompts LIMIT 10;
   ```

5. **Cleanup After Verification**:
   ```sql
   -- Only after thorough testing!
   DROP TABLE IF EXISTS cloud_ai_prompts_backup;
   DROP TABLE IF EXISTS cloud_ai_analysis_reports_backup;
   ```

### Optional Improvements

1. **Add More Indexes** (based on query patterns):
   ```sql
   CREATE INDEX idx_prompts_name_trigram ON cloud_ai_prompts USING gin (name gin_trgm_ops);
   CREATE INDEX idx_reports_created_at ON cloud_ai_analysis_reports(created_at DESC);
   ```

2. **Add Database Triggers**:
   ```sql
   -- Auto-update usage_count when referenced
   -- Cascade delete analysis reports when prompt deleted
   ```

3. **Add Materialized Views** (for analytics):
   ```sql
   CREATE MATERIALIZED VIEW prompt_usage_stats AS
   SELECT type, COUNT(*), AVG(usage_count), MAX(usage_count)
   FROM cloud_ai_prompts
   WHERE deleted_at IS NULL
   GROUP BY type;
   ```

## Rollback Plan

If critical issues arise:

1. **Stop Application**
2. **Run Rollback Script**:
   ```bash
   psql -U user -d db -f internal/db/migrations/20251111_rollback_to_payload.sql
   ```
3. **Revert Code Changes**:
   ```bash
   git checkout HEAD -- internal/models/cloud_ai_prompt.go
   git checkout HEAD -- internal/models/cloud_ai_analysis_report.go
   ```
4. **Restart Application**
5. **Investigate Root Cause**

## Testing Checklist

- [ ] Database migration completes without errors
- [ ] All tables created with correct schema
- [ ] Indexes created successfully
- [ ] Existing data migrated correctly (if applicable)
- [ ] GORM AutoMigrate works without issues
- [ ] Create new AI prompt via API
- [ ] Update existing AI prompt
- [ ] Delete AI prompt (soft delete)
- [ ] List AI prompts with filters
- [ ] Create analysis report
- [ ] Update analysis report
- [ ] Query JSONB fields (contacts, results)
- [ ] Sync operations (Pull/Push) work correctly
- [ ] Version conflict resolution works
- [ ] Performance tests show improvement
- [ ] No data loss compared to backup

## Monitoring

After migration, monitor:

1. **Query Performance**:
   ```sql
   SELECT query, calls, mean_exec_time, max_exec_time
   FROM pg_stat_statements
   WHERE query LIKE '%cloud_ai_%'
   ORDER BY mean_exec_time DESC;
   ```

2. **Table Size**:
   ```sql
   SELECT
       tablename,
       pg_size_pretty(pg_total_relation_size(tablename::regclass)) as size
   FROM pg_tables
   WHERE tablename LIKE 'cloud_ai_%';
   ```

3. **Index Usage**:
   ```sql
   SELECT
       indexrelname,
       idx_scan,
       idx_tup_read,
       idx_tup_fetch
   FROM pg_stat_user_indexes
   WHERE tablename LIKE 'cloud_ai_%';
   ```

## Support & Resources

- **Migration Scripts**: `internal/db/migrations/`
- **Model Files**: `internal/models/`
- **Service Layer Guide**: `internal/services/SERVICE_REFACTOR_GUIDE.md`
- **Migration Guide**: `internal/db/migrations/README.md`

## Version History

- **v1.0.0** (2025-11-11): Initial migration from payload to expanded fields
  - Created migration scripts
  - Updated model files
  - Generated documentation

---

**Status**: ✅ Schema Changes Complete | ⚠️ Service Layer Update Required
**Last Updated**: 2025-11-11
**Migration ID**: 20251111_expand_ai_entity_payload
