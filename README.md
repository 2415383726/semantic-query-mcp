# HR MCP Admin

HR 管理查询服务。连接达梦 8 后，单位领导和 HR 负责人可以按工号权限查名册、联查统计、打开 MCP 结果卡片和导出 Excel。时间工具 `demo_show_current_time` 可独立运行。

## 项目设计

业务交付范围、验收条件和历次设计决策从 [HR 管理查询规格](.scratch/hr-query/spec.md) 查阅。时间工具的已验收范围见 [时间 Demo 规格](.scratch/mcp-time-demo/spec.md)，业务词汇见 [领域术语](CONTEXT.md)。

## 本地运行

使用 Node.js 24 或更新版本和 Corepack。

```sh
corepack pnpm install
corepack pnpm build
API_KEYS=local-example-key corepack pnpm start
```

默认 MCP 地址为 `http://127.0.0.1:3000/mcp`。宿主可直接发现工具和读取静态 App 资源。使用 API Key 调用工具时传入 `X-API-Key` 和 `X-Employee-Id`。

配置 `INTROSPECT_URL` 后，服务也接受网关通过 `token` 请求头或工具参数 `__forwardHeaders.Authorization` 透传的令牌。后者使用 `Bearer <token>` 格式。服务向内省地址 POST JSON `{"token":"<token>"}`，以响应中的 `user.username` 作为当次工号。请求带有 `X-API-Key` 时优先按 API Key 校验。

| 环境变量 | 用途 |
| --- | --- |
| `API_KEYS` | 逗号分隔的 API Key |
| `INTROSPECT_URL` | 可选的网关令牌内省服务地址 |
| `HOST` | 监听地址，默认 `127.0.0.1` |
| `PORT` | 监听端口，默认 `3000` |
| `APP_TIME_ZONE` | 业务时区，默认 `Asia/Shanghai` |

用 `corepack pnpm test` 构建并通过本地 HTTP 验证 MCP 接口。

## 启用 HR 发布目录

配置以下环境变量后，使用 `/admin/` 发布对象和配置角色、联查关系与统计指标。Agent 通过 `hr_list_datasets` 和 `hr_describe_dataset` 了解可用数据，用 `hr_query` 查询，用 `hr_visualize_query` 打开结果 App，或把 `queryRef` 交给 `hr_export_query` 并轮询导出状态。

| 环境变量 | 用途 |
| --- | --- |
| `DM_HOST`、`DM_PORT` | 达梦服务器地址与端口，默认端口 5236 |
| `DM_USER`、`DM_PASSWORD` | 专用只读数据库账号与密码 |
| `DM_BUSINESS_SCHEMA` | 表和视图所在的业务 Schema |
| `DM_PERMISSION_SCHEMA` | 权限表及角色视图所在的 Schema，缺省与业务 Schema 相同 |
| `HR_ADMIN_USER`、`HR_ADMIN_PASSWORD` | 管理网页的单管理员凭据 |
| `HR_STATE_DIR` | SQLite 和临时导出文件目录，Docker 镜像默认 `/app/data` |
| `HR_PUBLIC_BASE_URL` | Agent 可访问的服务基址，例如 `http://127.0.0.1:3000`，用于生成下载链接 |

构建和运行镜像时，在私有环境文件中设置凭据、连接参数和下载基址。将状态目录挂载到 Docker 卷，重建容器后仍保留发布、角色授权和导出任务。下载时携带创建任务的工号及有效 API Key，或通过 `token` 请求头或 `Authorization: Bearer …` 传递有效的网关用户令牌。

```sh
docker build -t hr-mcp-admin .
docker run --rm -p 127.0.0.1:3000:3000 --env-file ./.env.hr-admin \
  -v hr-mcp-admin-data:/app/data hr-mcp-admin
```

旧版达梦实例若在 Node 24 报 `[6071] 消息加密失败` 且 OpenSSL 报算法不受支持，可在该服务的环境文件中按需设置 `NODE_OPTIONS=--openssl-legacy-provider`。本项目的测试实例需要此设置。

## 本机达梦 8 集成测试

运行 `bash scripts/test-dm8-local.sh`。脚本使用本机已有的达梦镜像启动一次性容器，创建测试 Schema 和只读账号，运行真实达梦端到端测试，最后清理测试容器。可用 `HR_TEST_DM_IMAGE` 选择另一个本机镜像。镜像默认是 `dm8:dm8_20250206_rev257733_x86_rh6_64`。

真实环境中的网关登记、宿主打开 App 和下载请求的身份透传单独联调。
