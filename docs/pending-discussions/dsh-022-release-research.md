# DSH 0.2.2 发布研究：0.2.1-rc.5 → 0.2.2-rc.3

- 调研截至：**2026-11-17**。以下发布时刻统一使用 GitHub REST `published_at`，表中转换为北京时间（UTC+8）。
- 研究对象：官方 `deepseek-ai/deepseek-harness`，比较基线为 `dsh-v0.2.1-rc.5`，目标为 `dsh-v0.2.2-rc.3`；不是本机当前运行版本的升级验收。
- 证据标记：**【发布说明】**是官方 Release 声称；**【官方指南】**是目标 tag 内的文档解释；**【源码核实】**是实际读取对应 tag 的配置或代码后确认。没有执行目标版本，也没有把官方自述测试结果当成本次实测。
- 边界：官方 HTTP GET、只获取指定 tag 的 git fetch、只读差异与目标 tag 的隔离源码归档、两个隔离探针，以及新增本报告；没有升级、部署、重启、切换宿主 checkout 或修改生产源码/用户配置；没有运行工作流工具，也没有让目标版本写入真实 Session。隔离材料位于被 Git 忽略的 `.scratch/dsh-022-review/`。未把历史记忆当作当前事实。

## 结论先读

1. **rc.1 是大型汇总发布，rc.2 又有实质能力与兼容性变化，rc.3 本身很小。** rc.1 明确汇总自 rc.5 以来的变更；rc.2 的重点是 Forge、具名多层子代理/AgentTeam、终端、模型重试与工具/插件演进；rc.3 仅明确列出实验性 DeepSeek 历史会话导入，以及 Windows 桌面应用内更新修复。不能把 rc.3 当成只含两项变更的完整升级跨度。[R1] [R2] [R3]
2. **存在明确破坏性变化，虽然发布说明没有独立的 Breaking Changes 标题。** Node.js 下限升至 **24.9**；旧子代理工具参数/返回值、模型选择、PTC 配置/协议、Session 生命周期/投影/包装函数等均有官方迁移要求。不能据“没有该标题”推断兼容升级。[R1] [R2] [G-NODE] [G-NAMES]
3. **最应先考虑的不是 UI，而是回退与共享存储。** 新子代理目录写 `subagent/catalog` **version 3**，旧版本会拒绝；新 Team 任务可写 `ownerName`，旧严格投影会失败。Session 外层格式号不变，不代表旧宿主能读所有新事件。升级后创建过子代理的父 Session，不能承诺直接降级打开；共享同一存储的进程需一起升级。[G-NAMES] [P-CATALOG] [P-TASK] [S-CATALOG]
4. **默认防护与运行配置有变化。** 先读后写/外部修改观察策略默认关闭；Search 默认改为独立 DeepSeek Search API；归档可清理符合条件的工作树；发行配置关闭模型侧 `interrupt_agent`。这些不是简单的文案调整。[S-BASE] [S-BASE-OLD] [G-ARCHIVE] [G-INTERRUPT]
5. **必须以目标 tag 源码纠正过时文档。** 文件观察策略指南称 base 与 Web standard 的 `applyPatch: true`，但 rc.3 两份实际配置均为 **`false`**，也符合 rc.1 发布说明“默认关闭”。本报告采用源码值，不照抄该指南的开启结论。[G-FS] [S-BASE] [S-STANDARD] [R1]
6. **当前插件不能原样直接升级。**逐项源码审查确认四处宿主 API 阻断，并用隔离探针确认 PTC 事件改名导致身份绑定失败；详见第9节。尚未执行目标宿主全链测试，不能把已发现的五项当成全部迁移工作。[R1] [R2]

## 1. 发布范围与版本锚点

| 版本 | 发布时间（UTC+8） | 官方定位与本报告处理 |
|---|---|---|
| `dsh-v0.2.1-rc.5` | 2026-10-30 10:12:26 | 基线；自身只列思考内容展示优化，不算作跨度内新增。[R5] |
| `dsh-v0.2.2-alpha.3` | 2026-11-03 15:56:48 | 位于两端之间；主要条目被 rc.1 汇总，不能重复累计。[RA3] |
| `dsh-v0.2.2-rc.1` | 2026-11-04 21:07:14 | 自 rc.5 以来主要用户/开发者变更的汇总。[R1] |
| `dsh-v0.2.2-rc.2` | 2026-11-11 19:33:06 | 后续能力、修复与迁移项。[R2] |
| `dsh-v0.2.2-rc.3` | 2026-11-13 15:56:55 | 本次目标；导入功能与 Windows 更新修复。[R3] |

上述均为官方 **prerelease**，不改称稳定版。日期来源为对应官方 REST release 对象；alpha.2 的发布时间早于 rc.5，不以其发布说明另增一个区间阶段。[META] [R5-API] [R1-API] [R2-API] [R3-API]

【源码锚点】官方 Git refs 解析：rc.5 为 `b830ec950faba0a46dda564be3e2d854afed94f1`，rc.3 为 `38a6a5c965aa99ab525161efb7cc5cf1fe62fced`。下文源码 URL 均固定到 tag，而非随 `master` 漂移。[TAG5] [TAG3]

