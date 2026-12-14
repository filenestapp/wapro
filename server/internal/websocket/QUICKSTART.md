# WebSocket 服务 - 快速开始

## ✅ 已创建的文件

```
server/internal/websocket/
├── message.go              # 消息格式定义
├── hub.go                  # 连接管理器
├── client.go               # WebSocket 客户端
├── router.go               # 命令路由器
├── handler.go              # WebSocket 处理器
├── handler_adapter.go      # HTTP 适配器
├── routes_registration.go  # 路由注册（100+ API）
├── example_usage.go        # 使用示例
├── INTEGRATION_GUIDE.go    # 集成指南
└── README.md               # 完整文档
```

## 🚀 5分钟快速集成

### 1. 在 routes_extension.go 中添加 WebSocket 端点

```go
// 在 SetupExtensionRoutes 函数末尾添加：

// Import WebSocket package
import "github.com/wa-plus/wa-plus-extension/server/internal/websocket"

// 在 SetupExtensionRoutes 函数内添加：
// WebSocket endpoint
wsHandler := websocket.NewHandler(deps.AuthService)
secured.GET("/ws", wsHandler.HandleWebSocket)
```

### 2. 测试连接

```javascript
// 在浏览器控制台中测试：

const token = 'YOUR_JWT_TOKEN';
const ws = new WebSocket(`ws://localhost:8080/api/ws?token=${token}`);

ws.onopen = () => {
  console.log('✅ WebSocket 已连接!');

  // 测试命令 - 列出联系人
  ws.send(JSON.stringify({
    id: 'test_1',
    action: 'GET:/user/contacts',
    params: { limit: 5 }
  }));
};

ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  console.log('📨 响应:', msg);
};
```

### 3. 服务器端推送事件

```go
// 在任何需要推送事件的地方：

wsHandler.BroadcastEvent("campaign.completed", map[string]interface{}{
    "campaignId": "123",
    "successCount": 95,
    "failedCount": 5,
})

// 或发送给特定用户
wsHandler.SendEventToUser("user123", "message.received", data)
```

## 📦 完整命令列表

查看 `routes_registration.go` 文件可以看到所有映射的命令。

**100+ 个 API 已自动映射，包括:**
- ✅ 认证 - `/auth/*`
- ✅ 联系人管理 - `/user/contacts`
- ✅ 活动管理 - `/user/campaigns`
- ✅ 消息管理 - `/user/messages`
- ✅ 待办事项 - `/user/todos`
- ✅ 知识库 - `/user/knowledge`
- ✅ 媒体管理 - `/user/media`
- ✅ AI 功能 - `/user/ai/*`
- ✅ 同步功能 - `/user/sync/*`
- ✅ 上传功能 - `/upload/*`
- ✅ 设置管理 - `/user/settings`
- ✅ 自定义标签 - `/user/media-tags`
- ✅ 通话记录 - `/user/call-logs`

## 🔧 使用示例

### 示例 1: 列出所有联系人

```javascript
ws.send(JSON.stringify({
  id: 'req_1',
  action: 'GET:/user/contacts',
  params: {
    limit: 20,
    offset: 0
  }
}));
```

### 示例 2: 创建营销活动

```javascript
ws.send(JSON.stringify({
  id: 'req_2',
  action: 'POST:/user/campaigns',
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
  action: 'GET:/user/campaigns/:campaignId',
  pathParams: {
    campaignId: 'campaign_123'
  }
}));
```

### 示例 4: 生成文本变体

```javascript
ws.send(JSON.stringify({
  id: 'req_4',
  action: 'POST:/user/ai/generateTextVariations',
  params: {
    text: '你好，最近怎么样？',
    count: 3
  }
}));
```

## 📋 可用的 WebSocket 命令

### 命名规则
```
HTTP 端点 → WebSocket 命令

格式: METHOD:path

GET    /user/contacts              →  GET:/user/contacts
POST   /user/campaigns             →  POST:/user/campaigns
GET    /user/campaigns/:campaignId  →  GET:/user/campaigns/:campaignId
PATCH  /user/campaigns/:campaignId  →  PATCH:/user/campaigns/:campaignId
DELETE /user/campaigns/:campaignId  →  DELETE:/user/campaigns/:campaignId
```

### 支持的命令（部分示例）

**联系人:**
- `GET:/user/contacts` - 列出联系人
- `GET:/user/contacts/:externalId` - 获取单个联系人
- `POST:/user/contacts` - 创建联系人
- `PATCH:/user/contacts/:externalId` - 更新联系人
- `DELETE:/user/contacts/:externalId` - 删除联系人
- `GET:/contacts/search` - 搜索联系人

**活动:**
- `GET:/user/campaigns` - 列出活动
- `GET:/user/campaigns/:campaignId` - 获取活动详情
- `POST:/user/campaigns` - 创建活动
- `PATCH:/user/campaigns/:campaignId` - 更新活动
- `DELETE:/user/campaigns/:campaignId` - 删除活动

**AI 功能:**
- `POST:/user/ai/generateTextVariations` - 生成文本变体
- `POST:/user/ai/generateSmartReplies` - 生成智能回复
- `POST:/user/ai/translator` - 翻译
- `POST:/user/ai/analyze-conversations` - 分析对话

**同步:**
- `GET:/user/sync/contacts` - 拉取联系人同步
- `POST:/user/sync/contacts` - 推送联系人同步
- `GET:/user/sync/messages` - 拉取消息同步
- `POST:/user/sync/messages` - 推送消息同步

## 📦 完整命令列表

查看 `routes_registration.go` 文件可以看到所有映射的命令。

**100+ 个 API 已自动映射，包括:**
- ✅ 认证
- ✅ 联系人管理
- ✅ 活动管理
- ✅ 消息管理
- ✅ 待办事项
- ✅ 知识库
- ✅ 媒体管理
- ✅ AI 功能
- ✅ 同步功能
- ✅ 上传功能
- ✅ 设置管理
- ✅ 自定义标签
- ✅ 通话记录

## 🔧 使用示例

### 示例 1: 列出所有联系人

```javascript
ws.send(JSON.stringify({
  id: 'req_1',
  action: 'user.contacts.list',
  method: 'GET',
  params: {
    limit: 20,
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

### 示例 4: 生成文本变体

```javascript
ws.send(JSON.stringify({
  id: 'req_4',
  action: 'user.ai.generateTextVariations',
  method: 'POST',
  params: {
    text: '你好，最近怎么样？',
    count: 3
  }
}));
```

## 📡 响应格式

### 成功响应
```json
{
  "id": "req_1",
  "success": true,
  "data": {
    "contacts": [...]
  },
  "error": "",
  "type": "response"
}
```

### 错误响应
```json
{
  "id": "req_1",
  "success": false,
  "data": null,
  "error": "Campaign not found",
  "type": "response"
}
```

## 🎉 完成！

WebSocket 服务已成功集成，所有现有的 HTTP API 都可以通过 WebSocket 访问。

查看完整文档：
- `README.md` - 详细文档
- `example_usage.go` - JavaScript 客户端示例
- `INTEGRATION_GUIDE.go` - 集成步骤
