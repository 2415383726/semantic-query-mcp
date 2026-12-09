# HR MCP Admin

HR 管理查询服务的 MCP App 壳子。目前提供时间工具 `demo_show_current_time`，工具结果附有时区和可在 MCP App 宿主中加载的卡片。

## 本地运行

使用 Node.js 24 或更新版本和 Corepack。

```sh
corepack pnpm install
corepack pnpm build
API_KEYS=local-example-key corepack pnpm start
```

默认 MCP 地址为 `http://127.0.0.1:3000/mcp`。宿主可直接发现工具和读取静态 App 资源。使用 API Key 调用工具时传入 `X-API-Key` 和 `X-Employee-Id`。

| 环境变量 | 用途 |
| --- | --- |
| `API_KEYS` | 逗号分隔的 API Key |
| `HOST` | 监听地址，默认 `127.0.0.1` |
| `PORT` | 监听端口，默认 `3000` |
| `APP_TIME_ZONE` | 业务时区，默认 `Asia/Shanghai` |

用 `corepack pnpm test` 构建并通过本地 HTTP 验证 MCP 接口。