**区间补充：**alpha.3 明确修复 alpha.2 空会话恢复持续显示未命名、恢复最后提示时间排序，并回退不稳定的跨行 `$$` 数学块兼容解析；思考展示隐藏开头签名前缀。英文 release 另列定时任务编辑控件修复：仅改名称/指令保留原时间规则，复杂规则保留原文本。其余主体能力归入 rc.1 汇总。[RA3]

## 2. 0.2.2-rc.1：能力与修复分组

本节除单独标记外，均为**【发布说明】**，未逐项运行验收。[R1]

### 2.1 聊天、文件与跨设备

- 手机/平板及软键盘适配；引用聊天文本并显示紧凑预览；完整历史复制为 Markdown，含可用的原始日志路径；步骤折叠后仍保留助手全部文字，另可只看最终回答。[R1]
- 会话/工作区/侧栏统一鼠标右键与键盘菜单，并可由开发者扩展；文件预览常驻目录树、定位当前文件；增加日、西、法、德、俄、巴西葡语。[R1]
- 消息只有在 Host 确认接收后才显示并清理草稿，失败保留引用/附件；图片在加入输入框后立即上传并复用，默认每张 **50 MiB**；已回答的问题可在原生/PTC 步骤折叠后查看。[R1]
- 改善浮窗边界、窄屏/缩放、输入框和滚动稳定性；图片平移/原文件拖放；文件行号链接高亮；文件与 Markdown 预览刷新保留阅读位置。[R1]
- Trajectory 支持工具原始 JSON、独立折叠子调用，定位/搜索时展开；失败工具保留实际文本，不再被合成错误消息替代；修复历史 `run_code` 的 TS/Python 高亮。[R1]

### 2.2 插件与实验性功能

- 插件详情支持富文本及导航；第三方插件包可更新，热更新失败尝试回滚；安装失败显示完整诊断与 Host 日志入口，区分安装失败与启用失败。[R1]
- 实验性 `subagent_oar`：委派给本机 Codex/Claude CLI；实验性个性化插件/页面推荐；逐轮/逐步的上下文、缓存、模型和工具统计。[R1]
- 实验性“变更请求与工作树”：统一隔离工作树和代码审查入口，搜索文件树、逐文件浏览本地/PR diff，把选中代码与评论交给 Agent，跟踪检查和评审状态。[R1]

### 2.3 模型、缓存、后台工作与调度

- 模型选择器改善已配置项筛选、排序和自定义项保留；不支持后加 system 的 pi-ai 模型将后续 system 留在原位作 reminder，而非移动到前缀。[R1]
- Web Search 给模型的长摘要默认每来源最多 **800 字符**，UI 卡片仍显示短摘要；Auto 审核连续工具调用改善历史缓存；后台完成通知携带小输出，减少已读输出和子代理收尾的重复通知；减少等子代理时 sleep/poll 的指引。[R1]
- 调度改为统一 Host 级管理，可手建、编辑、从预填 prompt 创建，保留草稿/冲突复核，选择复用或新建 Session。[R1]
- 远程 WebSocket 默认压缩，可用 `websocketCompression` 关闭；静态资源 ETag/304；减少会话更新重复发布和流式拼装成本。这些是官方性能声明，不是本次基准测量。[R1]

### 2.4 与插件行为相关的修复

- 全局与项目指令各有独立 `maxBytes` 预算，两链总量可达原先设置的两倍；切换更小上下文模型时先用旧模型压缩，失败则停止切换并保留原 header；system prompt 没变时保留前缀缓存；pi-ai 图片数量超限时省略最早图片继续请求；Gemini OpenAI-compatible 工具思考签名回放修复。[R1]
- preset 往返后不再丢失委派工具，并遵守当前 Agent 限制；普通 fork 保持独立，不误作子代理；旧子代理描述历史可打开/搜索；加载更早的已压缩历史后不再卡住后续聊天加载/更新。[R1]
- 用户插话会立刻结束 `job_output` 等待并返回当前输出，后台任务继续；Web 可继续 blocked goal，但已耗尽轮数时须提高上限；`sdk-minimal` 在模型/工具前保存恢复记录，保存失败阻断动作。[R1]
- 不再因退出把 Auto 权限变成 Full access；无凭据不暴露相应 Search/Fetch；OpenCode Auto 审核请求附 Session 身份/用途；跳过问题不会被当作授权或重复询问。[R1]
- 本地工具开头 `~` 展开、运行时 cwd 解析相对文件链接、Windows Markdown 路径反斜杠、整轮交付/写入文件引用修复；Git 插件 HTTPS 读取失败可回退 SSH，prepare 脚本走明确授权，项目按自身 ESM 规则解析；Windows admin/Sandbox 命令启动和桌面更新退出/清理修复。[R1]

## 3. 0.2.2-rc.2：能力与修复分组

本节除单独标记外，均为**【发布说明】**。[R2]

### 3.1 Forge、子代理与团队

