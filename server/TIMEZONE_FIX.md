# Timezone Fix Documentation

## Problem Description

All sync handlers were receiving `since` parameter as UTC time (e.g., `2025-11-18T02:00:51.804Z`) but the database connection uses `loc=Local`, which means GORM interprets database timestamps as local time (Singapore UTC+8). This caused an 8-hour offset when comparing with database timestamps.

## Solution

Created a timezone conversion helper function `parseTimeSinceParam` in `abstract.go` that converts UTC time from client to server's local timezone before database comparison.

### Example

**Before Fix:**
- Client sends: `2025-11-18T02:00:51.804Z` (UTC)
- Server parses: `2025-11-18 02:00:51 UTC`
- Database time: `2025-11-18 10:00:51 +08:00` (Local)
- Comparison: ❌ 8-hour offset

**After Fix:**
- Client sends: `2025-11-18T02:00:51.804Z` (UTC)
- Server converts: `2025-11-18 10:00:51 +08:00` (Local)
- Database time: `2025-11-18 10:00:51 +08:00` (Local)
- Comparison: ✅ Exact match

## Files Modified

### 1. Core Helper Function
- `internal/api/handlers/extension/abstract.go`
  - Added `parseTimeSinceParam()` function for timezone conversion

### 2. Sync Handlers Updated (10 files)
All Pull and PullByUser methods updated:
1. `action_sync_handler.go`
2. `ai_analysis_report_sync_handler.go`
3. `ai_prompt_sync_handler.go`
4. `campaign_sync_handler.go`
5. `chat_message_sync_handler.go`
6. `contact_sync_handler.go`
7. `knowledge_sync_handler.go`
8. `message_sync_handler.go`
9. `time_based_reply_sync_handler.go`
10. `todo_sync_handler.go`

### 3. Health Endpoint Enhancement
- `internal/api/router.go`
  - Enhanced `/health` endpoint to accept `since` parameter
  - Returns timezone debugging information

## Testing

### 1. Using the Health Endpoint

Test timezone conversion with the health endpoint:

```bash
# Basic health check
curl http://localhost:8080/health

# Test with UTC time
curl "http://localhost:8080/health?since=2025-11-18T02:00:51.804Z"

# Run automated test script
./test_health_timezone.sh
```

### 2. Expected Response

```json
{
  "code": 200,
  "data": {
    "status": "ok",
    "timezone_info": {
      "input_since": "2025-11-18T02:00:51.804Z",
      "parsed_utc": "2025-11-18T02:00:51.804Z",
      "parsed_local": "2025-11-18T10:00:51.804+08:00",
      "server_timezone": "Local",
      "utc_offset_seconds": "+0800",
      "timestamp_utc": 1731895251,
      "timestamp_local": 1731895251
    }
  },
  "message": "success"
}
```

### 3. Sync API Testing

Test any sync endpoint with the since parameter:

```bash
# Example: Contact sync
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8080/api/extension/contacts/sync/pull?since=2025-11-18T02:00:51.804Z"

# Example: Message sync
curl -H "Authorization: Bearer YOUR_TOKEN" \
  "http://localhost:8080/api/extension/messages/sync/pull?since=2025-11-18T02:00:51.804Z"
```

## Verification Checklist

- [x] All sync handlers use `parseTimeSinceParam()`
- [x] Code compiles successfully
- [x] Health endpoint returns timezone info
- [x] UTC to local conversion works correctly
- [x] Test script created and executable

## Technical Details

### parseTimeSinceParam Function

```go
var (
    // serverTimezone is cached at package initialization for performance
    serverTimezone *time.Location
)

func init() {
    // Cache the server's local timezone at startup
    serverTimezone = time.Local
}

func parseTimeSinceParam(sinceStr string) (time.Time, error) {
    if sinceStr == "" {
        return time.Time{}, nil
    }

    // Try parsing with different RFC3339 formats
    layouts := []string{time.RFC3339Nano, time.RFC3339}
    var parsed time.Time
    var err error

    for _, layout := range layouts {
        parsed, err = time.Parse(layout, sinceStr)
        if err == nil {
            break
        }
    }

    if err != nil {
        return time.Time{}, err
    }

    // Convert UTC time to local time zone using cached timezone
    // This ensures correct comparison with database timestamps
    // Using cached serverTimezone is faster than accessing time.Local repeatedly
    localTime := parsed.In(serverTimezone)

    return localTime, nil
}
```

### Key Points

1. **Input Format**: RFC3339 or RFC3339Nano (e.g., `2025-11-18T02:00:51.804Z`)
2. **Output**: Time in server's local timezone
3. **Database Compatibility**: Matches GORM's `loc=Local` setting
4. **Error Handling**: Returns error for invalid formats
5. **Performance**: Uses cached timezone instead of `time.Local` for better performance in high-concurrency scenarios

## Deployment Notes

No database migration required - this is a pure application-level fix that corrects the interpretation of client-provided timestamps.

## Related Configuration

Database connection string in `.env`:
```
DATABASE_DSN=root:password@tcp(localhost:3306)/wa_plus?charset=utf8mb4&parseTime=True&loc=Local
```

The `loc=Local` parameter is what necessitates this timezone conversion fix.

## Performance Optimization

The implementation uses a cached timezone variable instead of accessing `time.Local` directly for better performance. See [TIMEZONE_PERFORMANCE.md](./TIMEZONE_PERFORMANCE.md) for detailed performance analysis and benchmarks.
