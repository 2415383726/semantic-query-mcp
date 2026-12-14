# HR MCP Admin 0.2.0 部署说明

交付平台为 **Linux / amd64**，镜像标签为 `hr-mcp-admin:0.2.0`。部署人员负责数据库连接、认证和持久化，业务管理员按 [管理员使用手册](README.md) 配表、授权和验收。

## 1. 交付内容

完整离线包 `hr-mcp-admin-0.2.0-bundle.tar` 内含以下文件。镜像仅含应用，需另备 Docker 环境、可访问的达梦 8 实例和认证配置。

| 文件 | 用途 |
| --- | --- |
| `README.md` | 发布、授权、指标、联查、使用示例与验收 |
| `DEPLOY.md` | 本部署说明 |
| `hr-mcp-admin-0.2.0-image.tar.gz` | Docker 镜像归档，88,295,129 字节 |
| `SHA256SUMS.image` | 镜像归档的 SHA256 校验值 |

镜像归档 SHA256 为 `2bba80b08224526a8347df88fce16729d9d5e4f630f1b4f9edd4014baf9cf946`。包外另有 `SHA256SUMS.bundle` 可用于校验传输完整性。

## 2. 导入镜像

在空目录中解开交付包，校验通过后导入镜像。如果只拿到镜像归档，可直接核对上述哈希并执行 `docker load`。

```sh
# 如随附 SHA256SUMS.bundle，可先执行 sha256sum -c SHA256SUMS.bundle
tar -xf hr-mcp-admin-0.2.0-bundle.tar
sha256sum -c SHA256SUMS.image
docker load -i hr-mcp-admin-0.2.0-image.tar.gz
docker image inspect hr-mcp-admin:0.2.0 --format '{{.Os}}/{{.Architecture}}'
```

macOS 可用 `shasum -a 256 -c SHA256SUMS.image`。Windows PowerShell 可用 `Get-FileHash .\hr-mcp-admin-0.2.0-image.tar.gz -Algorithm SHA256` 比对。Docker 需能运行 Linux amd64 容器。

## 3. 启动

### 3.1 可选的本机连通测试

```sh
docker run -d --name hr-mcp-admin \
  -p 127.0.0.1:3000:3000 \
  -e API_KEYS=local-test-only \
  hr-mcp-admin:0.2.0
```

此时只有 `demo_show_current_time`，没有 HR 工具和管理网页。

### 3.2 启用完整 HR 功能

正式部署从这里开始。先按第 5 节确认达梦权限对象。将下列示例保存为私有环境文件 `.env.hr-admin`，替换地址和所有示例凭据。Linux 下可用 `chmod 600 .env.hr-admin` 限制读取。请勿把该文件放入交付包或 Git。

```ini
# 达梦连接
DM_HOST=10.0.0.20
DM_PORT=5236
DM_USER=HR_READER
DM_PASSWORD=******
DM_BUSINESS_SCHEMA=HR
DM_PERMISSION_SCHEMA=AUTH

# 管理网页
HR_ADMIN_USER=admin
HR_ADMIN_PASSWORD=******

# Agent/用户可访问的服务地址，用于生成 Excel 下载链接
HR_PUBLIC_BASE_URL=https://hr-mcp.example.com

# 认证：API_KEYS 与 INTROSPECT_URL 至少配置一个
API_KEYS=replace-with-strong-random-secret
# INTROSPECT_URL=https://gateway/auth/introspect

# 运行数据目录（镜像默认 /app/data）
HR_STATE_DIR=/app/data

# 业务时区
APP_TIME_ZONE=Asia/Shanghai

# 旧版达梦在 Node 24 报加密算法错误时按需启用
# NODE_OPTIONS=--openssl-legacy-provider
```

以下示例由同机 HTTPS 反向代理对外服务，端口仅绑定回环地址。若使用其他网络拓扑，请按实际可信网段调整监听地址。

```sh
docker run -d --name hr-mcp-admin \
  --env-file .env.hr-admin \
  -p 127.0.0.1:3000:3000 \
  -v hr-mcp-admin-data:/app/data \
  --restart unless-stopped \
  hr-mcp-admin:0.2.0
```

代理需转发 `/mcp`、`/admin/` 和 `/exports/` 下的请求，保留 MCP 流式响应。限制管理入口仅运维和管理员网络访问，避免在访问日志里记录下载路径和认证头。