- Forge 可按分支、提交、文件分类审阅，直接提交 GitHub review，同步 viewed-file 进度、更新分支；改进评论导航、窄屏、大 diff 与大仓工作树等待体验。[R2]
- 子代理具名、多层嵌套；每个 Session 可开关 AgentTeam，展示共享成员与任务；嵌套浏览以任务描述优先、逐层展开，读取失败可重试。**这是宿主 AgentTeam，不等同于本仓库插件的 Manager/Role/Judge 工作流。**[R2]
- Team 迁至统一具名子代理；SDK 可指定新 Session 的默认 Team，resume 保留原会话选择；发行配置关闭 interrupt 工具，需自定义恢复者按 preset 层级迁移。[R2] [G-INTERRUPT]

### 3.2 工具、模型、终端与 Web 扩展

- 模型重试条件、次数、等待可配置，临时失败后可“继续生成”而不发送新消息；原生 Gemini 提供方及推理档位；保存的 API Key 只显示掩码，整值替换/清除，不揭露旧完整值。[R2]
- Agent 使用的终端可在侧栏查看并由用户接管；经授权读取的用户终端内容会进入模型上下文与 Session 日志，授权与数据留存应一起评估。[R2]
- 更多只读工具可并发执行，返回仍按调用顺序；一次 `web_search` 默认上限为 **10 条查询、10 个来源**；插件可动态注册/移除 MCP server，查询状态、重启与探测。[R2]
- 按语言扩展代码块渲染，不匹配/渲染失败回退；可展示插件 index 的 Stars/npm 周下载量，但默认仍保留 index 顺序；Creator 指引统一到 `dsh-doc`。[R2]

### 3.3 聊天、历史、桌面与可诊断性

- 向上滚动自动加载更早历史且保阅读位置，保留手工重试；可展开查看 workspace instructions、skills 等模型上下文；resume/compact 后的当前运行上下文明确覆盖摘要内的旧信息；补丁回执折叠列文件并可打开。[R2] [G-CONTEXT]
- 文件名/路径搜索、排除/隐藏文件设置、插件与会话共享滚动区、菜单在缩放/平移下准确定位；goal 编辑/清除/暂停继续与 schedule 操作反馈；桌面可切 stable/dev 更新渠道。[R2]
- optional Web 插件激活失败不再阻断整个 Web（required 仍报错）；已启用但未加载显示 Not running 和原因，不能把“启用”直接当“运行”。[R2]

### 3.4 与恢复、压缩、派发相关的修复

- PTC 重复等待不再被同一子代理消息反复唤醒；取消/关闭遇局部错误仍正确中止、避免提前释放资源；消息提交/附件准备期间重试不再重复提交。[R2]
- 聊天 update 错误后历史/live 更新不再永久卡住；移除/替换工具后模型不再因旧工具状态拒绝请求；Anthropic Messages 前缀变化后省略失效的 signed thinking，降低 compact 后持续失败。[R2]
- 网关错误不再误报无效 API Key，按真实状态重试；用户目录的 DeepSeek endpoint 环境配置可启动（项目环境仍不能覆盖）；Linux 长后台进程不再拖住会话加载/新建；大 PDF、多 review thread、Inspector 近上限树快照稳定性修复。[R2]

## 4. 0.2.2-rc.3：新增范围很集中

### 4.1 实验性 DeepSeek App/Web 会话导入

【发布说明】从 DeepSeek App/网页导出历史并导入 DSH，可继续对话；安装包附带可选实验性 bundle，默认关闭，在插件页“更多”中开启。[R3] [D-IMPORT]

【官方指南】当前路径是浏览器上传 `deepseek_data-*.zip`，选择工作区；仅 owner 可导入，共享访客无按钮/权限。保留当前分支、标题/时间、思考、可恢复图片、搜索/网页卡片；并非完整复制官网所有分支、附件字节或 token 统计。重复导入产生重复会话，取消或后段失败前已写入的会话保留。[D-IMPORT]

【源码核实】服务配置默认 `maxSessions: 1000`、`maxUploadBytes: 512 * 1024 * 1024`、`maxEntryBytes: 256 * 1024 * 1024`、`maxTitleBytes: 80`；服务只有一个 active 导入槽位，卸载时取消并等待写入停止，`limits()` 拒绝非 owner。[S-IMPORT]

**已知限制值得注意：**整个 ZIP 在 Host 内存中；只支持目标导出结构和 ZIP 上传，不接受 Host 路径/解压目录；非图片文件与缺失图片可能只是没有字节的合成卡片；恢复后首个模型请求发送导入历史，不能期待首个请求复用旧缓存。官方 README 还公开说明同步解压的高压缩比忙等风险、重复本地文件头/部分写入、无事件引用图片残留等限制，因此不应把实验性导入宣传为无损、安全边界完备的迁移器。[D-IMPORT]

### 4.2 Windows 更新修复

【发布说明】修复 Windows 桌面应用内更新失败，以及更新后不能自动重新打开的问题。本次没有执行更新来验证该修复。[R3]

## 5. 显式 breaking changes、默认行为与运行配置

本表按“旧调用/旧行为是否明确失效或需迁移”归类，不声称官方为每项都贴了 breaking 标签；配置/持久化变更和纯新增分开看。

