# 17｜会话运行与实时同步

发送分为受理和执行两步。受理后通过事件查看进度，断线后先核对历史，避免重复发送。

[创建、打开和关闭](#创建打开和关闭) · [订阅及心跳](#订阅及心跳) · [关联与断线](#关联与断线) · [受理与防重](#受理与防重) · [纠正与中断](#纠正与中断) · [单轮统计](#单轮统计) · [失败与恢复](#失败与恢复) · [删除与并发](#删除与并发)

## 功能与验收标准

未单独标注的项目均待复验。

### 创建、打开和关闭

`PSES-001/007/009、SCONN-001`

- 同一创建键和载荷只产生一条记录，变更载荷会被拒绝。
- 关闭只释放连接，重开恢复原生身份，不重复追加模型配置。

### 订阅及心跳

`PSES-008、PUSH-001/002、SCONN-002`

- 同时打开两个页面，各自响应心跳。同一页面在当前同步任务内安装后立即撤销的订阅不发起 open，保留的订阅独立获取租约。
- PSES-007、PUSH-002 开发模式首次收到非空项目会话列表时，按 [04](04-api.md) 并行预热打开会话所需路由。每次页面加载最多一组，重复订阅和列表更新不重复触发。工作区在首次收到非空目录时独立预热共用路由，每次页面加载最多一次，工作区会话列表和会话打开、事件、助手共用该路由。预热失败或尚未完成均不阻止选择会话，生产环境不预热。
- 项目会话的 runtime、events 和 assistant 路由只在处理请求时加载服务装配模块，复用现有服务单例。Next.js 开发模式检查动态路由参数时不通过这些入口加载 Pi SDK。保持原有归属检查、租约、订阅、助手选择和错误返回。
- PSES-007、PUSH-002 恢复时已落盘且内容未变的原生文件不重复写入。每次读取仍核验文件身份、完整性及与活动句柄的一致性，复用本次校验得到的全树及标签，活动叶子以句柄为准。恢复后两秒内首次读取可复用该句柄刚校验的树，须重新稳定读取文件、核对归属和全部字节，变化时重新解析校验。读取或过期后释放缓存。快照推送复用本次序列化结果。
- 切换资源后停止旧订阅，按身份合并快照与增量，不轮询列表。

### 关联与断线

`SSE-001、PSES-020、OPT-015`

- 乱序收到 `entry_link` 和快照时，消息只显示一次；消息流中途断线或切后台，恢复连接后补齐断线期间的原生关联，旧临时正文及工具节点被对应历史替换。
- 错误、重试及后续新消息中，临时消息的正文和工具过程使用同一定位及原生关联；不能将旧正文追加到新一轮末尾。未确认关联的终态临时消息明确标记，不能按文字删除真实历史。
- 断链后提示刷新，旧事件不写入新会话。
- PUSH-001、PUSH-002：删除提交后停止已删除目标的共享快照，保留无关资源同步和真实错误。主动切换会话时在对话区内过渡，目标历史及参考文件就绪、加载失败或选择取消后结束，旧会话事件不能提前结束新的等待。

### 受理与防重

`INPUT-GUARD-001、PSES-005`

- 快速重复提交只执行一次。
- 租约失效或冲突时明确报错，计时诊断不改变结果。

### 纠正与中断

`PSES-029、OPT-003`

- 运行中提交纯文本，只加入当前轮队列。
- 停止按钮和未被浮窗消费的 Esc 可中断回复。输入法组合时不触发。

### 单轮统计

`RUN-001/002/003`

- 按原生 `usage` 汇总同一轮的助手节点。
- 切回会话不重复计数，用量缺失时不编造数值。

### 失败与恢复

`MODEL-FAIL-001、IMG-FAIL-001`

- 失败时保留原始错误和已有记录。
- 不支持图片时拒绝请求，不擅自删图或重发。

### 删除与并发

`PSES-012、DEL-001`

- 运行或压缩时先阻止新操作，等待旧操作结束后再删除目标行。
- 写入失败回滚，项目文件和 Pi 历史保持不变。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/application/project-session-service.ts](../src/application/project-session-service.ts)
- [src/application/session-execution-service.ts](../src/application/session-execution-service.ts)
- [src/application/session-events.ts](../src/application/session-events.ts)
- [web/api/application-events.ts](../web/api/application-events.ts)
- [web/workspace/conversation/use-session-tree.ts](../web/workspace/conversation/use-session-tree.ts)

