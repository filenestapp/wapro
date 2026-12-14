# WA Pro Extension - Build Guide

## TypeScript 构建系统

此扩展现在完全使用TypeScript开发，提供类型安全和更好的开发体验。

## 构建命令

### 开发构建 (推荐用于调试)
```bash
npm run build:dev
```

**特性：**
- ✅ 不压缩代码 - 便于阅读和调试
- ✅ 包含 Source Maps - 支持断点调试
- ✅ 保留变量名 - 错误堆栈更清晰
- ✅ 包含开发日志和断言
- 📦 输出：`wa-plus-extension-dev.zip` (~800KB)

### 生产构建 (用于发布)
```bash
npm run build
npm run package:prod
```

**特性：**
- ✅ 完全压缩和混淆 - 文件体积小
- ✅ 移除调试代码 - 性能更好
- ✅ Tree-shaking - 只包含使用的代码
- ✅ 优化打包 - 加载更快
- 📦 输出：`wa-plus-extension-prod.zip` (~105KB)

## 单独构建组件

### React 面板组件
```bash
npm run build:panel      # 生产模式
npm run build:panel:dev  # 开发模式
```

### Content/Background 脚本
```bash
npm run build:scripts      # 生产模式
npm run build:scripts:dev  # 开发模式
```

## 开发调试

### 1. 安装开发版本
1. 构建开发版本：`npm run build:dev`
2. 解压 `wa-plus-extension-dev.zip`
3. 在 Chrome 中加载解压的文件夹

### 2. 调试功能
- **Console 日志**: 开发版本包含详细的控制台日志
- **Source Maps**: 可以在 Chrome DevTools 中直接调试 TypeScript 源码
- **未压缩代码**: 在 DevTools 中查看可读的代码

### 3. 热重载开发
```bash
npm run dev  # 监听文件变化并自动重新构建面板
```

## 文件结构

### TypeScript 源文件
```
src/                    # React 组件 (TypeScript)
├── components/         # UI 组件
├── pages/             # 页面组件
├── hooks/             # React Hooks
├── services/          # API 服务
├── types/             # TypeScript 类型定义
└── utils/             # 工具函数

content/               # 内容脚本 (TypeScript)
├── content.ts         # 主要内容脚本
└── wa-inject.ts       # WhatsApp 注入脚本

background/            # 后台脚本 (TypeScript)
└── service-worker.ts  # Service Worker
```

### 构建输出
```
dist/                  # 构建输出目录
├── panel/            # React 应用
│   ├── app.js        # 主应用包
│   ├── main.css      # 样式文件
│   └── *.map         # Source Maps (仅开发版)
├── content/          # 编译的内容脚本
│   ├── content.js
│   └── wa-inject.js
├── background/       # 编译的后台脚本
│   └── service-worker.js
└── assets/           # 静态资源
```

## 类型安全

项目使用完整的 TypeScript 类型系统：
- ✅ WhatsApp API 类型定义
- ✅ Chrome Extension API 类型
- ✅ React 组件 Props 类型
- ✅ 数据库模型类型
- ✅ 通讯消息类型

## 性能对比

| 版本 | 大小 | 压缩 | Source Maps | 调试友好度 |
|------|------|------|-------------|-----------|
| Dev  | ~800KB | ❌ | ✅ | 🟢 优秀 |
| Prod | ~105KB | ✅ | ❌ | 🔴 困难 |

## 推荐工作流程

1. **开发阶段**: 使用 `npm run build:dev` 
2. **测试阶段**: 使用开发版本进行功能测试
3. **发布阶段**: 使用 `npm run build && npm run package:prod`

## 故障排除

### 构建失败
```bash
npm run clean  # 清理构建缓存
npm run build:dev  # 重新构建
```

### TypeScript 错误
检查 TypeScript 配置和类型定义：
```bash
npx tsc --noEmit  # 类型检查
```

### 扩展安装问题
确保 manifest.json 中的文件路径正确，所有引用的文件都存在于构建输出中。