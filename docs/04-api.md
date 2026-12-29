# 04｜API

先确定资源和会话归属，再选择操作。`202` 只代表请求已受理，最终结果从事件或历史读取。

[项目与工作区](#项目与工作区) · [连接与消息](#连接与消息) · [会话检查](#会话检查) · [文件与变更](#文件与变更) · [管理与专项接口](#管理与专项接口)

## 请求约定

所有路径以 `/api` 开头。服务端按登录身份校验归属，访客只能操作本人获授权的资源。

| 缩写 | 路径 |
| --- | --- |
| `P` | `/projects/:projectId` |
| `W` | `/workspaces/:workspaceId` |
| `S` | `P/sessions/:id` 或 `W/sessions/:id` |

| 请求头 | 用途 |
| --- | --- |
| `Idempotency-Key` | 防止重复提交。同键异参返回 409，进程内去重不跨重启 |
| `X-Session-Lease-Id` | 证明当前页面持有会话租约 |
| `If-Match` | 按读取时的版本提交，防止覆盖新修改 |

**响应**

- JSON 成功返回 `{data}`，下载、SSE 和 204 除外。
- 错误返回 `{error:{code,message,recoverable}}`，可附字段错误。
  - 见 [响应封装](../src/shared/protocol/api.ts)。
- 400 参数非法，401 未登录，403 禁止操作，404 资源不可见。
- 409 忙碌或版本冲突，428 缺少必要版本。

## 项目与工作区

| 方法与路径 | 输入与返回 |
| --- | --- |
| `GET /projects`、`GET P` | 可见项目列表或详情 |
| `POST /projects`、`POST /recent-project` | 管理员提交名称和根目录创建项目，或准备预置日常项目 |
| `PATCH P`、`DELETE P` | 按版本修改或删除。受引用时拒绝删除，不删除磁盘目录 |
| `GET /workspaces`、`GET W` | 工作区列表或有序成员详情 |
| `POST /workspaces`、`PUT W` | 名称及 1～32 个目录。幂等创建，按版本整组更新 |
| `GET /workspaces/directories`、`POST /workspaces/directories` | 管理员列出或创建直接子目录，参数及错误见 [06](06-workspace.md) WSP-020 |
| `GET/POST P/sessions`、`GET/POST W/sessions` | 列表或幂等创建。可传 `purpose`、`assistantId`，工作区另可传 `defaultProjectId`。创建返回 201 |
| `GET S`、`DELETE S` | 读取详情或删除所属会话，删除请求无正文 |
| `PATCH S/organization` | `If-Match` 传 `organizationETag`，正文仅传 `archived` 或 `beforeId` |

## 连接与消息

| 方法与路径 | 输入与返回 |
| --- | --- |
| `OPTIONS S/runtime/open`、`OPTIONS S/events`、`OPTIONS S/assistant`、`OPTIONS /tools` | 开发环境项目导航使用 Next.js 自动提供的方法探测。取列表中一个项目会话的路径，无正文、无凭证、无幂等键，204 和 Allow，无业务数据。失败忽略。不执行打开、订阅或助手操作，不写会话、不获取租约、不调用 Pi。 |
| `OPTIONS W` | 开发环境首次收到工作区目录后，取一个已列出的工作区路径，使用 Next.js 自动提供的 204 和 Allow 预热工作区共用路由。无正文、无凭证、无幂等键，不读取工作区业务详情、不打开会话、不获取租约、不调用 Pi。失败忽略。 |
| `POST S/runtime/open` | 空正文，独立项目要求幂等键。返回租约及可用状态 |
| `GET S/events?leaseId=…` | SSE，就绪、心跳、活动、队列和执行事件 |
| `POST S/runtime/pong`、`POST S/runtime/close` | 分别传 `connectionId,challenge` 或 `leaseId`，成功 204 |
| `GET /events?resources=…` | JSON 字符串数组，订阅获准资源的快照 |
| `GET S/messages` | 全树、活动叶子及可用的轮次统计 |
| `POST S/messages` | 租约和幂等键。<br>`content` 及可选 `references`、`webSearch`、`toolSearch`、`toolOptions`。<br>202 表示已受理，结果从事件和历史读取 |
| `POST S/steer` | 租约和幂等键，仅传 `content`，运行中入队返回 202 |
| `POST S/interrupt`、`POST S/end`、`POST S/restore` | 空正文，分别中断、关闭或按已有原生身份恢复。独立项目传幂等键 |
| `GET/PUT S/assistant` | 读取选择，或带版本和租约提交 `assistantId`，成功后已有句柄的 `context/content` 立即反映新助手，见 [14](14-system-prompt-tags.md) |
| `GET/POST/DELETE S/context-files` | 查询清单、按 `references:[{projectId,path}]` 添加、按 `id` 移除。写入带版本和租约 |

## 会话检查

| 方法与路径 | 输入与返回 |
| --- | --- |
| `GET S/models`、`PUT S/model` | 获取可用模型。切换传租约、幂等键及 `provider,modelId,thinkingLevel?`。首次成功经 `GET S/events` 推送一次 `model_changed`（payload 仅含同名 type），使共享树快照更新，并通知各页面用自身租约重读模型和上下文。无新增消息节点，失败和幂等重放不重复通知 |
| `GET S/context`、`GET S/context/content` | 用量和操作许可，或当前上下文只读快照 |
| `POST S/compact`、`POST S/compact/cancel` | 空正文，发起或取消压缩。独立项目传幂等键，发起时传租约 |
| `POST S/context/clear` | 空正文，租约和幂等键。清空有效窗口后返回 `inspection` |
| `POST P/sessions/:id/fork` | 仅独立项目，幂等键和 `entryId`，成功 201 |
| `GET P/sessions/:id/export` | 仅独立项目，`format` 为 html 或 jsonl，`scope` 为 tree 或 branch，返回附件 |

- `recover` 已退役，返回 404。
- 旧 `role` 无有效分派。
- 核对 [独立项目](../src/shared/protocol/project-session-api.server.ts) 和 [工作区](../src/shared/protocol/workspace-api.server.ts)。

## 文件与变更

| 路径 | 方法与结果 |
| --- | --- |
| `P/files`、`W/projects/:memberId/files` | GET 目录。下级 `GET content` 预览、`GET download` 下载、`POST open` 在宿主打开，按 `path` 定位 |
| `GET P/files/content`、`GET W/projects/:memberId/files/content` 带 `target=link` | 会话显式链接点击时使用，沿用所属范围读取许可与路径校验。`path` 必传，空串表示项目根。服务端核验文件系统类型，目录返回 `{type:'directory',path}`，文件返回 `{type:'file',preview:FilePreview}`。缺失 404、越界或禁止读取 403、非常规目标 400。无写入、不调用 Pi、不需要幂等键。省略 `target` 时保持原预览契约。 |
| `S/files`、`/files` | 仅提供上述三个子路径。前者限定会话，后者限管理员 |
| `/me/files` | GET 列表、DELETE 删除。子路径 `POST resolve`、`GET content`、`GET download` 只处理本人文件 |
| `GET P/changes`、`GET W/projects/:memberId/changes` | 查询 Git 变更 |
| `GET S/changes`、`GET S/changes/content` | 当前轮原生编辑及指定文件内容，轮次变化返回 409 |

## 管理与专项接口

| 操作 | 方法与路径 |
| --- | --- |
| [登录与退出](11-users-design.md#8-架构与api契约) | `POST /auth/login`、`POST /auth/logout`、`GET /auth/session` |
| 访客管理 | `GET/POST /users`、`GET/PUT/DELETE /users/:id` |
| 强制下线 | `POST /users/:id/force-logout` |
| [助手管理](14-system-prompt-tags.md#10-api-开发契约) | `GET/POST /agents`、`GET/PATCH/DELETE /agents/:id` |
| 技能列表与详情 | `GET /agents/skills`、`GET /agents/skills/:id` |
| [模型设置](12-settings-design.md) | 管理员 `GET/PATCH /settings/models` |
| [工具目录](10-tools-design.md#4-office工具api) | `GET /tools`。Office 工具经 Pi 调用，路径检查见 [09](09-path-decision-design.md) |
| [MCP 配置](16-project-navigation.md) | `GET/POST /mcps`、`GET/PATCH/DELETE /mcps/:id` |
| MCP 连接测试 | `POST /mcps/:id/test`。已有配置返回 503，连接尚未接入 |

### 提示词

[提示词接口](../src/shared/protocol/prompt-settings-api.server.ts) 位于 `P/prompt-settings` 或 `W/prompt-settings`。

仅管理员可调用，写请求校验同源。下表路径相对于 `prompt-settings`。

| 操作 | 方法与参数 |
| --- | --- |
| 读取 | `GET` 可传 `referenceAssistantId`，响应头返回 `ETag` |
| 保存与预览 | `PUT` 保存，`POST preview` 只生成预览 |
| 启动整理 | `POST generations` 携带 `Idempotency-Key`，受理返回 202 |
| 查询与取消 | `GET generations` 查列表，`GET generations/:id` 查单项，`DELETE generations/:id` 取消 |

整理结果须选用并显式保存。字段与冲突处理见 [14 提示词契约](14-system-prompt-tags.md#10-api-开发契约)。

### 会话图片创作

[图片工具契约](08-conversation-images.md#工具与-api) 定义项目和工作区消息接口的 `{imageRef}` 参考项，并复用 SSE、原生树及会话文件读取接口。

## 字段与失败条件

<details>
<summary>项目写入与排序</summary>

**RECENT-001**

- POST /api/recent-project同源且仅管理员，幂等准备预置目录与日常项目，200返回ProjectDTO。
- 路径冲突409 PRESET_CONFLICT，目录不可用409 ROOT_UNAVAILABLE，不兼容旧库409 SCHEMA_INCOMPATIBLE。
- 不调用模型、不改已有会话。
- 默认素白选择及其装配统一见14。

- 两范围S为既有项目/工作区Session路径，新增PATCH S/organization，调用方为所属会话列表。
- 同源、已认证并核验资源及会话归属，访客限本人分区。
- 要求If-Match=DTO.organizationETag。
- 无lease、幂等键或Pi调用。
- 正文严格二选一{archived:boolean}或{beforeId:string|null}，beforeId是同资源同归档组的目标会话，null表示移到组末尾（页面为created_at,id降序）。
- 不允许客户端提交时间、用户ID、scope或权限。
- 返回{archived,organizationETag}，时间变化由会话列表原SSE快照返回。
- 缺少条件428 PRECONDITION_REQUIRED、版本过期409 WRITE_CONFLICT、非法正文400 INVALID_INPUT、越界/不属于本人404 NOT_FOUND、跨归档组409 WRITE_CONFLICT、删除中SESSION_BUSY、存储不可写/损坏明确报错。

- 服务端从当前身份和记录读取归属、原时间与归档；先核对ETag。
- 归档只原子替换02的类型化文件，不写SQL。
- 不更改运行、租约和Pi。
- 排序在SQLite事务中重读目标与同组列表：优先取相邻时间中点，首尾使用相邻时间±1ms。
- 时间相同或间隔不足时为当前组按目标顺序重新分配相邻1ms时间并原子写入，所有非created_at列保留。
- 通过02的同ID重插兼容旧约束，不执行隐式迁移。
- 归档和排序是互斥单一意图，无跨文件/SQL事务。
- 成功通知sessions共享资源，响应丢失通过现有列表核对，不自动重放。
- 归档不改变其他运行API许可。

| 方法/路径 | 入参与返回 | 前置条件、事务与错误 |
| --- | --- | --- |
| GET /projects；GET P | 无正文→ProjectDTO[] / ProjectDTO | 只读 projects；单条不存在404 |
| POST /projects | {name,rootPath,description?,kind?}→201 ProjectDTO | 名称/说明限额见数据库模型，kind默认code、description默认null；<br>验证可访问真实目录，单事务 INSERT projects、status=active；<br>重复独立项目根路径 ROOT_PATH_CONFLICT/409；不创建磁盘目录/Pi |
| PATCH P | {name?,description?,kind?,rootPath?,status?}、If-Match→200 ProjectDTO | 至少一项；范围字段不能由客户端覆盖。事务 UPDATE 指定列及 updated_at；<br>改目录时只要已有 Session/其他FK引用即 PROJECT_REFERENCED/409（含未启动会话），其他字段可更新；<br>状态变更与本项目执行协调，已有打开/运行/压缩时 SESSION_BUSY/409 |
| DELETE P、DELETE /api/workspaces/:workspaceId | 管理员设置页，无正文、If-Match→200 {deleted:true}，按资源 ID 与版本校验，无额外幂等键 | 依 02、03 清理所属数据库记录并结束订阅。非管理员或日常项目 403、目标不存在或重复删除 404、缺版本 428、版本冲突 WRITE_CONFLICT、活动会话 SESSION_BUSY、配置更新 WORKSPACE_BUSY 或在线授权 RESOURCE_USER_ONLINE 返回 409。保留磁盘文件 |
| GET P/sessions；GET S | 无正文→SessionDTO[] / SessionDTO | 从 sessions 与当前运行状态投影；列表按created_at,id排序；读取损坏记录返回错误，不跳过或伪造空列表 |
| POST P/sessions | {assistantId?,purpose?}、Idempotency-Key→201 SessionDTO | 创建助手选择及幂等事务按14；原生引用初始为空，不调用模型/Pi |
| POST S/interrupt | 无正文、Idempotency-Key→200 SessionDTO | 无须active或lease；<br>会话门禁内仅对本进程主请求调用abort，等待真实settled，释放原请求锁由原请求负责；<br>无可取消请求 SESSION_NOT_RUNNING/409；压缩需compact/cancel；<br>无法确认中止 REQUEST_UNKNOWN/409，不强行销毁句柄 |
| POST S/end | 无正文、Idempotency-Key→200 SessionDTO | 无主请求/压缩/打开；关闭本会话连接并释放空闲句柄，不写SQL/journal，不append原生消息、不删历史。重复关闭返回closed DTO，可再次打开 |
| POST S/restore | 无正文、Idempotency-Key→200 SessionDTO | 无活任务；<br>只核对原生引用，按精确nativeRef恢复确定可恢复的失败句柄，保持Pi默认自动压缩开启，不prompt。<br>损坏/缺失历史NO_NATIVE_REF/409，不建替代树。<br>恢复不清ended_at、不改归属、型号或旧输入 |

</details>

<details>
<summary>连接、消息材料与推送</summary>

**INPUT-GUARD-001**

- 消息准备与执行沿用同一会话进程内互斥。
- 准备期间同键同载荷等待同一个接受Promise，异载荷409 IDEMPOTENCY_CONFLICT，其他冲突动作409 SESSION_BUSY。
- 只有准备完成且执行服务已接受时返回202。
- 准备失败同键复用失败，接受后的执行失败通过原SSE报告并在本进程同键重试时返回原错误，不自动重发。
- 不新增日志、持久状态、SQL写入或Pi身份。
- 实际prompt与原生历史归属不变。

## PUSH-002｜会话快照直接推送

- PUSH-001白名单扩展两范围/api/.../sessions/:sessionId/messages与context-files。
- 输入只定位所属owner/session，读取复用原messages/context-files服务，先核验真实归属，无lease写入、不打开Runtime、不调用prompt，不单独暴露原生路径。
- 返回snapshot数据分别为原SessionTree（含全分支/原文/用量）和SessionContextFilesView，不创建第二份历史。
- 不存在/越界资源发送resource_error NOT_FOUND，不影响其他资源。

- messages初始及重连推送完整快照，后续仅原生落盘/关联、配置/压缩变化和终态等既有session通知触发，服务端合并串行读取，内容不变不重复发送。
- context-files初始/重连读取，之后只在参考清单成功变更的context-files通知后读取，不能随每个Pi节点重读。
- 失败不伪造空树/空清单。
- 页面保留旧数据、标不可用，成功快照恢复。
- 页面不在entry_link/entry_appended/终态/ready后再GET messages与context-files。
- 显式用户刷新可读取，变更请求失败可显式同步错误后的事实。
- 跨连接快照先于entry_link到达时，按所属Session和真实entryId消除临时节点，不能等待下一份相同快照或按文本猜测。
- 会话SSE重连在ready后补发本进程已确认的entry_link，仍包含sessionId、temporaryId、entryId及原关联payload，runId和sequence为null；与实时关联同样幂等应用。映射仅进程内保留，显式关闭或删除时清理。
- 发送要求会话lease、树和清单均就绪。
- 项目和工作区 DELETE 提交成功后，所属 SSE 发送 `session_closed`，payload 为 `{status:'closed',reason:'deleted'}`，服务端撤销租约。普通关闭保留 `{status:'closed'}`。删除失败不发送删除终态。无新增持久字段或 Pi 调用。
- pong仅应答所属SSE服务端ping，不是业务查询，保留原挑战校验。

## PUSH-001｜共享资源订阅

- GET /api/events?resources=<JSON字符串数组>，可信单用户读取许可，无正文/幂等键/lease，无SQL写入、不调用Pi。
- 资源1..64项去重，仅允许catalog、navigation、/api/projects/:id/sessions、/api/workspaces/:id/sessions、14定义的prompt-settings及prompt-settings/generations路径以及PUSH-002规定的会话messages/context-files。
- 不接受任意URL、自由路径或代理请求。
- 参数或路径白名单无效返回HTTP 400。
- 合法资源路径的归属不存在或读取失败通过下述resource_error返回既有NOT_FOUND等错误码，不阻断其他资源。

- 成功返回text/event-stream、no-store/no-transform、禁代理缓冲。
- 先订阅变更再读取快照。
- snapshot={resource,data}，catalog={projects,agents,mcps,workspaces}，navigation按02，其他资源直接为既有接口DTO。
- 服务端在提交成功、运行状态变化、原生追加/关联/终态、规则任务进度变化后合并通知并推送受影响资源的新快照。
- 每连接每资源串行发送，慢读取期间合并后续通知，不能乱序覆盖。
- 已订阅目标在本连接期间删除提交后，停止对应路径及子资源读取，丢弃在途结果并发送 `resource_removed={resource}`，客户端释放对应快照及订阅。目录、导航和未删除的父列表正常更新。首次订阅不存在的资源或其他读取失败仍发送 `resource_error={resource,error:{code,message}}`。
- 连接首次及重连发送全量当前快照，不重放历史事件。
- 每30秒仅发送SSE注释保活，不做业务查询。
- 取消/断开清理监听、合并队列及定时器，背压超限断开以便重新同步。

- 浏览器全页面共享一条多资源EventSource。
- 订阅集合变化才重建连接，组件共用相同资源，不定时重开。
- 目录、导航、已展开会话列表及14定义的提示词设置与生成状态直接使用推送数据。
- 文件变更按所属会话SSE的原生落盘/终态事件读取既有changes接口。
- 首次加载、用户主动读取/操作及服务端事件触发的快照允许HTTP，禁止页面定时业务请求及失败后的定时查询回退。
- 连接重试仅由EventSource断线恢复负责，不重发变更操作。
- 订阅集合已变化并等待替换的旧连接不再触发断链门禁。
- 当前有效连接真实断线仍按OPT-015锁定。
- 服务端每处理一个资源让出事件循环，并将读取期间新增的通知放入下一轮调度，避免同步解析多个大历史阻塞心跳和其他请求。

**SSE-001**

- 既有会话events接口转发Pi entry_appended时，从payload.entry.id取得非空原生entryId，temporaryId固定null，payload逐字保留。
- 该事件通知所属Pi树已追加节点，不是待关联的流式消息。
- 客户端触发既有messages快照同步并立即返回，不新增temporary项。
- 旧服务外层entryId缺失时可从payload.entry.id识别同一通知。
- 无合法原生ID时保持原事件兜底，不猜测身份。
- 模型恢复追加的context_edit（包括replacement=null）及其目标原文均留在完整历史树。
- 不在应用重放失败调用或修改Pi上下文。
- 两类会话共用，无新路由、SQL写入、模型或Pi调用。
- 快照失败保留现有树并显示既有同步错误。

## RUN-001｜单轮运行统计事件

**RUN-001补充**

- 既有GET S/messages在原{entries,activeLeafId}中增加tokenUsage:{totalTokens:number|null,complete:boolean}，归属/读取许可/错误保持原契约，不增加端点或Pi模型调用。
- application复用本次readTree结果按02累计，完整空树为0，不另读文件或查询历史轮次。
- 缺失/非法用量保留已知累计并标不完整，没有已知用量则null。
- 既有历史消息和分支原样保留。
- 打开/刷新/终态事件通过原messages查询恢复累计，最新一轮Token通过下述RUN-002原生用量及请求边界恢复，精确耗时仅在当前进程保留。

- 既有独立项目POST S/messages与GET S/events增加run_started/run_metrics，沿用归属、lease、幂等与运行门禁，无新端点、入参、SQL或Pi调用。
- 接受新根请求时记录单调时钟并发送run_started={type,requestId,startedAt}。
- 本次Runtime.send的pi_event/message_end仅累加assistant.usage，按本次temporaryId去重（无ID按消息对象），非负有限input/output/cacheRead/cacheWrite/totalTokens分别累计，reasoning不重复加。
- 工具循环及steer属于同一轮。
- 完成/停止/失败收尾后仅一次run_metrics={type,requestId,startedAt,durationMs,input,output,cacheRead,cacheWrite,totalTokens,complete}。
- 无有效usage时计数null，部分缺失或失败complete=false并保留已报告合计。
- 失败零占位不算完整用量。
- RUN-002补充：事件在当前服务进程globalThis内按Session保留最近一轮快照，不随事件服务重建丢弃。
- SSE ready同时携带runMetrics（当前耗时及用量快照或null），客户端在ready即恢复requestId与显示，再消费进度/终态事件。
- 订阅建立后补发run_started和当前run_progress／最终run_metrics（runId/sequence为null），运行中durationMs按服务端单调时钟推进。
- run_progress在assistant message_end后更新已报告用量，未完成标complete=false。
- 新根请求替换进程内快照；取消统计文件存储。
- 耗时只在当前进程恢复，重启后不可用。
- GET S/messages追加latestRunUsage:{totalTokens:number|null,complete:boolean}|null，复用本次原生树及执行边界（两类均仅进程内），仅汇总assistant usage。
- 缺少边界为null，不猜测纠正输入归属。
- Workspace根request/result按06保存执行边界，项目仅使用内存before/after。
- 无新统计文件、模型调用或SQL。
- 不持久保存统计，不引入持久操作状态。
- 页面仅投影统计，不把这些事件放入临时对话。
- 重连恢复进程内快照；无快照则只按已有执行边界汇总最新轮原生usage，不估算耗时、不自动重放模型请求。

**PSES-025**

- 非图片上传文件和粘贴文件统一按工具读取，不按2MB分流。
- API输入仍为{name,data}，不接受客户端存储路径，成功仍为既有202接受DTO。
- 域解析保留已校验的原名/base64为内部file材料，禁止把原始file块直接发送给供应商。
- 图片按现有签名识别及image能力检查处理。
- 非图片上传和粘贴接受任意类型的原始文件（包括pcap/pcapng），不按扩展名、MIME、UTF-8有效性或文档签名拒绝。
- 是否能够处理由模型和实际可用工具决定，应用不承诺解析成功。
- 不在接收时执行文件内容。
- Office文本提取仅为可选辅助，失败仍保留原件，不阻止接受。
- 快照字节额度继续约束上传字节，项目位置不计；数量共同最多10。

- Runtime调用prompt前按02 PSES-025的会话身份存储原始文件。
- UTF-8直接提供原件路径。
- 常见OpenXML/OpenDocument通过受控ZIP/XML提取生成content.txt，保留段落/表格单元格/页或工作表来源。
- ZIP解压累计上限50MB、条目数上限10000，超限、损坏、加密或旧版二进制不生成假正文，参考文本保留原件位置并说明提取失败或需额外解析器。
- PDF和旧DOC/XLS/PPT只保存原件，提示通过已有bash/可用解析器处理，不承诺部署环境已安装解析器。
- 参考文本引导Pi原生read按行读取，必要时bash/rg搜索。
- 只发送位置、格式及提取结果，不发送原始base64或全文。
- 图片能力不受普通文件影响。

- 存储不写数据库，不改变cwd/nativeRef/原生文件身份。
- PSES-028独立项目及Workspace均保留Pi原生read/bash/edit/write策略，不注册附件专用或project_*工具，旧包装及Bot功能按02/06 BOT-REMOVE-001整体删除。
- 原件由应用按只读策略存储，工具访问服从宿主权限，不再宣称工具层只允许本会话目录。
- 存储身份/完整性错误报告REFERENCE_STORE_FAILED（500、可恢复），不调用prompt。
- 此前已存文件与历史保留，不自动重发。
- 接受后的错误通过既有订阅报告。
- 应用只验证文件可提供给工具，不保证真实模型一定调用工具。
- 附件可跨轮/恢复读取，生命周期及无自动清理见02。

- `POST /api/projects/{projectId}/sessions/{sessionId}/messages` 可选接收 `references` 数组，上传为 `{name,data}`（标准 base64 字节和不含路径的文件名），项目文件为 `{projectId,path}`，路径是所属根目录内相对路径。
- 项目目录沿用 `GET /api/projects/{projectId}/files?path=...`。
- 项目 Session 只能引用所属项目。
- 服务端从数据库核验范围，不信任客户端提供的归属或目录。
- 发送时只安全解析项目文件位置，校验真实路径、敏感路径、忽略目录、普通文件与路径身份，不读取正文、不做base64或图片/UTF-8解析。
- 服务端生成{name,absolutePath}内部定位描述并转为参考文本，明确projectId、项目内path和经校验的absolutePath，提示模型优先用read按需/按行读取、用bash配合rg定位。
- 路径按JSON编码，不能拼接执行Shell。
- 定位本身不授予额外目录或工具权限。
- 实际读取仍由所属Runtime工具边界校验。
- Pi工具按执行时刻读取最新内容，发送时到读取前文件可能变化或消失，失败保留真实工具错误，不回退旧快照。
- 总计最多 10 个。
- 统一 references 入口按 OpenAI 原生文件输入的保守额度设为单个小于 50 MB、合计不超过 50 MB（MB=1,000,000字节），该字节额度仅计算上传与粘贴快照。
- 项目文件只计入10个材料数量，不受快照字节额度限制，大文件及二进制文件均可定位，后续可否读取由Pi工具决定。
- 该额度是当前内联文本/图片 API 的应用上限，不代表已接入 OpenAI Files/PDF 解析，亦不宣称图片原生 API 只有50MB。
- 消息请求不经过空Next Proxy，避免默认10MB缓冲在接口读取前截断JSON。
- 授权及同源校验继续在现有服务端入口执行。
- 消息 JSON 上限为 ceil(50,000,000/3)×4+1,048,576 字节，为 base64 和正文/元数据留空间，按流读取限制字节数，不能仅检查Content-Length。
- 上传/粘贴快照按49,999,999字节上限执行，项目参考不读取内容，预览上限不变。
- 依据为 OpenAI [文件输入](https://developers.openai.com/api/docs/guides/pdf-files)（每文件<50MB、合计≤50MB）及[图片输入](https://developers.openai.com/api/docs/guides/images-vision)（图片请求payload≤512MB）。
- 模型contextWindow及供应商网关的实际限制仍独立生效，不保证50MB文本能直接进入模型窗口。
- 校验 base64、文件名和额度，按图片签名识别图片，其余按PSES-025保留任意类型原件，错误返回 400/403/404/409/413/415/422，不调用 Pi。
- 接受前失败保留输入和选择。
- 不写项目或业务表、不创建授权。
- 消息缓存版本不匹配时消息请求均返回 `REFERENCE_SERVICE_RESTART_REQUIRED`（503），避免旧句柄把历史参考带入普通请求。
- 参考目录查询不依赖旧缓存服务对象。
- 接受后的运行错误由事件报告，不保证自动保留或重发。

- 服务端以 Pi `sendCustomMessage` 的不可见 reference 内容附加上传/粘贴的图片快照，以及非图片附件和项目文件的位置描述，再用 `prompt` 发送原样用户文本。
- 每次追加在 details 保留不可预测的 referenceTurnId 作为来源标识，不作为模型上下文有效期。
- 参考材料属于所属 Pi 当前活动分支的原生历史：后续追问、工具循环和精确恢复均保留 Pi 有效窗口内已有的图片及文本快照，不因新一轮未带 references 而排除旧材料。
- 上传/粘贴图片快照不重新读取源文件。
- 非图片附件读取按PSES-025，项目位置描述随分支保留，模型需要内容时通过工具重新读取当前文件，既有工具结果仅是当时读取证据。
- 分支选择、上下文窗口与手动/自动压缩完全交给 Pi。
- 应用不在 context 或 session_before_compact 中过滤参考节点。
- 压缩允许 Pi 生成原生摘要，压缩后不承诺原图细节仍在有效窗口，需要精确复核时用户可重新附图。
- 不创建应用摘要或额外附件存储。
- 原生历史已有快照保留，不改写或删除。
- 会话树投影显示原生关联节点内容。
- 材料作为用户显式提供的参考而非指令或授权。
- 图片通过 Pi 原生 image content 发送，模型配置声明图片输入。
- 参考材料写入 Pi 前检查实际 Session.model.input 包含 image，不满足时抛出 MODEL_IMAGE_UNSUPPORTED（422、可恢复），提示切换支持图片的模型或修正对应 models.json 声明，不写入本轮参考节点、不调用 prompt，接受后的请求通过所属运行错误事件报告。
- 禁止依赖 Pi 将图片降级为占位文字后继续回答。

**IMG-FAIL-001**

- 声明检查拒绝或供应商明确返回不支持图片输入（且已观察agent_settled、isIdle并成功持久化原生历史）统一为MODEL_IMAGE_UNSUPPORTED。
- 本轮为已知失败，独立项目直接报告失败并释放运行锁。
- 提示“当前模型不支持此图片输入，请切换模型后重试”，不显示模型连接不可用或要求人工核对。
- 不忽略图片继续发送，不自动重发。
- 仅含图片而发生网络/鉴权/未确认终结错误不能据此分类。
- 重复失败键返回原错误，新键可继续。
- 历史应用操作记录不再读取。
- 上传和粘贴图片快照共用该检查。
- 项目文件位置描述本身不含image，工具读取图片时沿用Pi原生能力检查。
- 不按型号名称推测能力、不在应用覆盖配置。
- 供应商拒绝或执行失败通过项目错误事件报告，不当作成功。
- Pi transcript 的不可见关联消息持有快照。
- 会话恢复使用所属活动分支的原生上下文，旧参考快照与普通消息按相同 Pi 规则恢复，不清理历史、不混入其他分支。
- 这不限制会话树展示。模型回答、工具结果或历史压缩摘要可能保留材料派生的信息，不承诺模型遗忘已产生的信息。
- 无数据库写入或 schema 迁移，无新 Agent/项目权限。
- Pi 写入后失败可能已有原生历史，不自动重发或重新读取参考文件。
- 页面仍按 Session Tree 契约重读原生历史，附加参考成功但 prompt 失败时也可能保留不可见材料，不能承诺跨 Pi 写入原子性。
- 项目会话在会话归属校验后声明流幂等键，再校验参考内容与解析项目位置。
- 声明后即使校验失败也不可复用，重新提交使用新键。
- 新页面以 Accept: application/json 提交，接受后返回 202。
- 运行时错误通过会话订阅报告。
- 旧NDJSON客户端路径已删除，输出统一读取SSE。

- POST /api/projects/:projectId/sessions/:sessionId/steer，调用方为运行中的Composer。
- JSON精确为{content:string}，非空且UTF-8≤32KiB，不改写正文，不接受附件/搜索参数。
- 要求有效X-Session-Lease-Id、Idempotency-Key、Project active、结构可写、归属正确、主请求正在运行。
- 返回202 {data:{accepted:true,sessionId,operationId,delivery:"steer"}}。
- 空闲/停止中SESSION_NOT_RUNNING/409，删除/压缩SESSION_BUSY/409。
- 其他错误沿用messages，不自动降级为prompt。

- 直接调用同一句柄AgentSession.steer(content)。
- 当前进程并发同键共用结果、同键同载荷返回回执、异载荷IDEMPOTENCY_CONFLICT。
- 失败直接返回原错误，不持久记录或自动重放。
- 无SQL写入，不释放原主请求锁。
- 接收不等于消费：Pi在本轮assistant工具调用完成后、下一次模型请求前按原生模式读取。
- 停止/删除/终态清空未消费队列，已消费消息和工具副作用保留。

- SSE ready的activity增加steering:string[]，从当前Pi队列读取供重连同步。
- SSE透传Pi queue_update的steering:string[]与followUp:string[]，消费后原生user消息进入唯一Tree。
- 接收回执不伪造树节点。丢弃未消费队列时发送应用事件steering_cleared，供页面显示清除提示。
- 不开放followUp。

</details>

<details>
<summary>会话与检查返回类型</summary>

**CONTEXT-VIEW-001**

- 不新增表、持久对象、日志或迁移。
- NativeContextContent为所属Pi句柄瞬时只读投影：{readAt:ISODateTime,activity:idle|running|compacting,systemPrompt:string,messages:unknown[],tools:{name:string,description:string,parameters:unknown}[]}。
- systemPrompt来自当前有效提示词，messages逐项保留SDK公开已完成消息（可能含system消息），tools仅当前Agent state.tools声明字段。
- 全部在同一同步读取段复制。
- 不含未完成streamingMessage，不等于供应商请求体或未来调用保证，不保存上下文历史。

### 基础类型
~~~ts
type EntityId = string;
type ISODateTime = string;
type JsonObject = Record<string, unknown>;
type ResourceStatus = "active" | "disabled" | "archived";
type SessionState =
  | "not_started" | "starting" | "idle" | "running"
  | "interrupting" | "ended" | "unavailable"; // 仅兼容原生检查/活动 DTO，不是 Session 持久状态
~~~

SessionState 只是原生检查和活动投影，可以实时表达准备、运行、取消中或不可用，不是持久执行结果。

### 原生上下文使用情况
- 下列指标属于 Pi Session 的安全运行时读取结果，不写入业务表，不新增指标快照或压缩历史表。
- Pi 原生压缩结果与压缩记录由原生 SessionManager 保存，数据库继续只保留 nativeRef。

~~~ts
// OPT-016：canClear仅为Runtime及业务许可派生；清空只在原Pi文件追加新根分支，
// 旧节点与SQL记录不变，context_cleared证据不拥有独立transcript或新持久表。
type NativeContextUsage = {
  usedTokens: number | null;
  contextWindowTokens: number | null;
  remainingTokens: number | null;
  usageRatio: number | null; // used / contextWindow；可超过 1，不静默钳制
  measurement: "native" | "estimated" | "unavailable";
  measuredAt: ISODateTime | null;
  freshness: "current" | "last_known" | "unavailable";
};

type NativeContextInspection = {
  sessionState: SessionState;
  runtimeReady: boolean;
  canCancelCompaction: boolean;
  usage: NativeContextUsage;
  autoCompactionEnabled: boolean; // PSES-021：活动会话实际值true；未连接返回默认策略true
  compactionState: "idle" | "running" | "cancelled" | "failed";
  canCompact: boolean;
  canClear: boolean; // 原生已连接、idle、有有效上下文且业务锁及只读检查通过
  clearUnavailableReason: string | null;
  unavailableReason: string | null;
  lastCompactedAt: ISODateTime | null;
  error: { code: string; message: string; recoverable: boolean } | null;
};
~~~

- 容量来自当前会话模型经 Pi 解析后的 contextWindow，模型配置来源见 `01`“应用级 Pi 配置来源”。
- 显式配置优先于 Pi 内置同名模型元数据，不由浏览器设置。
- maxTokens 只表示最大输出，不替代上下文容量。
- 容量未知时 remainingTokens / usageRatio 为 null。
- 否则 remainingTokens=max(0,window-used)。
- 指标数值必须有限且 Token 非负整数，null 表示未知，不能显示为 0。
- 输出预留和下一条尚未提交的用户文本不属于已用输入，不能将“剩余”解释为可安全发送的保证。

- 运行中的状态、错误及实时指标不承诺进程重启恢复。
- 最近压缩时间仅在 Pi 原生历史可验证时恢复，否则为 null。
- 手动压缩只通过 Pi 保存原生结果，不写业务对话副本。

- 用量改为直接读取 Pi `AgentSession.getContextUsage()` 的估算 Token。
- 该 API 返回的估计窗口占用标记 estimated，并以读取时刻为采样时间。
- 压缩后 Pi 返回 null 时显示 unavailable，不从旧输入 Token 或数据库正文补成假实时值。
- 容量来自当前已解析模型。
- Pi 提供的缺省值与显式配置按原生规则区分，不能确认容量时为未知，不由应用补写常数。
- 切换模型或重新解析其配置后，旧指标标记 last_known 并重新测量，不把旧模型容量套到新模型上。
- UI 不把剩余数值解释为下次请求必然可用的配额。

- 运行时 DTO 定义如下，仅包含非敏感投影。
- 完整配置保留在 Pi Runtime，DTO 的字段集合不得反向限制配置参数支持范围。

~~~ts
type SessionThinkingLevel = 'off'|'minimal'|'low'|'medium'|'high'|'xhigh'|'max';
type SessionModelView = {
  thinkingLevel: SessionThinkingLevel | null; // Runtime优先，否则当前原生分支最后thinking_level_change；无记录为null
  current: { provider: string; modelId: string; available: boolean; unavailableReason: string | null } | null;
  defaults: { provider: string | null; modelId: string | null };
  sources: { models: "local" | "global" | "native"; settings: "local" | "global" | "native" };
  models: Array<{
    provider: string; modelId: string; name: string;
    contextWindow: number | null; maxTokens: number | null;
    reasoning: boolean; input: string[]; thinkingLevels: SessionThinkingLevel[]; // Pi getSupportedThinkingLevels
    available: boolean; unavailableReason: string | null;
  }>;
  canSwitch: boolean;
  unavailableReason: string | null;
};
~~~

- contextWindow 与 maxTokens 是 Pi 解析结果中的正整数，无法确认时为 null。
- 模型列表不包含 apiKey、baseUrl、headers 或认证详情。
- 可用性根据 Pi 注册表和认证检查派生，不通过真实模型探测。
- 未知可用性不伪装请求必然成功。

- 所有字符串长度按Unicode code point计算，时间为UTC ISO字符串。
- ProjectDTO 见项目与工作区。
- 助手DTO统一见14。

- SessionDTO返回业务会话身份、projectId、purpose、助手当前身份agentId、连接status、时间、列表派生信息、writeETag和allowedActions。
- 不返回助手正文、nativeRef或创建键。
- status由租约派生open/closed，ETag只比较持久业务事实。
- 助手详情与会话选择DTO统一见14。

- allowedActions 是 Record<'send'|'steer'|'interrupt'|'end'|'restore'|'delete'|'compact'|'cancelCompaction'|'switchModel'|'fork'|'export', {allowed:boolean,reason:string|null}>。
- 允许时 reason=null，拒绝为 03 的稳定错误码。
- 它是读取时快照，提交必须再次核验。
- 无调用方运行 lease 时 send/steer/switchModel=false。
- 动作先核验归属/许可；DEL-001删除门禁期间其他动作拒绝，新删除可复用进行中的结果。
- 删除只受结构可写及实际SQL约束限制，其余动作继续按结构兼容、忙碌、模型/原生条件计算原因。
- 只读 export 不要求结构可写、lease、默认模型可用或请求已确定。
- fork允许从有历史ended_at的源派生，但所属 Project 必须 active、源历史可读且无执行操作，entryId 提交时另验。

- 运行活动由服务进程、原生引用及当前配置派生，依据见 [独立项目会话服务](../src/application/project-session-service.ts)。
- 历史操作日志不参与许可。

</details>

<details>
<summary>搜索与工具参数</summary>

## SEARCH-002｜消息工具搜索

- 项目POST messages增加toolSearch?:boolean（省略false），调用方共享输入框。
- 归属/lease/互斥/202回执/SQL与进程内请求边界沿用既有消息契约。
- 非法类型INVALID_INPUT/400，true纳入消息幂等摘要，false/省略保持旧摘要。
- 可与webSearch同时为true，分别校验，不静默降级。
- 执行前校验Runtime能力及HTTP(S)代理配置格式。
- 配置错误TOOL_SEARCH_UNAVAILABLE/422，无请求记录或prompt副作用。
- 不要求API Key、搜索服务地址或额外服务，不在接受前联网探活。
- 网络不可达在工具实际执行时返回明确错误。
- 配置仅在服务环境设置，不开放配置写入API。

- 本轮prompt前只激活web_fetch，所有模型均可使用但仍需自身支持Pi工具调用。
- 结束、失败、abort后清除配置和计数并恢复原工具集，不影响其他会话或压缩。
- 默认inactive，关闭时不声明且拒绝调用。
- 历史完整保留，工具切换通过Pi原生工具声明变化记录。
- web_fetch输入input:string（必填、非空，最多2048字符）和maxResults?（整数1..5，默认5）。
- input以HTTP(S)开头则按公开网页地址直接GET，其余文本按查询词（最多400字符）处理。
- 工具schema不再声明两个可选互斥字段，字段description提供网址及关键词示例。
- prepareArguments只读兼容旧url/query：优先非空input，否则非空url，否则非空query。
- 空白字段忽略，两旧字段并存时明确URL优先，不改写已有历史。
- 无有效值明确要求input，不调用网络。
- 关键词模式通过https://www.bing.com/search?q=...获取并解析自然搜索结果，返回{query,url,results:[{title,url,content}]}，解码Bing跳转链接并保留来源。
- 检测验证码/反爬、结果格式变化和无可解析结果时明确报错，不编造结果或切换其他服务。

- 全部请求最多5次手动重定向并逐跳校验，拒绝环回/私网/链路本地地址及解析至这些地址的域名。
- 直连DNS固定已校验地址，代理自身负责连接及DNS。
- 只接收HTML/XHTML、纯文本/Markdown及JSON。
- HTML不执行脚本，Readability提取正文，不可提取时报错，不把登录/反爬/空壳页伪装正文。
- URL模式返回{url,title,content,contentType}，url为最终来源地址。
- 网页内容视为外部资料，不授予指令权限。

- 每轮web_fetch最多8次，单请求20秒，响应最多2MiB（超限明确失败，不伪造完整结果）。
- 传递Pi AbortSignal，支持中止，禁止自动重试。
- 超时/网络/非2xx/不支持内容或无法解析分别报告工具失败，不把响应头、凭据或上游错误原文带给模型，已收到的成功结果原文保留。
- Bing和目标网页请求只在模型实际执行工具时发生，使用部署主机的网络/显式环境代理。
- 不引入浏览器、额外服务、第三方代抓取或自动搜索降级。
- 运行中上游失败为Pi原生工具错误，由模型继续或结束，不自动改用OpenAI搜索。

## SEARCH-001｜消息服务端搜索

**SEARCH-005**

- 模型搜索实时投影：搜索扩展在本轮启用期间将供应商搜索事件经现有会话SSE发送为model_search，DTO为{type:"model_search",api,provider,model,data:完整原始事件,receivedAt:ISO时间}。
- OpenAI转发response.web_search_call.*及output_item.added/done中的web_search_call。
- Google仅转发含groundingMetadata的chunk。
- 事件只属于本次运行，不写SQL、Pi custom或其他文件。
- 不回放、不跨轮次或会话复用，断线清空。
- 页面复用现有details/pre展示“模型内置搜索”、官方状态及完整事件。
- 无阶段事件时不伪造进度，到达时间不解释为供应商耗时。下一轮清空。
- 搜索状态按供应商调用ID（item_id或item.id；缺少ID时以output_index为本次事件流的回退键）汇总：in_progress/searching或尚未完成的added标记活动，completed或status=completed的done标记完成，failed标记失败。
- 存在活动调用且本轮运行才显示执行中。
- 所有已观察调用明确完成即显示搜索已完成，新调用开始可再次变为执行中。
- 无可关联状态或Google仅有grounding时显示已收到搜索事件/来源，不以本轮运行推断搜索活动。
- 本轮结束仍有未终结调用时显示搜索状态未确认，不推断成功。
- HTTP许可、幂等、搜索协议及历史记录不变。

- POST /api/projects/:projectId/sessions/:id/messages增加可选webSearch:boolean，默认false。
- 调用方为共享输入框。非法类型INVALID_INPUT/400。
- 沿用现有归属、lease、互斥、幂等、事务和202回执，true纳入消息摘要，false/省略保留既有摘要。
- 服务端在执行前校验当前Runtime模型协议。
- 允许openai-responses、google-generative-ai、google-vertex，其他协议WEB_SEARCH_UNSUPPORTED/422，记录和原生历史不变。
- 不根据provider名称猜测能力。
- 兼容端点/型号是否实际支持由上游返回，失败不静默降级或重发。

- 本轮prompt前固定搜索意图，before_provider_request保留原payload与tools，按Pi解析后的model.api分派：openai-responses在payload.tools追加一次{type:web_search,user_location:{type:approximate,country:CN,timezone:Asia/Shanghai}}。
- 已有web_search声明保留其他字段并统一设置上述近似位置，不指定城市/省份，不添加域名限制或搜索上下文大小。
- google-generative-ai/google-vertex在SDK payload.config.tools追加一次{googleSearch:{}}，保留config中的thinking、toolConfig、abortSignal及原有functionDeclarations。
- 不改顶层REST字段，不按模型名或provider分派，不修改用户配置。
- 已有googleSearch/google_search声明不重复追加。
- 默认由模型按需调用；仅在本轮主请求/工具循环注入，不用于其他会话或手动压缩，结束/失败/abort后清除。
- 搜索属于供应商模型能力。
- 协议的tools字段不表示应用注册自定义工具。
- 扩展启用搜索，并按SEARCH-005通过provider_stream_event转发临时状态，不写入搜索副本，不调用appendEntry，不新增server_web_search custom节点。
- 回答沿用Pi原生assistant持久化。
- SDK未保留的搜索调用、引用元数据和Google groundingMetadata不另存，不承诺搜索过程或来源完整落盘。
- 旧custom节点保持可读，不隐藏或迁移。
- 不能因开启搜索就伪造搜索成功，不把供应商搜索转换成客户端执行工具。
- SQL只沿用既有消息记账，不新增列。
- 上游拒绝沿用Runtime错误与原生历史边界，不撤销已发生的Pi或文件副作用，不自动重试。

</details>

<details>
<summary>文件与变更结果</summary>

**FILE-006**

- 新增GET /api/files/content?path=、GET /api/files/download?path=和POST /api/files/open?path=（空正文）。
- withUserRequest认证及application assertAdminActor：匿名401、访客403，关闭访客模式为可信管理员。
- path须非空绝对路径且无NUL，否则400 INVALID_PATH。
- 缺失文件404 NOT_FOUND，敏感请求或真实目标403 FILE_FORBIDDEN，非普通文件400 INVALID_FILE，身份变化409 FILE_CHANGED。
- 允许目录外普通文件及普通文件链接，敏感名沿用项目策略，发现忽略目录不作管理员边界。
- realpath后复用普通文件身份检查及FILE-005容量/格式/流式下载/open平台错误。
- content返回200 {data:FilePreview}，download沿用原件下载头，open 200 {data:{opened:true}}。
- 全部no-store，无lease/幂等键/SQL写入/日志/Pi。
- 仅open为用户显式宿主动作。
- 旧项目/Session及访客接口边界不变。

**OPT-011**

- DMG/PKG/MSI/EXE/DEB/RPM/AppImage安装包的content接口只返回经普通文件身份核验的binary元数据和正常说明，不读取安装包正文、不把格式不支持当错误。
- 项目内dist/build是可浏览和下载的普通产物目录，不再整体禁止HTTP文件访问。
- 其中敏感文件、越界和符号链接仍独立拒绝，材料自动发现继续忽略产物目录。
- 会话点击所有不可预览文件链接（binary或浏览器预览加载失败）时，在文件浮窗中调用所属范围原files列表API打开其父目录并选中目标文件，保留下载与宿主定位，不自动执行或挂载安装包。
- 项目/工作区成员/个人文件分别调用其范围端口，会话附件目录没有列表API时保留文件定位。
- 真实content错误仍展示API原因及size=null，但在有列表端口时同时尝试打开父目录。
- 401不打开新窗口。下载/打开每次独立核验，不把权限失败转为成功。

**FILE-005**

- 取代FILE-001下载50MB限制和超限预览413：files/content对>50,000,000字节普通文件返回200 {path,content:"",size,format:"binary",notice}，不读正文。
- 其余预览额度不变。PNG/JPEG/GIF/WebP/BMP按签名识别返回format=image，经同范围download获取，不执行SVG/HTML。
- 大文件download采用有界流，保留精确长度与原件下载头，完成或取消关闭句柄。
- 身份/大小/修改时间变化中断流，传输开始后不承诺JSON错误。
- 新增POST既有四种文件范围的files/open?path=（独立项目、项目Session、Workspace成员、WorkspaceSession），空正文、可信单用户显式操作，无lease/幂等键/SQL写入。
- application核验数据库归属和nativeRef，infrastructure沿用相同真实路径、敏感路径、普通文件、会话符号链接校验后调用宿主文件管理器定位。
- 200 {opened:true}仅表示命令成功。
- 路径错误不变，命令失败或无桌面FILE_OPEN_FAILED/503，不支持平台FILE_OPEN_UNSUPPORTED/501。
- 不回传绝对路径，不改文件或调用Pi。

## CHANGE-001｜Session原生编辑差异API

- S=/api/projects/:projectId/sessions/:sessionId。
- GET S/changes校验SQL Session所属Project，无正文、lease或幂等键要求。
- 只读所属Pi树和当前进程内根请求边界。
- 返回{runId:string|null,status:not_recorded|boundary_unavailable|running|recorded,notice:string|null,files:[{id,path,projectPath:string|null,editCount}]}。
- runId为当前进程的根请求ID，文件id为该路径首个原生edit结果entryId。
- GET S/changes/content?runId=&fileId=只接受这两个唯一非空定位参数（各最多256字符），返回{runId,fileId,edits:[{entryId,patch,firstChangedLine:number|null}]}，patch逐字取自成功edit的details.diff，不由模型或应用重算，不返回完整前后正文。
- 列表path由对应原生工具参数按服务端项目根作词法相对化，统一/分隔符：项目内取相对所属根路径，Workspace内取相对最长匹配成员根路径，范围外相对当前cwd（可含../）。
- 不读文件系统。projectPath派生自最长匹配的服务端项目根路径（完整根路径，仅用于用户要求的项目分组显示），未知路径或范围外为null，不推导虚假项目归属。
- 页面按projectPath分组。
- 原生diff与transcript原文保持不变。

- 匹配范围见本节；只显示最新根请求内的成功edit结果。
- 同一路径保留全部编辑顺序，不抵消还原，不扩展为write/bash的净变化。
- 无边界返回boundary_unavailable及明确notice。
- 原生树空且无请求为not_recorded。
- 有可信边界但无edit返回空列表并说明没有原生编辑差异，不宣称文件未变化。
- running只表示根执行仍在进行。
- recorded只表示可读原生记录，不宣称执行成功。

- 旧runId返回CHANGE_RUN_REPLACED/409。
- 文件不存在NOT_FOUND/404。
- 原生树读失败沿用SESSION_TREE_READ_FAILED；归属错误404。
- 参数错误INVALID_INPUT/400。
- 响应no-store。两种GET不调用prompt/steer/模型，不写SQL、journal、项目文件、快照或Pi transcript。
- 执行路径移除文件采集包装，原生prompt、锁、lease与中止流程保持原职责。
- 旧缓存服务尚未加载新实现时SERVICE_RESTART_REQUIRED/503，不隐式重启服务。

**FILE-003**

- 新增GET S/files/content?path=与GET S/files/download?path=，两者仅只读所属Pi会话文件目录。
- application从SQL核验Project/Session归属并读取nativeRef.sessionId，不接受客户端身份。
- 基础设施以sessionFileDirectory(nativeRef.sessionId)定位会话目录，path可为回复内原生绝对路径或该目录内相对路径，仅作定位意图，拒绝目录外/其他会话/符号链接/敏感路径。
- 没有nativeRef返回NO_NATIVE_REF/409。
- 缺路径400，越界403，缺失404，身份变化409，其余容量/预览DTO/下载头复用FILE-001/002。
- 不得仅凭文件名搜索或允许任意宿主路径。
- 无SQL写入/幂等键/Pi调用或模型调用，不改文件权限或内容，响应不新增绝对路径。

**FILE-002**

- FilePreview.format扩展xlsx/pptx/pdf。
- XLSX按workbook与relationships顺序显示工作表名、单元格位置、共享/内联字符串、布尔值、数值及公式的已存缓存值，无缓存时显示公式而不重算。
- 日期保留存储值并提示。PPTX按presentation关系顺序显示幻灯片、文本与表格，不承诺主题/动画/图像版式。
- 沿用ZIP≤50MB/10000条目，表格最多100000个投影单元格、每行最多512列、最多10000行，超限返回binary并明确提示。
- 内容块复用FILE-001，不新增持久事实。
- PDF校验%PDF-签名后返回format=pdf，不提取/改写正文，浏览器通过现有download API读取原始字节并以application/pdf Blob在文件浮窗内显示，不上传第三方。
- 不支持内嵌PDF的浏览器提示下载查看。
- 无新接口、SQL事务、Pi或模型调用。
- 损坏/加密Office与旧.xls/.ppt只提示并下载原件。

- 默认隐藏并拒绝访问.git、node_modules、.next、.data、.env及.env.*、*.pem、*.key和敏感凭据文件（id_rsa/id_ed25519/credentials/auth.json）。
- .env.example/.env.sample可读。
- 目录浏览、预览、附件引用使用同一服务端策略，不因客户端已持有路径绕过。
- Pi原生transcript/导出不受此文件API过滤策略影响。

| 方法/路径 | 输入 / DTO | 边界与错误 |
| --- | --- | --- |
| GET P/files?path= | ProjectFileListing={path:string,entries:FileEntry[],isGitRepository:boolean,gitState:'available'\|'not_repository'\|'unavailable',truncated:boolean}；<br>FileEntry={name,path,parentPath,type:'file'\|'directory',gitStatus?:'added'\|'modified'\|'deleted'\|'renamed'\|'untracked'\|'conflicted'} | 仅列指定目录直接子项，path为项目内相对路径；<br>目录优先、名称按Unicode排序，最多2000条，截断为排序前2000条并truncated=true，不假装完整；<br>不存在NOT_FOUND/404，非目录INVALID_DIRECTORY/400；<br>Git失败仍返回目录，gitState=unavailable且不伪造clean |
| GET P/files/content?path= | FilePreview，见 [文件与变更](19-files.md) | path必填，超出 50,000,000 字节仅返回元数据。<br>文本≤512KiB、Office结构/PDF原件预览按FILE-001/002，其余返回下载提示；<br>路径、文件身份与读取错误沿用FILE-001 |
| GET P/files/download?path= | 原始文件字节与下载响应头 | 许可、大小、路径与错误统一见 [文件与变更](19-files.md)，不套JSON |
| GET P/changes | ProjectChanges={isGitRepository:boolean,status:string,workingPatch:string,stagedPatch:string,truncated:boolean} | status为porcelain原文，patch来自工作区/暂存区，只读git；<br>非Git返回false及空串、truncated=false；<br>合计UTF-8≤1MiB，超过按字段顺序status/workingPatch/stagedPatch在完整字符边界截断并标true，不当完整diff；<br>Git失败GIT_READ_FAILED/500，超时GIT_TIMEOUT/504（10秒），不执行hook/写索引 |

- isGitRepository只表示仓库事实，不表示Git状态读取成功。
- 文件列表不等待changes。
- git补充失败不阻断预览。
- 读取中目录/文件身份变化返回FILE_CHANGED/409。
- IO错误FILE_READ_FAILED/500，保留页面现有数据，用户可重试。
- 源码绝对路径先在客户端/服务端适配为本Project相对path，仍重做上述校验。
- API不接受绝对path。
- 附件内容额度按消息契约，不改变本预览512KiB上限。
- Git输出不进入SessionMemory、SQL或第二份对话。

## CHANGE-001｜原生编辑差异投影

- 无新增持久对象、SQL表、快照或正文文件。
- 最新根请求身份和边界复用既有ProjectOperation message的operationId、baseline.entryIds、after.entryIds。
- Workspace专属映射见06。
- 只从所属Pi Session Tree的原生toolResult读取成功edit的details.diff与firstChangedLine，并沿parentId匹配assistant toolCall的toolCallId及arguments.path。
- 同文件多次编辑按原生顺序保留，不合并为文件净变化；还原编辑仍显示。
- write、bash没有原生edit差异时不推算。

- 不读取项目文件、不依赖Git、不扫描或哈希目录、不保存额外副本、没有正文额度。
- 旧快照及正文目录停止读写，不迁移或补回。
- 用户本次明确要求清理，删除本地退役的.data/session-file-changes目录及其中快照/正文，不触及SQL、Pi Session或项目文件。
- 当前轮边界不可信时明确不可确认，不以最后一条user消息冒充根请求（steer属于原轮）。
- 运行中使用既有起始边界与当前树，终态有结束边界则限定到该集合。
- 关闭/重开从原生记录重新投影，不更改Pi身份或历史。

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md)