可用于核对接口的现有文件（本轮未执行）

- [session-input-guard-api.test.cjs](../tests/session-input-guard-api.test.cjs)
- [session-steer-api.test.cjs](../tests/session-steer-api.test.cjs)
- [application-events-api.test.cjs](../tests/application-events-api.test.cjs)
- [session-entry-link-api.test.cjs](../tests/session-entry-link-api.test.cjs)
- [session-run-metrics-api.test.cjs](../tests/session-run-metrics-api.test.cjs)
- [project-journal-retirement-api.test.cjs](../tests/project-journal-retirement-api.test.cjs)

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 请求与副作用

<details>
<summary>展开详细规则</summary>

| 阶段 | 调用 | 可观察结果 |
| --- | --- | --- |
| 选择会话 | `POST runtime/open`、`GET events` | 取得租约，按连接响应心跳。共享资源通过 `/api/events` 推送快照 |
| 正常发送 | `POST messages` | 受理后由同一 Pi 会话执行，受理回执与最终回答分别核对 |
| 运行中调整 | `POST steer`、`POST interrupt` | 纠正进入队列，停止调用中断。收到队列回执不代表已消费 |
| 释放与恢复 | `POST runtime/close`、`POST restore` | 释放页面连接，恢复按原生引用执行。旧 `recover` 入口返回 404 |
| 删除 | `DELETE` 所属会话 | 成功移除业务行，SQL 失败不伪造删除成功 |

- 独立项目和工作区分别由 [项目分派](../src/shared/protocol/project-session-api.server.ts) 与 [工作区分派](../src/shared/protocol/workspace-api.server.ts) 处理。
- 详细的入参、租约、事务和错误分别见 04 和 06。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

**INPUT-GUARD-001**

- 修复日志退役后的输入保护。

**验收**

- 页面按21立即限制发送准备/模型/清空/压缩和配置的冲突入口，回答中允许文字纠正，草稿可编辑且请求失败保留文字/附件，切换隔离晚响应。
- API按03准备阶段互斥、同键等待实际接受、准备及执行失败不返回假成功。
- 保护只用前端当前请求和服务端进程内互斥，不读写操作日志，不迁移历史。状态：代码已修复。
- tests/session-input-guard-api.test.cjs新增6项application API场景，覆盖两范围准备互斥、同键等待/冲突、准备失败与执行失败回执及新键继续。
- 连同tests/session-steer-api.test.cjs
  - tests/session-clear-context-api.test.cjs
  - tests/workspace-model-recovery.test.cjs
  - tests/project-journal-retirement-api.test.cjs共26项通过。
- 类型检查与git diff --check通过。
- 接口验证仅临时库和受控Runtime，无用户数据库/历史改写。
- 随后生产构建通过，按用户授权直接更新213 /home/pi-web且不创建备份，Build ID vKoLtQMAFDEZlUmIiXqW8。
- PM2 pi-web online，登录页、auth/session及静态资源200，匿名tools 401。
- 运行数据/配置目录保留，无迁移。
- 部署包含操作日志整体退役及本次输入保护。
- 未运行浏览器，页面业务交互仍待浏览器验收。

**OPERATION-JOURNAL-REMOVE-001（用户明确要求全仓库清理）**

- 删除项目与Workspace操作证据日志实现及所有调用，移除派生未知状态和人工核对门禁。
- 保留Pi原生历史、SQL、租约及互斥，不改历史数据。

**验收**

- 损坏旧日志不影响操作；新动作无日志写入；恢复接口404。
- 当前进程去重、归属及租约互斥正确；本轮边界仅内存。
- 实现与定向API验证完成：13个API文件共53项通过，分别为tests/project-journal-retirement-api.test.cjs
  - tests/session-steer-api.test.cjs
  - tests/session-clear-context-api.test.cjs
  - tests/session-file-changes-api.test.cjs
  - tests/workspace-model-recovery.test.cjs
  - tests/workspace-session-api.test.cjs
  - tests/session-run-metrics-api.test.cjs
  - tests/model-request-failure-api.test.cjs
  - tests/guest-sessions-api.test.cjs
  - tests/guest-bash-api.test.cjs
  - tests/session-open-default-model-api.test.cjs
  - tests/session-preview-api.test.cjs及tests/application-events-api.test.cjs。
