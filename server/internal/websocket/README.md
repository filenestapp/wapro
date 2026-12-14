# WebSocket Service for WA Plus Extension

这个 WebSocket 服务允许客户端通过 WebSocket 连接与服务器进行实时双向通信，并将所有现有的 HTTP API 映射到 WebSocket 命令。

## 功能特性

- ✅ **双向通信**: 客户端可以发送命令并接收实时响应
- ✅ **实时事件**: 服务器可以主动推送事件给客户端
- ✅ **HTTP API 映射**: 所有现有的 HTTP API 自动映射为 WebSocket 命令
- ✅ **用户隔离**: 消息只能发送给认证的用户
- ✅ **连接管理**: 自动管理连接的注册、注销和心跳
- ✅ **类型安全**: 结构化的消息格式

## 架构

```
┌─────────────┐
│   Client    │
└──────┬──────┘
       │ WebSocket Connection
       ↓
┌──────────────────────┐
│   WebSocket Handler  │ ← Handles connection lifecycle
├──────────────────────┤
│       Router         │ ← Routes commands to handlers
├──────────────────────┤
│        Hub           │ ← Manages all connections
├──────────────────────┤
│  Handler Adapters   │ ← Wraps HTTP handlers for WebSocket
└──────────────────────┘
```

## 文件结构

```
websocket/
├── message.go              # 消息格式定义
├── hub.go                  # 连接管理器
├── client.go               # WebSocket 客户端
├── router.go               # 命令路由器
├── handler.go              # WebSocket 处理器
├── handler_adapter.go      # HTTP 到 WebSocket 适配器
├── routes_registration.go  # 路由注册
├── example_usage.go        # 使用示例
└── README.md               # 本文件
```

## 快速开始

### 1. 连接到 WebSocket

```javascript
const ws = new WebSocket('ws://localhost:8080/api/ws?token=YOUR_JWT_TOKEN');

ws.onopen = () => {
  console.log('Connected!');
};

ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  console.log('Received:', message);
};
```

### 2. 发送命令

```javascript
const request = {
  id: 'req_1',
  action: 'user.contacts.list',
  method: 'GET',
  params: {
    limit: 20
  },
  type: 'request'
};

ws.send(JSON.stringify(request));
```

### 3. 接收响应

```javascript
// Response format:
{
  id: 'req_1',
  success: true,
  data: {
    contacts: [...]
  },
  error: '',
  type: 'response'
}
```

## 消息格式

### 请求消息

```typescript
interface RequestMessage {
  id: string;              // 请求唯一标识符
  action: string;          // 要执行的命令 (例如: "user.contacts.list")
  method: string;          // HTTP 方法 (GET, POST, PATCH, DELETE)
  params?: object;         // 请求体参数
  pathParams?: object;     // URL 路径参数 (用于 :id 参数)
  type: 'request';         // 消息类型
}
```

### 响应消息

```typescript
interface ResponseMessage {
  id: string;              // 对应的请求 ID
  success: boolean;        // 成功状态
  data?: any;             // 响应数据
  error?: string;         // 错误消息
  type: 'response';       // 消息类型
}
```

### 事件消息（服务器推送）

```typescript
interface EventMessage {
  action: string;         // 事件名称
  data?: any;            // 事件数据
  type: 'event';         // 消息类型
}
```

## 命令映射规则

### HTTP 到 WebSocket 命令

```
GET    /user/contacts          →  user.contacts.list
GET    /user/contacts/:id      →  user.contacts.get
POST   /user/contacts          →  user.contacts.create
PATCH  /user/contacts/:id      →  user.contacts.update
DELETE /user/contacts/:id      →  user.contacts.delete
```

### 命名约定

- **列表**: `{resource}.list`
- **获取单个**: `{resource}.get`
- **创建**: `{resource}.create`
- **更新**: `{resource}.update`
- **删除**: `{resource}.delete`

## 可用命令