| 范围 | 官方明确变化与应关注的迁移 | 证据等级与来源 |
|---|---|---|
| Node 运行时 | **Node ≥24.9**，不再支持 Node 22；npm、源码运行、Python SDK 的 node 模式受影响，桌面/内置可执行文件自带运行时。rc.5 根清单是 `^22.19.0 || >=24.0.0`，rc.1/rc.3 为 `>=24.9.0`。 | 源码核实清单 + 指南。[S-PKG5] [S-PKG3] [G-NODE] |
| 子代理模型工具 | `send_message` / `interrupt_agent` 的 `agent_id` 改为 **`agent`**，名称或 Session id 均可；`list_agents` 改为 `{name,status,description?}`；启动返回 activation 的 `name`，不再读取 `subagentId`。输入 `name` 可选，与返回值必有 `name` 不矛盾。 | 官方指南；宿主 API 具体改动由父代理审查。[G-NAMES] |
| 子代理/Team 持久化 | 新 catalog 写 v3；Team 任务新增可选 `ownerName`。新版本可读旧记录且不回填历史，旧版遇新记录拒绝/投影失败；先统一升级共享存储进程。不是一次统一外层日志格式升级。 | 官方持久化确认 + catalog 源码。[P-CATALOG] [P-TASK] [S-CATALOG] |
| 中断默认值 | base 与 Web standard/cordis/ptc 的 `tool-subagent-control.config.interrupt:false`；插件自身缺省仍为 true。消息/发现/等待与宿主中断 API 不等于被删除。Web 必须覆盖完整 preset 声明，顶层 Host 行不能改 preset 内子行；已有 Session 保留原 preset 修订。 | 指南 + base/standard 配置核实。[G-INTERRUPT] [S-BASE] [S-STANDARD] |
| 文件观察与补丁 | base `fs-observation-policy.disabled:true`，取消强制先读/外部修改检查；沙箱与 Review 不取消。需旧策略者显式设 `disabled:false`。`apply_patch` 新增但目标发行配置默认 **false**；不要照过时指南误写 true。 | rc.5/rc.3 配置对照 + 发布说明；指南冲突见第7节。[S-BASE-OLD] [S-BASE] [S-STANDARD] [G-FS] [R1] |
| Search 提供方/计费 | `web.searchProvider` 从 `deepseek-official` 改 `deepseek-search-api`；Fetch 默认仍 `http`。Search 从辅助模型 token 费用变为 Search API 费用。Exa/Perplexity 可选包移除，旧包行和 provider 名失效。 | 配置核实默认值 + 官方指南。[S-BASE-OLD] [S-BASE] [G-SEARCH] |
| Search/Fetch 凭据 | `searchBilling` / `fetchBilling` 为 `auto`（默认）/`account`/`api-key`；auto 可在非 DeepSeek 会话无 key 时回退登录账号；显式能力 endpoint/key 优先。Search API 默认可把最近用户提示前128字符作为 `ori_question`，不需要时 `web-deepseek-api.sendOriginalQuestion:false`。 | 官方指南；属于费用/数据流决策，不代替实际账单核查。[G-BILLING] [G-SEARCH] |
| HTTP Fetch 网络边界 | 不再拒绝非公网地址，可访问内网/本机，部署自行限制网络。匿名不携浏览器 cookie/环境凭据，同源重定向限制仍在。 | 发布说明 + provider 直接使用 undici 和明确内网/本机能力描述；未进行内网请求。[R1] [S-HTTP] |
| Worktree 归档 | `retainOnArchive:false`，归档默认尝试清理新记录、干净且未被未归档 Session 引用等合格目录，保留分支/提交。旧无创建事件目录不扫描；ignored 文件及 Git 不报告的 skip-worktree/assume-unchanged 修改不保目录。保留目录需开启 retain 或锁定。 | 指南 + 源码默认核实。[G-ARCHIVE] [S-WORKTREE] |
| Forge 旧配置 | 独立 `@deepseek-ai/dsh-experimental-tool-worktree` 从 `dsh.profile.bundles` 移除；归档服务配置 `forge-worktree` → `worktree`，`optional-forge-panel` → `forge-panel`。 | 发布说明 + 指南。[R1] [G-ARCHIVE] |
| 模型容量/选择 | 未在配置/目录声明容量的 pi-ai 模型回退从262144/32768升至十进制1000000/128000；小端点显式设 `defaultContextWindow` / `defaultMaxTokens` 或模型容量，免延迟压缩。输出回退不自动变成 Harness 请求级 maxTokens。模型在 prompt/pre-step 前锁定，插件通过 `agent.model`，不再靠 `agent/request` 改路由。 | 指南 + 发布说明；不是所有模型都变1M。[G-CAPACITY] [R1] |
| 工具/PTC 配置与控制 | 条件工具解析/执行准入和提示词组装需迁；native/PTC 拆成 Agent-scope executor，旧 `tools.mode`、`DSH_TOOLS_MODE` 改配置 overlay；birpc 控制，SSH helper 协议2→3，自部署 bootstrap/helper 随 Host 升。调用方取消 `run_code` 分类从 `CODE_RUN_FAILED` 改 `ABORTED`。 | 发布说明；不在此重复父代理 API 审查。[R1] |
| PTC 执行与预算 | VM Script 新模式支持顶层 await、动态 import、最终表达式，脚本顶层不支持 return/using；默认仍 per-call。目标 NodeConfig：`executionMode:'per-call'`、`scriptPersistence:false`、timeout 120000、maxTimeout 600000、stopGrace 3000ms。elapsed 包含嵌套工具/审批。保留模式超时/取消不保证总清空，见第7节。 | config/execution/worker 源码核实 + 指南。[S-PTC-CONFIG] [S-PTC-EXEC] [S-PTC-WORKER] [G-PTC] |
| Session 集成 | 独立 Session snapshot/event-log/runtime/projection 入口；Store 托管 Session 宣告结束后才可写，`session/created` 监听器不应追加；setup/agent 创建与清理顺序调整；投影注册异步且需保留句柄。`Session.append` 新增批量元组重载，单事件调用仍可用，替代实现/包装函数必须兼容两种。 | 发布说明 + 生命周期/append 指南。[R1] [R2] [G-STORE] [G-APPEND] |
| Office/安全边界 | 旧 office-render/recalculate/export-pdf 技能迁原生工具；移除 skill-office node/cli、旧CLI环境变量，`DSH_BUNDLED_PRIMARY_RUNTIME` → `DSH_PRIMARY_RUNTIME`；自定义 composition/保存过的 preset 可能须补 tool-office。解析在 Host 进程，具 Host 用户权限，不受 shell/PTC 沙箱约束。 | 官方指南；不因文件输入被授权就推定解析受沙箱保护。[G-OFFICE] |
| 其他集成 | official-bundles 导入移至 `@deepseek-ai/dsh-official-bundles`；自定义 markets→indexes；Creator旧技能→dsh-doc；工具错误类型/代码需适配；Stagehand自动发现，旧 extensionId无效；LiveShare旧授权重配且PTC可越分享目录；Windows额外目录授权只扩文件工具不扩终端/PTC。 | 明确发布迁移声明，未逐项源码验证。[R1] [R2] |

