# 在达梦中维护部门数据权限

本服务沿用参考 HR 服务的网关令牌内省和 API Key 接入，将已认证调用的工号映射为 `PSN_CODE`。管理查询在达梦读取工号的部门范围和角色，在 SQLite 读取角色的功能授权。HR 通过管理页配置功能权限，见 [角色视图及网页配置方案](0005-manage-publication-and-function-permissions-in-sqlite.md)。

有效的生产 API Key 可以通过 `X-Employee-Id` 代表任意格式合法的工号。业务授权使用该工号解析角色和部门范围。

数据权限表直接列出最终生效的部门，包含 HR 已授权的下级部门。访问业务记录的条件是该记录的 `DEPT_ID` 在工号的部门清单中。没有生效部门时，该工号的业务记录范围为空。联查对每个业务对象分别检查功能权限和 `DEPT_ID`，再合并筛选后的数据。发布为共享码表的对象供所有已认证用户查看，可用于联查。

## 建表草案

| 表 | 授权字段 | 联合主键 |
| --- | --- | --- |
| `MCP_HR_DATA_PERMISSION` | `PSN_CODE`、`DEPT_ID` | `(PSN_CODE, DEPT_ID)` |

所有字段均为字符串。`PSN_CODE` 和 `DEPT_ID` 使用 HR 中的原始编码，保留前导零。按部门授权的业务对象都提供 `DEPT_ID`，使用与数据权限表一致的部门编码。共享码表可以没有 `DEPT_ID`。

```sql
CREATE TABLE MCP_HR_DATA_PERMISSION (
    PSN_CODE VARCHAR(64),
    DEPT_ID VARCHAR(64),
    PRIMARY KEY (PSN_CODE, DEPT_ID)
);
```

建表前按现有 HR 工号和部门编码核对字段长度。字段类型和约束语法参见达梦文档。[字符类型](https://eco.dameng.com/document/dm/zh-cn/pm/dm_sql-introduction.html) [数据定义语句](https://eco.dameng.com/document/dm/zh-cn/pm/definition-statement.html)