### 认证 (Auth)
- `auth.identify` - 识别设备
- `auth.getTenant` - 获取租户信息
- `auth.permissions` - 获取权限
- `auth.bindTenant` - 绑定租户
- `auth.refreshToken` - 刷新令牌

### 联系人 (Contacts)
- `user.contacts.list` - 列出所有联系人
- `user.contacts.get` - 获取单个联系人
- `user.contacts.create` - 创建联系人
- `user.contacts.update` - 更新联系人
- `user.contacts.delete` - 删除联系人
- `user.contacts.search` - 搜索联系人

### 营销活动 (Campaigns)
- `user.campaigns.list` - 列出所有活动
- `user.campaigns.get` - 获取单个活动
- `user.campaigns.create` - 创建活动
- `user.campaigns.update` - 更新活动
- `user.campaigns.delete` - 删除活动

### 消息 (Messages)
- `user.messages.list` - 列出消息
- `user.messages.get` - 获取消息
- `user.messages.create` - 创建消息
- `user.messages.update` - 更新消息
- `user.messages.delete` - 删除消息

### 待办事项 (Todos)
- `user.todos.list` - 列出待办
- `user.todos.get` - 获取待办
- `user.todos.create` - 创建待办
- `user.todos.update` - 更新待办
- `user.todos.delete` - 删除待办

### 知识库 (Knowledge)
- `user.knowledge.list` - 列出知识条目
- `user.knowledge.get` - 获取知识条目
- `user.knowledge.create` - 创建知识条目
- `user.knowledge.update` - 更新知识条目
- `user.knowledge.delete` - 删除知识条目

### 媒体 (Media)
- `user.media.list` - 列出媒体
- `user.media.get` - 获取媒体
- `user.media.create` - 上传媒体
- `user.media.update` - 更新媒体
- `user.media.delete` - 删除媒体
- `user.media.search` - 搜索媒体
- `user.media.chat` - 获取聊天的媒体

### AI 功能
- `user.ai.translator` - 翻译
- `user.ai.generateSmartReplies` - 生成智能回复
- `user.ai.generateTextVariations` - 生成文本变体
- `user.ai.analyzeConversations` - 分析对话

### 同步 (Sync)
- `user.sync.contacts` - 同步联系人
- `user.sync.messages` - 同步消息
- `user.sync.todos` - 同步待办
- `user.sync.knowledge` - 同步知识库
- `user.sync.campaigns` - 同步活动

### 上传 (Upload)
- `upload.file` - 上传文件
- `upload.multiple` - 上传多个文件
- `upload.presignedUrl` - 获取预签名 URL
- `upload.checksum` - 通过校验和获取文件

## 使用示例

### 示例 1: 列出联系人

```javascript
ws.send(JSON.stringify({
  id: 'req_1',
  action: 'user.contacts.list',
  method: 'GET',
  params: {
    limit: 10,
    offset: 0
  }
}));
```

### 示例 2: 创建营销活动

```javascript
ws.send(JSON.stringify({
  id: 'req_2',
  action: 'user.campaigns.create',
  method: 'POST',
  params: {
    name: '春节祝福',
    messageContent: '亲爱的{name}，祝你春节快乐！',
    contactIds: ['contact_1', 'contact_2']
  }
}));
```

### 示例 3: 获取特定活动

```javascript
ws.send(JSON.stringify({
  id: 'req_3',
  action: 'user.campaigns.get',
  method: 'GET',
  params: {},
  pathParams: {
    campaignId: 'campaign_123'
  }
}));
```

### 示例 4: 更新活动

```javascript
ws.send(JSON.stringify({
  id: 'req_4',
  action: 'user.campaigns.update',
  method: 'PATCH',
  params: {
    name: '更新的活动名称',
    messageContent: '更新的消息内容'
  },
  pathParams: {
    campaignId: 'campaign_123'
  }
}));
```

### 示例 5: 生成文本变体