依赖升级还包括 rc.1 的 Cordis Core4.1/Loader1.1/Include1.1 与 pi-ai1.3，以及 rc.2 的 Zod4.6.6、Stagehand4.4；完整工具参数若已完成但格式非法，pi-ai 将在执行任何工具前终止响应。它们可能改变错误处理与集成前提，不能以依赖“只是升级”忽略。[R1] [R2]

## 6. 与本插件可能有关的影响面（不代替 API 审查）

| 领域 | 应关注的宿主变化 | 研究侧建议核查，不代表已复现缺陷 |
|---|---|---|
| Session 创建/冷恢复/结算 | Store写入时机、setup事件进入live订阅、Agent查找时机、dispose/取消资源顺序、append批量与异步Projection。[R1] [R2] [G-STORE] [G-APPEND] | 现有 session/event 监听、cold continuation、失败setup后的resume、终局后drain不能只做编译验证。 |
| Continuable子代理/Team | 名称与catalog v3、工具参数/结果、列表形状、默认interrupt关闭、preset修订保留、PTC消息去重。[G-NAMES] [P-CATALOG] [G-INTERRUPT] [R2] | 父子会话复用、Judge只读身份、跨节点消息、后代drain、旧日志/新日志与降级边界分别验证；宿主AgentTeam不自动替代插件模型。 |
| Compact/模型/缓存 | 小上下文切换先用旧模型compact，失败停切；pi-ai未知容量回退；当前runtime reminder覆盖摘要旧信息；Anthropic signed thinking前缀失效处理。[R1] [R2] [G-CAPACITY] [G-CONTEXT] | 核查模型切换及边界compact所选实际模型、容量、冷恢复提醒是否反映当前规则，别仅看摘要里的旧环境。 |
| 工具/PTC/错误 | 动态工具生效时机、Agent-scope executor、ABORTED、elapsed预算/保留状态、只读并发但有序返回。[R1] [R2] [S-PTC-WORKER] | 别依赖工具串行完成次序、旧取消code或“超时等于回滚”；工具定义可见与执行准入应一致。 |
| Web插件/监控 | 统一菜单、设置图标、代码块renderer、动态MCP、optional失败不阻启动、Not running状态、开发者统计、日志/历史更新修复。[R1] [R2] | 监控页面是否实际挂载、optional激活故障是否被正确呈现、停用/重载后清理、冷历史和live更新都要单独看；启用开关不是健康证明。 |
| 运行策略/数据 | Node24.9、默认关闭观察策略、Search费用与ori_question、worktree归档、Office/Fetch网络与解析边界。[G-NODE] [S-BASE] [G-SEARCH] [G-ARCHIVE] [G-OFFICE] [S-HTTP] | 这些属于运维/安全选择，研究稿不自动改用户配置；特别防范归档后目录/ignored文件被清理与新事件影响回退。 |

## 7. 证据冲突、限制与尚未证明的事