- **必须挂载 `/app/data`**，重建容器时复用同一数据卷。按单实例部署，避免多个实例同时处理同一卷中的任务。
- 镜像以 UID 1000 运行。使用宿主机目录绑定挂载时，目录需允许 UID 1000 写入。
- `HR_PUBLIC_BASE_URL` 必须是 Agent/用户实际可访问的地址，否则 Excel 下载链接不可用。
- 下载链接在生成后 15 分钟内有效，期间无需 API Key 或网关令牌。链接本身即访问凭证，请勿转发。
- 达梦在宿主机上时，Linux 容器内的 `127.0.0.1` 不是宿主机，使用 `--add-host=host.docker.internal:host-gateway` 并把 `DM_HOST` 写为 `host.docker.internal`，或使用 `--network host`。
- 只要设置了达梦连接、管理员凭据或下载地址中的任意一项，服务启动时会校验全部必填项并执行 `SELECT 1 FROM DUAL`。达梦不可达或配置缺失会直接退出。

## 4. 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `DM_HOST` | 是 | 达梦主机名或 IP（不含端口） |
| `DM_PORT` | 否 | 默认 `5236` |
| `DM_USER` | 是 | 专用只读账号 |
| `DM_PASSWORD` | 是 | 只读账号密码 |
| `DM_BUSINESS_SCHEMA` | 是 | 业务表/视图所在 Schema |
| `DM_PERMISSION_SCHEMA` | 否 | 权限对象所在 Schema，缺省同业务 Schema |
| `HR_ADMIN_USER` | 是 | 管理网页登录名 |
| `HR_ADMIN_PASSWORD` | 是 | 管理网页密码 |
| `HR_PUBLIC_BASE_URL` | 是 | 对外服务基址，用于下载链接 |
| `API_KEYS` | 二选一 | 逗号分隔的 API Key |
| `INTROSPECT_URL` | 二选一 | 网关令牌内省地址 |
| `HR_STATE_DIR` | 否 | SQLite 和导出文件目录，镜像默认 `/app/data` |
| `APP_TIME_ZONE` | 否 | 默认 `Asia/Shanghai` |
| `HOST` / `PORT` | 否 | 镜像已设 `HOST=0.0.0.0`，`PORT` 默认 `3000` |
| `NODE_OPTIONS` | 否 | 旧达梦按需设置 `--openssl-legacy-provider` |
| `HR_INLINE_SCHEMA` | 否 | 默认复用本地 Schema 定义。宿主无法解析 `$ref` 时设置为 `1` 并重新创建容器、刷新工具清单 |
| `HR_TOOL_LOG` | 否 | 设 `1` 记录工具名、HTTP 状态和耗时，另记业务错误类别、处理建议和参数规范化规则名（fixes）。hr_query 同时收到 query 对象和 intent 时记录 intentType 和 ignoredEmptyIntent，不输出参数值 |

