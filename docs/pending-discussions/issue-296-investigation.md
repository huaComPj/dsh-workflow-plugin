# #296 调查：失败分类、安全收口与主备故障域

日期：2026-11-13。性质：核实与处理方案，**不是 Engine 修复、运行配置变更或已完成的真实环境复现**。

## 结论摘要

1. **④“配置备用但 reviewer 未切换”现象有记录，但不能据此判 Engine 切备 Bug。** 当前算法有两道独立门：旧执行安全收口、失败具备切备资格。事故中父 reviewer 已在 BLOCK 前失败；无 status 的 `RATE_LIMIT` 当前不可切，unsafe 也会先 BLOCK。历史精确 unsafe 成员、插件实际收到的同一 turn 事实尚缺，不能把某个子 reviewer 的错误当作父 Role 的直接输入。
2. **⑤非终态 GUI Host owner job 阻止推进是正确 guard。** claim 已保存不等于 Actor 已安全结算。交接活进程与该合同冲突；优先交接不可变工件/数据快照，由原 owner 结束并收集 job，reviewer 按需独立重建。不要放宽 guard 或把服务脱管。
3. **⑥主备并非自动具有独立故障域。** Judge 的自动切备确实发生，备用又收到 503 后 BLOCK；不是“备用没有执行”。同 provider 名称只能证明注册路由名相同，不能证明账户、代理、出口、熔断器相同，更不能证明两次 503 同根因。
4. 最小处理顺序：**先规程与取证，后分类边界修复，再按事实调整路由。** 暂不新增资源管理平台、provider 统一故障域推断器、自动解 BLOCK 或第三备用。

## 1. 范围、版本与证据强度