1. **apply_patch 指南过时。**[G-FS] 写 base/standard 默认 true；实际 rc.3 [base配置][S-BASE]、[standard配置][S-STANDARD] 都明确 `applyPatch:false`，rc.1 [发布说明][R1] 也称默认关闭。结论以源码为准。
2. **PTC“超时一定清空”不可概括。** rc.2 发布说明称总时限超限终止并清保留状态；目标 [worker代码][S-PTC-WORKER] 对 timeout/abort 先协作撤销，成功确认可保留变量，失败/阻塞则终止清空；[指南][G-PTC]同样说明默认 stopGraceMs3000、之前副作用不回滚。外层工具预算或显式 reset 仍可能清空；本次没有运行完整外层链路，因此只确认不能把所有超时/取消都视为清空/回滚。
3. **源码注释也可能陈旧。**base配置里仍有“匿名Fetch仅公网”的旧注释；实际 [HTTP provider][S-HTTP] 明确描述可达内网/本机并经普通 undici dispatcher 请求，符合 release 变更。部署网络边界不能依赖该旧注释。[S-BASE] [R1]
4. **版本目录名不能当引入时间。**目标tag部分升级指南放在 `v0.2.1-rc.2` 目录，实际内容解释rc.1发布声明中的变化；本报告依据rc.5/rc.3清单/配置对照与Release划定跨度，不以指南目录名宣称本机rc.2已经具备新行为。[S-PKG5] [S-PKG3] [R1]
5. **不是穷尽逐行diff。**官方compare REST返回4197 commits，但单响应只给250 commits及300个文件，不能据此作完整源码变更清单。本稿以完整Release正文、目标升级指南和针对性源码核实为依据；没有声称每条Release都已源码证明。[COMPARE]
6. **未证明本插件能直接升级，也未证明可无损回退。**无目标版本typecheck、单元/真实Host/浏览器/性能/迁移实测；官方持久化确认里的测试是上游自述，不是本次重跑。最终兼容性结论须结合父代理审查及后续另行授权的验证。[P-CATALOG] [P-TASK]
7. 中英Release有细小差异：rc.1英文official-bundles一条截断，采用完整中文；alpha.3英文额外列定时任务编辑修复，已补入第1节，不因中文缺项判其不存在。[R1] [RA3]

## 8. 本机基线核实

