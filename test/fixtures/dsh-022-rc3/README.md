# #299：原版 DSH 0.2.2-rc.3 冷续投门槛试证

**修订后的插件托管路径：精确目标宿主核心组合实测 PASS。** 验证的是 [#299](https://github.com/huaComPj/dsh-workflow-plugin/issues/299) 的 Role 纵向路径，不是生产插件迁移、Web profile 或兼容版发布验收。旧的 Manager 原生子代理路径仍是独立的历史负例。

## 复现修订路径

需要 Node ≥ 24.9.0 和 npm。可复制本目录单独执行；不要在现有 DSH 安装或真实 profile 下安装依赖。该目录有独立的 npm 锁，不使用插件根的依赖。用新 Node 进程直接启动（不从任何 DSH runner/预加载器启动）。

```powershell
Set-Location test/fixtures/dsh-022-rc3
npm ci --no-audit --no-fund
node owned-probe.mjs
```

脚本使用发布包组装最小 Cordis Host（实际 AgentLoop、原生执行器、子代理/本地 spawn、preset loader、Working Directory、JSONL、SQLite query 与 jobs），不加载生产插件、完整 Web profile 或用户 home。两个先后启动的 Node 进程共享全新临时 `DSH_HOME`、工作目录和 JSONL Session 存储；查询用独立内存库。每次结束后清理临时目录；调用方强制停进程时可能留下隔离目录。只用脚本化 LLM 和无外部副作用的 preset 标记工具，原生 `subagent` 工具、AgentLoop、收件和持久化均是真实实现；不使用真实账号、模型、Session 或 Workflow State。

| 退出码 | `gate.result` | 判据 |
|---|---|---|
| `0` | `PASS` | 两个精确目标 Host 进程及下列检查均通过。 |
| `1` | `FAIL` | Host 服务挂载且真实对照 Agent 创建后，子进程报告断言失败专用 IPC 标记及退出 `1`。定位具体断言，不能单凭退出码归因给上游。 |
| `2` | `INCONCLUSIVE`（或 stderr 同名诊断） | 启动或进程异常、无对应 IPC 标记的退出、被终止或超时，均不视为 Host 断言失败或通过。 |

### 验证证据

- `versions`：两个 PID 分别输出实际从夹具加载的包。Windows / Node `v24.16.0` / npm `11.13.0`；`@deepseek-ai/dsh-*` `0.2.2-rc.3`，Cordis `4.1.0`、loader/include `1.1.0`、schemastery `3.19.0`。对应 [官方源码 tag](https://github.com/deepseek-ai/deepseek-harness/tree/38a6a5c965aa99ab525161efb7cc5cf1fe62fced)，不是本地重建或在用的 DSH 安装。
- `dispatch`：按真实 Host `agent/inbox/spliced` 的 `inserted` 逐项计数，业务 ID 必须只出现一次，匹配项必须有可信 `workflow-dispatch` 来源且投递到 `next-turn`。同 ID 的 `user/message` 也必须只消费一次；对应真实 Turn、`request/header` 和实际模型步骤。首派 Turn 1 在途时只记录下一路由，旧 Turn 的两个步骤都用 `probe-a/first/high`；宿主每步读当前路由，故仅在旧 Turn 安全结束后 `select`，Turn 2 开始用 `probe-b/warm/low`。Turn 2 持有期间提交的两条按 FIFO 落到 Turn 3、4。Role 及并列对照的请求可见 Role preset 标记与原生助手工具，不含 Manager 标记。`generation` 是同一 PID 中按公开 `agent/created` 事件记录的精确实例序号，不是 Host 原生 `runId`。
- `helper-in-flight`：真实工具建立原生助手，`runId`、`rootOf` 与成员父归属指向 Role 而非 Manager；Role 自己的 Turn 已空闲，但所属助手运行时树级等待未完成；并列 Role 释放不误伤助手。助手结束后才退驻。`retired`：同一 Session 再 resume 得到另一实例；旧 disposer 和陈旧句柄的取消请求不影响后来代正在执行的真实 Turn，其后正常完成。
- `cold-after-restart`：新进程经公开 `agents.resume` 重开同一 Session，逐项比较退驻前的完整有序业务日志和首个冷模型请求中的 user/assistant/tool 内容与 ID，包含首轮 preset tool、原生助手交换和各轮助手回复。排除 Host 注入的 `runtime-context` 与非消息事件；首个冷请求路由为 `probe-a/cold/high`。
- 同一 `resume → followup` 带着唯一待派发消息卡在真实 `setup`，定时器使它超时；宿主持有写租约时，重叠 resume 必须报 `SessionAlreadyOwnedError`。回滚后立即让后来代续投并开始真实 Turn，此时才放行旧 `setup`；旧回调不得 commit 或发布实例，超时输入不得进入实际收件、消费或模型请求。后来代和并列 Role 均正常完成，精确释放冷代不影响并列 Role。`cancel`：已取消的输入不入队；精确取消只中止本 Role 的真实 Turn。
- `receipt-unknown`：只在探针观察端注入看不到回执的情况，不改 Host。已提交的真实 `followup` 不重投，释放前一 Turn 后从 Host 日志对账，仅受理、消费一次。这里验证的是行为空间，不是完整生产适配器、故障重启幂等策略或 Web/真实模型验收；Judge、PTC、Web 验收仍归 #300。

成功的 `gate` 行含 `result=PASS`、`path=plugin-owned-role`、`host=0.2.2-rc.3`；另带子进程退出和 IPC 诊断。

分类对照（每条应分别按注释的退出码结束）：

```powershell
node owned-probe.mjs host-assertion  # 1/FAIL：对照 Agent 真实创建后、首派前注入断言失败
node owned-probe.mjs startup-crash   # 2/INCONCLUSIVE：子进程未捕获异常，原始 exit 1
node owned-probe.mjs no-evidence     # 2/INCONCLUSIVE：子进程 exit 0，但无完成证据
node owned-probe.mjs timeout         # 2/INCONCLUSIVE：监督端超时终止子进程
```

## 历史负例：Manager 原生子代理路径

`node probe.mjs` 保留旧路径的独立重现。首派与退驻是真实的，但直接 `agents.resume` 即使重开同一 Session，也不能补上原生子代理 admission；没有向这个裸 Agent 投递。**该 FAIL 只适用于旧判据**，不覆盖上方修订路径的实测结果。

| 退出码 | 判据 |
|---|---|
| `1` + `gate.result=FAIL` | 负例复现成功。原版目标上，真实首派及 sibling 对照成立；同 Session 冷物化不被原生子代理树承认；发布包的旧入口也不再导出。按旧的 Manager 原生树门槛，该路线未通过。 |
| `2` + `INCONCLUSIVE` | 依赖或组合启动失败、断言偏离、运行/收口超时等；不得视作已复现或 PASS。 |

这个固定版本负例没有会发出 PASS 的分支。以下记录保留当时的判据和结果。

### 旧路径实测记录

Windows，Node `v24.16.0`，npm `11.13.0`；实际加载本目录锁定的 `@deepseek-ai/dsh-*` `0.2.2-rc.3`（库存安装版未参与），Cordis `4.1.0`、loader/include `1.1.0`、schemastery `3.19.0`。代码契约对照官方 tag [`dsh-v0.2.2-rc.3`](https://github.com/deepseek-ai/deepseek-harness/tree/38a6a5c965aa99ab525161efb7cc5cf1fe62fced)；运行的是发布包，不是从该 tag 重建的包。输出为逐行 JSON；一次运行的节选（UUID 每次不同）：

```text
{"probe":"activation-start","runId":"3019a5aa-dd9e-40b4-af98-960068f942a5","provider":"spawn","parentSessionId":"probe-manager","id":"probe-sibling","local":true}
{"probe":"activation-start","runId":"ffe72068-d5f4-4081-9d38-1dd750820af5","provider":"spawn","parentSessionId":"probe-manager","id":"probe-fresh","local":true}
{"probe":"fresh","sessionId":"probe-fresh","messageId":"55c16ce1-be14-4c0f-938b-3090d86815ef","source":{"kind":"user"},"turn":1,"route":{"provider":"probe","model":"fresh","reasoningEffort":"high"},"tools":["role_only"],"siblingStatus":"running"}
{"probe":"activation-end","runId":"ffe72068-d5f4-4081-9d38-1dd750820af5","provider":"spawn","parentSessionId":"probe-manager","id":"probe-fresh","local":true,"stopReason":"aborted"}
{"probe":"cold-counterexample","sessionId":"probe-fresh","persistedMessageId":"55c16ce1-be14-4c0f-938b-3090d86815ef","registered":true,"durableCatalogMember":true,"nativeTreeOwnership":{"code":"UNAUTHORIZED","message":"agent has no active runtime owner"},"nativeColdActivation":false,"delivered":false,"modelRequestCount":1,"siblingStatus":"running"}
{"probe":"gate","result":"FAIL","reason":"no public trusted native FIFO continuation with an exact cold activation disposer; registry resume is not native ownership"}
```

首派 `startActivation` 的消息 ID 与首 Turn 内持久化的唯一业务输入对应，不拿 activation 回执代替实际消息。首代的模型请求仍在运行时调用它的 disposer，只有该代以 `aborted` 结束；并列子代理仍在运行并属于同一原生根。旧 disposer 再调用没有影响裸冷实例或并列子代理；这**不等于**验证了两个原生 activation 代之间的精确收口。完整 Web/CLI profile、Host 进程重启、native 热/冷续投和后续冷代释放、续投取消/超时、未知回执等未跑；原版缺少可合规调用的续投入口，不能以替身或对裸 Agent 投递来补足这些通过项。

### 旧路径缺失的公开能力

- [目标公共 `SubagentService`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/subagent/src/index.ts#L252-L491)：`startActivation` 创建新子代理并给当代 disposer；`sendMessage` 是模型来源的 steer；`prompt` 虽支持 queue，但由浏览器请求构造 `{ kind: 'user', rpcId: request.requestId }`，只返回 `messageId`，没有可信派发来源、受控选模/setup 或冷代 disposer。探针未调用后两者。
- [目标的内部冷 admission](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/subagent/src/manager.ts#L1155-L1312) 在宿主管理边界里恢复并验证身份、preset 与投递前授权；不能从 `agents.resume` 和 `agent.model.select` 的公开能力拼出同一受控边界。同样，按 Session `interrupt` 不能替代当代 disposal，`drainDescendants` 会波及 sibling。
- 这条历史路线若要成立，本来需要宿主公开窄接口：以精确 live parent 和持久化成员身份进入 native admission，在该边界准备 preset、冻结路由、可信 FIFO 受理，并返回真实消息回执和当代释放能力。修订方案不采用该路线，也不修改宿主或目标版本。