- 任务票：[issue #296](https://github.com/huaComPj/dsh-workflow-plugin/issues/296)，④/⑤/⑥调查，不重新打开已完成的 #285 / milestone 35。
- 历史 Run：`968fea4a-8a86-4dc1-9e03-e5bc9d33eafc`，`coding-workflow-single`；复盘源码基线 `001978ed1da163ccd6f49be2550409d9f3fe9b8e`；冻结配置 hash `689a07e512d39d349b3762756026cda490aa7bf96fc0a3ba95a9e4df131d2474`。这些不是事故实际加载 bundle 的证明。
- 本次源码基线：`c316b151154a8a95c5ed1ffd52067892962c8b0a`。它已含 #294 诊断实现，但不能默认事故中已部署。相关基线比较显示分类/turn-end 投影保持相同；Engine 和 participants 有后续诊断改动，历史定位须保持版本边界。
- 宿主参考源码：`D:/project/github/deepseek-harness`，HEAD `687f282e8625c6b8d11ff58211a90524be2e4317`，tag `dsh-v0.2.1-rc.2`，工作树干净。不是事故运行产物鉴定。
- 图索引为原 Local/旧版本，只用于导航；coverage 已检查，变更/未追踪路径均以本 worktree 源码读取为准。
- **证据等级**：A=当前源码及可重复隔离测试；B=已发布历史取证评论，本次逐条读取但未重新打开原日志；C=待授权采集/假设。不得将 B/C 写成 A。
- 本次未访问真实状态库、会话日志、凭据或 provider/profile 配置；未请求真实模型、启动 GUI Host、修改远端票、改生产代码或部署。

> 🧠 **From Hindsight memory (安全收口 BLOCK 结构化诊断（#294）)** — 该票选择保留安全 guard，仅增加结构化阻碍对象诊断。本次已核对当前源码包含这些提交；该记忆不证明事故时部署过该实现，也不补足历史缺失的阻碍对象快照。

## 2. ④ reviewer：时间线与根因边界

来源：[历史详细取证](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6818722187)、[恢复结果](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6818753387)（B，时间为 2026-11-12 UTC）。

| 时间/对象 | 历史记录 | 能推出什么 / 不能推出什么 |
|---|---|---|
| 06:20:44.813，Standards 子 reviewer | 已结束 | 子任务状态，不等于父 Role safe |
| 06:28:03.089，父 reviewer turn 2 | `RATE_LIMIT`，无 status | 父失败发生在 BLOCK **之前**；不是仅有子任务失败 |
| 06:28:03.093，Spec 子 reviewer | 失败结束 | 两者相近不证明父子事件采用同一 payload |
| 06:28:04.050，review execution | `working`、无 claim、dispatch 未 settled，safe-close BLOCK | 通用原因未保留精确 unsafe 成员 |
| 06:28:38.262，父 reviewer turn 3 | 最终结束；错误含代理终止语义 | 已经晚于 BLOCK；不能用最终空 jobs/inbox 倒推 06:28:04 安全 |
| 08:31:38.814 / .824 | 人工 actor resume / 新派发；同 Session、原主模型 | 人工恢复不代表发生过备用切换或重置预算 |

父 Session `f1fdd187-5cc4-4401-86e1-c2365f37dcd1`；execution `cdeef767-ac1b-44a9-b8bd-58e679301303`；原 dispatch `d910e90f-7bba-4fbc-890e-75a5a3e90d4f`。冻结路由：主 `zai-coding-cn/glm-5.3/max`，备 `dsh-opencode-go/muse-spark-1.3-contributor/xhigh`。

错误正文包含原始 `429 / 1310` 周/月额度信息及最终 `424 / bili_throttle_terminal / RATE_LIMIT`。**正文出现 429 不等于 Engine 收到了 `{code:'RATE_LIMIT',status:429}`；代理最终状态也不能擅自替代原始状态。** 周/月额度与瞬时限流不能合并处理。

### 当前真实调用链（A）

1. [index.ts:486–518](<../../src/index.ts#L486-L518>) 在 `session/event` 捕获匹配 turn 的消息集合与失败事实，`setImmediate` 后才结算；不在 append 回调同步变更。
2. [turn-end.ts:46–55](<../../src/plugin/turn-end.ts#L46-L55>) / [91–100](<../../src/plugin/turn-end.ts#L91-L100>) 只投影 `reason.error.code` 与数值 `status`，且 error 必须带非空 message。不会从错误正文猜 429/424。
3. [engine.ts:1056–1130](<../../src/engine/engine.ts#L1056-L1130>) 检查 Run running、dispatch 身份、未 settled，探测安全状态并 CAS 复查；waiting 返回，unsafe 先 BLOCK；只有 safe 才进入后续 claim/失败分支。已 BLOCK 的迟到 turn 不会自动补切。
4. [failover.ts:59–74](<../../src/engine/failover.ts#L59-L74>) 明确额度码优先否决；数值 429/5xx 合格；无 status 仅 SERVER/TIMEOUT/TRANSPORT 合格。Role 和 Judge 共用该分类函数，不能分别加文本猜测。
5. [engine.ts:1133–1164](<../../src/engine/engine.ts#L1133-L1164>) 还要求非 Manager、无已提交 claim、存在备用且预算未耗尽。当前配置修订优先于旧派发失败，不能把旧路由故障扣到新链上。

### 隔离 replay 结果（A，不是事故重演）

[调查用例](<../../test/role-model-fallback.test.ts>) 使用已有真实 Engine + 临时 SQLite + 受控 Host seam，生产 `turnEndFailureFacts` 投影，不手写另一套分类器。

| 注入同一 turn 事实 | safe | waiting | unsafe |
|---|---|---|---|
| RATE_LIMIT + 429 | 一次备用重派 | 不结算、不切备 | BLOCK、不切备 |
| QUOTA + 429 | BLOCK、不切备 | 不结算、不切备 | BLOCK、不切备 |
| RATE_LIMIT + 424 | BLOCK、不切备 | 不结算、不切备 | BLOCK、不切备 |
| RATE_LIMIT，无 status | BLOCK、不切备 | 不结算、不切备 | BLOCK、不切备 |
| SERVER + 503 | 一次备用重派 | 不结算、不切备 | BLOCK、不切备 |

15/15 PASS；同时断言 unsafe 后迟到的合格失败不改变 BLOCK、重复旧 turn 不重复切换、备用再失败 BLOCK 且预算保持 1。waiting 的测试证明当前回调不变更工作单，**不声称已经覆盖后续后代结束的全部唤醒链路**。

### 生产者边界线索与建议

参考宿主 [stream.ts:34–68](<D:/project/github/deepseek-harness/packages/llm/llm-pi-ai/src/stream.ts#L34-L68>) 注明 pi-ai 已把原错误压成文本；分类先识别额度，再识别 429/rate-limit。[123–125](<D:/project/github/deepseek-harness/packages/llm/llm-pi-ai/src/stream.ts#L123-L125>) 返回 message/code，不附 status。**这证明参考版本存在“有 RATE_LIMIT 但无 status”的生产路径，不证明事故 reviewer 实际用了该适配器，更不证明状态是插件丢的。**

建议先取得同一请求的原始脱敏响应→代理输出→Host finish→turn/end→插件投影，定位首次语义损失：

- 若原始 1310 确为额度耗尽，优先在拥有供应商语义的适配器/代理正规化为 QUOTA 或 ACCOUNT_QUOTA；插件继续拒绝自动切备。不能把换账户当成绕过配额策略。
- 若确为瞬时 429 且 status 在某层丢失，在该层保留已知 typed status；不得解析任意 message 或把 424 无条件改成 429。
- 代理若需要同时保留原始与最终状态，应在其现有错误协议上明确 `upstreamStatus` 与 terminal reason，先验证宿主接线，不能仅在插件加一个无人填充的字段。
- 当前不把无 status 的 RATE_LIMIT 加白名单，不把安全探针移到切备后，不自动恢复 BLOCK。否则会同时掩盖额度语义与旧副作用仍在执行的问题。
- #294 已解决阻碍对象可见性的主要部分。若后续仍无法关联失败与 unsafe，最小增量是在同一诊断事件挂有界 `code/status + source turn/dispatch`；不扩展到保存原始请求/错误正文，不重复造安全诊断体系。

## 3. ⑤ GUI Host：资源生命周期，不是 claim 丢失

证据（B）：[#288 清理记录](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6823487116)、[#286 claim 记录](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6812998210)、[#54 合同](https://github.com/huaComPj/dsh-workflow-plugin/issues/54#issuecomment-5651044005)。

- #288 有 `pwsh-832dfb42309f4266` 未 settled；Manager 跨 owner 操作被拒后没有绕过；原 owner 取消并收集，记录 `job/settled killed / cause=kill / producerReported=true`、后续 pending 空及端口不监听。该次**无 claim，恢复 Actor**。
- #286 已保存 claim、checking、尚无判定。claim→BLOCK 相隔约 202ms 不能证明竞态或丢失；该条评论也不能独立证明 unsafe 唯一成因就是 GUI job。
- [participants.ts:367–449](<../../src/plugin/participants.ts#L367-L449>) 检查 Agent/后代/inbox/代际，以及 owner jobs；非终态为 job_active，终态但孤儿风险为 job_orphaned。Actor inactive 不是通行证，已知后台服务不是 waiting 白名单。
- [engine.ts:970–977](<../../src/engine/engine.ts#L970-L977>) 先持久化 claim，等待安全结算；[1091–1097](<../../src/engine/engine.ts#L1091-L1097>) safe 后才推进判定。
- 恢复必须分情况：[1393–1403](<../../src/engine/engine.ts#L1393-L1403>) 的 auto 在 dispatch 未 settled 时会回 Actor，并在 [1479–1494](<../../src/engine/engine.ts#L1479-L1494>) 转存 previousClaim。要保留有效 claim 的判定，需明确 `target=judge`，且满足恢复检查；这不承诺复用旧 Judge Session，普通技术 BLOCK/尚未创建 Judge 通常 fresh。当前 probe 在 activity unknown 时存在 cold-safe 人工恢复路径，不能概括成任意 unsafe 均绝对拒绝。

### 最小处理：交接工件，不交接活进程

建议后续仅补 [示例模板](<../example/coding-workflow-single.yaml>) 的交接规则与相关 Actor/Manager 操作指引，不改 Engine：

1. 仅在授权且确需实时验证时自建 Host。记录源码 SHA、bundle hash、Host/Node 版本、隔离 home/profile、数据 snapshot/seed、启动/健康检查/停止命令、owner/精确 jobId。
2. developer 保存 bundle、快照与脱敏验证证据；由**原 owner**终止精确 job 并收集终局，确认无未结束/孤儿工作，再 claim。仅 kill 返回或仅端口消失都不是完整结算证明。不要自动删除交接工件。
3. reviewer 确需实时复验时，另获相应授权，由自己的 owner 在独立可写数据副本上启动**相同 hash 工件**并自行清理。bundle 相同但数据漂移仍不构成复现；Judge 不承担启动有状态服务的角色。
4. 停止失败/结果未知/孤儿保留 BLOCK；权限不足如实报告。已有有效 claim 显式 judge 恢复，无 claim 恢复 actor；维护消息不是 node_resume，不循环重复恢复，不允许旧派发补提交。

代价是多一次冷启动与数据复制；耗时未测。只有证实该成本不可接受且业务确需共享活服务，才另提显式 owner/租期/移交/取消/孤儿恢复设计。当前证据不支持引入通用资源平台或 detached/unowned 服务。

已有隔离测试 11/11 PASS，覆盖 owner stopping→unsafe、completed→safe、orphan→unsafe，claim 与 tail 分离、auto 与显式 judge 的差异。**不是完整 GUI 端到端。**后续最小组合验收：真实 participants→Engine/临时 SQLite，running/stopping 保留 claim 并 BLOCK；合法终态且无孤儿后，显式 judge 保持同 claim.id/handoff/execution 并最终一次 ACCEPT；旧派发/重复 claim 拒绝，auto 对照回 Actor。随后再做授权的相同工件/冻结数据 GUI 冷重建演练。

## 4. ⑥ 主备：配置矩阵与独立性

完整矩阵、引用和操作条件见 [故障域专项](<issue-296-failure-domains.md>)。

已确认：Judge 的 `dsh-opencode-go/muse-spark-1.3-contributor/xhigh` 自动切到 `dsh-opencode-go/deepseek-v4.1-flash/high`；记录时间 04:52:48.974 切换，04:52:51.039 备用 503 后 BLOCK。随后一次 judge resume 继续既有 fallback，不刷新预算；不等于已经得到 ACCEPT 或真实服务恢复。

现阶段结论是**配置独立性未证实，且观察到连续失败**，不是已证实共享账号或同熔断器。不同 provider 名也可能落在同代理/账户/出口；相同 provider 也可能有独立后端。

最小方案：由配置 owner 提供脱敏的“注册路由→最终 endpoint 标识→账户/配额域别名→代理/熔断域→网络出口→区域/容量池”矩阵及 unknown 项。在主备必须承受的具体故障（模型、账户、代理、网络）上选择至少一个已证明独立的候选，先验证注册/模型/档位/上下文和工具能力，再在明确预算授权下小规模 smoke。配置修改只经正常可审计入口，不热改冻结历史配置；不在本票自动写用户 profile，不根据 provider 名施加 schema 禁令。

## 5. 待补证据与实施门槛

| 缺口 | 最小采集方式（须另获授权） | 决策用途 |
|---|---|---|
| 事故实际加载版本 | 插件 bundle/version/hash、Host/provider/代理版本；不是仅查源码 HEAD | 确定能否将当前实现套到历史 |
| reviewer 精确输入与阻碍对象 | 指定 execution/dispatch/turn 的脱敏 event、failureFacts、安全探针诊断；数据库只读快照且一致处理 WAL | 区分类型损失、正确 fail-closed、具体未收口对象 |
| 原始额度 vs 限流 | 同请求的供应商码、typed HTTP、终止原因、requestId 关联；不收凭据/原始 prompt | 确定修代理、适配器，还是无需修分类 |
| GUI 组合闭环 | 隔离 owner job→终局→保留 claim→Judge ACCEPT，再授权 GUI 冷重建 | 验证规程可执行而非只看分层测试 |
| 主备故障域 | 配置 owner 脱敏矩阵和熔断/网络证据；unknown 保留 unknown | 决定替换哪条路由及预期覆盖何种故障 |

**推荐拆分但本次不自动建票**：P0 规程补充与冷重建验收；P1 同请求分类边界取证（确认损失后在生产者修复）；P1 配置 owner 主备独立性核实。#294 的诊断复用；#295 的通用 skill/review 调度议题不在这里重复扩大。

## 6. 验证与交付边界

- `pnpm install --frozen-lockfile --offline` 成功；91 个包从本地缓存安装，未改锁文件。koffi build script 被 pnpm 忽略；本次没有启用它或运行原生 GUI 测试。
- `node --test --test-isolation=none --test-name-pattern='#296' test/role-model-fallback.test.ts`：15/15 PASS。
- `node --test --test-isolation=none --test-name-pattern='safe inspection|#54|explicit Judge recovery|checking with an unsettled Actor|claim waits for its Actor tail' test/host-settlement.test.ts test/runtime-work-order.test.ts`：11/11 PASS（独立调查执行）。
- `pnpm run verify`：PASS，typecheck + suite **958/958、0 skip** + T3/E2E 受控 smoke 均通过；suite 内含 A30 真实 Host 组合测试。没有独立运行 `test:real-host`，更没有实连供应商、事故日志重演或 GUI 端到端验证。
- 改动仅调查文档与受控回放测试。工作区另有本轮工具权限恢复产生的 `permission-recovery/` 审计/还原记录，不是产品修改，不应纳入本票提交。