```javascript
ws.send(JSON.stringify({
  id: 'req_5',
  action: 'user.ai.generateTextVariations',
  method: 'POST',
  params: {
    text: '你好，最近怎么样？',
    count: 3
  }
}));
```

## 服务器推送事件

服务器可以主动推送事件给客户端：

### 活动进度更新

```javascript
// 服务器推送
{
  action: 'campaign.progress',
  data: {
    campaignId: '123',
    sent: 50,
    total: 100,
    percentage: 50
  },
  type: 'event'
}
```

### 活动完成

```javascript
{
  action: 'campaign.completed',
  data: {
    campaignId: '123',
    successCount: 95,
    failedCount: 5
  },
  type: 'event'
}
```

### 新消息

```javascript
{
  action: 'message.received',
  data: {
    messageId: 'msg_123',
    from: 'contact_456',
    content: 'Hello!'
  },
  type: 'event'
}
```

## 集成到现有代码

### 在服务器端集成

```go
package main

import (
    "github.com/wa-plus/wa-plus-extension/server/internal/websocket"
    "github.com/wa-plus/wa-plus-extension/server/internal/middleware"
)

func setupRoutes(api *gin.RouterGroup) {
    // 创建 WebSocket handler
    wsHandler := websocket.NewHandler(authService)

    // 注册所有 HTTP 路由为 WebSocket 命令
    websocket.RegisterAllRoutes(wsHandler.GetRouter(), websocket.HandlerDependencies{
        CloudContacts: cloudContacts,
        AuthService: authService,
        // ... 添加所有其他依赖
    })

    // 注册 WebSocket 端点
    api.GET("/ws", middleware.AuthResolver(authService), wsHandler.HandleWebSocket)
}
```

### 推送事件给客户端

```go
// 广播给所有客户端
wsHandler.BroadcastEvent("campaign.started", map[string]interface{}{
    "campaignId": campaignID,
    "name": name,
})

// 发送给特定用户
wsHandler.SendEventToUser(userID, "sync.completed", map[string]interface{}{
    "type": "contacts",
    "count": 150,
})

// 在其他地方使用
handler := wsHandler // 从依赖注入获取

// 当活动开始时
handler.BroadcastToAll(&websocket.Message{
    Type: "event",
    Action: "campaign.started",
    Data: map[string]interface{}{
        "campaignId": campaign.ID,
        "name": campaign.Name,
    },
})
```

## 客户端实现

### React Hook 示例

```javascript
import { useEffect, useRef, useState } from 'react';

export function useWebSocket(token) {
  const [isConnected, setIsConnected] = useState(false);
  const wsRef = useRef(null);
  const requestIDRef = useRef(0);
  const pendingRequests = useRef(new Map());

  useEffect(() => {
    const ws = new WebSocket(`ws://localhost:8080/api/ws?token=${token}`);

    ws.onopen = () => {
      setIsConnected(true);
      console.log('WebSocket connected');
    };

    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);

      if (message.type === 'response') {
        const { resolve } = pendingRequests.current.get(message.id) || {};
        if (resolve) {
          pendingRequests.current.delete(message.id);
          if (message.success) {
            resolve(message.data);
          } else {
            // Handle error
            console.error(message.error);
          }
        }
      } else if (message.type === 'event') {
        // Handle server events
        console.log('Event:', message.action, message.data);
      }
    };

    ws.onclose = () => {
      setIsConnected(false);
    };

    ws.onerror = (error) => {
      console.error('WebSocket error:', error);
    };

    wsRef.current = ws;

    return () => {
      ws.close();
    };
  }, [token]);

  const send = async (action, params = {}, method = 'GET', pathParams = {}) => {
    if (!isConnected) {
      throw new Error('WebSocket not connected');
    }

    const id = `req_${++requestIDRef.current}`;

    return new Promise((resolve, reject) => {
      pendingRequests.current.set(id, { resolve, reject });

      const message = {
        id,
        action,
        method,
        params,
        pathParams,
        type: 'request'
      };

      wsRef.current.send(JSON.stringify(message));

      // Timeout after 30 seconds
      setTimeout(() => {
        if (pendingRequests.current.has(id)) {
          pendingRequests.current.delete(id);
          reject(new Error('Request timeout'));
        }
      }, 30000);
    });
  };

  return { isConnected, send };
}

