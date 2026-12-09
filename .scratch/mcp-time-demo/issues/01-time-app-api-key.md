# 01 · 通过 API Key 调用时间 App

Status: ready-for-agent
Blocked by: None

[时间 Demo 规格](../spec.md)

## 交付内容

在本地运行 HR MCP App 壳子。宿主能通过 MCP 接口完成握手、发现时间工具并读取关联的 App 页面。生产系统调用方可以用 API Key 代表员工调用工具，取得当前时间和时区。

## 验收标准

- [ ] 从 `/mcp` 完成握手并发现 `demo_show_current_time`，按照工具元数据中的资源 URI 读取实际构建的 App 页面，验证 MIME 类型和页面内容。
- [ ] 以同一个有效 API Key 配合两个不同的合法 `X-Employee-Id` 分别调用工具。两次调用都返回 `HH:mm:ss` 格式的时间、默认时区 `Asia/Shanghai` 和可读文本。
- [ ] App 卡片展示对应工具调用返回的时间和时区。
- [ ] 缺失有效凭据、API Key 无效、工号缺失或格式错误的工具调用均被拒绝。协议握手、发现和静态 App 资源读取沿用规格中的网关模式行为。
