# 编码目录规范与本机 skill 同步

## 范围与执行路线

路线：`todo-plan`。仅修改通用编码 skill 源码、相关治理检查和本机已存在且来源可确认的副本；不迁移产品源码，不修改 Devpilot，不推送或发布。

主责：`skills/code-structure-standards`；两个 craft skill 只保留可选引用。保留 200 行、单一职责、层归属、去重、无循环依赖及行为验证要求。

调用图快照：治理脚本 CLI → `validateSkillIndependence` → 包名扫描与包内链接检查；测试直接调用该导出函数。调整仅涉及两个 craft 入口到主责规范的显式可选引用，其余依赖拒绝规则继续生效。通过 scoped search 和实际源码确认，无须产品调用图索引。

维护机制：`skills/` 是源码；未发现此三包专属的安装/构建脚本；项目通用 CLI 的 `prepareTargetDir(..., overwrite)` 会先移除整个目标包。历史维护记录使用按文件复制并核对摘要，本次沿用此方式以保留额外文件和权限，不安装新 skill 或依赖。

## TODO

| ID | 状态 | 任务与验收 |
| --- | --- | --- |
| D1 | done | 主责规范、迁移指南及示例更新；相关入口短引用；治理检查支持明确的可选引用。 |
| D2 | done | frontmatter、包内相对引用、元数据、治理正反例及真实路径人工判定。 |
| D3 | done | 只读盘点、备份和摘要；逐文件同步真实安装目标；核对副本与源。 |
| D4 | done | 检查最终差异、只暂存任务文件并提交；记录证据与 SHA。 |

## 安装盘点

已确认下列副本全部文件与修改前仓库一致、无额外文件、非链接：

- `~/.agents/skills/code-structure-standards`
- `~/.codex/skills/universal-craft-principles`
- `~/.codex/skills/engineering-craft-principles`

已发现并检查 `~/.zcode/skills`、`~/.config/opencode/skills`，没有此三包；`~/.opencode` 没有 skills 目录。不创建缺失副本，不修改全局模型/权限配置。


## 语义验证（人工判断，无产品源码移动）

| 实际存在的路径 | 本规范下的决策 | 源码依据 |
| --- | --- | --- |
| `packages/cli/src/commands/agent-task-pull-config.utils.ts` | 候选 `commands/agent/task-pull/config.utils.ts`；保留功能复合名 task-pull | 工具函数处理 task-pull 配置；heartbeat-config 等内部调用真实存在。完整迁移时还须对账 utils 层调用及命令注册。 |
| `packages/cli/src/commands/agent-task-pull.ts` | 不能仅因它 re-export 就认定为稳定兼容入口 | 当前仅查到内部调用，尚无外部路径依赖证据；将来迁移必须继续查真实消费者，不能凭想象保留 barrel。 |
| `ai/agent-core/src/tool/types.ts` | 保留 | tool 已为领域目录，types 表达契约职责，未重复域前缀。 |
| `apps/agent-web/src/lib/e2e-timeline-skill.ts` | 候选 `lib/e2e/timeline/skill.ts`，其同域 tool/常量需一起分类 | 定义并安装 timeline E2E fixture，agent-setup.ts 有实际 import；`e2e-timeline-context`、`activate-e2e-timeline-skill` 是标识符，应保留。 |
| `apps/agent-web/src/app/e2e/transcript-accessibility/page.tsx` | 保留 | page.tsx 是 Next.js 入口；transcript-accessibility 为完整功能名，拆成目录会改变路由。 |
| `packages/cli/scripts/sync-templates.mjs` | 保留 | sync-templates 表达完整脚本动作；package.json 的 prebuild/prepack 实际引用此路径，不能只按连字符移动。 |
| `packages/cli/src/index.ts` | 保留外部入口路径 | package.json 定义 CLI 产物入口，源码含 CLI 启动和公共导出；内部重组应保持发布路径与命令名。 |

