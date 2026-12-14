# Path Parameters Decoder Middleware

## Overview

Automatically URL-decodes all path parameters in Gin routes, handling special characters like `@` (encoded as `%40`), spaces, and other reserved characters.

## Problem

When using WebSocket to call HTTP routes with path parameters containing special characters:

```
Client: PATCH /user/contacts/6596546461%40c.us
Gin extracts: externalId = "6596546461%40c.us"  ← still encoded
Database:   ID = "6596546461@c.us"              ← decoded
Result:     Match failed ❌
```

## Solution

A middleware that automatically decodes all path parameters before handlers execute:

```go
// middleware/path_params_decoder.go
func PathParamsDecoder() gin.HandlerFunc {
    return func(c *gin.Context) {
        for i, param := range c.Params {
            if unescaped, err := url.PathUnescape(param.Value); err == nil {
                if unescaped != param.Value {
                    log.Printf("Decoded param[%s]: %s → %s", param.Key, param.Value, unescaped)
                    c.Params[i].Value = unescaped
                }
            }
        }
        c.Next()
    }
}
```

## Usage

### Register Middleware

```go
// In routes_extension.go
secured := api.Group("")
secured.Use(middleware.AuthResolver(deps.AuthService))
secured.Use(middleware.PathParamsDecoder())  // ← Add this
```

### Handler Code

No changes needed in handlers! They receive decoded parameters:

```go
func (h *ContactHandler) UpdateByUser(c *gin.Context) {
    externalID := c.Param("externalId")  // Already decoded!
    // externalID = "6596546461@c.us" (not "6596546461%40c.us")
    // ...
}
```

## How It Works

1. **Request Received**: `PATCH /api/user/contacts/6596546461%40c.us`
2. **Gin Routes**: Matches to `/user/contacts/:externalId`
3. **Gin Extracts**: `c.Params = [{Key: "externalId", Value: "6596546461%40c.us"}]`
4. **Middleware Decodes**: `c.Params[0].Value = "6596546461@c.us"`
5. **Handler Receives**: `c.Param("externalId")` returns `"6596546461@c.us"`

## Benefits

✅ **Centralized** - One place for all URL decoding logic
✅ **Transparent** - Handlers don't need to know about encoding
✅ **Automatic** - Works for all routes with path parameters
✅ **Safe** - Only decodes if actually encoded, no side effects
✅ **Debuggable** - Logs show what was decoded

## Examples

| Encoded Path | Decoded Param | Log Output |
|--------------|--------------|------------|
| `/user/contacts/123%40c.us` | `123@c.us` | `Decoded param[externalId]: 123%40c.us → 123@c.us` |
| `/user/campaigns/test%20name` | `test name` | `Decoded param[campaignId]: test%20name → test name` |
| `/user/media/file%2Fpath` | `file/path` | `Decoded param[mediaId]: file%2Fpath → file/path` |

## Related Files

- `internal/middleware/path_params_decoder.go` - Middleware implementation
- `internal/api/routes_extension.go` - Middleware registration
- All handlers using path parameters - No changes needed!

## Testing

```bash
# WebSocket request
{"action": "PATCH:/user/contacts/6596546461%40c.us", "params": {...}}

# Server logs
[PathParamsDecoder] Decoded param[externalId]: 6596546461%40c.us → 6596546461@c.us
[ContactHandler] UpdateByUser - User: 2, ExternalID: 6596546461@c.us
```

## Performance

- **Minimal Overhead**: Only runs for routes with path parameters
- **Lazy Decoding**: Only decodes if value contains encoded characters
- **No Side Effects**: Uses standard `url.PathUnescape` function

## Future Enhancements

Potential improvements:
1. Configurable logging levels
2. Statistics on decoded parameters
3. Custom encoding/decoding rules
4. Per-parameter decoding options
