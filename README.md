# WeChat Standalone Sender

一个独立、轻量的微信消息发送工具，基于微信 iLink 协议实现。

## 特性

- **零依赖**：仅使用 Node.js 原生 API，不依赖任何第三方库。
- **功能全面**：支持发送文本、图片和文件（自动处理 AES 加密和 CDN 上传）。
- **简单易用**：通过环境变量或命令行参数快速配置。

## 安装

1. 克隆本项目。
2. 确保安装了 Node.js (建议 v18+)。

## 配置

复制 `.env.example` 为 `.env` 并填写相关信息：
`.qclaw/wexin/accounts`
- `BOT_TOKEN`: 你的微信机器人 Token。
- `TARGET_ID`: 目标用户的微信 ID (格式如 `xxx@im.wechat`)。
- `BASE_URL`: (可选) 微信 API 网关地址。
- `CDN_BASE_URL`: (可选) 微信 CDN 地址。

## 使用方法

### 发送文本消息

```bash
node index.mjs --text "你好，这是一条测试消息"
```

### 发送图片消息

```bash
node index.mjs --image "./path/to/image.png"
```

### 发送文件消息

```bash
node index.mjs --file "./path/to/document.pdf"
```

## 协议细节

本项目内部实现了：
- **AES-128-ECB** 加密（用于媒体文件上传）。
- **iLink CDN** 上传流程。
- **X-WECHAT-UIN** 协议头处理。

## 许可证

MIT
