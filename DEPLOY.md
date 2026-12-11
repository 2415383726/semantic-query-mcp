# HR MCP Admin 部署说明

- 版本：`0.1.0`
- 镜像：`hr-mcp-admin:0.1.0`（同时带 `hr-mcp-admin:latest`）
- 平台：`linux/amd64`
- 镜像归档：`hr-mcp-admin-0.1.0-image.tar.gz`
- 归档 SHA256：`dc565ccba3b3eda1e0ad22cd39c91bf779b8ee296ee902844de3684546ef66c8`
- 归档大小：88,262,165 字节（约 84 MiB）

服务通过 MCP 提供 HR 名册查询、联查统计、结果 App 和 Excel 导出。未配置达梦相关变量时只启动时间工具；配置完整后启用 HR 功能和管理网页。

## 1. 包内容

分卷包恢复后得到：

| 文件 | 说明 |
| --- | --- |
| `DEPLOY.md` | 本说明 |
| `hr-mcp-admin-0.1.0-image.tar.gz` | Docker 镜像归档 |

分卷文件名为 `hr-mcp-admin-0.1.0-bundle.tar.001` 至 `.003`，单卷不超过 39,000,000 字节。各卷和完整包的 SHA256 见包外的 `SHA256SUMS.parts` 与 `SHA256SUMS.bundle`。

## 2. 恢复分卷并导入镜像

### Linux / macOS

```sh
# 1. 校验每个分卷
sha256sum -c SHA256SUMS.parts

# 2. 合并分卷（按文件名排序）
cat hr-mcp-admin-0.1.0-bundle.tar.0* > hr-mcp-admin-0.1.0-bundle.tar

# 3. 校验完整包
sha256sum -c SHA256SUMS.bundle

# 4. 解包并导入镜像
tar -xf hr-mcp-admin-0.1.0-bundle.tar
docker load -i hr-mcp-admin-0.1.0-image.tar.gz

# 5. 确认镜像
docker images hr-mcp-admin
```

### Windows

```bat
copy /b hr-mcp-admin-0.1.0-bundle.tar.001+hr-mcp-admin-0.1.0-bundle.tar.002+hr-mcp-admin-0.1.0-bundle.tar.003 hr-mcp-admin-0.1.0-bundle.tar
tar -xf hr-mcp-admin-0.1.0-bundle.tar
docker load -i hr-mcp-admin-0.1.0-image.tar.gz
```

有更多分卷时，在 `copy /b` 中继续用 `+` 追加。导入后应能看到 `hr-mcp-admin:0.1.0` 和 `hr-mcp-admin:latest`。

## 3. 启动

### 3.1 只启动时间工具

```sh
docker run -d --name hr-mcp-admin \
  -p 3000:3000 \
  -e API_KEYS=your-key \
  hr-mcp-admin:0.1.0
```

此时只有 `demo_show_current_time`，没有 HR 工具和管理网页。

### 3.2 启用完整 HR 功能

准备环境文件 `.env.hr-admin`：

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
HR_PUBLIC_BASE_URL=http://hr-mcp.example.com:3000

# 认证：API_KEYS 与 INTROSPECT_URL 至少配置一个
API_KEYS=key-1,key-2
# INTROSPECT_URL=http://gateway/auth/introspect

# 运行数据目录（镜像默认 /app/data）
HR_STATE_DIR=/app/data

# 业务时区
APP_TIME_ZONE=Asia/Shanghai

# 旧版达梦在 Node 24 报加密算法错误时按需启用
# NODE_OPTIONS=--openssl-legacy-provider
```

启动：

```sh
docker run -d --name hr-mcp-admin \
  --env-file .env.hr-admin \
  -p 3000:3000 \
  -v hr-mcp-admin-data:/app/data \
  --restart unless-stopped \
  hr-mcp-admin:0.1.0
