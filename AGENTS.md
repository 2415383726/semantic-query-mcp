## Agent skills

### Issue tracker

事项以 Markdown 保存在 `.scratch/`。发布、读取或更新事项时，见 `docs/agents/issue-tracker.md`。

### Triage labels

更新事项状态时，见 `docs/agents/triage-labels.md`。

### Domain docs

讨论领域模型或修改相关设计时，见 `docs/agents/domain.md`。

### Release packaging

本地整理或导出离线发布包时，统一使用 `bash scripts/pack-release.sh <version>`（需要 39MB 分卷时追加 `--split`），按版本独占目录产出到 `release/<version>/`（不在 `release/` 根目录散放文件）。线上发版通过推送 `v<version>` 标签触发 `.github/workflows/release.yml` 自动构建 GHCR 镜像与 GitHub Release。
