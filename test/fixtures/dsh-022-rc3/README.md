# #299：原版 DSH 0.2.2-rc.3 冷续投门槛试证

**真实目标宿主核心组合：FAIL；不解锁 #300，不发布兼容版。** 探针验证了真实首派与退驻，并证明公开 `agents.resume` 即使重开同一 Session 也无法补上原生子代理 admission。没有向这个裸 Agent 投递。不改宿主、不迁移插件。

## 复现

需要 Node ≥ 24.9.0 和 npm。可复制本目录单独执行；不要在现有 DSH 安装或真实 profile 下安装依赖。该目录有独立的 npm 锁，不使用插件根的依赖。用新 Node 进程直接启动（不从任何 DSH runner/预加载器启动）。

```powershell
Set-Location test/fixtures/dsh-022-rc3
npm ci --no-audit --no-fund
node --check probe.mjs
node --check preset-tool.mjs
node probe.mjs
```

脚本使用发布包组装最窄 Cordis Host（实际 AgentLoop、原生执行器、子代理/本地 spawn、preset loader、Working Directory、JSONL、SQLite query 与 jobs），不加载生产插件、完整 Web profile 或用户 home。每次设置新的临时 `DSH_HOME`，显式指定临时工作目录和 Session 存储路径，结束后释放并移除该临时目录；若进程被强制停掉，隔离目录可能保留。只用脚本化 LLM 和两条无外部副作用的 preset 测试工具；不使用真实账号、模型、Session 或 Workflow State。

| 退出码 | 判据 |
|---|---|
| `1` + `gate.result=FAIL` | 负例复现成功。原版目标上，真实首派及 sibling 对照成立；同 Session 冷物化不被原生子代理树承认；发布包的旧入口也不再导出。结合同版本公开契约，阶段 0 未通过。 |
| `2` + `INCONCLUSIVE` | 依赖或组合启动失败、断言偏离、运行/收口超时等；不得视作已复现或 PASS。 |

这是固定版本的**负例**，没有会发出 PASS 的分支。未来改目标后，需要独立正向实测：同一 Role Session 的 native 首派、热复用和冷恢复；可信 FIFO 恰好一次进入下一 Turn，隔离 preset 已准备，冻结路由在第一条实际模型请求生效；回执对应真实消息和 Turn，冷实例属于原生树；仅处置选中当代，陈旧 handle/取消不伤后来代与 sibling；超时无晚投，回执不确定时不重投。任一项未证均不可发布。

## 实测记录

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

## 缺失的公开能力

- [目标公共 `SubagentService`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/subagent/src/index.ts#L252-L491)：`startActivation` 创建新子代理并给当代 disposer；`sendMessage` 是模型来源的 steer；`prompt` 虽支持 queue，但由浏览器请求构造 `{ kind: 'user', rpcId: request.requestId }`，只返回 `messageId`，没有可信派发来源、受控选模/setup 或冷代 disposer。探针未调用后两者。
- [目标的内部冷 admission](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/subagent/src/manager.ts#L1155-L1312) 在宿主管理边界里恢复并验证身份、preset 与投递前授权；不能从 `agents.resume` 和 `agent.model.select` 的公开能力拼出同一受控边界。同样，按 Session `interrupt` 不能替代当代 disposal，`drainDescendants` 会波及 sibling。
- 需要宿主公开窄接口：以精确 live parent 和持久化成员身份进入现有 native admission；支持在该边界准备 preset、冻结路由、可信 FIFO 受理；返回真实消息回执与绑定到当代的生命周期/释放能力，并沿用宿主回滚。是否补宿主接口或改目标版本，另行决策。