// Usage:
function MyComponent() {
  const { isConnected, send } = useWebSocket(token);

  const handleLoadContacts = async () => {
    const contacts = await send('user.contacts.list', { limit: 20 });
    console.log('Contacts:', contacts);
  };

  return (
    <div>
      <p>Connected: {isConnected ? 'Yes' : 'No'}</p>
      <button onClick={handleLoadContacts}>Load Contacts</button>
    </div>
  );
}
```

## 认证

WebSocket 连接需要认证。有两种方式：

### 1. 通过查询参数（推荐）

```
ws://localhost:8080/api/ws?token=YOUR_JWT_TOKEN
```

### 2. 通过子协议

```javascript
const ws = new WebSocket('ws://localhost:8080/api/ws', ['YOUR_JWT_TOKEN']);
```

## 错误处理

### 错误响应格式

```json
{
  "id": "req_1",
  "success": false,
  "data": null,
  "error": "Campaign not found",
  "type": "response"
}
```

### 常见错误

- `"Unauthorized"` - JWT 令牌无效或过期
- `"Unknown action: xxx"` - 命令不存在
- `"Invalid message format"` - 消息格式错误
- `"Request timeout"` - 请求超时（30秒）
- `"Internal server error"` - 服务器内部错误

## 性能优化

### 心跳机制

WebSocket 连接会定期发送 ping 帧以保持连接活跃：

```go
const pingPeriod = 54 * time.Second  // 每 54 秒发送一次 ping
const pongWait = 60 * time.Second    // 60 秒内必须收到 pong
```

### 连接池

每个用户可以有多个 WebSocket 连接（例如多个浏览器标签），所有连接都会接收事件。

### 消息缓冲

每个连接有 256 条消息的缓冲区。如果缓冲区满，旧消息会被丢弃。

## 调试

### 启用日志

```go
// 在 handler.go 中设置日志级别
log.SetFlags(log.LstdFlags | log.Lshortfile)
```

### 测试连接

```javascript
// 简单测试脚本
const ws = new WebSocket('ws://localhost:8080/api/ws?token=YOUR_TOKEN');

ws.onopen = () => {
  console.log('Connected!');

  // 发送测试命令
  ws.send(JSON.stringify({
    id: 'test',
    action: 'user.contacts.list',
    method: 'GET'
  }));
};

ws.onmessage = (event) => {
  console.log('Response:', JSON.parse(event.data));
};
```

## 故障排除

### 问题: 连接立即断开

**原因**: JWT 令牌无效或过期

**解决**: 刷新令牌并重新连接

### 问题: 收不到响应

**原因**: 消息 ID 不匹配或请求超时

**解决**:
- 确保每个请求有唯一的 ID
- 增加超时时间
- 检查网络连接

### 问题: 消息格式错误

**原因**: JSON 格式不正确或缺少必需字段

**解决**:
- 验证 JSON 格式
- 确保包含 `id`, `action`, `type` 字段

## 未来改进

- [ ] 添加消息压缩
- [ ] 实现消息重试机制
- [ ] 添加消息队列持久化
- [ ] 实现分布式 WebSocket 集群
- [ ] 添加更细粒度的权限控制
- [ ] 实现消息广播组

## 相关文档

- [routes_extension.go](../api/routes_extension.go) - HTTP 路由定义
- [example_usage.go](./example_usage.go) - 使用示例
- [Go WebSocket 最佳实践](https://github.com/gorilla/websocket)

## 许可证

MIT