结论：可归组的内部文件、已合理组织的目录、复合功能名、框架约定和外部入口均有区分；示例不会触发本次产品迁移，也不设机械层数上限。

## 验证证据

- `node --test scripts/skill-governance/validate-skill-independence.test.mjs`：退出 0，5/5 通过；包含可选主责缺席、硬依赖仍拒绝、其他文件和其他 skill 不豁免、缺失/越界链接拒绝。
- `node scripts/skill-governance/validate-skill-independence.mjs`：退出 0，10 包通过，无 issue。
- `node --check`：治理脚本与测试均通过；维护源码 164 行，低于 200 行。
- 三包 frontmatter 使用本机 Ruby/Psych 实际 YAML 解析，名称/描述等字段有效；11 处包内相对引用存在；两个已有 openai.yaml 解析、短描述长度和默认调用标识验证通过，未添加或修改 invocation policy。
- 三包没有可执行辅助脚本；治理辅助脚本实际运行通过。skill-creator 的 quick_validate.py 因系统和 bundled Python 均缺 PyYAML 不能运行，使用等价解析与字段检查完成验收，未安装依赖。
- 日志：`/tmp/codex-tool-runs/svton/directory-skill-governance-tests.log`、`directory-skill-independence.log`、`directory-skill-package-validation.json`。

## ZCode 链接核对

- `~/.zcode/v2/acp-config/codex/c8e7284756d2/skills` → `~/.codex/skills`，两个 craft 副本为同一实物，无须另写链接目标。
- 已发现的 6 个 Claude profile 的 skills 链接 → `~/.claude/skills`，没有此三包。
- GLM profile 的 skills 链接 → `~/.zcode/skills`，没有此三包；已发现的 OpenCode 安装目录也没有此三包。


## 安装同步结果

备份：`/Users/zhaoxingbo/.codex/backups/svton-skills/20261014T130709/`。`manifest.json` 保存修改前 13 个原文件的 SHA-256、原包摘要、源文件摘要、修改清单和同步后摘要。写入前所有目标与 Git 基线逐文件一致，且复核无并发改动；通过正常工具外部写权限审批后执行，未绕过沙箱，未删除目录或更改全局配置。

| 真实安装位置 | 同步文件 | 源与安装后的包 SHA-256 |
| --- | --- | --- |
| `/Users/zhaoxingbo/.agents/skills/code-structure-standards` | 4 文件全部对账，4 文件更新 | `2ba76f23f2cb13f1ced594dd2f1dba098b0505b82d7073636cd70827b80f355a` |
| `/Users/zhaoxingbo/.codex/skills/universal-craft-principles` | 5 文件全部对账，2 文件更新 | `83b4868f1ff05ae687e721909246d88e2348dcf6175a5bb551a106b10d70dffc` |
| `/Users/zhaoxingbo/.codex/skills/engineering-craft-principles` | 5 文件全部对账，2 文件更新 | `4709c4aabb2c08dc70a4f5ba89a2921b083d11e3fb3c8d9cab1072bbf01fa093` |

包摘要算法：按相对路径排序后，逐项拼接「路径 + NUL + 文件 SHA-256 + 换行」，再对结果计算 SHA-256。备份核查 13 个原文件，安装核查 14 个文件、11 处相对引用、三个 frontmatter 和两个元数据文件，均通过。ZCode 的 Codex 链接读取新版正文也通过。

独立安装核查记录：`/tmp/codex-tool-runs/svton/directory-skill-installed-verification.json`。当前已运行会话可能保留旧 skill 上下文；新会话才会重新发现新版。


## 提交与完成边界

最终差异仅涉及 AGENTS 路由、三个相关 skill 包、治理脚本/测试和本 TODO，共 12 个任务文件。初始工作树干净；逐项指定路径暂存，提交 SHA 由最终回复报告。`git diff --check` 通过，未修改产品源码，未 push、发布、部署或合并。
