# Debug Logger 使用说明

## 功能概述

Debug Logger 是一个用于控制控制台日志输出的工具，支持通过 URL 参数动态开启/关闭调试日志。

## 使用方法

### 1. URL 参数控制（优先级最高）

访问 WhatsApp Web 时添加 `?debug=1` 参数：

```
https://web.whatsapp.com/?debug=1
```

关闭调试模式：

```
https://web.whatsapp.com/?debug=0
```

### 2. localStorage 持久化

在浏览器控制台中执行：

```javascript
// 开启调试模式（会持久化保存）
localStorage.setItem('wa_plus_debug_enabled', 'true');

// 关闭调试模式
localStorage.setItem('wa_plus_debug_enabled', 'false');
```

### 3. 默认行为

- **开发环境 (NODE_ENV=development)**: 默认开启调试模式
- **生产环境 (NODE_ENV=production)**: 默认关闭调试模式

## 优先级顺序

1. URL 参数 (`?debug=1` 或 `?debug=0`) - 最高优先级
2. localStorage 设置
3. 环境变量 (NODE_ENV) - 默认值

## 代码示例

### 导入和使用

```typescript
import { debugLogger } from './utils/debug';

// 或使用便捷函数
import { debugLog, debugWarn, debugError } from './utils/debug';

// 基本日志
debugLogger.log('Some message');
debugLog('Another message'); // 便捷函数

// 警告日志
debugLogger.warn('Warning message');
debugWarn('Another warning'); // 便捷函数

// 错误日志（始终显示，不受调试模式影响）
debugLogger.error('Error message');
debugError('Another error'); // 便捷函数

// 性能测量
debugLogger.time('operation');
// ... 执行操作
debugLogger.timeEnd('operation');

// 表格输出
debugLogger.table({ name: 'Alice', age: 30 });

// 分组输出
debugLogger.group('Section 1');
debugLogger.log('Item 1');
debugLogger.log('Item 2');
debugLogger.groupEnd();

// 调用栈追踪
debugLogger.trace('Function called');

// 检查是否开启调试
if (debugLogger.isEnabled()) {
  // 执行一些只在调试模式下运行的代码
}

// 手动控制（会持久化到 localStorage）
debugLogger.enable();
debugLogger.disable();
```

## 输出格式

所有日志都会带有 `[WA Plus]` 前缀，便于过滤：

```
[WA Plus] Some message
[WA Plus] Warning message
```

重要日志（如调试模式开启）会使用彩色输出：

```
[WA Plus] Debug mode enabled via URL parameter  // 绿色加粗
```

## 注意事项

1. **错误日志始终显示**: `error()` 方法不受调试模式影响，错误总是会输出
2. **URL 参数优先级最高**: 临时开启调试最方便的方法
3. **localStorage 持久化**: 适合长期调试使用
4. **性能影响**: 生产环境建议关闭调试模式以提高性能

## 常见使用场景

### 场景 1: 临时调试问题

```
1. 访问 https://web.whatsapp.com/?debug=1
2. 查看控制台输出
3. 解决问题后关闭标签页或使用 ?debug=0
```

### 场景 2: 长期开发调试

```javascript
// 在控制台执行一次
localStorage.setItem('wa_plus_debug_enabled', 'true');
// 刷新页面，调试模式保持开启
```

### 场景 3: 代码中使用条件日志

```typescript
import { debugLogger } from './utils/debug';

function processData(data: any) {
  if (debugLogger.isEnabled()) {
    debugLogger.table(data); // 只在调试模式下显示表格
  }

  // 处理数据...
}
```

## 浏览器控制台过滤

在 Chrome DevTools 中使用过滤功能：

```
在 Filter 输入框中输入: [WA Plus]
```

这样只会显示 WA Plus 相关的日志。
