# #296 ⑥：主备 503 链与可证明的故障域

调查日期：2026-11-13。状态：研究结论，非已确认产品 Bug、非实施或生产变更授权。

> 汇总更新：以下“本次未执行测试”指⑥独立研究阶段。随后主调查执行 `pnpm run verify`，typecheck、suite 958/958（0 skip，包含下述 Judge 双失败用例）、T3/E2E 受控 smoke 均通过；详见[总报告](<issue-296-investigation.md>)。仍未验证生产代理拓扑或真实请求恢复。

## 1. 范围、来源与证据等级

- 本次只读 GitHub 精确资源及源码；唯一写入是本文。未读取真实用户配置、状态库、Session 日志、凭据；未启动环境、调用模型、注入真实网络故障、修改远端或运行恢复工具。受控验证仅给方案，未执行。
- [#296 原票](https://github.com/huaComPj/dsh-workflow-plugin/issues/296)是问题与冻结路由/时间戳的来源。精确读取 [6816095961](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6816095961) 和 [6816111081](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6816111081)，不是用最近评论替代指定历史。
- 评论是当时 Manager 持久化的第一方事件摘要；本文确认其记载，不声称重新核验了原始 Session 或 137 条 Run 事件，也不由这两条评论推导整个 Run 后续验收结果。
- 当前插件 worktree：`D:\project\my\dsh-workflow-plugins--worktrees\dsh-workflow-plugins--dd57d3da--worktree`，HEAD `c316b151154a8a95c5ed1ffd52067892962c8b0a`。下文插件本地链接以实际 read 的工作树内容为准；其他代理可能同时工作，本文不把其修改归为本次产物。
- 宿主源码：`D:\project\github\deepseek-harness`，HEAD `687f282e8625c6b8d11ff58211a90524be2e4317`，tag `dsh-v0.2.1-rc.2`。这只是本次检查的源码，不是事故加载 bundle/adapter/代理版本的证明。
- #296 的历史复盘源码基线为 `001978ed1da163ccd6f49be2550409d9f3fe9b8e`；历史冻结 definitionHash 为 `689a07e512d39d349b3762756026cda490aa7bf96fc0a3ba95a9e4df131d2474`。不得用当前源码直接冒充历史工件。
- 按要求先图搜索与调用追踪，再 coverage：插件索引时间 `2026-10-23T06:23:23Z`，宿主 `2026-09-14T11:14:35Z`。所引用已有文件多为 `metadata_changed`；插件 failover 与 fallback 测试为 `not_tracked`。图 snippet 出现实际源码行偏移；因此图仅作定位，所有下列源码结论均直接 read 核实。未重建索引，未将无图结果当作不存在。宿主 llm scope 有已知覆盖缺口，本报告不作该 scope 全量排除结论。

## 2. 精确历史链：已切备，不是漏切备

来源：[原票⑥](https://github.com/huaComPj/dsh-workflow-plugin/issues/296)、[故障与恢复授权评论](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6816095961)、[恢复回执评论](https://github.com/huaComPj/dsh-workflow-plugin/issues/285#issuecomment-6816111081)。

| 顺序 | 可确认的持久记录 | 不可扩大的结论 |
| --- | --- | --- |
| 冻结配置 | Judge/coordinator/planner 主 `dsh-opencode-go/muse-spark-1.3-contributor/xhigh`，备 `dsh-opencode-go/deepseek-v4.1-flash/high` | 只证明同注册 provider、不同 modelId/effort；不能据此确认物理服务、账号或熔断器 |
| implemented claim | execution `ba7c02a1-eef7-4f60-92f1-b837c3bfbdcb`，sequence 3 保存 claim `75824a14-e43f-41f8-8ebf-333f36187754` | claim 存在不等于 Judge ACCEPT |
| 主失败并切备 | 主 Judge SERVER/503；原票给出 `2026-11-12T04:52:48.974Z` 已切备用 | 不是“自动切备没有发生”；没有证据说主错误也包含同一个 connect-timeout 文本 |
| 备用失败 | 原票给出 `04:52:51.039Z` 备用 503 后 BLOCK；评论记载 SERVER/503、`acp-proxy failure: connect-timeout <private-host> (circuit open, next probe +56s)`、turn=1、tools=none | 两时间差约 2.065 秒不是网络请求耗时证明；+56s 不是已验证恢复时刻或自动恢复承诺 |
| BLOCK | sequence 7 为 checking 阶段 BLOCK，无 Judge 判定；Actor dispatch 已 settled，备用 Judge 记录当时尚未 settled | tools=none/记录字段不能替代完整 safe-close；也不是 REJECT 或产品缺陷结论 |
| 一次恢复 | 用户称网络已恢复，允许一次 `node_resume(target=judge)`；回执 `resume judge committed; driver invoked` | 用户陈述是新增恢复依据，不是模型探针通过 |
| 恢复后 | sequence 8–10：同 claim 保留、新 nodeToken、checking、blockReason=null，仍按既有 fallback 重新安排，未改模型/刷新预算 | “恢复提交成功”不等于请求成功、网络根因已修复或 ACCEPT；这条评论明确尚无 ACCEPT |

上述评论属于 run `968fea4a-8a86-4dc1-9e03-e5bc9d33eafc`；原票说明整个 Run 后来 completed/delivered，但不能倒推上述恢复瞬间已验收。developer/reviewer 跨注册 provider 也只是路由差异，不是基础设施独立证据。

## 3. 当前源码的 provider 边界

### 3.1 插件负责有界路由与工作单，不定义基础设施故障域

- [types:116–118](../../src/types.ts#L116-L118) 只把 `provider/modelId/reasoningEffort` 转为宿主 `provider/model/reasoningEffort`；[types:169–172](../../src/types.ts#L169-L172) 的 `sameModelRoute` 仅比较 provider 与 modelId，不比较 effort、更不比较账户/endpoint/网络。因此不同模型可合法作为备用，但“合法备用”不是“独立故障域”。
- [host:492–523](../../src/plugin/host.ts#L492-L523) 初次 Judge 用 `agentOptions: spawnAgentOptions(model ?? plan.agentOptions)`；这里外层 `provider: 'spawn'` 是子代理派发后端，不是 LLM provider。
- [host:555–563](../../src/plugin/host.ts#L555-L563) followup 把快照路由交给 `queueDispatch`；[host:194–213](../../src/plugin/host.ts#L194-L213) 与 [host:227–244](../../src/plugin/host.ts#L227-L244) 在指定 Agent 的 scoped selection 上设置 provider/model，等待旧执行 idle 后再派发。此层不能从 provider 名推导远端部署拓扑。
- [failover:59–74](../../src/engine/failover.ts#L59-L74) 消费结构化 code/status，不解析错误 message；SERVER/503 合格，QUOTA/ACCOUNT_QUOTA 等先拒绝。错误文本里的 circuit-open 不授予新预算或独立性保证。
- [engine:1080–1118](../../src/engine/engine.ts#L1080-L1118) 先做安全闭包；符合 Judge checking 与备用路径才切。unsafe BLOCK，waiting 返回；不能以基础设施故障为理由取消 guard。
- [engine:1206–1231](../../src/engine/engine.ts#L1206-L1231) 当前配置未换代且 stage 已 fallback 则 `exhausted`；否则选目标、记录 route stage/预算，保留 claim/inputVersion，更新派发身份；[engine:1247–1265](../../src/engine/engine.ts#L1247-L1265) 同 Session followup。这是当前 #287 后机制，不用它改写历史会话换代细节。

### 3.2 宿主 provider 是适配器注册键，不是独立供应商证书

- 宿主 [llm/index:401–455](D:/project/github/deepseek-harness/packages/llm/llm/src/index.ts#L401-L455) 允许一个 adapter 注册多个 provider 字符串，同时拒绝同一活动注册表上的重复 provider。故同名路由在一个注册代际内选同注册项；不同名字仍可归同 adapter。历史代际、配置与实际 adapter 均需另证。
- 宿主 [pi-ai/provider:88–106](D:/project/github/deepseek-harness/packages/llm/llm-pi-ai/src/provider.ts#L88-L106) 分开表达 route key、协议、baseURL、模型与凭据引用存在性；[pi-ai/provider:144–157](D:/project/github/deepseek-harness/packages/llm/llm-pi-ai/src/provider.ts#L144-L157) 明确实际请求看 `Model.baseUrl`，provider 级 baseUrl 是显示元数据；[pi-ai/provider:167–191](D:/project/github/deepseek-harness/packages/llm/llm-pi-ai/src/provider.ts#L167-L191) 可构造自定义协议路由。
- 这证明宿主允许“路由标签 ≠ 实际传输配置”；**并未证明事故的 dsh-opencode-go 实际使用 pi-ai**。未读真实 profile/凭据，也未取得事故 ACP proxy 实现与版本；无法绑定该名字到某 adapter、endpoint、账号或 breaker key。`acp-proxy` 文本只能说明错误记载，不是完整调用栈证明。

## 4. 已确认 / 已排除 / 未知矩阵

| 维度 | 已确认 | 本次可排除的说法 | 仍未知与所需证据 |
| --- | --- | --- | --- |
| 模型路由 | 主备 modelId 不同，Judge 同注册 provider | “没配备”“没有切备” | 名字对应的真实模型集群/别名映射；需版本绑定的脱敏路由映射 |
| 账户/额度 | 没有本次两条评论的账号证据 | “不同模型必然不同额度池” | account/quota pool 同异；需运营方提供不含 key 的关系标记 |
| adapter/代理 | 备用错误含 proxy connect-timeout/circuit-open | “503 必然由模型服务端产生” | 503 生成层、adapter 版本、代理实例/出口、原始与归一化状态；需可关联的脱敏 request/trace id 与错误转换记录 |
| endpoint/上游 | 私有主机已脱敏 | “同 endpoint 必然同根因”或“不同 endpoint 必然独立” | LB/DNS/backend/region 共享关系；需运维拓扑及路由解析证据，不能公开 endpoint |
| 网络 | 评论记载连接超时，用户称恢复 | “已证明 DNS/TLS/出口/运营商某一层是根因” | 连接在哪跳、何种 timeout、是否共同出口故障；需受控观测及运营证据 |
| 熔断 | 备用文本出现 open 与 next probe +56s | “已证明 breaker 按 provider/模型/host 共享” | breaker 所在层、key、阈值、打开起因/时间、半开范围；需代理源码/配置说明或脱敏指标 |
| 恢复语义 | 同 claim、fallback、预算不刷新、重新 checking | “resume 即验收通过” | 恢复后实际模型请求结果，不能由授权或回执推导 |
| 根因 | 两条主备路由相继 SERVER/503 | “已证明同根因”及“已证实插件产品 Bug” | 共同依赖故障、两个独立故障、代理统一映射等假设仍均未排除 |

结论强度：能确认**路由层双失败与有界恢复事实**；可提示存在相关失败风险；不能证明基础设施独立性，也不能证明共享根因。源码足以说明为何名称不是证明，却不能补出真实运行拓扑。

## 5. 分类建议与最小下一步

1. **当前分类：环境可用性事件 + 故障域证据缺口。** 主备链已按记录发生；没有新增插件 Bug 证据。保留 #296 调查，不自动拆实施票、改 guard、增加第三条路由或无限重试。
2. **流程优先：** 由有权限的运维只提供脱敏同异矩阵（model deployment / account-quota / adapter instance / proxy / egress / breaker key），每格 `same / different / unknown`，附版本与时间范围。不需要把 endpoint、凭据或真实配置交给研究代理。上线前 catalog 可解析不等于请求可用；若要真实可用性探针，须另行授权预算与目标，只能证明探针时刻。
3. **配置候选，非当前动作：** 下一 Run 优先选在已证实关键共享域上更独立的主备，而不是只改 provider 字符串。权衡能力/工具兼容、上下文与 reasoning effort、数据合规、成本/延迟、账户容量和备用冷启动；没有拓扑证据前只称“异构候选”。本次不改任何现行/冻结配置。
4. **代码候选条件：** 只有受控验证发现 code/status 丢失、选择错路由、预算重置、unsafe 时切换等与合同不符，才定位 owning layer；代理的错误转换或熔断 key 问题优先归代理，宿主 adapter 字段损失归宿主，插件路由/CAS问题才归插件。若只是可观测性不足，先最小化脱敏结构字段，不解析错误字符串猜故障源。
5. **无需修改部分：** 现有 finite 主→备→BLOCK、保留 claim、safe-close、人工恢复不刷新预算仍合理。网络恢复后保持 fallback 是当前合同，不要求自动回主。未知保留 unknown，不为填满矩阵读取未经授权真实数据。

## 6. 最小受控验证方案（本次未执行）

### A. 先复用既有离线 Engine seam，验证有限链而非外网隔离

已读 [fallback 测试 harness:351–388](../../test/role-model-fallback.test.ts#L351-L388)：临时目录 StateStore + stub SubagentHost，503 为内存构造的结构化事实；[Judge 备用双失败用例:819–859](../../test/role-model-fallback.test.ts#L819-L859) 已断言 BLOCK、关库重开/resume 不刷新预算、同 claim、继续备用和再次失败仍 BLOCK。无需先另写测试框架。

后续获准执行的最小命令（执行前仍检查该文件 imports/fixture 是否保持隔离）：

```powershell
node --test --test-isolation=none --test-name-pattern="#236 Judge 备用也失败" test/role-model-fallback.test.ts
```

验收：A 的 terminal SERVER/503 只切 B 一次；B 的 terminal SERVER/503 BLOCK；claim/inputVersion 保留；迟到 A 不重复消费；resume 不回 A、不加预算。补充 safe/unsafe 对照时只用 stub 返回值，绝不制造真实网络故障。该测试只证明 Engine 行为，不能宣称生产故障域隔离。

### B. 如需验证“共享域是否扩大失败”，再做纯内存拓扑对照

最小 fixture：A/B 两条假路由，显式映射 `accountGroup/proxyGroup/egressGroup/breakerKey`，假时钟、stub transport，外部网络入口一律拒绝；不载入真实 DSH home、credential service、环境代理或真实模型 SDK。至少四格：

| 受控情形 | 注入点 | 应观测结果 |
| --- | --- | --- |
| A 模型局部故障，B 域分离 | 仅 A 返回 terminal 503 | A→B，B 成功产生合成判定 |
| 共用 proxy/breaker | 共享假域返回 503/open | A→B→BLOCK，归因标记显示相同假 key |
| 不同 provider 名但共用域 | 别名映射同假域 | 同样可双失败；反证“名字不同足够” |
| 同 provider 不同 model、域分离 | 两模型显式不同假目标 | A 故障不影响 B；反证“名字相同必同根因” |

再以假时钟覆盖 open→half-open：仅授权 probe 的假 key 被调用；明确插件预算独立于代理内部 retry/probe 计数。记录 route/dispatch generation、脱敏域 id、code/status 来源层、调用次数与预算、最终 phase/claim，不记录 payload、endpoint 或 token。

**能力边界：** 自写 stub 的拓扑实验只证明假设模型和测试夹具，不能证明生产代理实现正确。若要证明真实代理 breaker 行为，必须取得其确切源码/版本，在隔离测试 seam 运行同矩阵；本次未取得，不能用模拟成功替代。真实账户/网络隔离最终仍需另行授权的受控环境或运维证明；不建议在生产复现 503。

## 7. 交接与完成边界

本次完成：两条精确评论追溯、⑥历史链与恢复语义、当前 worktree/宿主 provider 边界、故障域证据矩阵、分类及最小验证方案。所有历史事故结论明确标识来源；未运行任何测试、模型请求或故障注入。未完成：真实 adapter/代理版本绑定、账户/出口/熔断 key 同异证明、503 原始生成层、恢复后的实际请求结果、生产独立性验证。本文没有把未知提升为产品缺陷，也没有执行原票要求的远端发布；后者须由主代理在有效授权下处理。
后续或换版本接续时先重新确认源码 SHA、实际运行工件版本和引用行号，不能继承本调查的环境访问权限。
