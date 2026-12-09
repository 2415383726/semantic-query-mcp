# 在达梦中维护功能权限和数据权限

本服务沿用参考 HR 服务的网关令牌内省和 API Key 接入，将已认证调用的工号映射为 `PSN_CODE`。HR 在达梦中维护两张授权表，分别表达工号能访问哪些业务对象、能访问哪些部门的数据。业务对象的查询和导出同时受两类授权约束。

有效的生产 API Key 可以通过 `X-Employee-Id` 代表任意格式合法的工号。业务授权使用该工号查询两张权限表。

数据权限表直接列出最终生效的部门，包含 HR 已授权的下级部门。该部门范围适用于工号获准访问的所有业务对象。联查对每个业务对象分别检查功能权限和 `DEPT_ID`，再合并筛选后的数据。发布为共享码表的对象供所有已认证用户查看，可用于联查。

## 建表草案

| 表 | 授权字段 | 联合主键 |
| --- | --- | --- |
| `MCP_HR_DATA_PERMISSION` | `PSN_CODE`、`DEPT_ID` | `(PSN_CODE, DEPT_ID)` |
| `MCP_HR_FUNCTION_PERMISSION` | `PSN_CODE`、`OBJECT_NAME` | `(PSN_CODE, OBJECT_NAME)` |

所有字段均为字符串。`OBJECT_NAME` 对应功能权限中的表或视图，按 `模式名.对象名` 存储，例如 `HR_REPORT.V_ACTIVE_EMPLOYEE`。`PSN_CODE` 和 `DEPT_ID` 使用 HR 中的原始编码，保留前导零。按部门授权的业务对象都提供 `DEPT_ID`，使用与数据权限表一致的部门编码。共享码表可以没有 `DEPT_ID`。

```sql
CREATE TABLE MCP_HR_DATA_PERMISSION (
    PSN_CODE VARCHAR(64),
    DEPT_ID VARCHAR(64),
    PRIMARY KEY (PSN_CODE, DEPT_ID)
);

CREATE TABLE MCP_HR_FUNCTION_PERMISSION (
    PSN_CODE VARCHAR(64),
    OBJECT_NAME VARCHAR(512),
    PRIMARY KEY (PSN_CODE, OBJECT_NAME)
);
```

建表前按现有 HR 工号和部门编码核对字段长度。字段类型和约束语法参见达梦文档。[字符类型](https://eco.dameng.com/document/dm/zh-cn/pm/dm_sql-introduction.html) [数据定义语句](https://eco.dameng.com/document/dm/zh-cn/pm/definition-statement.html)