- 覆盖上述验收条件、Pi身份及完整历史保留、访客隔离、删除等待、预览与SSE回归。
- 类型检查及差异检查通过。
- src/web检索旧日志模块、读写适配器及调用无匹配。
- 仅临时数据库与受控Runtime，不改用户库或历史。
- 未构建、部署或浏览器验收。

**MODEL-FAIL-001**

- 失败保留原错误和原生历史，不自动重发。
- 独立项目已按OPERATION-JOURNAL-REMOVE-001移除持久操作证据及未知门禁，模型许可仅按实际连接与运行互斥判断。
- 历史日志验收规则退役。

**IMG-FAIL-001**

- 图片能力拒绝显示具体提示，保留原生历史，不忽略图片或自动重试。
- 独立项目不记录failed/unknown操作状态。
- Workspace收尾见06。

**SCONN-002请求生命周期修复**

- 工具与助手初始读取避免StrictMode立即取消。
- 助手只随会话打开/context_changed读取，普通节点不触发重读。
- 共享SSE旧订阅替换期间不误触发断链，服务端资源读取让出事件循环，真实断流仍按OPT-015处理。
- GET tools跨模块领域错误保留原状态码。状态：代码接入。
- tests/tools-catalog-errors-api.test.cjs（工具接口跨模块401/403/503及真实组装失败）
  - tests/application-events-api.test.cjs（9项，共享SSE隔离/完整快照/串行合并/逐资源让出与取消清理）
  - tests/session-preview-api.test.cjs（两范围列表预览）合计12项API测试通过，npm run typecheck及git diff --check通过。
- 本地无Cookie GET /api/tools实测由错误503恢复为401（约15ms）。
- 不代表已登录浏览器请求验收。
- Safari主动取消及真实断流待复验，未构建或部署。
- 无SQL或历史迁移。

- SCONN-001（已实现，定向验收通过）：Session只显示打开/关闭，可关闭后重开同一Pi身份。
- 历史ended_at不再终止使用，DELETE实际删除记录。
- 打开后的状态与进度由事件驱动，无定时轮询。
- 覆盖旧已结束记录重开、连接开闭/租约、订阅初始快照竞态、消息/压缩终态、用户关闭不自动重连、真实删除及跨会话晚事件隔离。
- 只用临时库、受控Runtime及最小DOM验证，不改用户历史库。

**SCONN-001验收记录**

- 新增tests/session-connection-contract.test.cjs（4项：两类会话历史记录重开/关闭不写SQL/DELETE、关闭互斥与失败保留租约、SSE初始活动快照与明确关闭）和tests/session-event-state.test.cjs（1项：事件驱动进度、主动关闭不重连、晚事件隔离）。
- 相关tests/project-session-lifecycle.test.cjs、project-session-model-contract.test.cjs、session-subscription.test.cjs、session-subscription-client.test.cjs、session-presence.test.cjs、workspace-model-recovery.test.cjs、pi-context.test.cjs、session-deletion.test.cjs、session-auxiliary-dialog.test.cjs均通过。
- 合计11文件33项。
- 最后关闭门禁及传输容错修改后，重跑connection/event-state/lifecycle/subscription/deletion五文件15项通过。
- 类型检查和git diff --check通过。
- 未执行真实模型或真实浏览器验收。

- **PSES-007 · 页面打开与 Pi 句柄生命周期**　选中项目 Session 时建立或恢复对应 Pi Session，展示其完整 Session Tree 和活动分支。
- 首次空会话可恢复身份及历史只读恢复须满足 `03` §5 的精确身份与只读边界，新增契约按 §15 定向验收。
- 发送复用已打开句柄并调用 prompt，不在发送时创建新 Session。
- 切离后空闲句柄释放；切换、断线或退出登录时，已受理会话继续运行，后台结束且无页面租约后释放。
- 重新打开连接同一会话；多页面、后台执行、事件竞态、断线、重启及失败按 `03` 处理。
- 不删除历史、不重复发送、不伪造完成，测试覆盖这些边界。

