# 以固定内置 Checker 实现 Judge 免审

状态：accepted（2026-11-16），#297 已实现（开发分支，尚未发行）。依据本轮需求讨论 Q1–Q11 及最终兼容范围修订；本 ADR 不是修改真实 Run、清库或部署的授权。

简单任务不需要额外消耗 Judge 模型调用，因此沿用既有 `checkerId` 选择机制，新增固定返回 ACCEPT 的内置 `auto.accept` Checker，而不是增加 `skip` 开关、运行期旁路或另一套路由。核心原则：**免审只是轮到 Judge 处理时自动 ACCEPT，其他都不变**；以放弃独立业务核验换取成本与等待时间的减少，不把自动接受描述为模型核验通过。

## 配置与适用范围

```yaml
checker:
  checkerId: auto.accept
```

- 只有节点显式选择 `auto.accept` 才免审；原 `judge.claim-correct` 行为不变，仍是编辑器新建 Actor 节点的默认选项。选择随定义冻结，不新增全局、角色、按结果或运行中切换开关。
- 适用于全部 Actor 任务节点，包括 Manager 承担的任务、子流程内部任务与终局任务；对该节点的全部命名结果统一生效。Program 与 Child 包装节点本来不额外派 Judge，不增加无效配置。
- `config` 可省略或为空；共同 `config.criteria` 继续允许并沿用原校验，作为 Actor 任务条件保留，切换 Checker 时不删除。各命名结果的 criteria 与 Target 仍按原规则必填；免审不独立核验这些条件。
- 编辑器沿用 Checker 下拉选择，增加「免审（自动 ACCEPT）」选项，不另加布尔开关。`judgeRole` 必填规则与默认模板不顺带改变；未知 Checker ID、未知配置键仍拒绝，不回退为自动 ACCEPT。
- Checker 仍是代码内固定实现及配置校验，不引入运行时注册 API、任意脚本或通用插件框架。

## 执行与记录

- Actor 照常提交 `node_claim({result, handoff})`，沿用当前身份、资格、格式、声明结果及安全收口检查；只有原本可交给 Judge 的检查阶段，才由免审 Checker 自动 ACCEPT。未提交、非法提交、未通过原技术门禁或已 BLOCK 都不能因免审直接推进。
- 自动 ACCEPT 使用当前有效 claim 与输入版本，沿 Actor 已选结果的冻结 Target 执行原有原子结算、Child 返回映射和 Root 终局；不改选业务结果，不新增业务出口，不重复推进。
- 结论仍记录为 ACCEPT，明确区分系统免审来源，并在状态、监控和历史显示「ACCEPT（免审自动接受）」。不创建 Judge 会话，不虚构 Judge 模型、派发、消息或调用者；真实 Judge 的提交授权和绑定规则不放宽。
- 后继沿用原安全推进规则，但免审前驱没有真实 Judge Turn，不制造待收口的 Judge。只有冻结 Checker、当前 claim／输入及已通过原 Actor 收口门的自动 ACCEPT 才构成放行依据，不能把任意「缺少 Judge」视为已通过。

## 恢复与兼容边界

- `node_resume target=actor` 保持原行为，回 Actor 检查现场并重新提交；`auto` 沿用原恢复选择。`target=judge` 仍表示继续检查阶段，通过既有恢复及安全门后按冻结 Checker 执行，`auto.accept` 仍自动 ACCEPT，不强制派模型。
- 免审节点上的 `judge_respawn` 明确拒绝并说明当前 Checker 不使用 Judge；不把工具成功语义改成自动接受。实际 Judge 节点的重建行为不变。
- **仅保证更新后由新版本创建的新 Run 正确。** 不要求兼容旧 Run／旧状态数据，不新增其读取、迁移、恢复或降级兼容承诺，也不为旧数据增加适配逻辑。本决定不指定状态格式版本，更不授权自动清空或重置既有库；需要操作真实数据时另行授权。

## 与既有合同的关系

这是对「Actor 任务一律经独立 Judge 核验」合同的显式例外；#297 已实现固定 Checker 选择、系统判定事实、安全交接与编辑器／监控投影。保留 [ADR-0001](0001-named-results-and-explicit-returns.md) 的命名结果、所选结果条件、静态 Target 与显式返回语义，只替换明确选中节点的检查器。

实现核验采用最小定向 node:test：Runtime 精确收口／幂等交接及后继真实 Judge、Child 失败结果经恢复映射到 Root 返回、编辑器切换／YAML 往返、监控系统来源／模型不适用，共 4 条通过；类型检查通过。Runtime 首条与编辑器／监控均保留红→绿证据。按本票授权未跑全量 verify、suite、controlled smoke、真实 Host／模型或浏览器 E2E；未操作真实状态库或部署。只对新版本新建 Run 承诺正确，不据此扩展旧数据兼容范围。