**认证方式** 根据网关能力选用。密钥模式仅供可信服务使用，调用方可用 `X-Employee-Id` 指定工号。普通用户建议通过网关按登录身份透传令牌，配置 `INTROSPECT_URL` 并删除示例 `API_KEYS` 行。两者同时启用时，请求带 `X-API-Key` 将优先校验密钥。令牌格式见 [MCP 调用示例](README.md#mcp-调用示例)。

## 5. 达梦权限对象

权限 Schema 中须提供以下两个只读对象，名称固定。

| 对象 | 用途 |
| --- | --- |
| `MCP_HR_DATA_PERMISSION(PSN_CODE, DEPT_ID)` | 工号可访问的部门，存最终展开后的部门清单 |
| `V_MCP_HR_EMPLOYEE_ROLE(PSN_CODE, ROLE_ID, ROLE_NAME)` | 工号拥有的角色 |

它们所在的 Schema 由 `DM_PERMISSION_SCHEMA` 指定；不配置时与 `DM_BUSINESS_SCHEMA` 相同。

以下示例供数据库管理员在测试环境使用，假设 Schema 和账号已创建。生产环境请对接已有权限源。

```sql
CREATE TABLE AUTH.MCP_HR_DATA_PERMISSION (
  PSN_CODE VARCHAR(64) NOT NULL,
  DEPT_ID  VARCHAR(64) NOT NULL,
  PRIMARY KEY (PSN_CODE, DEPT_ID)
);

CREATE TABLE AUTH.EMPLOYEE_ROLE (
  PSN_CODE  VARCHAR(64) NOT NULL,
  ROLE_ID   VARCHAR(64) NOT NULL,
  ROLE_NAME VARCHAR(64) NOT NULL,
  PRIMARY KEY (PSN_CODE, ROLE_ID)
);

CREATE VIEW AUTH.V_MCP_HR_EMPLOYEE_ROLE AS
  SELECT PSN_CODE, ROLE_ID, ROLE_NAME FROM AUTH.EMPLOYEE_ROLE;

INSERT INTO AUTH.MCP_HR_DATA_PERMISSION VALUES ('0001', '010');
INSERT INTO AUTH.MCP_HR_DATA_PERMISSION VALUES ('0001', '011');
INSERT INTO AUTH.EMPLOYEE_ROLE VALUES ('0001', 'base', '名册');
COMMIT;
```

将下例中的 `HR.V_HR_ROSTER` 替换为实际业务对象，逐表授予服务账号读取权限。

```sql
GRANT SELECT ON AUTH.MCP_HR_DATA_PERMISSION TO HR_READER;
GRANT SELECT ON AUTH.V_MCP_HR_EMPLOYEE_ROLE TO HR_READER;
GRANT SELECT ON HR.V_HR_ROSTER TO HR_READER;
```

字段均为字符串，工号和部门编码保留前导零。没有部门记录时，该工号查不到业务数据；共享码表仍对所有已认证工号开放。

## 6. 管理页初始化

打开 `https://hr-mcp.example.com/admin/` 或本机 `http://127.0.0.1:3000/admin/`。按 [管理员使用手册](README.md#发布对象) 依次完成“发布对象”“角色授权”，再按业务需要配置“联查与指标”。请先用范围明确的测试角色验收。

## 7. 启动后验证

先检查 MCP 握手。该步骤允许匿名访问，不能单独证明工号授权正常。

```sh
curl -s -X POST http://127.0.0.1:3000/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"1"}}}'
```

应返回 `serverInfo.name = hr-mcp-admin`。再检查管理页是否返回 HTTP 200，日志是否有异常。

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/admin/
docker logs --tail 50 hr-mcp-admin
```

最后从目标 Agent 调用 `hr_list_datasets` 和 `hr_query`，按 [上线验收](README.md#上线验收) 核对工号、可见范围、结果卡片和下载地址。

## 8. 数据、备份与升级

请限制以下目录及备份的访问权限，查询条件和导出文件可能包含个人信息。

| 路径 | 内容 |
| --- | --- |
| `catalog.sqlite` | 发布对象、字段、角色授权、联查关系、指标、查询引用和游标 |
| `exports.sqlite` | 导出任务状态 |
| `export-files/` | 生成的 XLSX 文件 |

升级前保留原镜像、启动配置和环境文件。等导出任务结束后停止旧容器，备份完整状态目录。以下以命名卷部署为例，备份路径必须是新建的空目录。

```sh
set -e
umask 077
backup_dir=$(mktemp -d ./hr-backup.XXXXXXXX)
docker stop hr-mcp-admin
docker cp hr-mcp-admin:/app/data/. "$backup_dir/"
test -s "$backup_dir/catalog.sqlite"
echo "$backup_dir"
```

确认备份可用后，用 `docker rm hr-mcp-admin` 移除已停止的旧容器，保留命名卷。按第 2 节导入镜像并按第 3.2 节用原卷启动新容器，完成第 7 节验收。如备份失败，请保留旧容器，排查后可用 `docker start hr-mcp-admin` 恢复。

回滚时停止新服务，将升级前备份恢复至独立数据卷，确认 UID 1000 可读写后用原镜像和配置启动。旧版本不能保证识别复合联查和条件指标，请勿让旧镜像直接读取已修改的新目录。回滚后核对授权变更，避免恢复已撤销的权限。

## 9. 常见问题

**容器启动后立即退出**
检查是否缺少必填 HR 变量，或达梦不可达、只读账号没有 `SELECT` 权限。查看 `docker logs hr-mcp-admin`。

**达梦报 `[6071] 消息加密失败`**
在环境文件中加入 `NODE_OPTIONS=--openssl-legacy-provider`。

**Excel 下载链接打不开**
链接在生成后 15 分钟内有效，过期后需重新导出。`HR_PUBLIC_BASE_URL` 必须是下载方可达的地址，且包含正确的协议、主机和端口。链接本身即访问凭证，请勿转发。

**MCP 能看到对象但查不到业务数据**
确认该工号在 `MCP_HR_DATA_PERMISSION` 中有部门记录，且角色在管理页被授予了相应对象的字段。

**管理页没有角色**
`V_MCP_HR_EMPLOYEE_ROLE` 为空或只读账号没有该视图的 `SELECT` 权限。

**挂载宿主机目录后无法写入**
容器使用 UID 1000，调整目录所有者或权限，或改用 Docker 命名卷。

**启动日志出现 SQLite ExperimentalWarning**
Node 24 对内置 `node:sqlite` 的实验性提示，不影响使用。

**目标机器是 arm64**
当前镜像为 `linux/amd64`，需要在目标架构上重新构建。

## 10. 版本说明

0.2.0 保留原有结构化查询，新增按名称查询、目录搜索、条件指标、复合联查、追问和导出重试。校验会拒绝放错层级的筛选参数。HR 模式隐藏时间演示工具。

本地已用一次性达梦 8 数据验证权限、统计、联查、图表取数及 Excel 行数上限，发布镜像也已实际连接该数据库完成发布授权和人数查询。目标环境的查询计划、网关身份透传、客户端卡片展示和下载可达性仍需上线验收。
