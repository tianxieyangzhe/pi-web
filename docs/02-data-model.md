# 02｜数据库模型

新库有 **13 张业务表**。业务归属在 SQLite，消息在 Pi 文件，归档与持续引用单独保存。

[存储总览](#存储总览) · [运行数据目录](#运行数据目录) · [SQL 以外的事实](#sql-以外的事实) · [会话归属](#会话归属) · [表数量与模型可读性](#表数量与模型可读性)

## 存储总览

| 组成 | 表数 |
| --- | --- |
| 项目、工作区与助手 | 8 |
| 图片工作台 | 3 |
| 用户与访客会话 | 2 |

- 依据 [Schema 组合](../src/infrastructure/database/schema.server.ts) 和 [空库初始化](../src/infrastructure/database/database.server.ts) 的 `usersTargetSchema`。
- 历史表数只适用于当时版本。

| 范围 | SQL 表与关系 | 定义 |
| --- | --- | --- |
| 独立项目 | `projects` 一对多 `sessions`，`mcps` 保存连接配置。日常是预置项目 | [核心表](../src/infrastructure/database/core-schema.sql) |
| [工作区](#workspace) | `workspaces` 一对多 `workspace_projects` 和 `workspace_sessions`。会话主项目须属于同一工作区 | [成员与会话](../src/infrastructure/database/workspace-schema.sql) |
| [助手](#assistant) | `agents` 存当前配置，`agent_project_contents` 按助手和项目关联内容。三类会话各自持有 `assistant_id` | [助手约束](../src/infrastructure/database/assistant-schema.sql) |
| [图片](#images) | `image_conversations`、`image_tasks`、`image_assets` 的归属由业务事务核验 | [图片表](../src/infrastructure/database/image-schema.sql) |
| [访客](#users) | `users` 持有资源授权，`guest_sessions` 同时限定用户及项目或工作区 | [用户](../src/infrastructure/database/users-schema.sql) · [访客会话](../src/infrastructure/database/guest-sessions-schema.sql) |

## 运行数据目录

部署时让工作目录与[配置根](01-architecture.md#3-应用级-pi-配置来源)一致。文件按需创建，新安装不一定存在所有目录。

| 路径 | 用途 | 路径来源 |
| --- | --- | --- |
| `.data/ai-workspace-v5.sqlite` | 业务库。相邻的 `-wal` 和 `-shm` 由 SQLite 管理 | [工作目录](../src/infrastructure/database/database.server.ts) |
| `.data/project-pi-sessions/`、`.data/workspace-pi-sessions/` | 项目和工作区的 Pi 会话树 | [工作目录](../src/infrastructure/pi/pi-session-runtime.server.ts) |
| `.data/session-opened/` | 最近打开时间 | [工作目录](../src/infrastructure/sessions/session-open-history.server.ts) |
| `.data/session-archives/` | 侧栏归档标记，删除会影响显示状态 | [配置根](../src/infrastructure/sessions/session-archive.server.ts) |
| `.data/session-files/` | 上传原件和提取内容 | [配置根](../src/infrastructure/references/session-files.server.ts) |
| `.data/session-context-files/` | 持续引用清单 | [配置根](../src/infrastructure/references/session-context-files.server.ts) |
| `.data/image-sessions/`、`images/` | 图片讨论历史和图片资源 | [配置根](../src/bootstrap/images.server.ts) |
| `users/` | 用户个人文件 | [配置根](../src/application/user-files-service.ts) |

Windows 桌面版还可能创建 [`.data/webview2/`](15-packaging.md#3-桌面入口与运行行为ops-008)。

`.data/` 下的 `bots/`、`project-session-operations/` 和 `guest-project-session-operations/` 已退役。运行时不依赖这些目录，也不会自动清理其他环境的历史文件。

## SQL 以外的事实

| 事实 | 保存位置或来源 | 生命周期 |
| --- | --- | --- |
| 原生会话树 | Pi Session 文件，以 `nativeRef` 精确恢复 | 每个业务会话独占，删除业务记录不删除 Pi 文件 |
| 最后打开时间 | [session-opened](../src/infrastructure/sessions/session-open-history.server.ts) | 成功打开时记录，独立于排序和消息时间 |
| 归档 | [session-archives](../src/infrastructure/sessions/session-archive.server.ts) | 按身份保存归档标记，拖动顺序另由 `created_at` 决定 |
| 项目持续引用 | [session-context-files](../src/infrastructure/references/session-context-files.server.ts) | 按会话保存，显式移除。与本轮上传分开 |
| [供应商与默认值](#settings) | 选中目录的 `models.json` 和 `settings.json` | 两文件同源，运行时交给 Pi 解析 |
| [工具执行](03-interaction-logic.md#tools) | 原件与结果文件 | 工具选择、租约、锁、流式进度与浮窗状态不写业务表 |

## 表数量与模型可读性

- 结构调整要说明原因、约束、表数变化和旧数据映射。
- 历史迁移须单独授权，启动时不得自动重建或改写旧库。
- 相关约束见 [工作区存储](#workspace-storage) 和 [助手索引](#assistant-constraints)。

## 会话归属

| 会话表 | 归属 | 固定关系 |
| --- | --- | --- |
| `sessions` | 管理员的独立项目 | `project_id` 指向唯一项目 |
| `workspace_sessions` | 管理员的工作区 | `default_project_id` 必须属于同一工作区 |
| `guest_sessions` | 访客本人 | `user_id` 和 `scope` 共同限定所属项目或工作区 |

- 三类会话都保存 `assistant_id`、`purpose` 和首次绑定的 `native_ref_json`。
- 关闭不删除记录，`ended_at` 仅保留历史值。
- 运行与订阅状态见 [交互模型](03-interaction-logic.md)。

<a id="core"></a>

## 项目与会话

项目根目录唯一。会话创建键与载荷摘要成对保存，原生身份绑定后不可替换。

<details>
<summary>字段、约束与历史映射</summary>

**RECENT-001**

- 日常使用普通项目project_daily，首次显式准备时固定真实daily目录，已有会话目录不变；预置项目受保护。
- 新建会话初始选择内置素白，用户显式选择优先。
- 助手关系见[助手模型](#assistant)，选择事务及空提示词装配见 14；不创建助手文件。

**OPERATION-JOURNAL-REMOVE-001**

- 项目与Workspace操作证据日志整体退役，不定义替代持久操作对象或unknown状态。
- 旧操作日志不参与校验，已有 Pi 自定义节点随原生历史保留。
- SQL既有创建ID/摘要、nativeRef、归属与最后打开时间保留。
- 请求去重及本轮entryIds边界只在进程内，重启后缺边界返回null。
- Workspace专属事实见06。

### OPT-009/010｜会话排序与归档

- Session.createdAt在显式拖动整理时允许改变，替代下文Session created_at不可变的业务约定。
- SQL排序仍为created_at,id，时间不再保证原始创建时刻。无新排序字段。
- 原生身份、归属、创建幂等键、purpose及其余列保持逐值不变。
- 兼容现有禁止UPDATE created_at的触发器：短SQLite事务读取完整行、DELETE后以同ID INSERT完整列，仅替换created_at。
- 同组多行时间重排同事务提交。
- 保持外键/唯一约束/触发器，失败整体回滚，不关外键、不修改Schema。
- 将来有会话入向外键时须复核，此操作不得绕过约束。

- SessionArchive独立持久事实为{version:1,scope:project|workspace,ownerId,sessionId,archived:boolean}，保存于应用.data/session-archives/<SHA256身份>.json。
- 身份额外包含当前访客userId或管理员null，访客规则见11。
- 文件不存在为未归档，损坏明确失败，原子替换并fsync。
- 它不拥有Pi transcript，无归档时间/副本/新Session，不复用ended_at、status或Project archived状态。
- 删除会话后文件保留不可访问的孤立历史。
- 列表/单会话DTO增加archived:boolean及organizationETag:string，后者是身份、createdAt和archived的摘要，仅供整理API条件写。
- 原writeETag语义不变。

- 表数量不变，既有SQL无需迁移，未发生用户动作时不改历史。
- 归档不用任意JSON列，不新增表。
- OPT-011安装包沿用普通宿主文件，不新增安装包模型。
- binary元数据及父目录列表均读取原文件API。
- 真实预览错误的FilePreview.size允许null表示未知，不能将不支持正文预览当文件读取错误。

**SLIST-002**

- 两类SessionDTO额外返回lastOpenedAt:string|null，来自应用级SessionOpenHistory，不由消息/createdAt/updatedAt推导。
- 独立持久事实仅为(scope=project|workspace,ownerId,sessionId,openedAt)，唯一键为该三元组。
- 一份版本化JSON文件原子覆盖最近值，位于.data/session-opened/SHA256(三元组).json，不保存正文或任意扩展，不新增SQL表/列及历史迁移，不属于Pi transcript。
- 读取须核对版本、完整身份及ISO时间。
- 无文件为null，损坏明确报错。
- 原记录只在新连接成功创建前更新。
- 打开失败、幂等重放、心跳、消息及列表读取不写。
- 重启仍保留，删除会话后文件保留为无引用历史，不复用ID或回填旧记录。
- runtime handle建立后文件写入失败不发lease，报可重试错误，已建立身份/句柄保留。
- 文件存取属于infrastructure，application只通过端口读写，不调用Pi。
- lastOpenedAt不进入writeETag。

- ended_at保留为历史字段，只读、不清空，不再表示当前生命周期或限制打开、发送、型号切换、压缩和Agent采用；新关闭不写该列。
- 原数据库约束和迁移快照保持原样，因此无需新结构迁移。
- 内部SessionState仅作为Runtime活动类型供执行协调与原生检查使用，不在SessionDTO/WorkspaceSessionDTO暴露。
- 公共DTO仅status=open|closed，不返回state/endedAt。
- ETag只包含持久事实，不能随连接开闭变化。

- purpose 保存用户填写的会话说明，省略时为空串，最长 500 字符。
- 侧栏按 SLIST-002 读取所属 Pi 最新用户输入，空值显示“新会话”。
- 不另建摘要和标题列。

- nativeRef 含 kind、sessionFile、sessionId、cwd，首次建立后不可替换或清空，只在服务端用于精确恢复。
- 每个 Session 对应独立 Pi Session Tree，节点 ID、父子关系、内容及活动叶子由 Pi SessionManager 管理。
- 单独切换叶子不保证跨重启持久化，恢复以 Pi 原生结果为准。
- 历史分支不因不活动而消失。
- 对话与树预览均是该树的投影，不新增持久副本。

- PSES-024 的位置引用只解释历史消息。
- 当前从文件预览设置的项目引用按 CTX-001 持久化，上传图片与非图片按 PSES-010、PSES-025 处理。

**PSES-025**

- 新增应用管理的附件文件（访客可编辑当前会话附件，见 11 USER-032），不新增SQL表或业务列。
- 文件归所属Pi原生sessionId，目录为<applicationConfigRoot>/.data/session-files/<SHA256(sessionId)>/<SHA256(原文件名+NUL+原始字节)>/。
- 该身份与Pi恢复一致，不使用cwd或客户端路径决定归属。
- 目录中original.<安全扩展名>保存完整原始字节。
- content.txt为可选、由原件确定生成的UTF-8读取副本。
- 原件可为任意文件类型（含pcap/pcapng），不以能否提取正文决定是否保存。
- Pi参考消息记录原名、原件位置、读取位置及提取结果，文件不拥有独立transcript。
- 存储按不同会话分目录、同会话同名同字节去重，同名不同内容创建新身份。
- 文件已存在须校验字节，不覆盖损坏或被替换文件。
- 目录0700，文件0400。
- 应用只操作自己创建的目录，拒绝符号链接。
- 会话关闭、进程重启、压缩及业务记录删除不自动删除附件，以免已有Pi分支引用失效。
- 无自动GC或迁移，旧快照不转存。
- 失败前已落盘的不可变文件可保留，Pi写入不承诺与磁盘跨介质原子性。
- 不得重用其他会话文件或从损坏文件静默重建。
- 文件存储不影响上传额度和已有SQL结构。
- PSES-028使用Pi原生工具后，分目录和0400仍是存储约束，不声明宿主同用户进程具备跨会话文件系统隔离。
- 原生bash不受附件存储服务的路径检查约束。
- 会话归属、Pi身份、原件不可变的应用存储策略不变，不新增SQL或迁移。

**BOT-REMOVE-001 历史基线**

- Bot整体退役，只保留Project、Agent、Session及Workspace模型。
- 目标Schema从14张表减为7张：projects、mcps、agents、sessions、workspaces、workspace_projects、workspace_sessions。
- 退役bots、bot_conversations、project_calls及四张Bot项目/Agent关系表，移除agents.bot_id和sessions的bot_conversation_id/participant_name/assignment/collaboration_state/bot_joined_at及依赖索引、外键、触发器。
- 旧Coordinator、Task、Bot及派发/协作模型整体退役，不保留模型、API、旧Schema副本或未来接入计划。
- Agent用途仅project，能力仅readFiles/writeFiles。
- 旧AgentPolicy/PiAgentExtension及maxParallelTasks一并移除，历史会话仅提取旧引用的agentId/revision/name作为不可执行标识，不加载旧能力或调度配置，原始JSON在数据库中保持不变。
- MCP引用检查仅查询现存Session，不查询退役Task。
- Agent仍为独立版本化Markdown，不拥有transcript。
- Session仍独占原Pi身份，不再有Bot父级或协调来源派生。
- 舍弃保留空表/隐藏JSON兼容方案，避免无功能的持久关系继续控制独立会话。
- 历史映射：退役表、列、协调Agent和旧Markdown须在用户另行决定迁移时完整归档。
- 源码退役阶段只实施目标Schema与代码删除。
- 其后用户另行授权的DBUP-002已按当时的升级方案完成迁移，不清库、不删除原Pi文件。
- 已有旧库由通用Schema校验阻止写入并报告SCHEMA_INCOMPATIBLE。
- 读取现存Project/Session及Pi全树不调用Bot兼容逻辑。
- 旧目标迁移脚本、Schema副本及旧OpenCode协调/子代理参考快照退役，不保留旧模型设计副本。
- 追溯使用git历史。

### 退役应用记忆与旧库处理

- SessionMemory 功能整体删除。
- 目标 Schema 退役 session_memories 一张表，删除 sessions.session_memory_id 及其外键、唯一键、组合键和相关触发器。
- 工作区约束见下文。表数量减少 1，不引入替代表、影子摘要或兼容记忆对象。
- 当前独立事实只有 Session 与 Pi 树归属。
- 原有七字段总结、草稿、模板来源和审阅游标不再有运行职责，保留空表或自动创建占位记录会继续制造无效依赖，因此不采用。

- 创建会话只插入 sessions。
- 删除只删除 sessions。
- 项目、Agent、会话 ID、purpose、时间、原生引用及 Pi 历史保持原值。
- 旧 session_memories 内容不映射到 purpose、提示词或 Pi transcript，也不自动复制成新摘要。

**历史库处理由用户单独决定**

- 可以保留原库，暂缓结构迁移。
- 也可以在独立授权后，先把退役表和会话旧关联导出为只读归档，再执行删除目标表/列/约束的显式迁移。
- 默认不提供或执行改写脚本，不删除记录、不重建数据库，也不为兼容旧库继续启动记忆能力。
- 归档不进入应用模型或 API。

- 现有库含强制旧绑定时无法直接按目标写入，创建、更新、派生及删除返回 SCHEMA_INCOMPATIBLE，明确说明需要用户决定结构升级。
- 已有会话元数据和 Pi 历史可按只读兼容读取，但不得依赖退役内容或因损坏记忆阻断原生历史读取。
- 应用启动只初始化全新空库，不隐式迁移历史。
- 所有后续表调整仍须说明独立事实、数量、关系与历史映射。

- 数据库固定为 .data/ai-workspace-v5.sqlite。
- 结构设计和代码删除不等于旧记录物理删除授权。
- 此前已完成的迁移只覆盖当时目标。
- 新模型的实现与验收状态见 [05 所列功能专题](05-requirements.md)。

| 对象 / SQL 表 | 字段到列、类型与默认值 | 身份、关系与生命周期 |
| --- | --- | --- |
| Project / projects | id→id TEXT PK；name→name TEXT NOT NULL（1..120 字符）；<br>description→description TEXT NULL（≤2000 字符）；<br>kind→kind TEXT NOT NULL（code/knowledge/general，创建默认 code）；<br>rootPath→root_path TEXT NOT NULL UNIQUE；<br>status→status TEXT NOT NULL（active/disabled/archived，创建 active）；<br>createdAt/updatedAt→created_at/updated_at TEXT NOT NULL UTC ISO | id/created_at 不可变；<br>root_path 为可访问的规范真实绝对目录，同独立项目表内 UNIQUE；<br>与 Workspace 不比较。<br>存在 Session 或其他 FK 引用时不可改 root_path 或删除；<br>状态变化不改变 Pi 身份。只 active 接受新会话与执行；<br>disabled/archived 仍可读历史和删除符合条件的会话 |
| Session / sessions | id、project_id、assistant_id、purpose、native_ref_json、native_metadata_json、mcp_ids_json、mcp_snapshots_json、created_at、updated_at、last_activity_at、ended_at、create_request_key_hash、create_request_sha256 | id/project_id、已绑定nativeRef和创建键不可变；<br>创建键两列同空或同有，非空时按项目唯一。created_at仅允许OPT-009显式调整；<br>当前助手保存在会话行，见本文 PROMPT-010 |
| MCP / mcps | id、name、description、config_json、access_policy、status、created_at、updated_at | 配置为 JSON 对象，策略为 read_only、approval 或 allow。保存配置不代表连接可用 |
| Agent / agents | [当前配置、内容与范围](#assistant) | 不拥有 transcript，三类会话通过 assistant_id 选择当前身份 |

**本轮持久化取舍**

- 保留旧state/status并双写会继续制造进程退出后虚假running及两份生命周期，因此移除。
- ended_at只保留迁移时的历史结束事实，不参与当前执行许可。
- 创建键采用原Session表的两个有约束列承载，与Session存在性同事务，不增建幂等SQL表。
- 项目不再持久保存跨Pi/SQL边界的操作证据。
- 关系为Project→Session→唯一Pi树。
- 助手关系及本次表数量变化见14。

- Session的存在性由记录存在决定。
- ended_at只记录历史结束时间，新关闭不写入。
- 安全DTO.status由连接租约派生open/closed，不再写sessions.status。
- sessions.state不再承载运行事实。
- 两列在目标新空库移除。
- 历史迁移须先校验 closed/ended_at 一致，旧 ended 且缺 ended_at、closed 且无时间或相互冲突的行阻止迁移并列出记录，由用户决定修复，不伪造时间。
- 历史 state 中 starting/running/interrupting/unavailable 不自动转为执行结果，迁移前原值随归档保留，原生证据不明仍进入 unknown。
- 旧 status=open 但有 ended_at 也须核对，不静默纠正。

- native_ref_json 只允许 kind='pi'、sessionId/sessionFile/cwd 非空字符串。
- cwd 必须等于绑定 Project 的规范 root_path。
- 对非空引用分别创建 JSON 提取表达式 UNIQUE(sessionId)、UNIQUE(sessionFile) 索引，阻止两个独立项目 Session 共用原生身份/文件。
- 同一身份与 Workspace 冲突时应用在创建/绑定前检查并拒绝，本轮不修改 Workspace Schema。
- JSON 中单个字段不允许后续补写改变恢复身份。
- 首次打开使用条件 UPDATE native_ref_json IS NULL，影响行数必须为 1 或核验已存在的同一引用。

### 历史迁移边界

- DBUP-001、DBUP-002为既往已授权迁移，不授权本次目标。
- 旧脚本与存储机制已退役，追溯使用Git。
- 本次只读盘点、冲突处置及清理脚本统一见14，不生成退役副本。

### CTX-001｜Session 持续参考文件

- 仅参考项目文件改为Session独立持久事实，不属于Project/Workspace配置。
- 专用类型化清单存于应用.data/session-context-files/<SHA256(业务Session ID)>.json，version=1，items按添加顺序保存：id(内容和来源的SHA256)、name、source=project、projectId、path、kind=document、content(文档完整UTF-8正文)、contentSha256。
- 上传和粘贴继续按PSES-025处理，不进入此清单。
- 清单中的Session ID必须匹配读取身份，writeETag为清单规范序列化摘要。
- 关系为业务Session→0..10份参考快照。
- 两个scope使用现有全局唯一Session ID，服务端必须先核对归属。
- 参考项目文件在添加时形成快照，不随源文件变化；重新添加才能更新。
- 不新增SQL表，正文不塞入sessions任意JSON。
- 专用文件承载明确且无需SQL联查的单Session配置，原子替换清单，历史原文件/Pi记录不修改。
- 与原附件历史无自动映射、不扫描历史生成引用，无SQL迁移。
- 删除仅移除清单引用，用户原件、历史上传文件和Pi历史保留。
- 发送、关闭、重启不移除引用。
- Session删除后清单保留为孤立历史，不再可经已删除Session读取，无自动GC。

</details>

<a id="workspace"></a>

## 工作区

每个工作区维护有序成员。主项目固定，成员身份不跨工作区共享。

<details>
<summary>字段、约束与历史映射</summary>

功能与验收见 [工作区与跨项目会话](06-workspace.md)。

### WorkspaceProject：工作区所属项目

- WorkspaceProject 是工作区内独立管理的项目记录，保存自身身份、所属 Workspace、真实根目录和排序。
- 是否仍在当前项目集合中由关联记录的存在派生，不新增管理状态列，不定义 description。
- 项目名称由所选目录的最后一级目录名派生，无手工名称字段。
- 服务端从所选目录计算，客户端不能另传名称覆盖。
- 每条记录只属于一个 Workspace。
- 不同 Workspace 不共用项目记录，即使目录相同，也分别拥有项目身份和状态。
- 独立项目 Project 继续由 `02` 定义，工作区项目不与其共用记录，也不通过独立项目 ID 或相同路径建立自动关联。

- 工作区新增项目直接在当前 Workspace 中登记目录和项目信息，不要求先创建或选择独立项目。
- 独立项目的新增、改名、路径变更、归档及其他配置修改不改变 WorkspaceProject。
- WorkspaceProject 的新增、路径变更、归档及其他配置修改也不改变独立项目，路径变更后的显示名称仍按最后一级目录名派生。
- 各自的会话与执行配置不自动复制、共享或同步。

- WorkspaceProject 不拥有项目 Session 或 Pi transcript。
- 会话归 Workspace，跨项目工作在该会话内完成。
- 知识资料目录也可作为工作区项目登记，不因此生成独立项目。

- 不同工作区之间，以及工作区项目与独立项目之间，允许根目录完全相同或互相包含。
- 创建、修改、列表读取和运行许可不得因其他工作区或独立项目已登记相同、规范化后相同或重叠路径而拒绝，也不得按路径去重、合并记录、自动建立关联或同步配置。
- 不设置跨工作区或跨模式的 rootPath 唯一约束，不以符号链接解析后的同一真实目录作为跨范围冲突依据。

- 业务记录独立不等于物理文件自动隔离。
- 指向相同目录时，文件修改会作用于同一份代码。
- 本版不自动复制 checkout，也不声称项目身份独立能隔离磁盘副作用。
- 不得以避免此类副作用为由增加跨工作区或跨模式的路径占用校验、重叠目录门禁或 PROJECT_BUSY 拒绝。
- 会话自身的运行互斥继续按通用契约执行。

### Workspace

- Workspace保存自身身份与有序成员项目集合，不保存资源级默认项目。
- 新建会话主项目省略取列表首项。
- 它不拥有独立于会话的Pi transcript。

工作区范围以服务端保存的 WorkspaceProject 归属和状态为准，系统提示词不授予目录权限。

- 每个 Workspace 可以拥有零个或多个 Session。
- 每个工作区 Session 只属于一个 Workspace。
- 要求至少一个成员项目；Session创建时确定主项目。
- 配置在工作区没有运行、压缩时条件更新。
- 已有会话的默认项目不得移除或改目录。
- Workspace 本身首期不提供物理删除或归档。
- 会话允许用户显式删除，见 WSP-015。

### Session

- Session 是属于 Workspace 的一次独立持续对话，独占一个 Pi AgentSession/SessionManager 和一棵原生树。
- 同一个 Session 中的所有项目读取、修改、命令执行和验证都由这个 Pi Session 完成并记录。
- 不同 Session 的原生身份、树与历史分别独立。

- 新建会话使用用户选定的WorkspaceProject，省略时取当前成员列表首项。
- 助手身份、范围校验及选择事务统一见14，不接受助手版本或正文快照。

- 默认目录必须来自当前 Workspace 的项目集合，并由服务端读取 WorkspaceProject.rootPath。
- 客户端不通过自由输入绝对路径替代项目选择。
- 默认项目的语义字段定为 `defaultProjectId`，正式创建 API 见 06 §6。

- Pi 初始 cwd 为选定项目根目录。
- 访问其他项目时显式定位目标项目，不为该项目另建 Session。
- Session 的 workspaceId、defaultProjectId 及已建立 nativeRef 固定，不允许更换。
- 目录配置不得使已建立会话静默换 cwd。
- 已有 Pi 原生身份继续按 `03` 精确恢复，不根据页面选择或最近目录换树。

- 工作区会话仅持久化于 workspace_sessions，不绑定独立记忆。
- 会话元数据和原生树属于该会话自身，不借独立项目 sessions 承载。
- 持久名称保留purpose。
- 侧栏按SLIST-001/002投影最新用户输入与最后打开时间，无输入时显示新会话。

</details>

<a id="workspace-storage"></a>

## 工作区约束与历史映射

三张工作区表独立保存，旧数据按原归属核对。

<details>
<summary>字段、约束与历史映射</summary>

功能与验收见 [工作区与跨项目会话](06-workspace.md)。

- 独立持久事实为Workspace身份、有序WorkspaceProject及其归属、Workspace与多个Session的归属及每个Session主项目。
- 资源不保存默认项目；排序变化不改写已有会话cwd和原生身份。
- 助手专属模型见14。

- Workspace/WorkspaceProject 为一对多外键归属关系。
- 不同工作区的项目身份独立，不跨工作区复用记录，不按路径判定身份或设置跨模式唯一约束。
- Workspace/Session 为一对多关系，每个 Session 独占 Pi 身份。
- 目标工作区使用 workspaces、workspace_projects、workspace_sessions 三张表，不复用独立项目 sessions 的 Project 外键。

- workspaces 保存 id/name、创建幂等键及载荷摘要、时间。
- workspace_projects 保存 id/workspace_id/root_path 和排序 ordinal，名称实时派生，无描述。
- workspace_sessions 保存 id/workspace_id/default_project_id/assistant_id/purpose/native_ref_json/ended_at、创建幂等键及摘要、时间。
- Session主项目使用组合外键约束同Workspace，会话归属、default_project_id、创建身份及已建立nativeRef不可替换。
- 所有历史外键 ON DELETE RESTRICT。
- 运行状态在进程内，不定义未确认请求持久状态或新增运行状态列。

- 工作区表数量保持三张。
- 全局退役表及数量变化见 02“表数量与模型可读性”，本文只定义工作区专属映射：workspace_sessions 删除 session_memory_id、相关唯一/组合外键及身份触发器中的旧绑定检查。
- 当前创建和删除只写 workspace_sessions。
- 会话 ID、workspace_id、default_project_id、purpose、时间、创建幂等事实及 native_ref_json 原值保留，不创建新归属或替代摘要。
- 旧必填绑定未处理时阻止写入并返回 SCHEMA_INCOMPATIBLE，不为兼容结构生成占位记录。

- 磁盘历史数据不在本次源码退役中删除或转换，不拼接 Pi 历史。
- 全新空库使用目标 Schema，旧库不在应用启动时执行 DDL。
- 历史表清理、归档及迁移须单独决定。

### 操作证据日志退役

- 不定义WorkspaceRequestJournal持久对象。
- 不依赖旧日志文件或 Pi 自定义节点去重或限制操作。
- Pi全树投影仍保留已有节点原文。
- 消息、模型切换、清空和纠正的同键保护只保存当前进程Promise及摘要，不写SQL或Pi。
- 请求失败保留已发生的原生历史和文件副作用，不自动重发。

### 历史升级与本轮退役

- 此前工作区存储升级已经完成，完整性和外键检查当时通过。
- 该记录仅证明当时授权及执行结果，不保留旧目标 Schema 作为当前契约，也不授权本次退役迁移。

- 本地助手范围的另行授权历史清理已执行，具体映射、保留记录及校验见14 §15。
- 不向其他环境推定授权。其他环境须先盘点并单独决定，事务失败回滚，不能改写Pi文件绕过。
- 连接占用检查及不操作用户服务启停的边界继续适用。

</details>

<a id="assistant"></a>

## 助手

`agents` 只存当前配置。项目内容按助手和项目关联，范围不授予文件权限。

<details>
<summary>字段、约束与历史映射</summary>

功能与验收见 [助手与系统提示词](14-system-prompt-tags.md)。

### 模型事实

- Agent是助手当前配置，不拥有Pi transcript。
- 业务Session仍独占原Pi Session、cwd、nativeRef和文件。
- 文字整理使用无工具临时Pi Session，与业务会话分离。
- 预览不创建Pi Session、不调用模型。

- 普通助手可为通用型（scope=general、source=null），或独属于一个独立项目／工作区。
- 通用型助手使用用户完整提示词，可被任意有访问许可的项目／工作区Session选择，不授予资源权限。
- 不作为项目／工作区设置参考，避免从局部入口修改通用正文。
- 工作区助手可限定其成员项目子集。
- 未限定表示全部当前成员。
- 项目集合和排序读取服务端已保存的项目列表，子集保持该顺序。
- 内置“默认”“素白”仍使用固定身份。

**助手字段**

- 身份id、name（1～120字符）、description（可空，最多2000字符）、scope（builtin/general/project/workspace）、所属projectId或workspaceId、status（active/disabled）、promptMode（inherit/replace/empty）、基础正文basePrompt、工作区内容workspaceContent、项目内容projectContents，以及createdAt、updatedAt。
- id、createdAt、所属范围创建后不可变。

- inherit不持久化SDK正文，basePrompt为空。
  - replace保存用户完整系统提示词。
  - empty只允许内置素白，basePrompt和所有附加内容均为空。
- workspaceContent仅workspace范围可用。
  - projectContents按真实项目身份归属，不能以名称猜测身份。
  - 项目身份属于内部数据关联，不输出模型引用标签。
- 内置默认和素白禁止编辑、改名、停用、删除；普通新增不能占用这两个名称。
- 通用型助手名称在通用范围内唯一，不占用各资源的范围保留名称。
  - 默认／素白仍为全局保留名。
  - 通用型仅允许replace、无结构化内容，所属类型创建后不可变。
- 同范围名称去除首尾空白后唯一，普通助手可与资源同名；不按名称推断特殊身份。
- 资源更名不静默重命名普通助手。
  - 若带历史is_scope_default标记的助手存在，资源更名事务同步更名该助手，遇新名称冲突整笔拒绝，不覆盖无关助手。

### 标签内容结构

**额外内容保存为有序节点树**

- 每个节点为`{tag,text,children}`，text和children不得同时非空。
- 允许标签为14 第4节的可选语义标签。
- 根结构、项目属性由应用生成，不接受LLM或客户端覆盖。
- architecture允许description、relationships子节点。
- 其他语义节点默认文本，不允许任意HTML、属性、指令式引用或未知标签。空节点保存时移除。

- 每个项目内容UTF-8序列化后不超过32KiB，工作区内容不超过64KiB，助手配置正文合计不超过256KiB，嵌套深度不超过4。
- 超限明确拒绝，不截断。纯文本输入中的XML特殊字符由序列化器转义，不把用户文本当作结构解析。

### 表数量、关系与存储取舍

**现有问题**

- agents索引与不可变版本文件分离。
- 项目规则另有state及生成记录。
- Session还保存精确版本选择。
- 目标只保留一个可事务提交的助手当前配置来源，不再跨SQL与规则文件发布。

**PROMPT-010**

- 会话直接保存当前助手。沿用 agents 与 agent_project_contents，退役 session_assistant_selections，表数减少一张。
- 每个会话始终只有一个当前助手，独立选择表会允许会话已存在但选择缺行。
- 改为三种会话直接引用 agents，代价是删除助手时须覆盖三表。
- 验收要求创建、切换、范围限制、删除回退与失败回滚均保持原语义。
- 目标代码和临时库 API 验收通过。
- 2026-12-15 本地库完成会话助手选择迁移，结果仅适用于当时的库。
- 表数从14减至13，55个会话逐条保留选择（默认48、素白7），其他业务数据、目标结构、外键和完整性核验通过。
- 其他环境仍需单独授权。
- tests/ 下 session-organization-api.test.cjs、guest-sessions-api.test.cjs、assistant-prompt-settings-api.test.cjs、assistant-prompt-runtime-api.test.cjs、recent-project-api.test.cjs 共25项通过，覆盖排序保留非默认助手、访客隔离、切换和范围校验、删除回退与失败回滚、最近会话素白及受控请求。
- 旧排序删除再插回会话时会触发选择行清理，现随会话完整行保留。

- agents保留id/name/description/status/created_at/updated_at。
  - 增加scope、workspace_id、prompt_mode、base_prompt、workspace_content_json、all_projects、is_scope_default，沿用project_id表达独立项目归属。
  - 移除revision/content_sha256/kind/source_template_id/definition_json/extension_json/policy_json等旧定义列。
- scope为general时project_id/workspace_id均空、prompt_mode=replace、is_scope_default=0、workspace_content_json=[]。
  - 沿用agents及项目内容表，新增通用名称条件唯一索引。
  - 历史已有助手及选择逐值保留，仅扩展agents约束和选择许可，不重置身份或正文。
  - 已有库需单独显式迁移，不启动时改表。
- scope为builtin时project_id/workspace_id均空。
  - project时仅project_id非空且引用projects。
  - workspace时仅workspace_id非空且引用workspaces。
  - is_scope_default标识设置流程建立的范围同名独立助手，每范围最多一个，用条件唯一索引保证。
  - 普通助手不得自行写该标记。
- agent_project_contents以(agent_id, project_id)为主键，含workspace_id（独立项目为空）及content_json。
  - agent_id引用agents。
  - workspace成员用(workspace_id,project_id)复合外键引用workspace_projects。
  - 独立项目关系使用应用事务核验projects。
  - 保存时校验与agents所属范围一致。
- all_projects仅workspace助手有意义。
  - true时所有当前成员可见，内容行只保存非空说明。
  - false时行集合即显式项目子集，允许空说明但集合不能空。
  - 成员移除清除该成员的内容关系，不能转绑同名目录。
  - 子集变空须拒绝该次范围变更或先显式调整助手。
- sessions及guest_sessions的agent_snapshot_json退役，不再保存助手正文或版本快照。
  - 原有agent_id旧绑定退役，会话助手选择统一使用所属会话的assistant_id，避免保留两个选择来源。
  - 相关CHECK和不可变触发器按目标重新定义，保留其余归属、幂等及原生身份限制。

- sessions、workspace_sessions、guest_sessions 各自持有 assistant_id TEXT NOT NULL DEFAULT 'agent_default' REFERENCES agents(id) ON DELETE RESTRICT。
- 按服务端用户身份与范围定位表，以会话和资源 ID 核对归属，访客另校验 user_id 和 scope。
- 切换只更新目标行的 assistant_id，保留 If-Match 和范围校验，删除会话无需额外清理。

- 历史库须单独获准后离线迁移，按原 session_kind、session_scope、owner_id、session_id 精确匹配，逐值保留助手 ID。
- 缺行、孤行、重复或越界即中止。
- 核验全部会话、原生引用及其他列不变后退役选择表和关联索引、触发器。
- 旧库未迁移时阻止写入，不自动重置或双写。

- assistant_id只表示默认、素白或普通助手当前身份，不含revision、正文、历史引用。
- 新建Session在插入会话时写入助手身份。
- 普通会话初始默认，最近会话新建初始素白；用户显式选择优先。
- 删除助手时同一事务将全部关联选择改为默认，再删除项目内容及助手；事务失败全部回滚。
- 无旧SQL agent绑定或选择文件回退，不扫描旧选择文件作为运行依据。

- 并发保存使用当前完整配置计算的不透明writeToken，只用于比较当前内容是否改变，不是版本号，不留历史，不允许选择或回溯。
- 相同内容的token可以相同。
- 错误响应后客户端重新读取当前配置，不能自动覆盖重试。

### 事务与历史映射

**保存普通助手**

- 短事务读取所属资源、助手当前配置及项目内容行，校验writeToken、命名、范围和权限。
- UPDATE agents当前配置，并同步INSERT/UPDATE/DELETE对应内容行。
- 任一步失败整体回滚。只替换本次指定目标，未涉及内容原样保留。

- 默认助手保存一律PRESET_READ_ONLY/403，不新建或合并助手。
- 普通助手保存按身份更新，仅合并显式提交目标。
- scopeDefaultToken暂保留对旧标记的并发核对。
- 不能在持有SQL事务时调用LLM。

- 历史处置须明确选择导入或丢弃，不能自动把不同旧配置压成同一当前配置。
- 导入方案仅考虑用户明确选择的当前正文，映射不唯一则列出冲突。
- 丢弃方案清除旧助手及其专属存储，并为保留的业务Session建立内置助手身份选择。
- 两种方案均不得重新创建Pi Session或改写历史。
- 项目规则不自动转换为标签内容。
- 本地用户已选择丢弃，执行记录见第15节。
- 不为其他库推定授权或保留兼容加载器。

- 实施时先提供只读历史盘点，再提供单独可审查迁移脚本；执行须另获授权。
- 应用启动不运行迁移、不清库、不扫描加载旧AGENTS.md。
- 旧库不兼容时报告SCHEMA_INCOMPATIBLE并阻止相关写入。
- 脚本完成后应用仅使用目标模型。
- 退役专属旧文件按14 第12.1节获准清理，不以存档形式残留，不保留运行时兼容读取。

</details>

<a id="assistant-constraints"></a>

## 助手索引与约束

名称在各自范围内唯一。三类会话分别校验助手身份。

<details>
<summary>字段、约束与历史映射</summary>

功能与验收见 [助手与系统提示词](14-system-prompt-tags.md)。

- 所有身份为非空TEXT。
- 时间为ISO字符串；布尔持久列用INTEGER并CHECK IN(0,1)。
- content_json及workspace_content_json为合法JSON数组，默认[]。
- 正文为TEXT NOT NULL，默认空串。
- scope、prompt_mode、status使用前文枚举CHECK。
- general仅replace且project_id/workspace_id为空、is_scope_default=0。
- inherit和empty要求base_prompt为空，replace要求非空。
- 只有固定素白身份允许empty。

- agents的范围外键使用ON DELETE RESTRICT。
- agent_project_contents.agent_id可ON DELETE CASCADE，工作区成员关系使用RESTRICT，由应用在成员变更事务内显式清理。
- 删除项目、工作区前须查询所属助手，未先删除或显式处理时409，不留下孤立助手。
- 全范围助手的范围可随成员集合变化，原生Session cwd不可随之变化。

**必须建立**

- 通用型名称条件唯一索引；内置名称唯一索引。
- project范围(project_id,name)条件唯一索引。
- workspace范围(workspace_id,name)条件唯一索引。
- 两个范围各自is_scope_default=1条件唯一索引。
- agent_project_contents的范围查询索引。
- 三张会话表分别建立assistant_id索引。
- 名称只trim首尾，正文不trim。
- 不引入未声明的大小写或Unicode同义名称折叠。

- agent_project_contents中workspace_id为空时，project_id必须等于所属project助手的project_id。
- 非空时必须等于所属workspace助手的workspace_id。
- 除应用事务检查外，INSERT/UPDATE触发器拒绝跨范围写入。
- 会话表的INSERT和UPDATE OF assistant_id触发器核验scope/owner匹配。
- 默认、素白和通用型可跨范围使用，项目／工作区助手只允许完全匹配的所属范围。
- 选择普通workspace助手时，其有效项目范围必须包含Session主项目。

- 不得保留旧触发器中锁死agent_id的语义阻止新选择。
- 其余业务Session身份不变约束继续保留。
- 目标DDL须集中落在现有database Schema文件，和Repository一起审查。
- 这里描述约束，不要求新增独立第二套Schema。

</details>

<a id="users"></a>

## 用户与访客会话

授权集合保存在 `users`，会话所有权由 `guest_sessions` 单独记录。

<details>
<summary>字段、约束与历史映射</summary>

功能与验收见 [访客与访问权限](11-users-design.md)。

### 3.1 表数量与关系

- 新增的独立持久事实是用户身份、启停状态、拥有的资源集合和工具许可。
- 全部集中到users，不新增角色表、权限表、用户资源关联表、用户目录表或登录会话表。

- 本范围新增users和guest_sessions两张表（本次相对已有users目标增加1张），不合并或退役既有表。
- 独立持久事实为访客拥有的私有会话及其唯一Pi身份。
- 原sessions／workspace_sessions继续承载管理员会话。
- 拒绝只加过滤字段而继续共用旧会话表的方案。
- 不为项目／工作区各建访客表，使用scope和受约束外键表达两种归属。
- Project／Workspace不加user_id，资源许可仍唯一存于users集合，guest_sessions.user_id表达会话所有者。

```text
Project ── sessions（管理员） ── 独占Pi Session Tree
Workspace ── workspace_sessions（管理员） ── 独占Pi Session Tree
users ── guest_sessions ── Project 或 Workspace／默认WorkspaceProject
                      └─ 独占新的Pi Session Tree
users.project_ids／workspace_ids ── 资源读取许可（不授予旧会话）
users.name ── 派生 <运行目录>/users/<name>
```

用户自身不拥有Pi transcript。用户目录是普通磁盘目录，不是文档注册表、历史版本库或第二份对话存储。

### 3.2 users字段

| 字段 | 类型与约束 | 职责 |
| --- | --- | --- |
| id | TEXT PRIMARY KEY，稳定且不可变 | 用户身份 |
| name | TEXT NOT NULL UNIQUE，创建后不可变 | 用户名称及对应子目录名 |
| status | TEXT NOT NULL，enabled或disabled | 启停事实；admin固定enabled |
| project_ids | TEXT NOT NULL，默认JSON数组[] | 拥有的独立Project ID集合 |
| workspace_ids | TEXT NOT NULL，默认JSON数组[] | 拥有的Workspace ID集合 |
| allowed_tools | TEXT NOT NULL，默认JSON数组[] | 管理员配置的固定工具名称集合，访客不能增减；创建时默认全部屏蔽 |
| created_at | TEXT NOT NULL | 创建时间 |
| updated_at | TEXT NOT NULL | 最近修改时间，UTC ISO字符串 |
| password_hash | TEXT，访客必填，admin为NULL | scrypt算法参数、随机盐和派生值；不保存明文 |
| revision | INTEGER NOT NULL DEFAULT 1，正整数 | 用户配置版本；每次更新递增，用作ETag及凭据失效依据 |
| online_status | TEXT NOT NULL DEFAULT offline，online或offline | 服务端维护的在线状态，恢复与维护规则见11 §8.5；表单不可写 |
| login_ip | TEXT或NULL，默认NULL | 最近一次登录的来源IP记录，无法可靠取得时NULL；只用于管理员查看，不参与认证、在线判断或请求拦截 |

- 不设置is_admin、角色字段、用户目录绝对路径或访客可关闭的决策字段。
- 管理员通过name精确等于admin识别，其他用户不能占用该保留名称。
- 管理员密码由服务端固定校验，不在表中保存管理员密码副本。

- 三个JSON列均是有明确元素类型的字符串数组，不能变成任意授权JSON。
- 数据库CHECK json_valid且json_type为array，application检查全部元素为非空字符串、去重排序、引用存在性和工具合法性。
- 数组元素约束不使用SQLite CHECK不支持的子查询。
- status与online_status各自使用枚举CHECK。
- created_at及updated_at写入服务端UTC ISO时间，id使用服务端UUID。
- 访客offline时login_ip必须NULL。
- online允许NULL，收尾中允许online且login_ip为NULL。
- 数据库不将online等价为IP非空或活跃连接。
- 增加部分唯一索引CREATE UNIQUE INDEX users_one_online_guest ON users(online_status) WHERE name <> 'admin' AND online_status = 'online'，从SQL约束全应用最多一个online访客，不新增表或占位用户。
- 收尾期间保留online继续占名额。
- admin不进入该索引。
- 集合不保存项目路径、WorkspaceProject ID或Session ID。
- 工作区成员关系沿用Workspace自身模型，不重复存入用户表。

- 唯一name约束保证admin至多一条。
- 初始化建立该保留行，应用与数据库保护共同禁止编辑、删除、改名或停用admin，保证正常可写目标库中始终一条。
- admin行不是资源集合编辑或工具许可编辑的目标。
- 其管理员权限由固定身份决定，不因保留行中的访客集合字段为空而失去管理能力。
- 访客通过管理员创建时设置的密码登录。
- 哈希及版本保存在本表，不新增凭据或登录会话表。
- 数据库CHECK约束admin的password_hash为NULL，访客password_hash非空。
- revision为正整数。
- admin行固定id='admin'、status=enabled、三个集合=[]、password_hash=NULL、login_ip=NULL、revision=1。
- 创建时间与更新时间初始化后不变。
- admin行建立后仅允许服务端维护online_status，其他列由BEFORE UPDATE触发器逐列比较并禁止变化，BEFORE DELETE触发器禁止DELETE。
- 访客id、name与created_at也禁止更新。
- 不得以INSERT OR REPLACE绕过，Repository禁止该写法。
- BEFORE INSERT在已有admin时拒绝新行使用id='admin'或name='admin'，不依赖SQLite替换操作是否触发DELETE触发器。
- 初次保留行只允许固定id与name同时为admin。
- 其他行不得使用该id或保留名称，数据库与application共同校验。

### 3.3 名称与目录身份

- name使用NFC规范化，1～64个Unicode码点、UTF-8不超过192字节，不允许首尾空白、控制字符、路径分隔符、NUL、.、..、字符<>:"|?*、Windows保留设备名（含扩展名形式）及末尾点。
- 避免用户目录名被09解释成glob，或在目标文件系统不可创建。
- 保留名称判定为NFKC(name).toLowerCase()等于admin。
- 拒绝Admin及全角等兼容形式，不采用含糊的视觉相似字符判断。
- 另拒绝以.user-delete-开头的名称（忽略ASCII大小写），该前缀仅供11 §8.5.2删除恢复使用。
- 数据库名称唯一之外，还须检查目标文件系统的实际重名情况，避免大小写或规范化差异造成两个用户共用目录。

- 用户目录由服务端根据稳定运行根与已认证用户name派生。
- 创建后名称不可修改，避免隐式搬迁文件。
- 不得复用来源和身份未确认的已有目录。
- 用户目录根及其下访问位置沿用09的真实路径、符号链接和身份复查约束。

### 3.4 资源集合写入

- 首期由管理员创建和维护项目／工作区，再在用户管理中为访客选择资源集合。
- 访客可以在已授资源内选择会话默认项目，不能增减本轮工具、修改工具授权、自授资源或修改根目录。
- 访客对Project／Workspace配置写入、成员增删、规则生成及删除均返回FORBIDDEN/403。
- 本文的“用户配置项目／工作区”指配置其可用集合，不开放任意宿主目录注册。

- 每个独立Project或Workspace首期最多授予一名访客。
- 管理员始终能管理所有资源。
- 分配时在同一SQLite写事务内使用json_each检查其他users行的集合，发现重复返回RESOURCE_ALREADY_ASSIGNED/409。
- 不同资源记录即使路径相同也不因此共享身份，但分配时全部真实根均须按受保护存储位置核验，不能与users、应用数据根、Pi历史根或已选应用配置／凭据存储位置重叠。
- 项目内部普通.env／*.key等文件按 11 §5.4.4敏感文件策略屏蔽，不因项目中存在这些文件而拒绝整个项目。
- users目录与项目根任一方向重叠都不得分配，不能把应用运行根作为访客项目根。
- 应用自身源代码如需读取须选择不包含敏感运行数据的独立源码目录。

- 资源授权只授予资源读取与创建本人访客会话的许可，不包含管理员或其他访客的会话历史。
- 两范围所有会话定位同时核验当前资源许可及会话user_id。
- 资源转授不改变既有guest_sessions所有者，原访客失去资源许可后也不能继续访问该资源会话。
- 管理员普通会话接口只显示原表，不通过同一路径隐式访问访客私有会话。
- 输出文件不随资源转授自动移动。

- 资源引用存在性、JSON集合类型和唯一分配由application事务保证，不宣称JSON列具备普通外键能力。
- 资源删除时先按11 §8.5核验受影响访客离线并建立变更门禁，再在同一SQL事务清理所有users对应数组、递增受影响revision、更新updated_at及删除业务行。
- 任何失败整体回滚，不留下悬空ID。
- 独立Project删除在原BEGIN IMMEDIATE事务内完成上述核验与清理，保留既有If-Match和引用拒绝顺序。
- 没有users或users结构不兼容时关闭模式走原项目删除，不新增用户Schema前置条件，不改写不可识别用户表。
- Workspace成员、默认项目、资源启停或根路径变动同样先核验受影响访客离线，再提交并使其revision失效、updated_at更新。
- 新增／更换根须重新满足§3.4受保护位置规则。
- 既有03／06不允许的删除或修改（例如已被Session引用）仍拒绝，本文不新增Workspace物理删除能力。
- 项目／工作区本身不保存user_id副本。

### 3.5 GuestSession：独立访客会话（USER-031）

- 仅新增guest_sessions一张业务会话表，不是登录会话表。
- 字段：id TEXT PK。
- user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT且禁止admin。
- scope TEXT project|workspace。
- project_id可空REFERENCES projects(id) ON DELETE RESTRICT。
- workspace_id可空REFERENCES workspaces(id) ON DELETE RESTRICT。
- default_project_id可空，与workspace_id组成外键REFERENCES workspace_projects(workspace_id,id) ON DELETE RESTRICT。
- CHECK：project作用域仅project_id非空。
- workspace作用域仅workspace_id/default_project_id非空。
- 不以任意JSON保存这些关系。

- 共有purpose（非NULL，最多500字）、created_at／updated_at、可空ended_at（仅历史）、可空native_ref_json（完整Pi字段校验）。
- project另有create_request_key_hash／create_request_sha256。
- workspace另用create_request_key／create_request_sha256。
- 助手选择使用14定义的完整会话身份关系。
- 创建身份在(user_id,scope,资源ID,创建键)内唯一。
- 项目创建／派生ID与operationId额外包含真实user_id，journal目录按访客隔离，管理员沿用原算法和路径。
- Runtime活动、lease、锁、草稿不持久化。

- 索引按user_id、scope、资源、created_at/id读取，nativeRef.sessionId及sessionFile各自唯一。
- SQL触发器校验与原sessions／workspace_sessions跨表ID／Pi身份不能碰撞、native cwd等于对应资源目录、user_id非admin。
- 身份、所有者、scope、资源、默认项目、创建键／摘要不可变。
- 创建时间仅按OPT-009显式排序调整，保留禁止UPDATE的SQL触发器并在短事务同ID重插提交。
- nativeRef只允许NULL首次绑定，已结束历史不可改写。
- 源项目及默认成员目录被任何访客会话引用后禁止更改。
- 外键RESTRICT保留历史，不自动级联删除用户／资源／Pi文件。
- 访客可以按下文删除本人会话。

**历史映射**

- 已有sessions／workspace_sessions逐行原位保留，不能从users资源许可反推历史会话的访客所有者。
- 默认新表从空开始，旧访客曾写入的原表记录继续保留在原范围，不擅自归户、改写Pi文件或搬移journal。
- 新建空库初始化包含新表。
- 已有库缺表或约束不符时访客会话返回SCHEMA_INCOMPATIBLE/409，管理员原业务不因此不可用。
- 历史升级仅新增空 `guest_sessions` 及索引、触发器。保留既有数据，不推断所有者，不移动 Pi 历史。

</details>

<a id="images"></a>

## 图片对话、任务和资产

对话包含任务，任务关联资产。版本归属原图，删除后不复用版本号。

<details>
<summary>字段、约束与历史映射</summary>

功能与验收见 [图片工作台](08-image-workbench-design.md)。

- 一次完整图片需求对应一个任务。
- 多张图片、变体、尺寸由一个方案统一描述、一次授权执行，不拆任务。
- 图片对话独占Pi Session，任务不拥有另一份transcript。
- 资源独立保存，覆盖任务状态不删除原图或旧产物。

### 3.1 表数量与模型可读性

- 图片专属表由9张收敛为3张，历史通用7表基线下当时的目标为10表。
- 去掉草稿、命令、方案、执行和两张输入关联表。
- 不使用FOREIGN KEY、REFERENCES或关系检查触发器。
- 对话、任务、资源是 SQL 的三个持久聚合。
- 图片系列及版本按下述类型化列落在资源表，不另建关系树、方案历史表或执行历史表。
- conversation_id、task_id、execution_id、source_asset_id为普通定位字段，服务端在事务中检查存在性及归属。
- 保留主键、唯一索引、CHECK和资源自身的不可变约束。

| 表 | 事实、字段和约束 |
| --- | --- |
| image_conversations | id PK、title、native_ref_json可空、draft_json可空、discussion_json可空、receipts_json固定操作槽对象、revision≥1、created_at、updated_at。<br>nativeRef首次建立后不可更换。draft为总览草稿；discussion仅最新message；<br>receipts只保存各操作最新回执，不是命令历史 |
| image_tasks | id PK、conversation_id、name、draft_json、plan_json可空、plan_inputs_json有序数组、execution_json可空、receipts_json固定操作槽对象、revision≥1、created_at、updated_at。<br>current_plan_id、execution_id及status从当前JSON生成，支持定位与排队查询，不双写状态。<br>plan只有一个，execution只有一个（图片版本另见3.1.1）；<br>新方案替换旧方案并清空已终结执行；重新开始覆盖最新失败执行。运行／通知中禁止换方案或覆盖执行 |
| image_assets | id PK、task_id、execution_id可空、source_asset_id可空、role(reference/provider_response/master/output)、original_name、relative_path UNIQUE、output_key可空、sealed_at、sha256、mime_type、width、height、byte_size、availability(staging/ready/missing/corrupt)、created_at。<br>execution_id仅为生成批次ID，不要求执行历史存在；<br>同批次output_key唯一，资源身份及封存内容不可变 |

### 3.1.1 图片系列、版本与清理（IMG-049～IMG-053）

- 图片专属表仍为三张，历史基线中的通用七表不变。
- 以下3.1表格为既有三表基线，本节列出的列及约束是其增量目标。
- 新增的独立事实是资源所属原图系列、版本号、就绪时间及删除状态。
- 当前问题是旧资源只有批次，无法稳定组织中间成果。
- 采用 image_assets 类型化列，避免新增版本表、父子关系表或把可查询归属藏进任意 JSON。
- 现有 source_asset_id 只服务 SVG／派生来源，不用作版本父节点。

- 对用户可见的图片，image_assets 增加 root_asset_id、version_number、ready_at、deleted_at、cleanup_state（none/pending/done/failed）、cleanup_error（可空）。
  - 原图行另存 max_version_number 高水位，初始为 0。
  - 版本唯一索引为 (task_id,root_asset_id,version_number)，包括已删除版本。
  - 内部 provider_response／master／SVG 派生资源不占可见版本号，相关列为空。
  - root_asset_id 和 version_number 分配后不可变。
  - 时间均为服务端 UTC，页面按本地时区显示。
- 原图自身 root_asset_id=id、version_number=0。
  - 上传原图的 ready_at 作为上传时间。
  - 纯提示词首次生成的每张成果独立成为系列起点，ready_at 作为生成时间。
  - 后续成果归属同任务原图，版本号为该原图高水位加一。
  - 回到旧版本修改仍追加最大号，不存 parentVersionId、不构建分支树。
- 可见的每张图片都是一个版本资源，不把一批执行或整个任务当成一个版本。
  - 多个图片分别修改时分别递增各自系列。
  - 一次产生多个尺寸／变体时，每张可见成果都分配独立版本号。
  - 新图无原图归属时各建系列。
  - 共同参考生成新图不强行归入某张参考图。
  - 修改某图时必须明确目标系列。
  - 不得按文件名、数组位置猜测系列。
- 方案增加与 outputSpec.targets 等长的 outputRoots 数组，元素仅为定位原图的 rootAssetId 或 null。
  - null 表示新系列。服务端从目标／输入资产验证同任务归属，不能接受模型虚构 ID。
  - LLM 只可引用 planning 中公开的原图身份。
  - 直接生成由已明确的分别修改／共同参考意图及参考身份装配，歧义返回 IMAGE_TARGET_AMBIGUOUS，不暗中调用 LLM。
  - 这仅记录成果的原图归属，不持久化版本之间的父子链。
- 输出 ready 的同一短事务内检查当前执行身份及终止门禁、推进原图高水位、写入 root_asset_id／version_number／ready_at。
  - 每个成果 ID 仅提交一次，不因重复回调增加版本。
  - 失败、取消且未 ready 的资源不成为版本。
  - 部分成功保留已提交版本。
  - 旧当前执行被替换不影响版本查询，版本不依赖旧执行 DTO 存活。
- 默认最新版本是同系列未删除且 ready 的最大 version_number。
  - 版本总选择上限取当前可见系列的最大可用版本号。
  - 删除不重排、不复用号码，高水位不回退。
  - 单张版本选择、统一版本选择、下载勾选均为浏览器展示状态，不持久化。
  - 不得混用 task revision、草稿 revision 与图片版本号。
- deleted_at 为逻辑删除时间，保留最小身份及编号事实以维持幂等和高水位，已删除资源不提供内容／下载、不进入版本和参考列表。
  - 删除成果仅影响所选版本。
  - 上传原图可按 IMG-056 显式删除。
  - 取消参考不写删除标记。Pi Session 归属不变，版本不拥有 transcript，删除不改写、过滤或脱敏原生历史。

- 关系总览仍为 conversation → task → assets。
- 同一 task 内按 root_asset_id 归组、version_number 排序。
- 关系校验沿用服务端事务，不新增外键或关系触发器。
- 删除版本也不删除其原图身份行。
- 纯生成的系列起点若被显式删除，仍保留身份与高水位，其他版本继续可用。

### 3.2 当前状态与类型化JSON

- 本节的 plan／execution／回执仍为当前操作状态，不是图片版本。
- 图片版本按3.1.1保存。
- 草稿清空与参考选择保留以4.2.4为准。

- JSON均为明确schemaVersion=1类型，不能接收客户端任意对象代替校验。
- draft包含id、归属、revision、text、profile_id、parameters_json（explicitParameters、可选operation、inputMode与outputSpec）、referenceIds及时间。
- 每个对话总览／任务各一份，发送只清空该草稿本轮文本及一次性参数，保留当前参考选择，不覆盖其他目标。

- plan包含当前id、task_id、conversation_id、operation、intent、preserve_text、prompt、profile_snapshot_json、parameters_json、parameter_sources_json、output_spec_json、plan_hash、created_at。
- IMG-049 增量增加 output_roots_json（类型化有序数组）及 input_mode（separate/joint），纳入 plan hash 及执行固定快照。
- inputs是{asset_id,purpose:base/reference,position}的有序数组，position从0连续且不重复。
- 没有version或历史集合。
- hash覆盖最终意图、公开配置摘要、有序输入与全部输出。
- 提交不同方案生成新id并推进任务revision。
- A→B→A是三次替换，旧确认不可复用。
- 相同当前内容不重复创建。

- execution是最新一次处理快照：id、task_id、plan_id、authorization_command_id、authorization_mode、restart_of_execution_id（仅前次批次标识）、revision、status、phase、provider_outcome、派发和结果证据、response_asset_id、error_code／detail、通知字段及时间。
- 没有执行数组；旧执行被替换后其查询／重新开始返回404。
- 终态在同一执行ID下不可恢复活动。
- 显式重新开始生成新ID、清空旧错误／证据，替换整个对象。
- 旧成果通过图片版本及资源 API 查询／下载，显式删除的版本除外。
- 不要求旧执行仍可查询。

- 回执为既有CommandDTO对应的最新操作结果。
- receipts_json只接受固定kind槽（create_conversation、create_task、update_draft、upload、import、prepare_plan、confirm、restart_execution、interrupt、delete_version），同kind写入替换，不按请求ID持续增长。
- message独占discussion_json，讨论完成或失败后新message覆盖它。
- 草稿／授权相关回执仍定位当前对象。
- 被替换的回执不保证历史幂等查询，旧请求必须经过当前revision、planHash或源executionId检查，不能重新执行。
- 任务创建按conversation.revision，上传／导入当前回执按内容摘要去重。
- 不承诺永久幂等日志。服务端内部将当前字段映射为草稿／方案／执行／回执记录供用例调用，映射不是独立表或历史集合。

- OutputSpec={schemaVersion:1,format:png/jpeg/webp,fit:contain/cover,background:transparent或#RRGGBB,targets:[{name,width,height,sourceIndex}],resample:lanczos3,quality?:1..100}。
- 最多32输出、总像素1亿、宽高1..8192，名称单层安全且匹配格式。
- PNG无quality，JPEG无透明。
- 九尺寸预设展开为9个target。
- 一张或多张母图按固定sourceIndex映射，不按文件名排序。

- profile从共用models.json经Pi派生。
- modelId独立于协议，快照仅服务端包含credentialRef和baseUrl，不保存apiKey或headers，不下发地址。
- process无profile、无生成参数、不调用图片接口。

### 3.3 写入边界

- 所有跨对象检查由application／repository在BEGIN IMMEDIATE内完成：任务所属对话存在；草稿归属固定。
- 输入资源ready且类型／容量支持。
- SVG PNG来源为同任务ready SVG。
- 输出属于本任务当前执行及当前outputSpec。
- 确认固定当前plan id/hash和task revision。
- 活动执行最多一个，因任务只有一个execution。
- queued／running／processing或通知pending／writing时拒绝替换方案和重新开始。
- 讨论与图片执行可独立运行。
- 规划结果只能由应用写入本次message固定的任务。
- 首次提交回执沿用对话创建固定槽，独立于后续当前讨论回执。

- 文件仍按images/<taskId>/references与executions/<批次ID>/保存。
- 目录是文件批次，不代表数据库历史。
- 预留staging→写.part并fsync→封存元信息→rename并fsync父目录→ready。
- staging可无元信息。
- ready须完整摘要／格式／尺寸／字节数；封存后内容不可改。
- missing／corrupt不补ready，失败不删除文件。
- SVG保存原件和PNG参考两项，source_asset_id只由服务端核验来源，不建自外键。

### 3.4 历史数据与显式升级（IMG-026）

**IMG-049 后续升级边界**

- 版本列、唯一索引和原图高水位已实现。既有升级结果见[图片专题](08-image-workbench-design.md#61-实际验证与迁移记录)。
- 其他历史库仍须逐库确认。
- 已有三表不自动 ALTER 或回填，不继承此前三表升级授权。
- 历史上传可按已核实的资源身份建立 v0。
- 历史成果只有可证明唯一原图归属时才能分组，无法可靠判断的成果保留为独立系列或留待用户选择，不按时间／文件名臆造精修关系。
- 旧 created_at 是预留时间，不能伪作生成完成时间。
- 无法恢复 ready_at 时 DTO 返回 null 并显示“时间未知”。
- 所有旧文件、当前任务和 Pi 历史保留。
- 实施前提供只读影响统计及分组预览，用户决定迁移映射和执行时间后再提供可审查脚本。
- `image-schema-v1.sql` 用于识别前一版结构。通用功能可继续使用，依赖新结构的图片接口返回 `SCHEMA_INCOMPATIBLE`。
- IMG-026 当时在 7 张通用表之外新增 3 张图片表。此后 IMG-049 更新资产版本关系，保留原列值、文件和 Pi 历史。
- 启动时仅初始化新库。未知结构单独审查，授权迁移失败时回滚，不自动重建。

</details>

<a id="settings"></a>

## 模型配置文件

运行目录存在任一配置文件时，两份配置都以该目录为准。

<details>
<summary>字段、约束与历史映射</summary>

- 持久事实为所选目录中的 `models.json`（Pi 的 providers、models 和模型参数）及 `settings.json`（defaultProvider、defaultModel、enabledModels）。
- 配置目录选择见 01 §3，认证材料仍由 Pi 独立读取。
- 两处均没有配置文件时在运行目录创建。
- 已选目录为全局时，保存会更新全局文件，页面显示来源。
- 每次保存只变更一个文件。
- 保留其他供应商、图片模型、认证及嵌套参数，保留 settings 中包括 hasGuest 在内的其他字段。
- 可编辑常用参数，未投影的 Pi 参数保留在文件内，仍由 Pi 解析。

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md)