| 对象 | 本次读到的真实版本 | 证据 |
|---|---|---|
| 全局安装的 DSH | `0.2.1-rc.5` | 安装目录的包清单；不把源码 checkout 当成正在运行的产物。 |
| 本机宿主源码 checkout | `dsh-v0.2.1-rc.2` | `D:\project\github\deepseek-harness` 的 `git describe --tags --exact-match HEAD`；获取目标 tag 后仍停留在原 HEAD、工作树干净。 |
| 当前插件版本与宿主开发依赖 | `0.2.1-rc.2` | [插件清单](<D:/project/my/dsh-workflow-plugins/package.json#L45-L84>)。 |
| 本机 Node | `v24.16.0` | `node --version`；满足目标 `>=24.9.0`，本机不是 Node 版本阻断。 |

因此用户所述“当前基于 rc.5”只对应全局安装版本；插件类型/本地测试基线与源码 checkout 实际仍是 rc.2。本报告按请求比较 rc.5→rc.3 的发布能力，同时用**当前插件源码**审查目标 API，不假定插件已适配 rc.5 的所有 API。

[打包脚本](<D:/project/my/dsh-workflow-plugins/scripts/deploy-web.mjs#L1-L49>)只保留 yaml/zod 等运行依赖，宿主包通过 profile fallback 使用 DSH 同一实例；开发依赖钉在旧版不会保护已部署插件免受全局宿主升级影响，也不应把宿主包移入 runtime dependencies 来掩盖冲突。

## 9. 当前插件确定不兼容：五处接口阻断

**结论：不能原样直接升级运行。**前四项已通过当前插件和目标 tag 逐项对照；第五项另用当前纯函数跑了隔离行为探针。它们不代表已穷尽全部差异，但第一项已足以否定直接兼容。

| 项 | 当前插件调用点 | 目标变化及后果 |
|---|---|---|
| 1. 模块加载失败 | [host.ts:14](<D:/project/my/dsh-workflow-plugins/src/plugin/host.ts#L14>) 导入 `@deepseek-ai/dsh-subagent/internal`，派发依赖 `queueHostSubagentPrompt`。 | 目标包删除 `./internal` export 及对应实现。[S-SUB-PKG] Node 解析报 `ERR_PACKAGE_PATH_NOT_EXPORTED`；插件入口静态导入 host，故不是只坏某个按钮，而是无法正常加载。 |
| 2. Actor/Judge 启动参数失配 | [host.ts:467–480](<D:/project/my/dsh-workflow-plugins/src/plugin/host.ts#L467-L480>)、[host.ts:511–523](<D:/project/my/dsh-workflow-plugins/src/plugin/host.ts#L511-L523>) 仍传 `{ provider, label, request: { parent, prompt, ... } }`。 | 新 `SubagentActivationSpec` 扁平继承启动字段，`startActivation` 直接访问 `spec.parent.id`。[S-SUB-TYPES] [S-SUB-INDEX] 更新类型会报错；旧编译产物仍把 parent 放在 request 中，修好导入后也不能正常启动。输入 `name` 可选，不是此处阻断原因。 |
| 3. 角色与 Judge 回收 API 被删 | [host.ts:279–280](<D:/project/my/dsh-workflow-plugins/src/plugin/host.ts#L279-L280>) 调用 `subagents.drainChildren(parent, childIds)`。 | 该方法在目标已删除；现有 `drainDescendants(parents)` 是按祖先整树 drain，不是按选定 childIds。[S-SUB-INDEX] 不能机械改名，否则可能回收同 Manager 下不应动的其他参与者；必须守住 Judge 不在自己的 claim turn 内 drain 的约束。 |
| 4. 模型覆盖机制失效 | [host.ts:194–223](<D:/project/my/dsh-workflow-plugins/src/plugin/host.ts#L194-L223>) 使用 `ModelSelectionRef.current/assembled` 与 `installModelSelection(agent.ctx, ref)`。 | 目标移除该 ref 类型，安装函数不再消费 ref；新入口为 `agent.model.current()/select(...)`。[S-MODEL] [S-MODEL-TYPES] 不只是删类型：旧 ref 赋值不再控制真实请求，需要恢复 warm/cold 派发前的准确选模时序。 |
| 5. PTC 工具调用身份绑定失败 | [turnbind.ts:101–110](<D:/project/my/dsh-workflow-plugins/src/plugin/turnbind.ts#L101-L110>) 只认 `tool/code-dispatch-start`，并校验 subCallId/rootCallId。 | 目标事件改为 `tool/ptc-dispatch-start`。[S-EVENTS] 当前纯函数对新事件返回 undefined，无法证明调用归属，依赖此 lease/turn 绑定的 Actor/Judge 工具路径会 fail-closed。native 工具调用不受这个事件名变更直接影响。不能用跳过身份校验来修复。 |

迁移提醒：新公开 `sendMessage` 是模型署名的 **steer**，旧私有入口是宿主自定义 source 的 **queue**；二者并非等价替换。[S-SUB-INDEX] 必须继续核对派发接受回执 messageId、冷恢复 setup、结果结算与取消/drain 的所有权，而不是只让 TypeScript 通过。

### 9.1 非硬阻断与条件性 UI 风险

- [工具定义](<D:/project/my/dsh-workflow-plugins/src/tools/tools.ts#L95-L98>)已经提供 string schema/render，execute 返回 canonical 字符串，并使用 `concludeTurn()`；本次没有把“工具契约有变化”误报成当前插件缺少 output。[S-TOOLS]
- [监控入口](<D:/project/my/dsh-workflow-plugins/web-client/src/index.js#L71-L90>)动态等待 `betterSidebar`，并非原生右侧栏。目标原生服务是 `sidebarRightTabs`/`sidebarRight`，还需 pane slot 两阶段注册。[S-SIDEBAR] **若升级后不再提供 better-sidebar，监控 tab 会静默缺席**；这不等于编辑器或后端因 UI 本身启动失败。本次没有验证第三方 better-sidebar 在新宿主是否可继续运行。
- [空会话激活](<D:/project/my/dsh-workflow-plugins/src/commands/dsh-flow.ts#L70-L83>)依赖 `cachedSnapshot` 的 blank hint；目标保留 API，但明确 deprecated，可能缺 key，不应作业务决策。[S-PROJECTION] 当前有 seq 兜底，尚不足以证明已坏，列为迁移回归点而非第六处已证实阻断。

### 9.2 本次实际运行了什么

1. 在目标 tag 隔离归档的 subagent 包目录用 Node `import.meta.resolve('@deepseek-ai/dsh-subagent/internal')` 解析：**得到预期 `ERR_PACKAGE_PATH_NOT_EXPORTED`**。这是 package exports 解析验证，不是启动完整新宿主。
2. `node .scratch/dsh-022-review/turnbind-probe.mjs`：同一组合成 Session 事件，旧 `tool/code-dispatch-start` 能找到派发消息；换成目标 `tool/ptc-dispatch-start` 后返回 undefined；断言通过。**未使用真实 Session、未派发模型、未修改生产逻辑。**
3. 未切换依赖到 rc.3，未运行目标 typecheck、verify、real-host 或浏览器验收。当前旧依赖下跑绿不能作为新版本验收证据。

## 10. 建议的升级顺序与验收门槛

1. **先保留现用宿主，不在正在工作的实例上直接升级。**获取目标源码不等于切换 checkout；本次只获取指定 tag 并归档比对。后续在隔离分支/目录和独立 DSH home 中统一 rc.3 的开发依赖与测试宿主，避免 rc.2 类型配 rc.3 运行的混合假象。
2. **先迁移适配层和安全边界，不重写整个 engine。**至少覆盖五项已确认阻断，保留派发 source/queue、精确子级 drain、模型 warm/cold 应用时机、PTC lease 证明；再决定保留第三方 sidebar 还是接原生 sidebar。
3. **验证目标版本而非旧包。**先目标 typecheck/build，再 `pnpm run verify`；单独运行 `pnpm run test:real-host` 并确认解析的 DSH 包确实为 rc.3。现有真实宿主测试含 A30 冷复用/compact/Judge/interrupt-resume 和模型 warm/cold 等场景，迁移还应新增 PTC 事件、选定子级 drain、目标 sidebar 的回归。测试 TypeScript 文件不在 src-only typecheck 范围内，不能只改生产代码忽略 fixtures/假宿主。
4. **切换前停共享存储进程并备份。**备份配置/profile、完整 Session 数据与插件 workflow SQLite（停写或用正确快照，不能随意只复制正在 WAL 写入的主库）；同一存储使用的宿主一起升级。回退方案是旧程序 **加升级前的数据快照**，不是只降 npm 版本。先用副本验证旧会话读取、目标写入和回退边界，再对真实 home 做切换。
5. **部署和重启另行执行。**这次仅回答功能变化与兼容性；尚未获本轮实施升级指令，不自动修改源码、锁文件、用户 profile、服务或版本说明。

## 11. 一手来源索引

### 本插件兼容审查的目标 tag 源码

[S-SUB-PKG]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/subagent/package.json
[S-SUB-TYPES]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/subagent/src/types.ts#L29-L46
[S-SUB-INDEX]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/subagent/subagent/src/index.ts#L252-L408
[S-MODEL]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/core/agent/src/model-selection.ts
[S-MODEL-TYPES]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/core/agent/src/runtime-types.ts#L53-L72
[S-EVENTS]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/core/session/src/known-event-types.ts
[S-TOOLS]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/core/tools/src/index.ts
[S-SIDEBAR]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/client/ui-sidebar-right/src/client/index.ts#L91-L97
[S-PROJECTION]: https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.3/packages/session/session-projection/src/index.ts#L530-L543

### 官方发布与tag

[R5]: https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.1-rc.5
[R1]: https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.1
[R2]: https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.2
[R3]: https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.3
[RA3]: https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-alpha.3
[R5-API]: https://api.github.com/repos/deepseek-ai/deepseek-harness/releases/tags/dsh-v0.2.1-rc.5
[R1-API]: https://api.github.com/repos/deepseek-ai/deepseek-harness/releases/tags/dsh-v0.2.2-rc.1
[R2-API]: https://api.github.com/repos/deepseek-ai/deepseek-harness/releases/tags/dsh-v0.2.2-rc.2
[R3-API]: https://api.github.com/repos/deepseek-ai/deepseek-harness/releases/tags/dsh-v0.2.2-rc.3
[META]: https://api.github.com/repos/deepseek-ai/deepseek-harness/releases?per_page=20
[TAG5]: https://api.github.com/repos/deepseek-ai/deepseek-harness/git/ref/tags/dsh-v0.2.1-rc.5
[TAG3]: https://api.github.com/repos/deepseek-ai/deepseek-harness/git/ref/tags/dsh-v0.2.2-rc.3
[COMPARE]: https://api.github.com/repos/deepseek-ai/deepseek-harness/compare/dsh-v0.2.1-rc.5...dsh-v0.2.2-rc.3

### 官方目标tag指南与持久化记录

[G-NODE]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.1-rc.2/node-24/guide.zh.md
[G-NAMES]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-alpha.3/subagent-names/guide.zh.md
[G-INTERRUPT]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-rc.1/subagent-interrupt-default/guide.zh.md
[G-FS]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-alpha.2/fs-observation-policy-default-off/guide.zh.md
[G-SEARCH]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-alpha.2/web-search-default-provider/guide.zh.md
[G-BILLING]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-rc.1/web-search-billing/guide.zh.md
[G-ARCHIVE]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-rc.1/archive-worktrees/guide.zh.md
[G-CAPACITY]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.1-rc.2/pi-ai-default-capacities/guide.zh.md
[G-PTC]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-alpha.2/retained-ptc-timeout/guide.zh.md
[G-STORE]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.1-rc.2/session-store-writes/guide.zh.md
[G-APPEND]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-rc.1/session-append-overloads/guide.zh.md
[G-CONTEXT]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-rc.1/runtime-context-reminders/guide.zh.md
[G-OFFICE]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/upgrade-guide/v0.2.2-alpha.3/office-operation-tools/guide.zh.md
[P-CATALOG]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/persistence-changes/2026-11-02-subagent-catalog-names.zh.md
[P-TASK]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/docs/persistence-changes/2026-11-02-team-task-owner-names.zh.md
[D-IMPORT]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/experimental/deepseek-chat-import/README.zh.md

### 实际读取核实的tag源码/配置

[S-PKG5]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.1-rc.5/package.json
[S-PKG3]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/package.json
[S-BASE-OLD]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.1-rc.5/packages/bundle/base/cordis.patch.yml
[S-BASE]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/bundle/base/cordis.patch.yml
[S-STANDARD]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/bundle/web-app/presets/standard.patch.yml
[S-CATALOG]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/subagent/subagent/src/catalog.ts
[S-IMPORT]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/experimental/deepseek-chat-import/src/index.ts
[S-PTC-CONFIG]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/ptc-runtime/ptc-runtime-node/src/config.ts
[S-PTC-EXEC]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/ptc-runtime/ptc-runtime-node/src/execution.ts
[S-PTC-WORKER]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/ptc-runtime/ptc-runtime-node/src/worker.ts
[S-HTTP]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/web/web-fetch-http/src/provider.ts
[S-WORKTREE]: https://raw.githubusercontent.com/deepseek-ai/deepseek-harness/dsh-v0.2.2-rc.3/packages/experimental/worktree/src/index.ts
