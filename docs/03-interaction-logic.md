# 03｜交互模型

**连接和执行各自独立。** 关闭页面释放租约，已受理的任务仍可继续。只有删除操作才移除会话记录。

[会话生命周期](#会话生命周期) · [其他操作](#其他操作) · [同步与恢复](#同步与恢复) · [工具执行上下文](#工具执行上下文)

## 会话生命周期

`创建记录 → 打开并取得租约 → 订阅就绪 → 发送 → 执行 → 空闲 → 关闭连接`

| 触发 | 成功后 | 失败或中断 |
| --- | --- | --- |
| 创建会话 | 按身份写入对应会话表，确定项目、助手及创建键 | 同键同参返回已有记录，载荷冲突不重复创建 |
| 打开 | 首次建立 Pi 身份，已有记录按 `nativeRef` 恢复。收到 `ready` 后启用交互 | 原模型不可用时进入恢复流程，不自动换模型或新建替代树 |
| 发送 | 核验归属、租约、工具和附件，锁定本轮配置，受理后由 Pi 执行 | 准备失败保留草稿，执行失败保留已有历史并释放锁，不自动重发 |
| 纠正或停止 | 运行中纠正进入队列，停止中断当前执行 | 队列回执不代表已消费。停止时清除未消费项，已执行的工具副作用保留 |
| 关闭或断线 | 释放页面租约。最后一个使用者退出后释放空闲句柄 | 连接丢失提示刷新，不能据此判断任务失败 |
| 删除 | 阻止新操作，停止执行并清理连接，删除所属业务记录，保留 Pi 文件 | SQL 失败保留记录，已发生的停止不会回滚 |

## 其他操作

| 用户意图 | 哪些事实改变 | 哪些事实保留 |
| --- | --- | --- |
| 折叠导航、筛选会话树 | 页面展开项、可见节点和订阅范围 | 当前选择、完整树和活动叶子 |
| 排序、归档 | 同组拖动调整 `created_at`，归档原子替换标记文件 | 最近打开时间、Pi 身份、运行状态 |
| 上传或引用 | 上传进入本轮，文件预览添加的持续引用保存到会话 | 移除引用不删除源文件 |
| 切换助手 | 更新当前选择，下轮按最新配置装配 | 本轮配置、历史和工作目录 |
| 切换模型 | 校验后在原分支记录模型和思考等级，重测容量 | 全局默认配置及其他会话 |
| 查看、压缩、清空 | 查看只读，压缩追加原生结果，清空重设有效上下文 | 原生历史、助手和持续引用 |
| 派生或导出 | 独立项目可复制根到节点的路径，或下载全树与活动分支 | 源会话不变，工作区未接入这两项 |
| 访客操作 | 每次校验身份、授权和会话所有者 | 资源授权不转移管理员或其他访客的历史 |
| 图片生成 | 首次提交创建对话，方案确认后执行，成功发布版本 | 失败保留已有版本，未提交草稿不建库记录 |

## 同步与恢复

- 页面从共享资源订阅接收树与引用快照，从会话订阅读取执行事件。切换会话后忽略旧响应。
- 进程重启后租约和队列失效。根据 SQL 和 Pi 文件恢复，无法确认的请求不自动重放。
- 会话名称取最新用户输入，最后打开时间读独立记录。统计来自原生用量，缺失时显示不可用。

<details>
<summary>创建、租约与原生恢复</summary>

## 创建 Session

- 调用方为会话创建界面。
- POST /api/projects/:projectId/sessions 接收可选 assistantId、purpose，使用 Idempotency-Key。
- 不接收模板、记忆、归属、角色正文、模型配置或 nativeRef。
- 服务端校验 Project active。
- 助手许可与默认值按14核验。
- 旧记忆参数作为未知入参返回 INVALID_INPUT/400，不再解释或忽略。

- 一笔短事务只 INSERT sessions，保存新 id、数据库读取的 project_id、当前助手身份（见14 PROMPT-010）、purpose 和创建时间。
- nativeRef 首次按打开流程建立。
- 成功 201 返回安全 Session DTO，含 purpose、运行派生状态和 allowedActions，不含记忆 ID 或摘要。
- 相同幂等键及相同载荷复用结果，异载荷 IDEMPOTENCY_CONFLICT/409。
- 不存在或归属不符 NOT_FOUND/404，项目不可用或角色无效返回既有领域错误。
- 数据库失败不留下半条记录、不调用模型。

- 旧库仍要求退役绑定或目标约束不兼容时，写入前返回 SCHEMA_INCOMPATIBLE/409。
- 不创建占位记忆绕过约束，也不启动时自动迁移。
- 退役数据处理仅见 02 的历史映射。

## 加载、命名与功能退役

- 选中会话按 PSES-007 建立或恢复句柄，先订阅再读取唯一 Pi 树。
- GET /api/projects/:projectId/sessions 及会话读取返回 purpose，页面 trim 后显示，空白为“新会话”。
- 创建、恢复、每次回答或列表刷新都不调用模型生成名称。
- 实时和主请求生命周期沿用后文。

- 删除全部应用记忆、模板、内容校正及手动/自动总结 API，包括 /api/session-memory-templates 与会话路径下 /memory、/memory/context、/memory/summarize 及其子操作。
- ROUTE-CLEAN-001：退役路由文件直接删除，不保留固定404处理器，由框架自然返回404。
- 不承诺退役URL的JSON格式或缓存头，不读写历史表、不调用Pi、不创建后台任务。
- 删除请求结束钩子、调度器、记忆轮询、相关 DTO 和端口。
- 旧库中的退役记录不影响只读 Pi 历史。
- 不可兼容的写操作明确阻止。

- `open` 是 POST，无业务入参。
  - 返回安全 DTO `{ leaseId, status, outcome }`，`outcome` 为 null（保留响应字段），`leaseId` 是不可猜的临时使用权标识，`status` 为 ready/running，按MCFG-003沿用当前分支保存的模型及思考等级，仅无模型事实的首次初始化使用当前默认。
  - 当前模型不可用则返回仅恢复用途的unavailable。
  - 不返回句柄、原生路径或内部内容。
  - 每次打开创建一个独立租约。
  - 请求重试以 `idempotency-key` 去重，同键不同目标或入参返回 409。
  - 已存在的活动 Pi 句柄必须复用，包括正在后台运行者。
  - 没有句柄且有 nativeRef 时精确恢复。
  - 没有 nativeRef 时创建空 Pi Session，确保原生身份可恢复后条件写入对应业务记录的 nativeRef。
  - 并发打开、后台调用和首次创建使用同一会话级串行门禁。
  - 重复请求不创建第二个 Pi Session。
  - 已有 nativeRef 缺失、损坏或身份不符返回 `NO_NATIVE_REF`（409），不能新建替代历史。
  - 初始化失败不返回租约、不触发 prompt。
  - 若 Pi 文件创建与数据库写入之间失败，需保留可核对的恢复信息，不能自动替换已确定身份或删除历史。
  - 数据库只写对应 Session 的 nativeRef，不修改历史内容。
  - 无需 schema 变更或历史库迁移。
- 不再提供页面主动定时 `heartbeat`。
  - `open` 创建临时 lease，允许 120 秒内建立订阅。
  - 每条订阅绑定一条 lease。
  - SSE 初始发出 `event: ready`，payload `{connectionId}`。
  - 服务端立即及每 30 秒发出 `event: ping`，payload `{connectionId,challenge}`，同连接最多一个待应答挑战，期限 90 秒。
  - 页面收到后 POST 对应 `/runtime/pong`，入参仅 `{connectionId,challenge}`，无页面定时器。
  - 服务端校验目标归属、读取许可、连接身份、挑战和期限后续租，204 无正文。
  - 不匹配或过期返回 `SESSION_SUBSCRIPTION_EXPIRED`（409），不续租、不调用 Pi。
  - 已过期挑战不能重放到其他连接。
  - SSE 取消、请求断开或超时释放该连接与 lease，其他页面及后台使用权不受影响。
  - `close` 仍 POST `{leaseId}` 幂等释放，204。
  - 连接级服务端心跳与超时在 application，HTTP 层仅传输。
  - 重连必须重新 open 并订阅。
  - 连接失联不等于执行失败。
  - 页面隐藏时主动暂停订阅并释放本页lease，后台使用权不受影响。
  - 恢复可见后重新open/订阅并同步当前快照，不重发输入，按21 OPT-015区分主动暂停与前台真实断链。
- PSES-026：消息接受前校验有效租约及实际Runtime句柄。
  - 句柄缺失返回RUNTIME_NOT_OPEN/409，必须发生在执行发送之前，不写Pi/附件、不调用prompt。
  - 客户端保留API错误code/status。
  - RUNTIME_NOT_OPEN或RUNTIME_LEASE_EXPIRED时清除对应旧lease、禁用发送并重新open/订阅，同一nativeRef按既有open规则精确恢复。
  - 重连不自动重发消息，接受前失败由Composer保留原草稿与文件，用户待连接恢复后重新提交。
  - 普通校验/模型错误不触发重连。
  - 旧请求迟到错误不得清空已取得的新lease或切换后的会话。
  - 不会因上传耗时延长过期lease、绕过SSE挑战或创建替代Pi历史。
- 重新登录、刷新、重连和新选中会话均先 `open`。
  - 成功后通过 SSE `ready` 读取服务端当前运行、压缩、纠正队列和用量，再订阅当前原生树和参考文件快照。
  - 浏览器只保存选中定位，连接断开时清除实时状态，重连后以新快照为准。
  - 选中变化时立即切换，异步 close 旧租约。
  - 打开失败显示错误并允许重试，不自动发送。
  - 消息 POST 在 `x-session-lease-id` 请求头附带当前有效租约作为运行句柄使用权。
  - 校验失败返回 `RUNTIME_NOT_OPEN`（409），不写入 Pi。
  - 服务端仍执行现有归属、互斥、参考材料和幂等校验，再在该句柄调用 Pi `prompt`。
  - 发送不新建或替换 Pi Session。
- 最后一个页面租约释放或过期时，空闲会话释放内存句柄。
  - 已有执行继续使用同一个 Pi 句柄，等待模型完成、真实执行失败或会话内显式中断。
  - 后台结束后，无页面租约才释放句柄。
- 最后一个页面租约离开时核对后台使用权。
  - 重复 close、续租与过期、结束与切换及并发 open 通过同一会话门禁处理，不得释放新句柄或中止已重新打开的运行。
  - 后台使用权与页面使用权独立。
  - 页面切离不释放仍被后台执行使用的句柄。
  - 后台执行结束后无其他使用权时释放句柄。
- 页面断线不等于运行失败。
  - 服务进程退出会丢失句柄和租约。
  - 重启按现有原生引用和调用恢复规则重新核对，不把旧运行自动标记成功或重发。
  - 无可恢复引用或无法确认调用边界时返回错误。
  - 历史、已发生的工具副作用及未完成的原生写入不因中止或释放回滚。
  - 释放不删除原生 Session 文件。

- 订阅覆盖独立项目会话；后台执行与页面使用权独立。
- 首次打开经项目初始化端口保存nativeRef，后续每次调用按精确引用取得当前句柄，不缓存已释放对象。
- 内部只读项目调用若携带 `operation=read`，独立项目按PSES-028在prompt前仅激活Pi原生read，禁用bash/edit/write，结束或失败后恢复。
- 该标记不属于用户消息POST入参。
- Bot功能按02/06 BOT-REMOVE-001整体删除，不保留兼容路径。
- 项目首次身份以 Session ID 的 SHA-256 确定 `.data/project-pi-sessions/<hash>.jsonl`，同路径独占锁目录覆盖文件初始化及数据库条件写入。
- 仅对独占创建的空文件调用 Pi `SessionManager.open()` 初始化 header。
- 已存在候选文件必须完整验证版本、cwd 和身份后才可采用。
- 空文件、损坏文件、残留锁保留现场并报错，不自动重建或破锁。
- 条件更新只在 native_ref_json 为 NULL 时生效。
- 已有引用以数据库为准，候选文件保留。
- 只读恢复严格解析原文件并以 Pi 内存 SessionManager 读取，不调用 `open()` 或迁移。
- 运行恢复先验证版本、身份和完整末尾，再按精确引用打开。
- 不得更改、删除或自动迁移历史。

- 恢复初始化（PSES-009）调用 Pi SDK 前，适配层仅在本次初始化期间对 SessionManager 的 model/thinking 追加入口做当前活动分支去重：分别比较该分支最后一个同类配置节点。
- 值相同返回已有节点 ID，不追加、不移动叶子。
- 无同类节点或值实际变化时调用原生追加方法。
- 不能比较其他分支，也不能删除旧重复节点或伪造对话消息让 SDK 误判。
- 初始化成功和失败均恢复原方法。
- 失败不回滚已发生的原生合法追加，业务记录和 nativeRef 保持原契约。
- 项目 Runtime 使用该适配，不修改 SDK 安装文件。
- 无新增 API、表、事务或配置来源，不调用 prompt 或模型。

- `open` 调用 Pi SessionManager 创建或打开及 AgentSession 初始化。
- `close` 在满足条件时调用 Pi dispose，超时调用 abort 并观察真实结束。
- 服务端 ping 与有效 pong 只维护连接和内存使用权，不调用 Pi。
- 原生历史、所有分支和当前叶子由 Pi 管理。
- `open` 本身不返回树，messages API 按本节 Session Tree 契约返回节点内容。

- 用户已要求会话只有打开与关闭两态。
- runtime/open取得租约并按精确Pi身份初始化/恢复，GET events订阅ready后才视为页面打开。
- 客户端切换项目或目标会话后，必须等列表确认同一projectId及目标sessionId，才能组装runtime/events/messages订阅路径，禁止短暂组合新项目与旧sessionId。
- runtime/close释放当前lease并结束该订阅，保留SQL记录和原生文件。
- 关闭后可重新打开，历史ended_at不再参与许可。
- 旧POST end仅作为关闭兼容入口，释放本会话连接/空闲句柄，不更新SQL或产生新的end journal。
- 删除继续DELETE指定Session行，删除后GET/打开404，不伪造closed记录。

</details>

<details>
<summary>全树、实时事件与单轮统计</summary>

- SLIST-002同步适用于WorkspaceSessionDTO：返回lastOpenedAt，按02的SessionOpenHistory记录workspace作用域和精确owner/session身份，按03在成功打开颁发lease前记录。
- 与Project相互隔离，无workspace_sessions变更或历史回填。
- 侧栏标题仅用最新用户输入，时间仅用最后打开时间，投影按21。

SLIST-001同步适用于WorkspaceSessionDTO：增加通用 04 定义的lastUserInput/lastActivityAt/previewUnavailable，只读所属Pi树派生，列表投影与用户气泡右对齐复用21规则，不写workspace_sessions或purpose。

**SCONN-002**

- 助手当前配置读取见14。
- Workspace复用03的共享SSE订阅替换及事件循环调度规则，完整树/参考DTO不变，真实断流门禁保持。

**SLIST-001性能修复**

- Workspace列表复用01/03的派生预览文件指纹缓存，原nativeRef/DTO及读取失败语义不变。
- 不新增接口、存储或迁移。

**SCONN-001同样适用于Workspace**

- 公共会话只暴露status=open|closed，来源为连接租约。
- 不暴露内部state/历史endedAt。
- 历史ended_at不限制重新打开同一Pi会话，新关闭不调用Repository.end或写SQL。
- 事件ready提供订阅时运行快照。
- 回答、压缩与恢复反馈使用SSE和事件触发的读取，不轮询。
- 旧end作为关闭兼容入口，DELETE实际移除workspace_sessions记录。
- 当前许可按本段及通用02/03连接契约。
- 不改变默认目录、身份、journal或数据库结构。

- 项目会话的会话栏是所属 Pi Session Tree 的对话流投影，不是第二份对话。
- `GET /api/projects/:projectId/sessions/:sessionId/messages` 由页面调用，服务端校验 Project/Session 归属与读取许可，依据精确 nativeRef 使用 Pi SessionManager `getTree()`、`getEntries()` 和 `getLeafId()` 读取整个树、原生追加顺序和当前叶子。
- 不调用 LLM，不改变 Pi 历史或数据库。
- 活动句柄必须复用其 manager。
- 无句柄时的历史读取必须只读，不能借 Pi `SessionManager.open()` 的空文件初始化或旧版本自动重写来改变历史。
- 只读恢复遇到需要原生迁移的旧版本时返回 `SESSION_TREE_READ_FAILED`，提示用户单独决定迁移，不自动迁移。
- 已建立且确认为空的 Pi Session 返回空节点和空叶子。
- 无权返回 403、目标不存在或归属不符返回 404，引用缺失或不可恢复返回 `NO_NATIVE_REF`（409），原生读取失败返回 `SESSION_TREE_READ_FAILED`（500），均不伪装为空树、不新建替代历史。
- 读取无幂等键，重复读取不产生写入。

- 成功响应 JSON 为 `{ "data": { "entries": [...], "activeLeafId": ... } }`，其中 data DTO 为 `{ entries, activeLeafId }`：`entries` 是按 Pi `getEntries()` 原生追加顺序排列的数组，每项为 `{ entry, label, labelTimestamp }`，其中 `entry` 是完整原生 entry 对象，含 `id`、`parentId`、`timestamp`、`type`。
- 标签及其时间不存在时为 null。
- 节点只出现一次，共享祖先不复制。
- `activeLeafId` 为当前句柄的 `getLeafId()` 或 null。
- 它表示读取时 Pi 的活动指针，不保证是结构上的终端节点。
- 恢复后的值以 Pi 恢复结果为准，不能承诺未写入新 entry 的分支切换在重启后保留。
- 客户端据 parentId 表达分叉和活动路径。
- 用户参考节点 `custom_message/user_reference_files` 只有在唯一后继链通向用户消息时（允许穿过 Pi 首轮插入的 system 消息，其他中间类型或分叉终止），允许视觉上收进该用户消息正文之后的附件折叠区，原始节点只展示一次且完整可查。
- API 和持久树顺序不变。
- 没有确定用户后继节点或存在分叉时独立保留，不跨分支或按内容猜测附件归属。
- 不得把不同分支拼成同一线性上下文，或以时间戳重排和推断父子关系。

- 先从 `getEntries()` 检查重复 ID 和父链，避免 Pi `getTree()` 在循环数据上无法终止。
- 对父节点缺失或自引用的节点保留原 parentId 并标记异常。
- 多节点循环、重复 ID 或其他无法可靠表达的损坏返回 `SESSION_TREE_READ_FAILED`，不丢弃或虚构节点。
- 读取时在同一 Session 的短临界区内取得树、顺序、标签和叶子的一致快照，不持锁等待 LLM。
- 无法取得一致快照则返回读取错误。

**PSES-020**

- 活动manager与原生文件的header/全部entries按Pi实际JSON持久化语义比较（JSON.stringify再解析后规范键序），对象undefined省略、数组undefined为null不算差异。
- 不能因JSON不保存的可选字段误报REQUEST_UNKNOWN。
- 原生身份、条目数量/顺序/父链及所有可序列化值仍必须一致，真实差异继续409。
- 不可序列化值按读取失败处理。
- 只读校验不追加、覆盖、截断、重载manager或修复原生文件，不改SQL/journal，亦不重发消息。
- 全部节点包括消息、thinking、工具调用及结果、压缩、分支摘要、模型变化、custom 和 display=false 的关联消息。
- 未知类型保留原内容，不按敏感程度过滤或脱敏。
- Session header 不是 tree entry，不能把 cwd 或原生文件路径作为独立字段下发。
- 节点内容可能包含敏感信息。
- 整个成功响应均为敏感数据，使用 `Cache-Control: no-store`，不写诊断日志。
- 若原生内容无法完整序列化或响应无法生成，返回读取错误，不截断或伪装完整。

- 读取许可不能只靠客户端提供的 ID 或会话租约：若部署有身份认证与权限机制，服务端必须先核验真实调用方的读取权限及数据库归属。
- 若没有，则服务端核验数据库归属，并且部署只能处于用户控制的可信访问边界，不能把租约、随机 ID 或同源策略当作认证。
- 当前项目开发、生产及systemd默认监听 `0.0.0.0`，接受所有IPv4网卡上的访问，可显式指定其他本机IPv4/IPv6监听地址。
- 服务端的归属检查也不是调用方认证。
- 对不可信网络开放前须另行建立并验收访问控制，本次不将其假定为已有功能，也不增加内容过滤。

**实时内容统一采用会话级 SSE**

- 项目 `GET /api/projects/:projectId/sessions/:sessionId/events?leaseId=...`，前置检查归属、读取许可及本进程有效打开使用权。
- 独立项目消息 POST 接受后返回 202 `{accepted:true,sessionId,operationId}`，不绑定长运行响应。
- 旧项目NDJSON服务端适配和客户端解析整体删除，消息POST仅返回202 JSON。
- 实时输出只通过已有SSE。
- 应用启动执行后持续消费直至真实终态，页面断流不取消执行。
- 只读及非发起页面同样订阅原生变化，不定时读取 transcript。
- 所有流及历史响应 `Cache-Control: no-store, no-transform`。

- 会话SSE使用事件DTO `{ sessionId, runId, sequence, type, entryId, temporaryId, payload }`：运行事件的 `runId` 为本进程生成、单次运行唯一的临时标识，`sequence` 为该运行内从 1 开始递增的整数。
- 不属于单次运行的应用状态事件两者均为 null。
- `entryId` 和 `temporaryId` 在无对应身份时为 null。
- Pi 内容事件的 `type` 和 `payload` 表达对应 Pi 事件，不修改原始内容。
- 完成、失败、调用进度等应用状态事件也使用此封装，但不冒充 Pi 原生 entry。
- 其 payload 使用现有状态与错误契约。
- 文本、thinking、工具调用参数、工具更新和结果按 Pi 实际事件完整传递，不按类型或敏感程度过滤。
- 事件有 Pi 原生 entry ID 时带该 ID。
- 尚无 ID 时使用仅限本次运行的临时关联标识，不能当作持久节点或自行推断父节点。
- Pi 的普通消息可能在 `message_end` 通知订阅者之后才追加对应 entry，不能假定通知时 ID 已存在。
- 仅在服务端从同一 Pi 运行可靠取得该映射后，发送带两种标识的关联事件。
- custom 消息对应 `custom_message`，按同一运行中的 customType、content 对象身份和 details 对象身份可靠定位，不按普通 message 查找。
- Pi 在通知前已追加的节点立即发送关联，通知后才追加者延迟核对。
- 无法确认映射时不按文本或时间猜测。
- 模型或 Pi 没有提供的内容不补造。
- SSE 断线期间产生的 `entry_link` 按所属会话保存在进程内，重连 `ready` 后补发已确认映射，补发事件的 `runId`、`sequence` 为 null，避免被旧运行序号去重丢弃；显式关闭或删除会话时清理。映射不写数据库或 Pi transcript，不调用 Pi。
- 两类页面打开先订阅 SSE 再读快照，订阅期间缓冲事件并按运行标识和序号去重。

**PUSH-002**

- 项目页面同样通过共享订阅接收完整快照。
- 消息 POST 只提交意图。
- 断流、重连、运行结束或失败由服务端推送快照，以 Pi 树为准。
- 最终快照成功后移除能确认已关联的临时展示。
- 含正文和工具调用的同一消息可拆成两行展示，但两行必须共用原生身份及时间线定位；临时转持久时整体替换，错误后新一轮不得重新追加旧正文。
- 无法确认某临时内容已持久化时保留并明确标记未确认，不把它编造成节点。
- 快照失败保留当前展示及错误并允许重试，不假报同步。
- 各页面和多次运行的临时标识不能混用。
- 不同 Session 的事件不能混入。

- 打开后的agent_start/agent_settled、compaction_start/compaction_end、context_changed（服务端完成收尾）、entry_link、错误和连接关闭事件驱动UI。
- 首次订阅ready和重新连接先订阅后读一致快照，PUSH-002：树与参考清单直接接收共享推送。
- 其他上下文/元数据仅按必要事件更新，禁止定时轮询。
- SSE ready携带{connectionId,activity:{running:boolean,compacting:boolean}}当前运行活动快照，避免HTTP open到订阅之间遗漏终态。
- 连接关闭由明确事件通知，客户端仅在网络断线时自动重连，用户关闭后不自动重开。
- 运行许可仍校验租约、归属、模型、互斥，错误表示操作结果，不是新的Session状态。
- 历史end日志不再读取。

**UI-049**

- 工具连续组仅由所属Pi树与SSE投影，折叠选择是当前Session的客户端浏览状态。
- UI-050计时由RUN-001单轮统计替代，不新增持久对象或迁移，显示规则见21。

**PUSH-002**

- 共享推送直接传输既有SessionTree及SessionContextFilesView。
- 缓存/临时节点关联只为当前页面投影，身份按所属Session+真实entryId，不按文本推断。
- 无新持久对象、存储或迁移。

**SLIST-001**

- SessionDTO增加lastUserInput:string|null、lastActivityAt:string|null、previewUnavailable:boolean，均从所属Pi整棵树的原生追加顺序派生。
- lastUserInput取最后message.role=user的文本块拼接原文（无文本返回空字符串，缺用户消息为null）。
- lastActivityAt取最后具有有效timestamp的message节点时间（含assistant/tool），无消息时用createdAt。
- 非消息配置变化不算对话活动。
- 不写SQL/purpose，不调用模型。
- 读取失败返回null/null及previewUnavailable=true，不伪造空历史。
- 上述派生值不纳入writeETag。
- 进程内文件指纹缓存只保存这些派生值，不是持久模型。
- 指纹规则与上限见01 SLIST-001，不写SQL或磁盘。

**RUN-002**

- 取消新增统计持久快照。最新轮Token仅从Pi原生assistant usage派生，轮次范围使用原生entryIds前后边界（两类均仅进程内）。
- 不持久保存Token或耗时、不创建统计文件或表。
- 项目读取最近一次发送的进程内before/after，Workspace根workspace_request及result附带entryIds边界（steer归原请求）。
- 缺少可信边界返回latestRunUsage=null，不以最后user猜测轮次。
- 终态缺失或失败、用量缺失标complete=false。
- 耗时与实时统计仅保留globalThis进程共享快照（Session ID为键，服务实例重建及页面切换不清除），重启后耗时不可用。
- 关闭/结束保留内存，删除清除。
- 既有统计文件不自动读取、迁移或删除。
- Session累计Token是另一派生值，按Pi getSessionStats全树口径，读取已有全部原生entries（包含非活动分支及压缩前历史），汇总assistant、带usage的toolResult、usage、带usage的compaction/branch_summary中的input/output/cacheRead/cacheWrite，不额外累计reasoning，也不把summary中的tokensBefore视作用量。
- 累计不改变历史轮次展示。
- 无记录为0，缺失/非法助手用量标不完整，无可用记录时为null。
- 不另存累计值或创建摘要。
- 来源为该次Runtime.send期间的Pi assistant message_end.usage。
- 仅累加本次调用，不扫描或差减历史。
- 工具循环与steer消费属于原轮次，thinking已计入output不重复累加。
- 缺失/非法用量或无有效响应标记不完整；费用不在本次范围。
- 服务端以单调时钟从接受根请求至结束计算durationMs。
- 统计不额外写SQL、配置文件、journal或Pi transcript（项目边界仅进程内，两类边界均仅进程内），不更改Session/nativeRef归属。
- 原生消息usage照常保留。

</details>

<details>
<summary>压缩、清空与配置变更</summary>

**PSES-021**

- 自动压缩必须开启，创建/恢复使用SettingsManager.inMemory()取得Pi默认compaction参数，不覆盖阈值、预留或保留近期Token。
- 发送、句柄复用及手动压缩不改变此策略，无关闭API/页面控件、不写settings文件。
- Pi按原生阈值/溢出规则压缩并继续同次运行。
- 应用只订阅compaction_start/end及agent_settled，在Pi真正idle前保持原请求锁和使用权，不另发prompt或提前释放运行锁。
- GET context返回实际autoCompactionEnabled（未连接返回默认策略true）。
- 压缩记录属于原Pi树，不写SQL，失败/取消保留已有原生证据。
- 手动compact/cancel入口及互斥保持不变。

- 仅 idle 且有可压缩历史的 Session 可压缩。
- not_started/ended/unavailable 或主请求 running/starting/interrupting、已有压缩任务时，按钮禁用，服务端返回对应错误（冲突为 409）。
- 主回复运行中不排队压缩、不自动停止回答，用户结束请求后重新点击。
- 压缩运行时新的用户提交返回 SESSION_BUSY，Composer 显示“正在压缩原生上下文”，完成后恢复发送，不能丢掉本地输入。

- Pi默认自动压缩及原生恢复仍不能处理的上下文过长返回明确 `CONTEXT_LIMIT_REACHED`，保留历史与输入并提示检查原生压缩结果。
- 应用不额外重发旧请求。手动压缩失败返回 `COMPACTION_FAILED` 的可见状态，保持原生恢复诊断。
- 若已发生原生写入，由恢复投影核对，不能宣称失败就一定没变。
- 下一次尝试仍须用户点击。

- 压缩前后指标按相同口径刷新。
- 无法获取时明确标“暂不可用”，不编造节省量或成功百分比。
- 设置用量 API 不另行返回原生压缩摘要或完整 system prompt，仅返回用量、状态、时间及原因。
- 完整树和导出仍保留所有原生节点。

- 关闭弹窗时中止本地读取并忽略过期响应，不自动重放任何操作。
- 关闭不撤销已接受的压缩、模型切换或创建会话。
- 操作的结果以服务器与 Pi 原生事实为准。

- 打开会话检查的设置页时只读取模型及 Pi 上下文状态。
- 刷新仅重新 GET context，不发用户消息或压缩。
- 首次读取后通过回答终态、compaction_start/compaction_end及context_changed事件重新读取。
- 请求完成后立即刷新，不定时轮询。
- 未知、估算值、运行中、恢复失败都必须显式区分。

**PSES-019**

- PUT model可携带thinkingLevel（off/minimal/low/medium/high/xhigh/max），省略维持Pi既有模型切换规则。
- 携带时必须属于目标模型的Pi getSupportedThinkingLevels，否则INVALID_INPUT/400且无副作用。
- 仅调整思考等级也提交当前provider/modelId，不新增API。
- 目标及等级一同纳入进程内switch-model请求摘要，重试异等级409。
- 原生setModel后调用setThinkingLevel，persistManager并核对实际等级及thinking_level_change。
- 相同等级不追加重复节点。
- 读取GET models返回当前thinkingLevel（无记录null）及每个型号thinkingLevels，不写SQL、默认设置或其他会话，不调用prompt。
- 许可/互斥与模型切换一致。
- 跨Pi/文件失败仍按证据核验，不伪造回滚。
- 思考等级变化事件及应用完成后刷新树、模型和上下文。项目和工作区切换在 Pi 应用完成、更新空闲状态并释放操作锁后通知本会话所有订阅者。幂等重放和失败不发布成功通知。沿用原生记录与租约，不新增持久状态，不触发 prompt。

- 切换前完成配置、参数、模型及认证验证，失败保持原模型。
- 执行中失败或持久化结果不明则重新读取原生证据，能确认时返回实际结果，无法确认直接返回错误，保留原生内容且不引入持久写入门禁，不宣称已回滚。
- 成功后刷新树、模型与 context，用量依 04 重新测量。
- 不改写历史消息或自动压缩以适应小窗口。
- 下次请求按新模型能力校验图片、工具及容量，失败保留草稿。

**OPERATION-JOURNAL-REMOVE-001**

- 项目操作只校验当前身份、归属、租约、Schema、模型可用性与运行互斥。
- 现有动作要求的Idempotency-Key仍校验，当前进程内同键同载荷复用结果，异载荷409 IDEMPOTENCY_CONFLICT。
- 重启不读取或重建操作状态，不自动重发。
- 动作失败直接返回原错误，不制造持久unknown或人工核对步骤。
- 创建按SQL确定ID和载荷摘要去重，派生候选文件保留但失败不另设恢复入口。

- GET列表/详情不返回pendingOperations。
- POST S/recover及项目session-requests/:operationId/recover退役返回404。
- open直接委托运行时，不采集操作前后证据、不写日志。
- 已有原生型号不可用时仍返回unavailable及lease，显式切换型号后继续同一Pi身份，不回退默认。
- 模型输入、原生切换和容量见 [API](04-api.md#会话检查)。

</details>

<details>
<summary>派生、导出与事务失败</summary>

### 从节点创建与跨存储失败

- entryId 必须是源树已有节点，不能使用临时 ID 或其他会话节点。
- 核验从根到该节点的完整路径，保留源会话当前助手身份，无法创建时明确报错。

- 服务端由项目、源会话和幂等键计算派生会话 ID，摘要包含 entryId。
- 同键复用时核对已有项目及摘要，不一致返回 409。
- 未创建时在运行互斥范围内生成并验证新 Pi 候选。

- 先读取源 manager 的一致快照，在隔离的临时 manager 上调用 Pi createBranchedSession。
- 不得对源 Runtime 的 manager 调用，也不能靠调用后改回引用假装源身份未变。
- 当前 SDK 会替换调用方身份及 entries、移除并重建 label、重连 parentId，且纯配置路径不保证立即落盘。
- 适配层只在新候选中保留新 header 身份，将 entries 校正为快照中根到选中节点的原始完整路径（含 label），保证原 id、parentId、内容、压缩引用与选中叶子一致。
- 不得把 SDK 追加的路径外 label 当成继承历史。
- 配置节点或无普通消息的路径也须显式持久化并验证可恢复。
- 无法保真支持的类型返回 FORK_NODE_UNSUPPORTED，不静默跳点。
- 源 manager 的身份、叶子和原文件字节必须保持不变。

- 候选通过校验后，创建一行 sessions，保留来源项目、当前助手和 purpose，绑定新原生引用及创建键。
- SQL 失败不改源记录，不写操作日志。
- Pi 文件生成和 SQL 插入无法跨存储原子提交，失败可能留下候选文件。
- 已提交记录可按派生身份核对。

### 导出范围与错误

- 导出参数见 [API](04-api.md#会话检查)。
- branch 使用读取时的活动叶子，tree 使用全树，页面不得用标题列表替代正文。
- Pi exportToJsonl 的原生范围是当前分支，完整树必须使用 SessionManager 全部 entries 的只读序列化适配。
- HTML 使用原生能力与全树适配保证选定范围完整。
- 源文件不改写，导出临时文件置于应用临时目录，不能落入项目目录或冒充新 Pi Session。
- 中断下载只清理本次临时输出，不删除源历史。

- 独立项目在 `.data/project-session-forks/<随机 UUID>/` 准备候选，并调用 `validateForkCandidate` 核验。
- 源树不能被替换。实现见 [session-tools-service](../src/application/session-tools-service.ts)。
- 工作区未接入此分派。

- 所有已知entry类型（消息、model_change、thinking_level_change、compaction、branch_summary、custom、custom_message、label）均允许作为选中节点，只要完整祖先链及引用自洽。
- 未知类型可保留原文但SDK不能恢复其上下文时FORK_NODE_UNSUPPORTED/422。
- compaction.firstKeptEntryId及label.targetId须指向继承路径中合法节点或Pi认可的自引用语义。
- 引用旁支或缺失目标不得偷偷复制旁支、改引用或跳到邻近用户节点。
- 继承以选中entry为叶子。
- 在label处创建也保留该label，不把SDK重建的末尾label当作原路径。
- 仅header/配置节点的新树也必须可持久恢复，未选节点/空树无法fork。
- 新文件header保留Pi新身份、源cwd及合法parentSession关系，源manager/file/leaf/模型不变。

- JSONL导出在短临界区读取header、全部entries、活动叶子的一致快照后释放锁，tree保持原生追加顺序，branch按父链从根到叶子。
- 空已初始化树输出header，branch叶子为空亦为header。
- label不重新生成；全部原始字段、原始字符串、未知节点及敏感工具原文保留。
- SDK exportToJsonl只保证分支且可能有格式处理，必须对比快照逐项。
- 任何不能保真的范围由只读序列化适配生成，不调用branch/navigateTree，不初始化或迁移源文件。
- 序列化失败SESSION_EXPORT_FAILED/500，不用替换文本冒充完整。

- HTML由快照生成静态阅读文件，正文按安全Markdown输出、每个原始entry提供完整转义JSON。
- 不包含执行型script、事件属性、iframe、object、自动外链资源，原文中的HTML仅作文字，href仅允许http/https和文内锚点，其他链接作为文字保留。
- 采用原生details实现折叠，完整原文使用转义pre，覆盖</script>、引号、实体、Unicode分隔字符和图片data内容，编码不丢值。
- CSP为default-src 'none'、style-src 'unsafe-inline'、base-uri 'none'、form-action 'none'。
- 不直接复用无法满足此约定的SDK HTML模板。

- 输出先在应用临时目录完整生成、核验并计算Content-Length，再发送attachment（文件名仅安全SessionID与scope/format）。
- tree/branch都显式写入HTML标题或下载名，JSONL不新增伪entry。
- 下载中断仅清理本次临时文件，不写completed操作或新会话。
- 未发头可JSON错误，发头后失败中断连接，客户端按状态、完整长度与下载完成判定，不保留截断文件为成功。
- 原生读取/生成失败、unknown/ended只读、无消息路径均纳入定向验收。
- 全部仅用临时目录与受控SDK，不能以文档已定标记实现通过。

</details>

<details>
<summary>图片任务与清理</summary>

**IMG-036**

- 用户终止沿用当前discussion／execution的failed终态及IMAGE_TASK_INTERRUPTED错误码、finished_at，不新增cancelled状态、表或历史记录。
- interruptPending及interruptTarget由当前运行控制和活动记录派生，不作为持久模型。
- 原图、ready产物、Pi树及失败文件保留，外部结果不明仍unknown。
- IMG-037移除历史导航不删除持久会话或原生历史，任务列表显隐只在浏览器本地保存，不新增数据库字段。

- IMG-033／IMG-035查看器缩放、旋转角度、矩形选区、画布预览背景色／棋盘格及两侧列显隐为浏览器本地状态，不是持久模型。
- 不新增表、字段、派生图片资产或mask，操作不改写原文件。
- 成果区按 IMG-049 读取当前任务 API 中全部未删除的 ready 图片版本，具体投影见 [5. 页面投影](08-image-workbench-design.md#5-页面投影)。

**IMG-032**

- 未首次发送的“新会话”只是浏览器内存中的输入、File引用及可选参数，不是持久conversation／task／draft，不分配Pi nativeRef、不建立Session文件、不创建服务端上传目录或临时文件。
- 关闭／刷新可丢弃本地内容。
- 只有首次发送受理后才使用现有三表及原生Pi身份。
- 受理后的失败保留记录和文件，不能自动清理掩盖失败。
- 沿用现有表及历史数据。

**IMG-031任务列表投影**

- title派生自所属Pi原生树中可靠关联该taskId的最后一次非空用户文字输入，按原生追加顺序取最新，不能使用assistant回复、LLM摘要、任务name或其他任务的输入替代。
- 只有图片或空白文字的发送不覆盖已有文字标题。
- 无可关联文字时title=null，页面显示“未输入文字”。
- createdAt直接读取image_tasks.created_at，后续发送、修改方案及执行均不改变。
- 标题不另建SQL字段、摘要或会话副本。
- 新输入从原生image-command的taskId确定归属，旧输入按同一原生父链上image-command与image-input的commandId一致性确认。
- 旧历史无法可靠关联时保留空值，不猜测、不回填用户库。
- 原生树读取失败由API显式报告，不伪造标题。无需数据库迁移。

- IMG-030只改变方案获取和应用编排，不新增表、外键或业务历史，不需要本次数据库迁移。
- LLM原始结构化回复保留在所属Pi transcript。
- 完整规划上下文为本次运行输入，不另建持久对象。
- 应用校验后映射到以下现有当前plan／inputs／来源字段，originCommandId关联本次message，不再依赖toolCallId。

- 启动清理使用Node原生performance.timeOrigin作为进程启动时间边界，只处理created_at严格早于该边界的当前讨论／执行／staging资源。
- 同进程重复初始化不得修改本进程受理的记录。
- 旧未结束讨论／执行置failed PROCESS_INTERRUPTED。
- 已派发而外部不明的provider_outcome=unknown。
- 未完成通知failed，staging资产missing。
- 不扫描文件／Pi补成功，不自动续跑、重发或清理。
- 状态只更新当前对象；已终结且通知已结束的执行在启动时保持原JSON及revision不变。

</details>

<a id="tools"></a>

## 工具执行上下文

工具沿用当前 Pi 工作目录、取消信号和路径检查。结果通过校验后才提交。

<details>
<summary>工具输入、文件提交与附件权限</summary>

- 文档是普通磁盘文件，不新增SQL表、文档ID、版本库或产物注册表。
- 创建产生源文件，编辑覆盖同一文件；下载读取当前字节。
- 临时文件只用于提交，成功或失败后清理，不保留历史副本。
- Session、Project、Pi身份及既有SQL约束不变，无历史迁移。

- 上下文只有workingDirectory、AbortSignal、文件访问端口及checkPath。
- 无用户实体和决策配置。工作目录沿用所属Pi cwd。
- 工具文件参数可相对或绝对，由各工具解释并转成绝对路径数组检查。
- 普通Office路径不接受glob，glob能力属于独立决策接口，不自动变成批量工具操作。
- 返回path按workingDirectory相对化，可含../，不新增绝对路径字段，也不因此开放HTTP读取。

- 管理员上传附件仍按02 PSES-025不可变，不可直接update_doc或update_cell。
- 访客当前Pi会话附件按11 USER-032明确允许原地修改，其他会话拒绝。
- DOCX和XLSX写操作支持可选source_path：从原件读取，写到不同且不存在的path。
- 这用于显式生成可编辑副本，之后编辑该副本。
- PDF只创建新文件，不接受source_path。
- source_path与path均检查，不自动复制或覆盖上传原件。
- 开启决策时如果附件在项目／工作区范围外，读取及复制都明确返回TOOL_DECISION_DENIED，不自动加入会话附件目录。
- 管理员显式决策范围下不承诺“开启决策后可处理所有上传附件”。
- 访客强制决策按11 USER-032允许实际当前Pi会话附件读写及source_path读取后写入个人目录。
- 当前会话原件可修改，其他会话仍拒绝。
- 调用方可先在现有独立文件流程中准备范围内源文件，再执行工具，不能由工具偷偷降级关闭检查。

- source_path只允许DOCX update_doc、XLSX update_cell／update_range／save。
- 不允许源与目标相同，不允许已有目标。
- 没有source_path时修改path本身。
- create_workbook和create_pdf不接受source_path。
- 除11 USER-032当前访客当前Pi会话范围的明确例外，原始附件位置的不可变检查不因关闭决策而跳过。

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md)
