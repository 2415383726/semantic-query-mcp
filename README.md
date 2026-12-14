# Semantic Query MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-0B5CAD.svg)](LICENSE)
[![Node.js >= 24](https://img.shields.io/badge/Node.js-%3E%3D24-339933.svg)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20Apps-0B5CAD.svg)](https://modelcontextprotocol.io/)
[![CI](https://github.com/2415383726/semantic-query-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/2415383726/semantic-query-mcp/actions/workflows/ci.yml)

**一个由语义发布目录驱动、强制行列级权限的企业级问数 MCP 服务与可视化管理台。**

让 AI Agent 安全查询企业关系型数据库（当前内置达梦 8 驱动）——不再放任模型直接生成裸 SQL，也不再担心越权查表、错误多表联查放大统计或内存打爆导出。

---

## 为什么选择 Semantic Query MCP？

直接把数据库 Schema 暴露给大模型写 SQL，在生产环境通常面临四个难题：表太多（动辄数千张）、敏感列难以隔离、多表 Join 极易导致聚合重复计算、结果集过大无法交付。

Semantic Query MCP 在 Agent 与数据库之间引入一层轻量级**语义目录 + 权限编译层**：

| 常见痛点 | Semantic Query MCP 的做法 |
| --- | --- |
| 底表成千上万，Agent 找不到正确表 | 在 Web 管理台按关键词检索并精选发布表/视图，配置业务名称、别名与编码映射 |
| 敏感列与跨部门数据泄漏 | 服务端按调用方身份实时合并**角色表列权限**与**行级部门权限**，查询/图表/导出共用同一边界 |
| 模型自由拼 SQL 导致联查出错、人数算重 | 仅允许沿已登记的联查关系查询，自动检测一对多/多对多聚合放大风险（`FANOUT_RISK`） |
| 统计口径不统一、大表结果导不出 | 支持沉淀标准指标与固定条件；内置 MCP Apps 交互式图表与 20 万行后台流式 Excel 导出 |

---

## 核心能力

- **语义目录管理台（`/admin/`）**：React 19 + TypeScript + Tailwind CSS v4 构建，无外链 CDN、满足严格 CSP（`default-src 'self'`），专为海量底表设计的“已发布优先 + 即时检索发布”体验。
- **细粒度权限模型**：SQLite 维护发布目录与角色表列授权（多角色取并集），数据库权限视图提供实时角色归属与行级数据范围；同时支持公共参考数据的“共享码表”模式。
- **结构化查询编译引擎**：参考 Metabase 查询契约，支持自然语言意图查询（`intent`）、结构化查询（`query`）、基于引用的多轮追问（`queryRef`）和游标翻页（`cursor`），全程参数化绑定防注入。
- **可视化与文件交付**：内置 MCP Apps 结果卡片（表格、柱状图、折线图、饼图）以及异步流式 `.xlsx` 导出任务，签发 15 分钟有效的短期下载能力链接。
- **多种鉴权方式**：同时支持可信网关密钥（`X-API-Key` + `X-Employee-Id`）与 OAuth/网关令牌内省（`INTROSPECT_URL`）。

```mermaid
flowchart LR
  Agent["AI Agent / MCP Client"] -->|"POST /mcp"| Server["Semantic Query MCP"]
  Admin["管理员浏览器"] -->|"/admin/"| Console["Web 管理台"]
  Console -->|"/admin/api/*"| Server
  Server <--> SQLite[("SQLite 目录与任务")]
  Server <--> DB[("Dameng 8 数据库")]
  Server -->|"/exports/:id"| XLSX["流式 Excel 下载"]
```

---

## 快速开始

### 使用 Docker（推荐）

```bash
# 1. 拉取镜像（离线环境可从 Releases 下载 .tar.gz 后 docker load）
docker pull ghcr.io/2415383726/semantic-query-mcp:latest

# 2. 准备环境变量（参考仓库中的 .env.example）
cp .env.example .env

# 3. 启动服务（挂载 /app/data 持久化目录配置与导出文件）
docker run -d --name semantic-query-mcp \
  --env-file .env \
  -p 127.0.0.1:3000:3000 \
  -v semantic-query-mcp-data:/app/data \
  --restart unless-stopped \
  ghcr.io/2415383726/semantic-query-mcp:latest
```

> **仅体验 MCP 连通性（无需达梦数据库）**：去掉数据库变量，仅传 `-e API_KEYS=dev-key` 启动即可调试内置的时间演示工具。

### 从源码运行

需要 **Node.js >= 24**（内置 `node:sqlite` 与 Corepack）：

```bash
git clone https://github.com/2415383726/semantic-query-mcp.git
cd semantic-query-mcp

corepack pnpm install --frozen-lockfile
corepack pnpm build

cp .env.example .env.local
# 编辑 .env.local 或直接以演示模式启动
API_KEYS=dev-key corepack pnpm start
```

服务启动后默认提供三个入口：
- 管理控制台：`http://127.0.0.1:3000/admin/`
- MCP 端点（Streamable HTTP）：`http://127.0.0.1:3000/mcp`
- Excel 下载路由：`http://127.0.0.1:3000/exports/<exportId>`

---

## 管理台功能一览

打开 `/admin/` 使用 `HR_ADMIN_USER` / `HR_ADMIN_PASSWORD` 登录后，所有配置均实时生效，无需重启服务：

- **发布对象**：左侧仅聚焦已发布的表与视图；点击「发布新表」可在数千张源表/视图中按表名与注释秒级检索，配置按部门授权或共享码表、业务别名、分页键排序顺序，并在侧滑抽屉维护字段别名、单位及编码名称映射（如 `01=正式`）。
- **角色授权**：按角色逐表、逐列勾选可见范围，界面自动提示分页键与人员标识字段，避免误撤权影响翻页或去重统计。
- **联查关系**：可视化 SVG 拓扑图展示已登记联查路径，支持最多 8 对复合匹配键、内联查/左联查及基数（`1:1` / `1:N` / `N:1` / `N:M`）配置。
- **统计指标**：沉淀标准聚合口径（`countDistinct`、`count`、`sum`、`avg`、`min`、`max`），支持实时公式预览、数值列校验与固定编码条件快填。

---

## 接入 MCP 客户端

客户端连接至 `http://<host>:3000/mcp`（Streamable HTTP 传输）。在网关或可信调用方模式下，传递认证请求头：

```http
X-API-Key: <your-api-key>
X-Employee-Id: 0001
```

若使用网关令牌透传，请配置 `INTROSPECT_URL`，通过 `token` 请求头或工具参数 `__forwardHeaders.Authorization` 传递令牌，详见 [DEPLOY.md](DEPLOY.md)。

### 暴露的 MCP 工具

| 工具名 | 说明 |
| --- | --- |
| `hr_list_datasets` | 检索当前用户可见的发布对象、字段与统计指标 |
| `hr_describe_dataset` | 获取对象元数据、行粒度、编码映射、指标及可用联查路径 |
| `hr_get_filter_values` | 在用户数据权限范围内检索枚举字段候选值 |
| `hr_learn` | 按主题动态生成匹配当前权限的查询示例与术语说明 |
| `hr_query` | 执行意图查询、结构化查询、联查、追问（`queryRef`）及翻页（`cursor`） |
| `hr_visualize_query` | 打开 MCP App 结果卡片（自动或指定表格/柱状/折线/饼图） |
| `hr_export_query` | 异步生成 Excel（上限 200,000 行）并返回短期下载链接 |
| `hr_get_export_status` | 查询异步导出任务状态与下载地址 |

<details>
<summary>查看 <code>hr_query</code> 请求示例（意图查询 / 联查去重统计）</summary>

```json
// 按已登记指标与中文业务名称分组统计
{
  "intent": {
    "metric": "在职人数",
    "groupBy": ["人员类别"]
  }
}
```

```json
// 多表受控联查 + 去重计数
{
  "query": {
    "dataset": "V_HR_ROSTER",
    "joins": [{ "relation": "roster_jobs" }],
    "aggregations": [
      { "op": "countDistinct", "field": "V_HR_ROSTER.PSN_CODE", "as": "people" }
    ]
  }
}
```

</details>

### 模型调用与纠错

所有模型使用同一个 `hr_query`。每次只传 `intent`、`query`、`queryRef`、`cursor` 中的一项，省略未使用的参数。简单明细和已登记指标优先使用 `intent`。例如，假设名册已配置对应字段和业务名称，可以这样查询。

```json
{
  "intent": {
    "dataset": "名册",
    "fields": ["PSN_CODE", "姓名"],
    "filters": [{"field": "人员类别", "value": "正式员工"}]
  }
}
```

- 在当前工号的可见目录内，可以混用标识、业务名与别名。名称匹配忽略大小写和首尾空白。筛选值保持原样，已配置的显示名称按唯一映射解析为编码。多个等值筛选同时生效。
- 明细精确查询为空时，服务最多额外查询一次已启用候选值的字段，保留部门范围与其余等值条件。`suggestion.choices` 最多展示三个候选，需用户确认后再查。预校验、统计、重查与导出不会触发这次查询。
- 复杂筛选使用 `query.filter`。例如 `{"field":"DEPT_NAME","op":"contains","value":"科技"}` 按字面包含匹配，`%`、`_` 和 `!` 会被转义。`like` 使用 SQL 模式，例值 `科技%` 匹配以“科技”开头的文本。两者只允许非空白字符串，最长 256 字符，只作用于已授权文本字段。
- 服务在严格校验前兼容常见输入变体，包括空的备用查询对象、字符串化的查询对象、单条件数组、比较符号和大写排序方向。未显式指定逻辑关系的多个 `query.filter` 条件需要先确认用 `and` 还是 `or`。不会忽略未知参数或相互冲突的条件。
- 用顶层 `pageSize` 控制每页 1 至 50 行。首次预览时可识别单独的 `limit` 或 `query.pageSize`。**分页参数不限制导出行数**。预校验和导出不接受 `limit`。
- 调用失败时，读取 `structuredContent.error` 或文本提示。`correct_arguments` 表示按提示修正后再试，`clarify` 表示请用户确认，`stop` 表示停止自动重试。保留原始筛选条件，切勿用示例值代替用户输入。

---

## 配置与数据库依赖

完整环境变量清单见 [.env.example](.env.example)，生产部署、达梦权限表建表 SQL 与备份方案见 [DEPLOY.md](DEPLOY.md)。

启用完整数据库查询模式时，权限 Schema 中需提供两张只读对象（字符串类型，保留前导零）：
- `V_MCP_HR_EMPLOYEE_ROLE(PSN_CODE, ROLE_ID, ROLE_NAME)` — 用户与角色映射
- `MCP_HR_DATA_PERMISSION(PSN_CODE, DEPT_ID)` — 用户获准访问的数据归属范围清单

---

## 当前边界与演进方向

本项目最初基于 HR 管理查询与达梦 8 场景落地，目前默认保留 `hr_*` 工具前缀、`DEPT_ID` 行级过滤列与达梦 `dmdb` 驱动；核心发布目录、查询编译器、联查安全检查、导出任务与管理控制台均为通用架构，后续规划：

- [ ] 抽象数据库方言与驱动适配层（支持 PostgreSQL / MySQL / OceanBase 等）
- [ ] 支持自定义工具前缀与行级权限字段名配置
- [ ] 支持多租户与细粒度管理员权限

---

## 本地开发与测试

```bash
corepack pnpm typecheck   # 后端与 React 管理台全量类型检查
corepack pnpm test        # 完整构建并运行单元测试套件
```

如需在本机结合达梦 8 容器运行端到端集成测试，可使用 `scripts/test-dm8-local.sh`（详见 [DEPLOY.md](DEPLOY.md)）。

更多设计背景与架构决策：
- [领域模型与术语 (CONTEXT.md)](CONTEXT.md)
- [架构决策记录 (docs/adr/)](docs/adr/)
- [生产部署手册 (DEPLOY.md)](DEPLOY.md)

欢迎提交 Issue 与 Pull Request。

---

## License

基于 [MIT License](LICENSE) 开源。
