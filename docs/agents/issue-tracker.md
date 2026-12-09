# 本地 Markdown 事项

- 每个需求使用一个 `.scratch/<需求>/` 目录。
- 规格写在 `.scratch/<需求>/spec.md`。
- 实施事项各占一个 `.scratch/<需求>/issues/NN-<名称>.md` 文件，编号从 `01` 开始。
- 在事项文件顶部用 `Status:` 记录状态，取值见 [事项状态](triage-labels.md)。讨论按时间顺序追加到 `## Comments`。
- 发布事项时，在需求目录下新建对应文件。读取事项时，使用用户提供的路径或编号定位文件。

## Wayfinder

- 在 `.scratch/<需求>/map.md` 维护任务索引、已定决策和待查问题。每个子任务在 `issues/` 下单独成文，记录问题、`Type:` 和 `Status:`。
- 用 `Blocked by: NN, NN` 记录依赖。按编号选择依赖均已解决且尚未领取的子任务，开始时写入 `Status: claimed`。
- 解决后在子任务的 `## Answer` 中记录结论，写入 `Status: resolved`，并将结论摘要和链接补到 `map.md`。
