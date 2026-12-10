# Docker 启动时加载 YAML 发布目录

状态：已被 [网页发布目录与功能权限方案](0005-manage-publication-and-function-permissions-in-sqlite.md) 接替。

首期以 Docker 交付。部署者在启动配置中指定外置的 YAML 发布目录，服务启动时读取并校验。维护者可通过更新配置和重启服务发布新的目录，无需重建镜像。

发布目录登记业务名称、达梦对象的完整名称、开放字段、部门或共享范围，以及允许的联查关系。工号的功能权限和部门数据权限仍由两张达梦权限表提供。[权限约定](0001-database-managed-permissions.md)
