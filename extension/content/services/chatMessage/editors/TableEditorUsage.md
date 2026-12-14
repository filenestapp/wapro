# TableEditor 使用指南

TableEditor 现在支持多种单元格类型，包括文本输入、下拉选择、嵌套对象和嵌套表格。

## 支持的单元格类型

### 1. 文本输入 (text)
默认类型，普通的文本输入框。

### 2. 下拉选择 (select)
提供预定义选项的下拉选择器。

```typescript
{
  keys: ['status', 'priority'],
  names: ['状态', '优先级'],
  items: [
    ['pending', 'high'],
    ['active', 'low']
  ],
  cellTypes: {
    status: {
      type: 'select',
      options: {
        'pending': '待处理',
        'active': '进行中',
        'completed': '已完成'
      },
      default: 'pending'
    },
    priority: {
      type: 'select',
      options: {
        'low': '低',
        'medium': '中',
        'high': '高'
      },
      default: 'medium'
    }
  }
}
```

### 3. 嵌套对象 (object)
显示对象类型的单元格，点击可展开查看详情。

```typescript
{
  keys: ['userInfo', 'settings'],
  names: ['用户信息', '设置'],
  items: [
    [
      { name: 'Alice', age: 30, city: 'Beijing' },
      { theme: 'dark', language: 'zh' }
    ]
  ],
  cellTypes: {
    userInfo: {
      type: 'object'
    },
    settings: {
      type: 'object'
    }
  }
}
```

### 4. 嵌套表格 (table)
显示数组类型的单元格，以表格形式展示。

```typescript
{
  keys: ['orderItems'],
  names: ['订单商品'],
  items: [
    [
      [
        { product: 'Apple', quantity: 2, price: 5.5 },
        { product: 'Banana', quantity: 3, price: 3.2 }
      ]
    ]
  ],
  cellTypes: {
    orderItems: {
      type: 'table',
      nestedKeys: ['product', 'quantity', 'price'],
      nestedNames: ['商品', '数量', '价格']
    }
  }
}
```

## 完整示例

### 带下拉选择和嵌套对象的表格

```typescript
const tableData: TableData = {
  keys: ['taskId', 'assignee', 'status', 'details'],
  names: ['任务ID', '负责人', '状态', '详情'],
  items: [
    ['TASK-001', 'user_123', 'pending', {
      title: '完成登录功能',
      description: '实现用户登录页面',
      deadline: '2024-12-31'
    }],
    ['TASK-002', 'user_456', 'active', {
      title: '修复支付bug',
      description: '解决支付流程中的错误',
      deadline: '2024-12-15'
    }]
  ],
  cellTypes: {
    status: {
      type: 'select',
      options: {
        'pending': '待处理',
        'active': '进行中',
        'completed': '已完成',
        'cancelled': '已取消'
      },
      default: 'pending'
    },
    details: {
      type: 'object'
    }
  },
  extra: {
    projectId: 'PROJ-001',
    projectName: '电商平台开发'
  }
};
```

### 带嵌套表格的复杂示例

```typescript
const complexTableData: TableData = {
  keys: ['orderId', 'customer', 'products', 'totalAmount'],
  names: ['订单ID', '客户', '商品列表', '总金额'],
  items: [
    [
      'ORD-001',
      'CUST-123',
      [
        { id: 'P001', name: 'iPhone', quantity: 1, price: 999 },
        { id: 'P002', name: 'AirPods', quantity: 2, price: 199 }
      ],
      1397
    ]
  ],
  cellTypes: {
    products: {
      type: 'table',
      nestedKeys: ['id', 'name', 'quantity', 'price'],
      nestedNames: ['商品ID', '名称', '数量', '单价']
    }
  }
};
```

## API 响应格式

### Workflow 返回格式

```json
{
  "code": 0,
  "data": {
    "type": "modal",
    "data": {
      "keys": ["name", "type", "value"],
      "names": ["配置项", "类型", "值"],
      "items": [
        ["timeout", "select", 30],
        ["options", "object", { "option1": true, "option2": false }]
      ],
      "cellTypes": {
        "type": {
          "type": "select",
          "options": {
            "text": "文本",
            "number": "数字",
            "boolean": "布尔值"
          },
          "default": "text"
        },
        "value": {
          "type": "object"
        }
      }
    }
  }
}
```

## 功能说明

### 下拉选择
- 显示为下拉选择器
- 用户只能从预定义选项中选择
- 支持默认值设置
- 在 JSON 输出中使用选项的 key

### 嵌套对象
- 显示为可展开的单元格
- 摘要显示字段数量：`{3 fields}`
- 点击展开显示完整的键值对列表
- 保持原始对象结构在 JSON 输出中

### 嵌套表格
- 显示为可展开的单元格
- 摘要显示项目数量：`[2 items]`
- 点击展开显示为格式化表格
- 需要定义 nestedKeys 和 nestedNames
- 保持原始数组结构在 JSON 输出中

## 数据收集

### 文本消息输出 (formatTableAsText)
```
📋 Meta Data
• projectId: PROJ-001
• projectName: 电商平台开发

📦 Content 1
  • 任务ID: TASK-001
  • 负责人: user_123
  • 状态: pending
  • 详情: {"title":"完成登录功能","description":"实现用户登录页面","deadline":"2024-12-31"}
```

### JSON 输出 (collectTableAsJSON)
```json
{
  "items": [
    {
      "taskId": "TASK-001",
      "assignee": "user_123",
      "status": "pending",
      "details": {
        "title": "完成登录功能",
        "description": "实现用户登录页面",
        "deadline": "2024-12-31"
      }
    }
  ],
  "extra": {
    "projectId": "PROJ-001",
    "projectName": "电商平台开发"
  }
}
```

## 注意事项

1. **类型定义**：`cellTypes` 的 key 必须与 `keys` 数组中的 key 匹配
2. **下拉选项**：select 类型的 options 是必需的
3. **嵌套表格**：table 类型需要提供 nestedKeys 和 nestedNames
4. **数据完整性**：确保 items 中的数据结构与 cellTypes 定义一致
5. **性能考虑**：大量嵌套数据可能影响渲染性能，建议限制每行数据量
