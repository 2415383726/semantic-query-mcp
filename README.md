# Semantic Query MCP

[![License: MIT](https://img.shields.io/badge/License-MIT-0B5CAD.svg)](LICENSE)
[![Node.js >= 24](https://img.shields.io/badge/Node.js-%3E%3D24-339933.svg)](https://nodejs.org/)
[![MCP Streamable HTTP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20Apps-0B5CAD.svg)](https://modelcontextprotocol.io/)

面向企业关系型数据库的**语义目录驱动、权限受控问数 MCP 服务与可视化管理台**（内置达梦 8 驱动，当前以 HR 管理查询作为参考业务模型）。

管理员在 Web 控制台从数千张底表中精选发布表或视图，定义业务别名、编码映射、角色表列权限、受控多表联查和标准统计指标；业务人员在任意支持 Streamable HTTP 的 AI Agent 中直接用自然语言查明细、做聚合统计、看交互式图表或异步导出 Excel，全程由服务端强制执行角色列权限与行级数据权限，**Agent 无法越权访问未发布表列，也不直接拼接裸 SQL**。

---

## 核心特性

- **语义发布目录（Semantic Catalog）**：支持从数千张数据库表/视图中通过关键词即时检索并发布，自定义中文名称、业务别名、行粒度、字段说明覆盖、枚举候选值开关与原始编码映射（如 `01=正式`）。
- **行列级双权限管控**：角色表列权限存储在 SQLite 发布目录中（多角色自动取并集），行级数据范围由上游权限表实时控制（默认按归属部门 `DEPT_ID` 过滤），并支持对公共码表配置“共享码表”范围；查询、联查、图表、候选值与导出共用同一份权限边界。
- **受控结构化查询与多表联查**：采用类 Metabase 的结构化查询契约，由服务端编译参数化 SQL；支持多达 8 对复合匹配键的登记联查、自动检测一对多/多对多聚合放大风险（`FANOUT_RISK`）以及基于稳定分页键的游标续页。
- **统一口径统计指标**：支持在管理台沉淀常用业务指标（`countDistinct`、`count`、`sum`、`avg`、`min`、`max`）及可选固定编码条件，Agent 可按中文名称检索并复用标准口径。
- **MCP Apps 交互图表 + 20 万行异步 Excel 导出**：内置表格/柱状图/折线图/饼图 MCP App 结果卡片；大结果集支持后台流式生成 `.xlsx` 并签发 15 分钟有效的短期下载能力链接。
- **现代化航空蓝 Web 管理台（`/admin/`）**：基于 React 19 + TypeScript + Tailwind CSS v4 构建，采用“已发布优先 + 千表即时检索弹窗”交互、吸顶可滚动字段表、侧滑字段业务配置抽屉与 SVG 联查拓扑图；零外链 CDN、零内联脚本样式，100% 兼容严格 CSP（`default-src 'self'`）与离线容器部署。

---

## 架构概览

```mermaid
flowchart LR
  Agent["AI Agent / MCP Client"] -->|"POST /mcp (API Key / Gateway Token)"| Server["MCP Server (Express + Node 24)"]
  Admin["数据管理员浏览器"] -->|"/admin/ (HttpOnly Session)"| AdminUI["React Web 管理台"]
  AdminUI -->|"/admin/api/*"| Server
  Server -->|"发布目录 / 角色授权 / 关系 / 指标"| SQLite[("SQLite Catalog & Export Jobs")]
  Server -->|"参数化只读 SQL & 权限视图"| DM8[("Dameng 8 Database")]
  Server -->|"/exports/:id (15min Capability URL)"| XLSX["Streaming Excel (.xlsx)"]
```

---

## 快速开始

### 1. 本地源码运行（Node.js >= 24）

```bash
# 启用 Corepack 并安装依赖
corepack pnpm install --frozen-lockfile

# 复制环境变量模板（仅本地联调时间演示工具可不配达梦）
cp .env.example .env.local

# 类型检查、构建与全量单元测试
corepack pnpm typecheck
corepack pnpm test

# 启动服务（无达梦配置时默认提供 demo_show_current_time）
API_KEYS=local-example-key corepack pnpm start
```

### 2. Docker 运行与 GitHub Releases

推送版本标签（如 `v0.2.0`）后，GitHub Actions 会自动运行测试、构建并推送镜像至 **GHCR**，同时在 [GitHub Releases](https://github.com/2415383726/semantic-query-mcp/releases) 生成离线 `.tar.gz` 镜像包与 `SHA256SUMS.txt`：

```bash
# 方式 1：直接拉取 GitHub Container Registry 镜像
docker pull ghcr.io/2415383726/semantic-query-mcp:latest

# 方式 2：本地从源码构建生产镜像（可选传 NPM_REGISTRY / NODE_IMAGE 加速）
docker build -t semantic-query-mcp:latest .
# docker build \
#   --build-arg NODE_IMAGE=docker.m.daocloud.io/library/node:24-bookworm-slim \
#   --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
#   -t semantic-query-mcp:latest .

# 快速连通测试（仅时间演示工具）
docker run -d --name semantic-query-mcp \
  -p 127.0.0.1:3000:3000 \
  -e API_KEYS=local-test-only \
  ghcr.io/2415383726/semantic-query-mcp:latest

# 完整语义查询与管理台模式（挂载 /app/data 持久化 SQLite 与导出文件）
docker run -d --name semantic-query-mcp \
  --env-file .env.local \
  -p 127.0.0.1:3000:3000 \
  -v semantic-query-mcp-data:/app/data \
  --restart unless-stopped \
  ghcr.io/2415383726/semantic-query-mcp:latest
```

启动后即可访问：
- **管理控制台**：`http://127.0.0.1:3000/admin/`
- **MCP 端点（Streamable HTTP）**：`http://127.0.0.1:3000/mcp`
- **Excel 下载路由**：`http://127.0.0.1:3000/exports/<exportId>`

更完整的生产反向代理、达梦权限视图建表 SQL、备份升级与故障排查见 [部署说明 (DEPLOY.md)](DEPLOY.md)。

---

## 数据库前置准备

在达梦 8 中需准备三类只读对象（示例 Schema 为 `HR` / `AUTH`，均可通过环境变量配置）：

| 维护角色 | 需要准备的对象 | 示例 |
| --- | --- | --- |
| 数据库管理员 | 业务 Schema 下的表或视图，服务只读账号具备 `SELECT` 权限 | `HR.V_HR_ROSTER`（含归属部门列 `DEPT_ID`） |
| 权限管理员 | `V_MCP_HR_EMPLOYEE_ROLE(PSN_CODE, ROLE_ID, ROLE_NAME)` | 维护工号与角色的对应关系 |
| 权限管理员 | `MCP_HR_DATA_PERMISSION(PSN_CODE, DEPT_ID)` | 维护工号获准访问的全部部门编码清单 |

工号与部门编码均以字符串保存，保留前导零；下级部门需展开写入清单，服务不会隐式展开组织树。建表和授权 SQL 详见 [部署说明第 5 节](DEPLOY.md#5-达梦权限对象)。

---

## 管理控制台使用指南

登录 `/admin/` 后，按以下四个步骤完成配置（所有变更实时生效，**新增或修改表无需重启服务**）：

### 1. 发布对象（支持千表即时检索）

1. 在 **总览** 或 **发布对象** 页面点击 **+ 发布新表**，在弹出的检索框中输入表名、视图名或中文注释关键词（支持空格组合查询、视图/数据表过滤），选中目标对象进入编辑。
2. 选择 **数据访问范围**：
   - **按部门授权**：适用于业务数据表，源对象须包含 `DEPT_ID` 字段（界面会自动校验是否存在该列）。
   - **共享码表**：仅用于所有人均可查看的公共参考码表，发布后对所有已认证用户开放全部已选字段。
3. 填写显示名称、业务别名（标签式录入）、记录类型、行粒度与说明覆盖（留空时自动沿用达梦注释）。
4. 在吸顶可滚动的 **发布字段** 表格中逐列开关敏感字段，按需标记：
   - **分页键**：支持组合多列并在顶部排序条调整先后顺序，用于稳定续页。
   - **候选值**：允许 Agent 检索当前用户权限范围内的可见枚举值。
   - **人员标识**：每张表最多选一列稳定标识（如 `PSN_CODE`），用于自动生成去重统计示例。
   - **业务配置**：点击行尾按钮打开右侧抽屉，配置字段别名、业务类型、计量单位及**编码名称映射**（支持逐行键值编辑与 `01=正式` 批量文本粘贴）。
5. 点击 **确认发布到目录** 生效。左侧列表始终只聚焦已发布对象，避免被库内数千张无关底表干扰。

### 2. 角色授权

1. 进入 **角色授权**，从达梦同步的角色列表中选择目标角色。
2. 开启对应业务对象开关（初选对象会默认勾选全部已发布字段，便于先减后核），逐列确认授权范围；页面会自动标注各对象的 `分页键` 和 `人员标识` 字段以防误取消。
3. 点击 **保存授权**。多角色权限自动取并集，共享码表无需单独勾选。

### 3. 联查关系

1. 进入 **联查关系**，点击 **+ 新建**，指定主侧对象、关联对象及主匹配字段。
2. 如需按部门或其他业务键同时对齐，点击 **添加匹配字段**（最多 8 对复合键）。
3. 选择连接方式（`内联查` 支持双向路径、`保留主侧记录` 仅单向使用）与记录对应关系（`1:1` / `N:1` / `1:N` / `N:M`）。保存后可在顶部 **SVG 联查拓扑图** 中直接查看路径并点击切换编辑。

### 4. 统计指标

1. 普通明细、分组与临时聚合无需先建指标；高频、口径固定的指标建议在 **统计指标** 页面沉淀。
2. 选择所属对象、目标字段和聚合方式（选择 `求和` / `平均` 时会自动校验字段是否为数值类型），页面实时展示计算口径公式预览。
3. 如需限定子集（例如“正式在职人数”），开启 **固定筛选条件**；若该字段已配置编码映射，可直接点击下方快捷标签填入原始编码（如 `01`）。

---

## MCP 工具与调用示例

服务端通过 `/mcp` 暴露精简的工具清单，鉴权支持两种方式：
- **可信网关密钥模式**：请求头携带 `X-API-Key` 与 `X-Employee-Id`（切勿向终端用户或模型提示词泄露密钥）。
- **网关令牌内省模式**：配置 `INTROSPECT_URL`，通过 `token` 请求头或工具参数 `__forwardHeaders.Authorization`（`Bearer <token>`）透传令牌，服务自动剔除透传字段并以响应的 `user.username` 作为当前用户标识。

### 内置工具清单

| 工具 | 用途 | 示例参数 |
| --- | --- | --- |
| `hr_list_datasets` | 检索当前用户可见的发布对象、字段和指标 | `{"search":"在职人数","offset":0,"limit":5}` |
| `hr_describe_dataset` | 查看对象详情、字段、行粒度、指标、联查路径与示例 | `{"datasetId":"V_HR_ROSTER","joinTo":"V_HR_ASSIGNMENTS"}` |
| `hr_get_filter_values` | 查询可见枚举字段在权限范围内的候选值（最多 20 项） | `{"dataset":"V_HR_ROSTER","field":"EMPLOYMENT_TYPE","search":"正式"}` |
| `hr_learn` | 按主题获取当前权限下的动态查询指南与示例 | `{"topic":"statistics","dataset":"V_HR_ROSTER"}` |
| `hr_query` | 执行语义意图查询、结构化查询、联查、追问（`queryRef`）或翻页（`cursor`） | 见下方 JSON 示例 |
| `hr_visualize_query` | 使用 `queryRef` 打开 MCP App 交互式表格或统计图 | `{"queryRef":"<uuid>","display":"auto"}` |
| `hr_export_query` | 异步流式导出 Excel（最多 200,000 行）并生成短期下载链接 | `{"queryRef":"<uuid>","requestId":"req-001","waitSeconds":3}` |
| `hr_get_export_status` | 轮询导出任务状态并获取下载链接 | `{"exportId":"<uuid>"}` |

### `hr_query` 常用示例

**按已登记指标分组统计：**
```json
{
  "intent": {
    "metric": "在职人数",
    "groupBy": ["人员类别"]
  }
}
```

**按中文显示名与编码名称查询明细：**
```json
{
  "intent": {
    "dataset": "在职名册",
    "fields": ["工号", "姓名"],
    "filters": [{ "field": "人员类别", "value": "正式" }]
  }
}
```

**多表联查去重统计：**
```json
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

---

## 开发、测试与达梦 E2E 验证

```bash
# 类型检查（后端 + React 管理台）
corepack pnpm typecheck

# 完整构建（MCP Apps + React 管理台 + 服务端）并运行全部本地测试
corepack pnpm test

# 使用一次性达梦 8 容器运行端到端联调测试（需本机有 Docker 与达梦测试镜像）
docker build -t semantic-query-mcp:latest .
HR_TEST_APP_IMAGE=semantic-query-mcp:latest bash scripts/test-dm8-local.sh
```

### 相关文档
- [部署说明与运维手册](DEPLOY.md)
- [领域术语定义](CONTEXT.md)
- [架构决策记录 (ADR)](docs/adr/)

---

## License

本项目采用 [MIT License](LICENSE) 开源许可。