原记录状态　项目会话代码已接入；完整边界待验收

- **PSES-005 · 项目消息延迟诊断**　服务端按一次发送记录阶段耗时，区分 Pi 句柄复用/创建/恢复、prompt、首个 assistant 流事件、首段可见文本、首个工具活动和完成或失败。
- 另以流 turnId 关联服务端首段文字入队及完成事件、浏览器收到对应事件的时间，区分传输与生成延迟。
- 各端耗时各自基于单调时钟，跨端时钟可能不同。
- 不记录消息、思考、工具参数/结果、文件路径或密钥，不影响流和执行结果。

原记录状态　待验证

- **DEL-001 · 删除最高优先级与同步屏障**　两类会话在打开、运行、压缩、模型不可用及unknown时均可删除。
- 先阻止新操作、取消并等待旧操作终结，再释放句柄和删除目标行。
- 并发删除复用结果，完成后重复404。
- DELETE成功前不提前返回，页面全局屏障直到结束。
- 停止/SQL失败保留记录并明确报错。
- 原生历史及项目文件不删除。
- API验收覆盖抢占、并发、新操作阻断、失败释放和数据保留。

原记录状态　已实现；删除接口12项通过，真实浏览器待验

</details>

## PUSH-002｜消除会话事件触发的成对GET

<details>
<summary>展开详细规则</summary>

**验收**

