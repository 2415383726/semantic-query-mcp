# 使用结构化查询和已登记的联查关系

首期问数工具接收结构化参数。Agent 用发布对象和开放字段表达查询，并选择由维护者登记的联查关系。服务端将请求编译成参数化达梦查询，使用 MCP 请求已认证的工号执行业务授权。这样联查和权限规则由服务端统一验证，查询工具的契约可以覆盖多个发布对象。

涉及多个业务对象时，服务端对每个对象检查功能权限，并在关联、汇总前分别约束其 `DEPT_ID`。显式发布的共享码表沿用共享访问规则。查询和 Excel 导出共用同一套授权和编译逻辑。[角色功能权限](0005-manage-publication-and-function-permissions-in-sqlite.md) [达梦部门数据权限](0001-database-managed-permissions.md)

统一查询入口 `hr_query` 支持一个主对象和已登记的联查关系列表，一条查询可以关联多个发布对象并汇总。各关系的匹配字段和连接类型由维护者登记。查询结果分页返回，并限制单页返回量。Excel 导出复用完整的原查询，按导出时的权限重新执行。[统一查询入口](0007-unify-queries-with-a-metabase-style-contract.md)

查询默认每页 20 行，单页最多 50 行，业务数据按 UTF-8 序列化后最多 16 KiB。结果尚未返回完且可稳定排序时返回续页游标。若一条记录本身超限，提示减少预览字段或改用导出。[分页方案](0007-unify-queries-with-a-metabase-style-contract.md#首期分页) [Excel 导出设计](0006-stream-excel-exports-in-background-jobs.md)