```

要点：

- **必须挂载 `/app/data`**：发布配置、角色授权、导出任务和文件都在这里；重建容器不会丢。
- 镜像以 UID 1000 运行。使用宿主机目录绑定挂载时，目录需允许 UID 1000 写入。
- `HR_PUBLIC_BASE_URL` 必须是 Agent/用户实际可访问的地址，否则 Excel 下载链接不可用。
- 下载链接在生成后 15 分钟内有效，期间无需 API Key 或网关令牌；链接本身即访问凭证，请勿转发。
- 达梦在宿主机上时，Linux 容器内的 `127.0.0.1` 不是宿主机，使用 `--add-host=host.docker.internal:host-gateway` 并把 `DM_HOST` 写为 `host.docker.internal`，或使用 `--network host`。
- 只要配置了任意 HR 变量，服务启动时会校验全部必填项并执行 `SELECT 1 FROM DUAL`；达梦不可达或配置缺失会直接退出。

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

## 5. 达梦权限对象

服务只读以下两个对象，**名称固定，不需要配置**：

| 对象 | 用途 |
| --- | --- |
| `MCP_HR_DATA_PERMISSION(PSN_CODE, DEPT_ID)` | 工号可访问的部门，存最终展开后的部门清单 |
| `V_MCP_HR_EMPLOYEE_ROLE(PSN_CODE, ROLE_ID, ROLE_NAME)` | 工号拥有的角色 |

它们所在的 Schema 由 `DM_PERMISSION_SCHEMA` 指定；不配置时与 `DM_BUSINESS_SCHEMA` 相同。

建表示例：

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
```

只读账号至少需要：

```sql
GRANT SELECT ON AUTH.MCP_HR_DATA_PERMISSION TO HR_READER;
GRANT SELECT ON AUTH.V_MCP_HR_EMPLOYEE_ROLE TO HR_READER;
GRANT SELECT ON HR.<已发布的业务表或视图> TO HR_READER;
```

字段均为字符串，工号和部门编码保留前导零。没有部门记录时，该工号查不到业务数据；共享码表仍对所有已认证工号开放。

## 6. 管理页初始化

1. 打开 `http://服务地址:3000/admin/`，用 `HR_ADMIN_USER` / `HR_ADMIN_PASSWORD` 登录。
2. 在“发布对象”中选择达梦表或视图，勾选开放字段，配置显示名称、说明、排序字段和行粒度。
3. 业务对象范围选“按部门”，对象必须有 `DEPT_ID`；共享码表选“共享”，可以没有 `DEPT_ID`。
4. 在“角色授权”中选择角色，多选对象并逐表勾选字段。角色列表来自 `V_MCP_HR_EMPLOYEE_ROLE`。
5. 按需配置联查关系和统计指标。
6. 字段说明缺省取达梦注释；需要候选值查询的字段勾选“允许查询候选值”。

配置保存在 `/app/data/catalog.sqlite`。同一工号有多个角色时，表列权限取并集；发布对象新增字段默认关闭，需要管理员明确开放。

## 7. 启动后验证

MCP 握手：

```sh
curl -s -X POST http://127.0.0.1:3000/mcp \
  -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -H 'x-api-key: your-key' \
  -H 'x-employee-id: 0001' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"1"}}}'
```

应返回 `serverInfo.name = hr-mcp-admin`。再检查：

```sh
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/admin/
docker logs --tail 50 hr-mcp-admin
```

## 8. 数据、备份与升级

`/app/data` 下的内容：

| 路径 | 内容 |
| --- | --- |
| `catalog.sqlite` | 发布对象、字段、角色授权、联查关系、指标 |
| `exports.sqlite` | 导出任务状态 |
| `export-files/` | 生成的 XLSX 文件 |

备份时停止容器后复制整个 `/app/data` 卷即可。升级步骤：

```sh
docker rm -f hr-mcp-admin
docker load -i 新版本镜像.tar.gz
docker run -d --name hr-mcp-admin \
  --env-file .env.hr-admin \
  -p 3000:3000 \
  -v hr-mcp-admin-data:/app/data \
  hr-mcp-admin:新版本
```

升级不会清空命名卷中的数据。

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

- 名册查询、联查统计、结果 App、Excel 导出和管理网页已完成本地与真实达梦 8 验收。
- 真实目标环境的联调（真实查询计划、网关身份透传、宿主打开 App、Agent 带凭证下载、目标环境 Docker 持久化卷）仍需在授权环境完成。
- 镜像归档 88,262,165 字节（约 84 MiB）。