- 两范围会话树和参考文件直接接收共享SSE原DTO。
- ready、原生追加/关联和终态不再由页面成对GET messages/context-files。
- `ready.activity` 以当前句柄和持久状态提供可用性与实际压缩活动。模型切换产生新句柄时，绑定原生事件后发布模型变更。图片活动与重连定位见 [08](08-conversation-images.md#工具与-api)。
- 节点变化不重读参考清单，清单成功变更才推送。
- 跨连接entry_link晚于树快照时仍按原生ID移除临时节点，不能丢失其他分支/内部节点/工具原文。
- 错误保留内容并阻止在快照未就绪时误发。
- 取消/切换隔离迟到数据。
- 接口验证初始及终态推送、引用变更、归属、失败/恢复、不随节点读取清单及完整原文；不改用户库或服务。

**状态**

- 接口及页面接入已修复，tests/application-events-api.test.cjs八项HTTP/SSE测试和tests/session-context-files-api.test.cjs五项接口测试通过，共13项。
- 新增验证两范围初始完整树、内部/工具原文及分支保留、终态用量更新、跨归属拒绝和Pi节点不重读参考清单、清单独立通知更新，回归租约/ETag/原子验证/运行中限制及连续发送持久参考语义。
- npm run typecheck与git diff --check通过。
- 临时库/受控Runtime，无用户数据库和服务改写。
- 跨连接临时节点到达顺序已按ID实现但未进行浏览器验收，未运行生产构建，不标记整体验收完成。

</details>

## PUSH-001｜全面取消页面业务轮询

<details>
<summary>展开详细规则</summary>

**验收**

- 目录、导航运行状态、已展开会话列表与14定义的提示词设置／生成状态使用共享SSE。
- 验证白名单、资源归属、初始快照、提交后推送、终态、并发通知合并及abort清理。
- 助手范围的当前证据见14 §15，不再引用退役项目规则与助手删除测试作为当前验收。
- 浏览器及生产构建未验收。

</details>

## SSE-001｜原生追加事件身份与树同步

<details>
<summary>展开详细规则</summary>

**验收**

- Pi恢复失败调用追加context_edit（replacement=null）时，events外层entryId等于payload.entry.id且temporaryId=null，原payload不改写。
- 共享hook同步messages，不新增待确认消息，完整树保留context_edit及失败目标。
- 相同规则适用于其他entry_appended，缺ID仍保留原兜底。
- 无新持久模型、路由、SQL或Pi调用。

**状态**

- 服务端身份转发与共享hook已修复。
- `tests/session-subscription.test.cjs`四项API测试通过，覆盖events真实SSE响应中的context_edit/其他原生追加节点身份、temporaryId=null、原payload保留及缺ID兜底，并回归订阅租约与断流释放。
- 使用受控事件，不访问用户数据库或真实模型。
- 两个改动TS文件的SWC语法检查与git diff --check通过。
- 未运行全量测试、生产构建或浏览器验收。
- 真实模型失败后的页面同步仍待浏览器验收。

</details>

## RUN-003｜耗时与本轮Token独立展示

<details>
<summary>展开详细规则</summary>

**仅变更现有统计投影**

- 耗时、本轮Token、会话累计各自显示，缺失项单独标不可用，不影响其余项。
- 运行中不使用上一轮用量。
- 空闲时快照无Token仍可使用messages.latestRunUsage。
- 无模型/API/持久化变化，复用WaitingIndicator。

**状态**

- 代码已接入，改动TSX的SWC语法检查及git diff --check通过。
- 仅耗时、仅Token、两者缺失及累计独立显示的浏览器验收待做。
- 无API/类型边界变化，未新增或运行测试文件、类型检查或生产构建。

</details>

## RUN-002｜切换会话恢复本轮统计

<details>
<summary>展开详细规则</summary>

- 替代RUN-001的重开不补发限制：服务进程globalThis共享最新轮快照，切换/重订阅由SSE ready.runMetrics直接恢复耗时及已报告Token，事件服务实例重建不清除。
- 新根请求替换、steer不重置、结束/关闭保留内存、删除清除。
- 按用户要求取消统计持久化：Token从Pi原生usage及请求entryIds范围派生（两类边界仅进程内、重启后为null）。
- 耗时不持久化，重启后不可用。
- 没有可信边界的旧记录返回null，不猜测轮次、不改写历史。
- Workspace仅在新请求的既有journal记录执行前后边界，不保存统计计数或新增文件/表。

**状态**

- 代码已接入，tests/session-run-metrics-api.test.cjs六项API测试及tests/session-entry-link-api.test.cjs两项API测试共八项通过，验证两类冷读取、轮次/纠正输入归属、范围外调用排除、缺失证据不伪报、实时重订阅与最终统计、受控真实Pi三次模型调用和冷读取。
- 类型及差异检查通过。仅临时库/文件及受控Runtime，无用户库/历史改写、迁移或真实供应商请求。
- 补充修复验证：再次运行tests/session-run-metrics-api.test.cjs六项通过，新增ready直接返回运行耗时及Token、服务实例重建后ready恢复最终统计的断言。
- 类型检查及差异检查通过。
- 未执行浏览器或真实供应商验收。

</details>

## RUN-001｜最近单轮Token与耗时

<details>
<summary>展开详细规则</summary>

**状态**

- 代码已接入，定向API与类型检查通过。
- 真实浏览器/供应商待验收。

**验收**

- 独立项目/Workspace累加本次根输入的所有模型调用及工具循环，steer不重置、下一根输入清空。
- 完成/停止/失败只发一份统计，缺失用量不补0并标不完整。
- 末尾仅一处展示最后一轮Token与耗时，以及messages API返回的Session全树累计Token；不逐历史轮次展示。
- 累计包括缓存及有usage的压缩/分支摘要/工具结果，空树为0，缺失/非法用量标不完整，不额外增加reasoning。
- 切换/重开/刷新恢复累计，最后一轮仍不回算。
- 累计补充状态：已接入，两类messages接口的范围隔离、全树口径和冷恢复定向验证通过，浏览器待验。

**验证**

- tests/session-run-metrics-api.test.cjs四项通过，覆盖两类application/SSE接口的多调用/缓存累计、重复事件去重、工具结果排除、thinking不重复、steer归原轮、下一轮隔离、interrupt与失败、缺失/非法/失败零占位、重开不补发和Workspace幂等重放。
- tests/session-entry-link-api.test.cjs两项通过，受控模型驱动真实Pi执行write/edit并验证三次模型响应只形成一份完整统计，messages累计与Pi getSessionStats().tokens.total相同，关闭句柄后的冷读取仍一致。
- 累计场景另覆盖非活动分支、有usage的压缩/分支摘要/原生usage/工具结果、空树、缺失及非法用量、重复读取不重复加、单次树读取及归属拒绝。
- 两文件合计六项通过。npm run typecheck与git diff --check通过。
- 仅临时数据库/目录与受控Runtime/模型流，不新增或运行非API测试，无迁移、模型网络、浏览器或生产构建。

</details>

## PSES-012｜删除会话

<details>
<summary>展开详细规则</summary>

**目标**

- 独立项目每个可见会话都有删除按钮，确认后调用 03 的 DELETE。
- 成功移除条目，删除当前会话时回到所属项目。项目和工作区均以删除成功或所属 SSE 的删除终态结束订阅，不锁定页面、不重连、不再提交已撤销租约的关闭请求。
- 失败保留条目并显示 API 错误。
- 按DEL-001，空会话、空闲、ended、运行、压缩及unknown均可删除。
- 实际外键引用导致的SQL失败仍回滚并报错。
- 事务只删除会话，Pi 文件及项目文件保留。
- 工作区对应要求由 06 WSP-015 定义。

**状态**

- 既有删除能力由 tests/session-deletion.test.cjs 等临时库定向测试验证。
- 本轮解除绑定、单行删除与旧库门禁已重新定向验证，证据见 §16，不沿用历史结果宣称当前通过。

</details>

## PSES-020｜原生快照JSON语义一致性

<details>
<summary>展开详细规则</summary>

**状态**

- 已修复，定向验证通过；用户报告会话的线上原生文件未读取，不能确认其具体差异。
- 活动Pi manager与原生文件按JSON持久化语义比较，避免工具参数/结果的undefined可选字段引发虚假409。
- 实际内容、节点数量/顺序/关系或身份变化仍拒绝快照。
- 无SQL/历史迁移或Pi身份改变。
- 只读校验不得重写历史、重载句柄或重发请求。

**验收**

- 真实Pi SessionManager临时会话复现旧错误、修复后热/冷树一致且字节不变，内存内容修改及外部追加继续REQUEST_UNKNOWN并保留文件。

**实际验证**

- tests/pi-native-snapshot.test.cjs
  - tests/pi-session-fork-export.test.cjs
  - tests/tool-search.test.cjs共12项通过，git diff --check通过。
- 使用临时目录及受控依赖，无真实模型/Bing/用户服务操作或历史迁移。

</details>

## PSES-029｜接入Pi steer

<details>
<summary>展开详细规则</summary>

**目标**

- 独立项目运行中使用同一Composer向原Pi Session发送文字纠正，Workspace同步见06 WSP-020。

**验收**

- 有效lease与归属、空内容/容量/未知字段校验、空闲/停止/删除/压缩拒绝、同键并发复用及异载荷冲突、原请求保持运行且调用steer而非prompt、停止/终态清空队列、错误不自动重放、正文及Pi树归属不变。
- 模型02、API04、装配01、投影21。

**状态**

- 代码已接入，API定向验证通过。
- 浏览器与真实Pi运行时队列消费/清除仍待验证，不标记整体验收完成。
- tests/session-steer-api.test.cjs共8项通过，覆盖两类HTTP校验、并发幂等、未知结果不重放、删除等待与SSE重连队列。
- 联合tests/session-deletion.test.cjs
  - tests/project-operation-recovery.test.cjs
  - tests/workspace-session-api.test.cjs共33项通过。
- npm run typecheck与git diff --check通过，仅使用临时数据库/目录及受控Runtime，未启动服务或改写用户数据。

- **OPT-003**　焦点位于对话输入区（含contentEditable及内联附件按钮）、非输入法组合且无修饰键时，由表单keydown捕获阶段统一处理Esc，调用与停止按钮相同的interrupt。
- 隐藏的aria-modal标记不阻止停止，实际打开的dialog/可见模态及辅助浮窗继续优先处理。
- 仅运行且允许中断、未停止时受理，长按不重复触发，草稿与附件保留。
- 其他浮窗或模态正在处理Esc时先关闭窗口，不同时中断。
- 终结仍等待Runtime确认。

**OPT-015**

- 共享资源SSE或当前Session实际断链、心跳失败或非删除的session_closed后，锁定当前页面，显示不可关闭的“连接已断开，请刷新页面”模态提示，唯一操作为完整刷新，不自动跳转或重放请求。
- 后台任务、Pi身份与API不变。
- 主动切换、关闭、后台暂停及已替换连接迟到错误不触发。
- 回到前台按原open/订阅和ready校验恢复。
- 普通业务/resource_error不触发。
- 连接状态与交互门禁沿用原实现，浏览器待验收。

</details>
