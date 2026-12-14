# WebSocket Architecture - HTTP Route Reuse

## Overview

The WebSocket implementation now directly reuses existing Gin HTTP routes, eliminating the need for a separate WebSocket routing system.

## Architecture

### Before (Old System)
```
WebSocket Message → WebSocket Router → Handler Adapter → HTTP Handler
```
**Problems**:
- Duplicate route registration (HTTP routes + WebSocket routes)
- Manual synchronization required
- ~1000+ lines of routing code in routes_registration.go
- Need to wrap each HTTP handler for WebSocket use

### After (New System)
```
WebSocket Message → HTTP Request Converter → Gin Router → HTTP Handler
```
**Benefits**:
- Single source of truth for routes
- Zero duplication
- Automatic synchronization
- ~200 lines of conversion code

## Implementation

### Key Changes

1. **WebSocket Handler** (`handler.go`)
   - Now accepts `gin.Engine` in constructor
   - Converts WebSocket messages to HTTP requests
   - Routes requests through existing Gin router

2. **Route Registration** (`routes_extension.go`)
   - Removed `RegisterAllRoutes` call
   - No more HandlerDependencies struct
   - Simply pass `gin.Engine` to WebSocket handler

3. **Deleted Files**
   - `routes_registration.go` (1000+ lines of route definitions)
   - `router.go` (WebSocket router logic)
   - `handler_adapter.go` (HTTP handler wrappers)

## How It Works

### Message Flow

1. **Client sends WebSocket message**:
   ```json
   {
     "id": "123",
     "action": "GET:/user/contacts",
     "params": { "page": 1 }
   }
   ```

2. **Parse action**:
   - Extract method: `GET`
   - Extract path: `/user/contacts`

3. **Create HTTP request**:
   ```go
   req, _ := http.NewRequest("GET", "/user/contacts", body)
   req.Header.Set("X-User-ID", client.UserID)
   req.Header.Set("Authorization", "Bearer " + token)
   ```

4. **Route through Gin**:
   ```go
   ginEngine.ServeHTTP(recorder, req)
   ```

5. **Convert response**:
   ```json
   {
     "id": "123",
     "success": true,
     "data": { ... },
     "message": ""
   }
   ```

### Path Parameter Handling

For actions with path parameters like `PATCH:/user/contacts/123@c.us`:

1. Extract path parameters from action
2. Replace in URL: `/user/contacts/:externalId`
3. Pass to Gin router which handles parameter matching

### Query Parameters

Query parameters are extracted from action and added to request URL:

```
Action: "GET:/user/contacts?page=1&pageSize=20"
→ Request: GET /user/contacts?page=1&pageSize=20
```

## Benefits

### 1. Code Reduction
- **Before**: ~1200 lines (router + adapter + registration)
- **After**: ~200 lines (HTTP request converter)
- **Savings**: 1000 lines eliminated

### 2. Maintainability
- Single route definition
- No synchronization needed
- Changes automatically apply to both HTTP and WebSocket

### 3. Consistency
- Same middleware runs for both
- Same validation
- Same error handling
- Same logging

### 4. Testing
- Test HTTP routes, automatically test WebSocket
- No separate WebSocket route tests needed

## Migration Guide

### For Developers

**Adding new routes**:
1. Define route in `routes_extension.go` as usual
2. Works for both HTTP and WebSocket automatically
3. No additional steps needed

**Client usage**:
```typescript
// HTTP API
await apiClient.request('/user/contacts')

// WebSocket (automatic fallback)
await apiClient.request('/user/contacts')  // Uses WebSocket if connected
```

### Action Format

WebSocket actions must follow format: `METHOD:path`

| Action | HTTP Equivalent |
|--------|----------------|
| `GET:/user/contacts` | `GET /user/contacts` |
| `POST:/user/campaigns` | `POST /user/campaigns` |
| `PATCH:/user/contacts/:id` | `PATCH /user/contacts/:id` |

If method is omitted, defaults to `GET`.

## Performance

- **Overhead**: ~1-2ms per request (HTTP request creation)
- **Benefit**: Eliminates duplicate route lookup
- **Net**: Neutral or slightly faster

## Security

All HTTP middleware applies to WebSocket requests:
- Authentication (`AuthResolver`)
- Tenant resolution
- Rate limiting
- Logging
- CORS

## Future Enhancements

Potential improvements:
1. Response caching for identical requests
2. Batch request support
3. WebSocket-specific middleware (if needed)
4. Request deduplication

## Related Files

- `handler.go` - WebSocket to HTTP conversion
- `routes_extension.go` - Route definitions (HTTP + WebSocket)
- `client.go` - WebSocket client management
- `hub.go` - WebSocket connection hub
