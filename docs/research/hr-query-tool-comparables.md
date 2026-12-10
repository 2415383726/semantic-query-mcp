# HR 问数工具的同类项目调研

本文保留选型和早期设计建议。已选用的方案和验收范围见 [HR 管理查询规格](../../.scratch/hr-query/spec.md)。发布目录、角色授权和 Metabase 式查询入口分别记录于架构决策。

## 结论

最贴近的是飞致云 SQLBot。它有达梦数据源接入、表和字段发布配置、联查关系、成员行列权限、通用 MCP 问数和网页 Excel 导出。Cube 与 Wren AI 展示了另一条路径，可以把业务模型作为代码维护，同时提供通用的发现和查询工具。相邻的 `ct-mcp-server` 已有按查询引用生成 Excel 并返回下载链接的实现。[SQLBot 数据源](https://dataease.cn/sqlbot/v1/user_manual/datasource_DM/) [SQLBot 权限](https://www.dataease.cn/sqlbot/v1/user_manual/permission.html) [SQLBot MCP](https://www.dataease.cn/sqlbot/v1/mcp_server/) [SQLBot Excel](https://www.dataease.cn/sqlbot/v1/user_manual/smart_question_description.html#32) [Cube MCP](https://docs.cube.dev/docs/integrations/mcp-server#query-and-discovery) [Wren 开源 MCP](https://docs.getwren.ai/oss/guides/mcp) [CT 工具契约](../../../ct-mcp-server/src/contracts/agent-guidance.ts)

本轮查阅官方文档和可读源码，范围是产品设计及其公开契约。实际达梦实例和目标 MCP 网关中的导出链路仍需验证。

## 飞致云 SQLBot

- **发布与维护**。管理员在网页创建达梦数据源、验证连接，从拉取的表和视图中选择要使用的对象，然后按需启用表和字段。表关系也在数据源页面维护，配置保存后供系统生成联查 SQL。这里最值得借鉴的是先从数据库读取元数据，再由维护者挑选要发布的内容。[配置达梦数据源](https://dataease.cn/sqlbot/v1/user_manual/datasource_DM/) [数据源、字段和表关系管理](https://dataease.cn/sqlbot/v1/user_manual/datasource_description/)
- **工具**。`mcp_datasource_list` 发现工作空间下的数据源，`mcp_start` 建立会话，`mcp_question` 接受自然语言问题，支持指定数据源，返回 SQL、结果及可选图表。表和视图是问数的数据来源，MCP 接口以数据源和通用问数操作组织。[SQLBot MCP 工具](https://www.dataease.cn/sqlbot/v1/mcp_server/)
- **权限与导出**。规则组把行列规则绑定到工作空间内的成员，规则指定数据源和表，可按部门筛选。网页的明细入口支持 Excel 导出。对应的 MCP 工具文档描述了数据与图表返回，Agent 通过 MCP 自动取回 Excel 的能力尚未由该文档验证。[权限配置](https://www.dataease.cn/sqlbot/v1/user_manual/permission.html) [明细与 Excel](https://www.dataease.cn/sqlbot/v1/user_manual/smart_question_description.html#32)

## 达梦发布的 dm-mcp-server

达梦组织发布的数据库 MCP 把 Schema、表和视图结构等元数据与 SQL 执行划为不同工具组，也支持可配置动态 SQL 工具。Web 控制台管理数据源、元数据和工具组，REST API 支持检查连接及重载数据源。适合参考连接、元数据发现和运维设计。本项目按工号检查 HR 对象和部门权限的规则需要在业务查询层落实。[官方项目说明](https://github.com/DamengDB/dm-mcp-server)

## Cube

- **发布与维护**。Cube 用 YAML 或 JavaScript 定义数据模型。Cube 对应底层数据，定义维度、度量、关联和访问策略。对查询者发布的视图挑选开放的字段，并可用 `join_path` 明确关联方向和多路径情况下的选择。Cube Cloud 也有可视化建模界面。其 MCP 模型编辑单独授权，修改先进入开发分支，验证后再发布。[数据模型](https://docs.cube.dev/reference/data-modeling/cube) [联查](https://docs.cube.dev/docs/data-modeling/joins) [可视化建模](https://cube.dev/product/data-modeling) [MCP 模型编辑](https://docs.cube.dev/docs/integrations/mcp-server#data-model-editing)
- **工具**。`searchDataModel` 返回可查询的视图、度量和维度，附名称、标题、描述及类型。`runQuery` 接受针对语义模型的 Cube SQL，返回列结构、分页数据及是否还有数据。另有 `chat` 用于让产品内置 Agent 处理开放问题。[MCP 查询与发现](https://docs.cube.dev/docs/integrations/mcp-server#query-and-discovery)
- **联查与权限**。模型声明关联方向、基数和主键。Cube 用主键处理联查产生的重复行，以免聚合被放大。访问策略可以按用户属性过滤行，并限制可用字段。官方 Agent 工作流说明普通 MCP 查询沿用已登录用户的行权限。[联查主键](https://docs.cube.dev/docs/data-modeling/joins#primary-key-is-required-when-join-is-defined) [访问策略](https://docs.cube.dev/docs/data-modeling/data-access-policies) [官方 Agent 查询指引](https://github.com/cube-js/cube-agent-skills/blob/main/skills/cube-run-query/SKILL.md)
- **服务代办**。Cube 允许管理员凭据为既有用户兑换 MCP 令牌，得到的令牌继承目标用户的数据权限。这与本项目的 API Key 路径都把允许调用方代表某个用户和该用户的数据授权作为两个判断。[Cube MCP 身份与令牌](https://docs.cube.dev/docs/integrations/mcp-server)
- **下载**。文档明确的交互路径是用户在视图内点下载。CSV 在服务端按该视图的查询重新执行，受下载权限控制。这个案例支持服务端重新执行查询生成文件的思路，Agent 自动取得 XLSX 需要其他案例验证。[交互视图下载](https://docs.cube.dev/docs/integrations/mcp-server#downloads-in-the-interactive-views)

## Wren AI

- **发布与维护**。开源工作流把模型、发布字段、关系和业务知识写在 Git 管理的 MDL 源配置中，然后编译出供查询使用的模型。模型可以只开放视图中的部分列。商业版同时提供 Modeling 页面，维护人员在界面选择关联两侧的表、字段和基数。[MDL 配置](https://docs.getwren.ai/oss/reference/mdl) [网页维护关联](https://docs.getwren.ai/cp/guide/modeling/relationships)
- **工具**。开源本地 MCP 提供 `list_models`、`describe_model`、`run_sql`、`dry_run` 和 `query_cube`，在已绑定数据库连接的项目模型上运行。商业 MCP 提供 `list_projects`、`get_project_metadata`、`ask`、`generate_sql` 和 `run_sql`。一个通用工具集服务于多个模型或项目。[开源 MCP](https://docs.getwren.ai/oss/guides/mcp) [商业 MCP](https://docs.getwren.ai/cp/guide/integrations/wrenai-mcp#tools)
- **联查与权限**。MDL 的关系定义记录两端模型、基数和等值条件。跨一对多关系取派生字段时需要聚合，避免一条主记录被复制多次。商业版文档说明 Wren SQL 由引擎校验、改写后才送往仓库，模型外的表列会被拒绝。企业云 MCP 的行列权限按连接时认证的用户在服务端判断。开源 MCP 的普通 HTTP 模式默认绑定本地，商业版的逐用户身份与权限契约需单独考虑。[关系定义](https://docs.getwren.ai/oss/reference/mdl#relationships-relationshipsyml) [访问控制](https://docs.getwren.ai/cp/guide/security/best-practices) [商业 MCP 数据安全](https://docs.getwren.ai/cp/guide/integrations/wrenai-mcp#data-security) [开源 MCP 启动方式](https://docs.getwren.ai/oss/guides/mcp)
- **导出证据**。产品版本日志记录了把多份结果写入同一个 Excel 文件的能力。商业 MCP 的工具清单只确认了查数据与生成图表等操作，且文档明确 MCP 当前使用 Interactive Mode。自动交付 Excel 仍需验证实际 MCP 工具和宿主的下载行为。[版本日志](https://docs.getwren.ai/cp/releases/0.66.0) [MCP 工具与模式](https://docs.getwren.ai/cp/guide/integrations/wrenai-mcp)

## Databricks Genie 与 Snowflake Cortex

- Databricks 的维护者为 Genie Agent 选择一组表、视图和指标视图，在网页配置字段描述、同义词、关联条件与基数，还可维护示例查询。外部 Agent 可以对这一组数据调用自然语言 MCP 工具。SQL 仓库的执行凭据可以由作者提供，数据访问仍按终端用户的 Unity Catalog 身份计算，底层行过滤和列掩码逐用户生效。Genie One MCP 另外展示了在支持 MCP Apps 的宿主内呈现结果的做法。[配置 Genie Agent](https://docs.databricks.com/aws/en/genie-agents/set-up) [联查和知识配置](https://docs.databricks.com/aws/en/genie-agents/tune-quality/#define-join-relationships) [Genie Agent MCP](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-agent) [Genie One MCP App](https://docs.databricks.com/aws/en/agents/mcp-tools/genie-mcp)
- Snowflake 的语义视图在 YAML 中定义逻辑表、关联字段和指标，可以把某个业务主题的 Cortex Agent 暴露成一个 MCP 工具，按调用角色评估访问。官方建议业务问数入口与直通 SQL 入口分开配置，避免直通查询绕开语义视图和已验证查询。适合借鉴按业务主题封装常用口径的设计。[语义视图 YAML](https://docs.snowflake.com/en/user-guide/views-semantic/semantic-view-yaml-spec) [Snowflake 托管 MCP](https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp)

## Metabase 的结构化查询和导出

Metabase 的查询构建器支持联查、筛选和汇总。它的行列安全先根据用户权限生成受限数据，再在受限数据上执行用户查询。启用这类权限的用户在该数据库使用查询构建器，原生 SQL 访问按对应权限规则禁用。查询结果可导出为 `.xlsx`，Pro 和 Enterprise 可单独限制下载权限与行数。这与本项目由服务按工号和 `DEPT_ID` 过滤、在授权后的数据上联查和导出最接近。[查询构建器](https://www.metabase.com/docs/latest/questions/query-builder/editor) [行列过滤原理](https://www.metabase.com/docs/latest/troubleshooting-guide/row-and-column-security) [行列安全限制](https://www.metabase.com/docs/latest/permissions/row-and-column-security) [结果导出](https://www.metabase.com/docs/latest/questions/exporting-results) [下载权限](https://www.metabase.com/docs/latest/permissions/data#download-results-permissions)

Metabase MCP 用 `browse_data` 分级发现数据库、Schema、表和字段。常规取数走一个 `execute_query`，结构化 MBQL 对象可以同时表达字段、筛选、联查和分组汇总。工具返回结果与 `query_handle`，支持用游标续页，也允许只校验查询或引用原查询供可视化。`execute_sql` 是另一个工具，使用独立的 `agent:sql:run` scope，调用者还需要目标数据库的原生查询权限。Metabase 的原生 SQL 路径直接执行 SQL，行列安全适用于查询构建器。这个设计支持本项目评估统一受控查询入口，并独立决定是否需要额外的 SQL 入口。[Metabase MCP 工具](https://www.metabase.com/docs/latest/ai/mcp-tools) [工具与数据权限](https://www.metabase.com/docs/latest/ai/mcp)

### 源码复用与 HR 裁剪

| 上游内容 | 复用方式 |
| --- | --- |
| [工具入口](https://github.com/metabase/metabase/blob/master/src/metabase/mcp/v2/tools/query.clj)和[查询指南](https://github.com/metabase/metabase/blob/master/resources/mcp/v2/skills/query-dialect/SKILL.md) | 采用新查询、已有引用和续页游标三种互斥输入，以及只校验生成引用的行为。沿用单阶段筛选、分组、聚合和排序的能力，示例用 HR 发布对象、字段及关系。 |
| [查询引用与校验](https://github.com/metabase/metabase/blob/master/src/metabase/mcp/v2/queries.clj)和[分页](https://github.com/metabase/metabase/blob/master/src/metabase/mcp/v2/query.clj) | 复用引用指向原查询、执行时校验权限、可确定结果顺序才继续分页等规则。上游使用排序末行继续查，本项目建议首期在达梦用偏移量分页，游标契约保持一致。 |
| [工具集成测试](https://github.com/metabase/metabase/blob/master/test/metabase/mcp/v2/tools/query_test.clj)和[游标测试](https://github.com/metabase/metabase/blob/master/test/metabase/mcp/v2/query_test.clj) | 把三种入口互斥、满一页但无剩余结果、并列排序不重不漏、一对多后无法稳定续页等行为转换为本项目的验收场景。再加入部门撤权、字段撤权和按字节截断的用例。 |

这些查询实现是 Clojure 代码，调用 Metabase 元数据、会话存储和查询处理器。仓库说明 `enterprise` 外的源码采用 AGPL，`enterprise` 内默认采用商业许可。当前项目可按选定接口和测试场景独立实现 TypeScript 版本；如果后续要复制具体源码，先核对该文件的许可证及交付要求。[Metabase 仓库许可证](https://github.com/metabase/metabase/blob/master/LICENSE.txt)

### Metabase 的其他 MCP 工具

官方工具目录列出 23 个面向 Agent 的工具。工程注册清单另有 `refresh_ui_credential`，供 MCP App 刷新页面的数据访问凭证。按用途整理如下。[Metabase MCP 工具目录](https://www.metabase.com/docs/latest/ai/mcp-tools) [工程注册清单](https://github.com/metabase/metabase/blob/master/src/metabase/mcp/README.md#available-tools)

| 用途 | 工具 |
| --- | --- |
| 查找和理解 | `search`、`browse_collection`、`browse_data`、`get_content`、`get_parameter_values`、`glossary`、`learn` |
| 执行查询和展示 | `execute_query`、`run_saved_question`、`visualize_query`、`render_drill_through` |
| 原生 SQL | `execute_sql` |
| 管理分析内容 | `bookmark_content`、`collection_write`、`duplicate_content`、`question_write`、`dashboard_write`、`document_write`、`metric_write`、`measure_write`、`segment_write` |
| 通知和订阅 | `alert_write`、`subscription_write` |

- `get_parameter_values` 为已保存分析或仪表板的指定筛选参数查询候选值，可搜索并分页。仪表板的候选值还可按其他已选条件收窄。本项目可以借鉴这个设计，让 Agent 找到当前权限范围内的部门名称、状态或类别对应的有效编码。[筛选参数候选值](https://www.metabase.com/docs/latest/ai/mcp-tools#get-parameter-values)
- `execute_query` 支持 `validate_only`，先校验结构和元数据并生成查询引用。本项目可以把该行为用于仅需导出的请求，让后台任务直接复用已校验的条件。[结构化查询](https://www.metabase.com/docs/latest/ai/mcp-tools#execute-query)
- `visualize_query` 可用已有查询引用打开 MCP App，App 自己按用户权限取数。`render_drill_through` 使用用户下钻产生的查询引用。对本项目来说，同一份查询引用将来可同时支持导出和打开结果卡片。[查询引用和 App](https://www.metabase.com/blog/mcp-tool-design-lessons#queries-stay-on-the-server)
- `glossary` 用于查询业务术语，`learn` 按需返回某项工具的操作说明和示例。本项目可以先在对象详情里放简短字段和指标说明，并在查询错误中返回可执行的修正建议。复杂指导文档可以在工具契约扩展后按需加载。[业务术语](https://www.metabase.com/docs/latest/ai/mcp-tools#glossary) [按需读取指南](https://www.metabase.com/blog/mcp-tool-design-lessons#skills-served-by-a-learn-tool)

## 固定业务工具和本地导出参考

- Google MCP Toolbox 同时提供通用数据库浏览工具和基于配置的生产工具。维护者可以为明确的业务操作定义结构化查询。这给了本项目一种补充做法，在通用查询之外，用已定义的口径封装「按部门统计在职人数」之类的固定工具。[MCP Toolbox 架构](https://googleapis.github.io/mcp-toolbox/)
- 本地 `ct-mcp-server` 的人员查询返回 `queryRef`，引用保留查询条件。人员名单导出工具接受该引用并返回 `jobId`，状态工具返回带过期时间的下载地址。这个例子可以参考导出任务接口，也说明查询引用和结果快照是两种语义，复用查询并重新执行时数据可能已更新。[查询与导出契约](../../../ct-mcp-server/src/contracts/agent-guidance.ts) [暂存文件和下载地址](../../../ct-mcp-server/src/export/export-manager.ts)

## 早期设计建议

1. **工具按操作组织。** 首版以查找发布对象、查看字段和关系、执行查询、导出为四类操作。新增发布对象由配置驱动。可以给常用的统计口径提供固定入口，复用同一套业务授权。已有宿主 Agent 可以负责把问题改写成结构化参数，服务按已发布的字段、操作和关联生成 SQL。这样可先验收 HR 授权与结果正确性，无需引入第二套自然语言问数服务。
2. **发布目录先版本化。** 达梦负责视图和两张授权表。发布目录登记对象的完整 `Schema.对象名`、可用字段、共享或按部门授权、行粒度和联查关系。可以从数据库元数据预填名称、类型和注释，再由维护者确认哪些字段开放。首期维护者能参加部署时，可以用 YAML。需要多人频繁维护且独立生效时，再比较达梦配置表和网页管理。网页负责编辑或发布目录，查询和导出仍用同一套权限规则。
3. **用真实业务样例检验关联。** 先开放在职名册到人员类别码表的多对一关系，再用两个按部门授权的业务对象验证逐表过滤。维护关系时记录连接键、基数和预期行粒度。按同一工号联查名册与历史记录时，应按各自记录的归属部门过滤。固定复杂报表可在达梦发布专用视图，视图的部门归属必须能约束整行数据。
4. **导出复用查询，单独验证文件交付。** Agent 用查询引用选择同一批条件、字段和关联，服务器以当前工号权限重新执行并生成 Excel。若用户需要预览与文件是同一刻的结果，则需单独约定快照语义。目标宿主能否获取下载地址并携带相应凭证，要用测试文件实测。

## 选型比较

| 路线 | 可以直接用的能力 | 首期还要解决的问题 |
| --- | --- | --- |
| 在现有 `hr-mcp-admin` 上开发 HR 问数层 | 已通过本地验收的 API Key、网关内省、工号上下文和 MCP App 接线。达梦官方 Node.js 驱动提供连接池、SQL 参数绑定和流式查询 | 达梦连接和 Schema 配置、发布目录、逐表权限、受控联查、Excel 任务与文件交付 |
| 独立部署 SQLBot 并通过扩展接口集成 | 达梦数据源、表和关系后台、对话问数、图表和网页 Excel | 对接现有网关、让两个达梦权限表成为运行时授权依据、验证联查逐表隔离和 MCP 宿主的附件交付。部署还需维护 SQLBot 的 Python 服务、PostgreSQL 和模型配置 |
| Fork SQLBot | 可以修改已有的问数流程和前端 | 需要修改或适配身份、查询授权和下载交付，还要持续合并上游更新。仓库许可证以 GPLv3 为基础，并对前端标识和版权信息另有条款 |
| 复用或 Fork 达梦官方 `dm-mcp-server` | 公开的 Python 实现、达梦连接、Schema 元数据和通用数据库工具，许可证为 Mulan PSL v2 | 仍需实现 HR 发布目录、工号和部门授权、MCP App 交付及 Excel，作为独立连接服务时也增加一个运行环节 |

[本项目 MCP 接线](../../src/main.ts) [达梦 Node.js 驱动](https://eco.dameng.com/document/dm/zh-cn/pm/nodejs-rogramming-guide.html) [SQLBot 架构](https://www.dataease.cn/sqlbot/v1/system_arch/) [SQLBot 宿主数据源扩展](https://www.dataease.cn/sqlbot/v1/embedding_integration/) [SQLBot 许可](https://github.com/dataease/SQLBot/blob/main/LICENSE) [达梦 MCP 项目](https://github.com/DamengDB/dm-mcp-server) [达梦 MCP 许可](https://github.com/DamengDB/dm-mcp-server/blob/main/LICENSE)

**按当前首期需求，建议在现有项目上开发 HR 问数层，复用驱动和文件交付模式。** 本项目作为同一 MCP 网关下的 HR 查询服务，业务授权需要与查询、联查及导出统一执行。这部分是方案之间共同的验证成本。数据发布和查询契约可以参考 SQLBot、Cube 与 Wren，临时文件和任务引用可以参考本地 CT MCP。连接方案先用 `dmdb` 在目标 Node.js 运行环境连测试库，验证 Schema、绑定参数和流式取数。

如果首期变成要交付完整网页问数、图表和自主配置后台，先验证通过扩展接口集成 SQLBot。高级嵌入模式支持宿主提供数据源与表规则，源码也注册了用于宿主数据源对接的 `mcp_assistant`。标准 `mcp_question` 走 SQLBot 登录和会话。宿主数据源接口能否覆盖现有 MCP 网关身份、跨表权限和附件交付，还需通过同一组本地验收场景证明。[SQLBot 高级嵌入](https://www.dataease.cn/sqlbot/v1/embedding_integration/) [SQLBot MCP 源码](https://github.com/dataease/SQLBot/blob/main/backend/apps/mcp/mcp.py) [工具注册](https://github.com/dataease/SQLBot/blob/main/backend/main.py)
