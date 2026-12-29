# 06｜工作区与跨项目会话

一个工作区可登记 **1～32 个目录**。主项目决定工作目录，跨项目操作共用当前会话。

[成员与设置](#成员与设置) · [批量添加](#批量添加) · [主项目与跨项目执行](#主项目与跨项目执行) · [导航与同步](#导航与同步) · [删除与文件](#删除与文件) · [检查与恢复](#检查与恢复) · [无记忆会话与纠正](#无记忆会话与纠正)

**暂不支持**　工作区会话派生、导出。

## 功能与验收标准

未单独标注的项目均待复验。

### 成员与设置

`WSP-001/003/014、WSET-002`

- 登记 1～32 个目录，保存后顺序一致。
- 在不同范围登记同一路径，修改一处不影响另一处。
- 已作主项目的目录不能移除或改址。

### 批量添加

`WSET-003、OPT-012`

- 全选只勾选直接子目录。取消全选后仍显示复选框。
- 切换路径清空选择，超出剩余名额时禁止添加。
- 取消弹窗不改草稿。

### 主项目与跨项目执行

`WSP-002/006/007/008、OPT-002`

- 未指定主项目时取首项，创建后固定工作目录。
- 访问其他成员不新建项目会话，重开后仍是同一棵 Pi 树。

### 导航与同步

`WSP-013、UI-060`

- 展开多项时各自更新，一项失败不覆盖其他列表。
- 折叠当前项后，已选会话继续同步。

### 删除与文件

`WSP-015/016、WFILE-001`

- 同名文件按成员目录区分。
- 删除当前会话后回到工作区，保留项目文件和 Pi 历史。

### 检查与恢复

`WSP-017、GAP-006` · **部分接入**

- 切换模型、查看上下文和 `restore` 都使用当前工作区身份。
- 工作区尚无 `fork` 和 `export` 分派，单独记录缺口。

### 无记忆会话与纠正

`WSP-018/020`

- 新会话不绑定应用记忆。
- 运行中纠正进入原会话队列，停止或失败后不重放。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/application/workspace-service.ts](../src/application/workspace-service.ts)
- [src/shared/protocol/workspace-api.server.ts](../src/shared/protocol/workspace-api.server.ts)
- [web/workspace/directory-picker.tsx](../web/workspace/directory-picker.tsx)
- [web/workspace/workspaces/workspace-session-view.tsx](../web/workspace/workspaces/workspace-session-view.tsx)

可用于核对接口的现有文件（本轮未执行）

- [workspace-settings-api.test.cjs](../tests/workspace-settings-api.test.cjs)
- [workspace-session-api.test.cjs](../tests/workspace-session-api.test.cjs)
- [workspace-empty-body-api.test.cjs](../tests/workspace-empty-body-api.test.cjs)
- [workspace-project-git-api.test.cjs](../tests/workspace-project-git-api.test.cjs)

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

<details>
<summary>适用范围与共享规则</summary>

**UI-060**

- 工作区导航沿用 21 的分区与条目独立展开规则，验收见 [项目与侧栏导航](16-project-navigation.md)。
- 通过现有共享推送订阅各展开工作区的会话列表，收起当前工作区仍保持已选会话同步。
- 列表错误按工作区隔离。

UI-059｜Workspace 会话复用 21 的输入区及会话检查入口布局，验收见 [会话检查](18-session-inspection.md)。

- 助手与系统提示词的功能与验收见 [14｜系统提示词 XML 标签与开发契约](14-system-prompt-tags.md)（PROMPT-001～010）。
- 该范围内旧助手版本、AGENTS.md规则及相关装配契约由14替代。
- 通用Session、权限和数据保护规则继续适用。
- 当前配置实现、验收及本地历史清理结果见14。
- 其他环境仍须单独处理。

**被替代条目**

- 3. 系统提示词中的工作区结构体：已定契约、AGENT-002、ASSIST-011。
- 当前助手模型见 02，API 及投影见 14，历史追溯使用Git。

**RECENT-001**

- 顶层新建项目/工作区会话共用一个按钮及分组选择弹窗，选择已有Workspace后复用既有默认成员及创建API。
- 最近会话由普通日常Project承载，不改WorkspaceSession/schema/Pi归属。

**FILE-006**

- Workspace管理员项目外本地链接复用04 /api/files与21投影，无需属于默认目录或Pi附件。
- 成员内和访客接口边界不变，无SQL/Pi变化。

**CONTEXT-VIEW-001**

- GET /api/workspaces/:id/sessions/:sessionId/context/content归属核验复用本范围scope（当前身份及workspace_sessions/访客分区），只向Runtime传入已核验业务Session ID，不装配或刷新助手/成员配置。
- DTO复用04 NativeContextContent，读取与错误/no-store沿用03只读约定，无lease/幂等键/副作用，不自动恢复或初始化。
- Pi仍为该WorkspaceSession唯一原生会话，cwd/nativeRef/文件不变，无SQL写入或迁移。
- 页面复用 21 的会话检查页签及只读组件。
- 验收覆盖工作区间/项目间归属、冷会话不恢复、运行中查看与原文/历史保留，状态记录于18 CONTEXT-VIEW-001。

**INPUT-GUARD-001**

- Workspace页面复用21的当前请求限制与草稿保留。
- POST messages在准备前登记同键Promise并取得本会话互斥。
- 同键等待准备成功后接受，失败复用原错误，异载荷409。
- 执行失败通过原SSE报告，本进程同键重试返回失败且不重发。
- 其他入口沿用当前运行许可，保留进程内互斥，不引入操作日志、持久状态或SQL迁移。
- 验收状态与通用范围统一记录于17 INPUT-GUARD-001。

**OPERATION-JOURNAL-REMOVE-001**

- 用户要求全仓库删除操作证据日志实现及全部调用。
- WorkspaceRequestJournal及其prepared/unknown/acknowledge恢复规则整体退役，不读写sidecar、不分析旧custom作为门禁，不采集操作前后证据摘要。
- 历史文件/Pi节点原样保留。
- 请求保护和本轮usage/changes边界只在进程内，重启不恢复、不重发。
- 缺边界返回null。SQL创建约束、归属、租约与互斥保留。
- recover返回404。
- 错误直接返回原错误且不引入人工核对状态。
- Workspace专属验收通过：旧日志不限制打开与发送，新动作无日志写入，模型/纠正/清空失败后新键可继续，租约/归属/互斥/删除等待及Pi历史保留正确，进程重建不恢复轮次边界。
- 对应API测试文件与53项合计结果唯一记录于17 OPERATION-JOURNAL-REMOVE-001。
- 类型与差异检查通过。无迁移或部署，浏览器与213未验收。

**PERF-001**

- 优化2000～3000及更多节点会话的打开、输入和滚动。
- 保持完整Pi历史、分支、定位及原API契约。
- 共享投影与实施细节唯一见21 PERF-001，覆盖独立项目和Workspace。

**验收**

- 约3000节点下检查打开、连续输入、对话/树滚动、原文展开、节点定位及键盘跨窗口导航。

**状态**

- 代码已接入，类型与差异检查通过。
- 无API变化未新增或运行测试。
- 浏览器性能待验，未构建/部署，不改持久数据。

**OPT-015**

- 共享资源SSE或当前Session实际断链、心跳失败或非删除的session_closed后，锁定当前页面，显示不可关闭的“连接已断开，请刷新页面”模态提示，唯一操作为完整刷新，不自动跳转或重放请求。
- 后台任务、Pi身份与API不变。
- 主动切换、关闭、后台暂停及已替换连接迟到错误不触发。
- 回到前台按原open/订阅和ready校验恢复。
- 普通业务/resource_error不触发。
- 连接状态与交互门禁沿用原实现，浏览器待验收。

**OPT-013/014**

- Workspace复用21的会话检查前端筛选及首个/单次工具、custom默认折叠投影。
- 完整messages/父链原文和Pi身份不变，不新增模型/API，验收索引见13、18。

**USER-032**

- 访客当前Pi会话附件的读写例外统一见[11用户设计](11-users-design.md) USER-032。
- Runtime从实际Pi身份限定附件范围，读取和写入均经检查，Office仅豁免该范围不可变限制。
- 管理员和其他会话规则不变，无SQL/HTTP变化或迁移。

**USER-033**

- 访客Workspace工具读取范围包含成员项目的同级普通依赖目录，仅只读、不加入WorkspaceProject。
- 完整派生规则、排除项、API不变及验收统一见11 USER-033。

</details>

## OPT-009/010/011｜工作区会话整理

<details>
<summary>展开详细规则</summary>

- WorkspaceSession.createdAt在显式排序时允许修改，排序仍created_at,id。
- SQL同ID重插仅改变created_at，其他列/默认项目/nativeRef完整保留，短事务和失败语义沿用02/04，workspace_sessions表数不变、无需DDL/迁移。
- 归档模型复用02的类型化文件，scope=workspace、ownerId=workspaceId。
- DTO追加archived及organizationETag，不把归档作为Runtime状态。
- PATCH /api/workspaces/:id/sessions/:sessionId/organization的正文、If-Match、错误及通知沿用04 OPT-009/010，只处理同Workspace成员且同身份的会话。
- 页面投影与文件目录定位沿用21。
- 所有不可预览文件按成员项目files列表打开父目录并选中，仅该情形隐藏参考动作。
- 安装包只返回binary元数据，dist/build为普通产物目录，敏感文件仍独立核验。
- 不调用Pi、不启动/停止会话。验收见16、19。
- 代码已接入，tests/session-organization-api.test.cjs的工作区HTTP/application用例及文件API定向用例通过，浏览器交互待验收。

**OPT-002/003/004/006/007/008**

- 工作区创建会话选项仅显示成员名称。
- 输入区Esc复用现有interrupt。
- 共享文件窗口按21支持缩放/最大化并限制宿主打开入口。
- 会话链接的项目预览直接使用当前已挂载会话控制器的addContextFiles及真实WorkspaceProject定位，不新开会话、不调用独立项目接口。
- 会话目录/个人文件不伪造项目引用。
- 助手选择器可切换到默认助手，模型/API仍按02/03和本章既有范围许可。
- 验收索引见 05，状态：代码已接入。
- 现有助手配置与参考文件API定向检查通过，范围见05 的旧编号索引，浏览器交互待验收。

**USER-031**

- 访客独立Session的需求、Pi 归属和接口分流见 [11](11-users-design.md)，表结构与历史映射见 [访客会话模型](02-data-model.md#users)。
- 本文原sessions／workspace_sessions契约继续适用于管理员。
- 访客不再共享其历史。新表未获单独迁移授权，不自动改写已有库。

**FILE-005 / INPUT-001**

- 采用04 通用契约及21投影，新增POST /api/workspaces/:id/projects/:projectId/files/open与POST /api/workspaces/:id/sessions/:sessionId/files/open。
- application核验成员或Session归属，保留真实rootPath及nativeRef.sessionId目录边界，不以独立Project替代成员。
- 共享图片、大文件元数据/流下载、宿主定位及Composer修正，无SQL/Pi写入或迁移。
- 验收归属、图片签名、大文件、流取消、打开失败及无持久副作用。
- 代码已实现，tests/file-download-api.test.cjs与tests/session-file-api.test.cjs中的Workspace API场景通过。
- 类型与差异检查通过。使用临时目录与受控文件管理器，不调用真实桌面或Pi，浏览器/桌面待验。

**TOOLS-011**

- 会话检查的工具页签显示复选列表，“路径决策”与普通工具同样展示。
- Workspace消息POST按Tools设计§6.2接收toolOptions，沿用本章运行许可与幂等边界。
- 启用决策时由application从当前Workspace成员关系读取全部WorkspaceProject.rootPath，作为allowedRoots数组注入决策实例，不能仅取默认项目cwd或构造不存在的工作区根目录。
- 无新增SQL字段，模型／客户端不提供授权路径。
- 每轮固定成员路径快照。
- 通用工具与接口唯一契约见[Tools设计](10-tools-design.md)，路径判定见[路径决策设计](09-path-decision-design.md)。
- 消息接口已验证多成员根路径和冲突配置拒绝，其他验证范围见 Tools 设计 §8。

**SSE-001**

- Workspace既有events接口共用04的entry_appended原生身份转发与树同步规则，context_edit不重复进入临时消息。
- 完整原生树与失败目标保留，不新增Workspace模型、API或迁移。验收状态见 17。

</details>

## CHANGE-001｜Workspace最新一轮原生编辑差异

<details>
<summary>展开详细规则</summary>

- Workspace最新轮changes只读所属Pi树及当前进程内发送前后的entryIds边界，runId为该根请求key，steer不另起轮。
- 重启缺边界返回未记录，不读历史操作日志。
- DTO、归属和错误沿用04 CHANGE-001。

**UI-057**

- Workspace会话辅助按钮组恢复至标题栏右侧，与标题同一行，依次为本轮变更、文件检查、会话检查。
- 三个按钮统一采用21定义的共享primary绿色背景，与发送按钮同色。
- 发送按钮使用共享24×24px图标尺寸。
- 共享标准尺寸与长标题省略遵循21 UI-057，不改变模型/API。

- “文件检查”旁“本轮变更”复用21浮窗，仅按顺序显示Pi原生edit差异，与文件/会话检查互斥。
- Session切换清除选择及旧响应，运行中按原规则刷新。
- 跨项目路径按04词法转换为相对所属成员项目根路径，按04的完整projectPath分组，标题与详情仅显示成员项目根目录名，title保留完整路径，组内相对路径单行省略，不同项目同名文件保持独立。
- 文件检查沿用21无横向滚动条高度占位规则。
- 不扫描成员项目或补算bash/write。
- 停止读写旧快照及正文目录。
- 本次按用户明确清理要求删除本地退役目录，不迁移或触及Pi原生记录。
- 验收沿用05并覆盖Workspace归属与steer。状态：代码已实现。
- `tests/session-file-changes-api.test.cjs` 的Workspace接口场景通过（原生差异、steer、归属、冷打开及边界），浏览器待验收。

**MODEL-SWITCH-001**

- Workspace的PUT S/model成功后沿用原lease及订阅，按返回结果恢复可发送投影并刷新树／上下文／列表，不调用open。
- 主动重开按MCFG-003沿用已保存型号。
- 不新增持久事实、接口或迁移；验收状态见 18。

**UI-054／055／056**

- Workspace同步采用21的运行与选中分离、名称旁运行计数、顶部居中通知和Composer单行省略。
- 运行来源为PUSH-001 navigation推送，沿用既有allowedActions包含interrupt的主请求口径。
- 不以open或当前选择推断运行。
- PUSH-001取消导航轮询例外：共享SSE直接推送navigation快照，来源为本服务当前主请求活动及SQL归属，断线显示状态不可用、重连恢复快照。
- 不请求transcript、不创建lease或Pi句柄，不新增模型／表，通用订阅API契约见04 PUSH-001。

**验收**

- 多个会话同时运行及切换后各自标记正确，收起工作区仍显示数量，停止／完成后由服务端推送移除，错误不伪装0。
- 提示与快捷键按21。状态：代码已接入，类型检查与差异检查通过。
- 浏览器多会话与视觉待验收。
**UI-053**

- Workspace复用21会话树标题规则，纯工具调用assistant按toolCall名称显示，thinking等按实际内容类型显示，真正空节点才标无正文。
- 保留全部节点及原父子关系，验收见 18。

**UI-052**

- Workspace复用21的空assistant占位规则，尚无内容的实时开始事件不绘制空标头，原始事件仍保留，已结束或历史空消息保留可展开原文。
- 不影响thinking/工具/未知块与错误，验收状态见 13。

**UI-058**

- Workspace复用21自动重试实时事件投影，不将auto_retry_start／auto_retry_end标记为待持久化节点。
- 仅调整共享Conversation，模型/API及会话树不变，验收及状态见 13。

**UI-051**

- Workspace复用21的会话状态分派修复。
- session_state只更新运行与等待显示，不进入Pi临时内容列表，真实Pi原文保留。
- 验收及状态见13 UI-051。
- 无Workspace模型/API变化。

**UI-049**

- Workspace采用21连续工具组投影，复用Conversation/Disclosure及01组件评估，保留全部内容、关系和浏览选择。
- UI-050由RUN-001替代。

</details>

## RUN-001｜Workspace单轮统计

<details>
<summary>展开详细规则</summary>

- WorkspaceSession复用04 RUN-001的统计定义及RUN-002原生用量派生规则、04 RUN-001事件DTO与累加规则、21的单处投影。
- 既有POST S/messages接受新请求后计时，幂等重放不产生新统计。

**RUN-002**

- GET S/events同步通用03的进程内快照恢复及messages.latestRunUsage和run_progress，切换回来通过SSE ready.runMetrics恢复耗时及已报告Token，快照按通用03进程共享、不随事件服务重建清除。
- 新根请求替换，结束/关闭保留内存；重启后不恢复耗时。
- 根请求只在当前进程保存原生entryIds前后边界，用于原生usage归属（steer不另起轮）。
- 历史记录缺边界返回null，不改写旧数据。
- 沿用归属/lease/忙碌门禁及错误，统计本次Runtime.send的assistant message_end，工具循环及steer归原轮次。
- 正常/停止/失败收尾只发送一份。
- GET S/messages同步增加04 RUN-001的tokenUsage累计DTO，复用本次readTree全树数据按02口径累计，包含压缩与非活动分支。
- 空树为0，缺失用量标不完整。

**RUN-003**

- 页面按21独立显示最后一轮Token、耗时及会话累计，缺失项单独标不可用，不互相隐藏；重开恢复累计。
- 最新轮Token仅当前进程有边界时可恢复，耗时仅原进程内可用，不逐历史轮次展示。
- 取消新增统计文件，不保存统计计数。
- 运行边界仅进程内，无新SQL/原生历史写入或Pi调用，不改写旧记录或迁移。
- 验收及状态见17 RUN-002。

**FILE-003**

- 新增GET /api/workspaces/:id/sessions/:sessionId/files/content与files/download，application先从workspace_sessions核验归属并读取nativeRef，复用03会话目录只读契约。
- 不得将Workspace会话文件当作WorkspaceProject文件。
- 无新模型/表/迁移，无Pi调用。
- 点击当前会话文件链接先预览，左上角下载原件。

**FILE-002**

- 工作区文件预览同步支持通用03定义的XLSX/PPTX/PDF派生格式，按工作区项目归属读取。
- PDF仍经同范围download API获取，不新增Workspace模型/表或授权。
- 页面复用文件浮窗与原件下载，验收按19 FILE-002的两类API测试。

**IMG-FAIL-001**

- 图片输入不支持沿用03的明确错误分类。
- Workspace消息已有已知DomainError的failed收尾，直接报告实际错误并释放运行锁，不生成未知门禁。

</details>

## FILE-001 工作区文件下载与Word预览

<details>
<summary>展开详细规则</summary>

- GET /api/workspaces/:id/projects/:projectId/files/download?path=相对路径：application先从Workspace读取并校验WorkspaceProject归属，错误NOT_FOUND/404。
- 其余下载头、原始字节及失败契约复用04 FILE-005。
- GET同路径files/content扩展通用FilePreview与DOCX内容块，取代WSP-016仅UTF-8限制。
- 保留根目录身份与路径边界检查，并统一执行通用敏感路径/真实文件身份校验。
- 只读项目文件，不写三张Workspace表、不调用Pi或模型，不产生新持久对象。
- 已有文件浮窗投影预览及下载按钮，关闭/切换丢弃晚响应。
- 相对链接从默认项目解析，绝对链接仍必须属于工作区项目。

- 本文负责工作区功能、专属 API、Pi 归属与验收。
- [数据模型](02-data-model.md#workspace) 定义成员关系、主目录和存储。
- 通用会话动作按 03，界面按 21，工作区实际可调用范围见 §6 与 WSP-017。

工作区管理有序目录与会话。助手额外内容及系统提示词由 [14](14-system-prompt-tags.md) 维护。

**BOT-REMOVE-001**

- 旧协作功能及未来接入计划全部退役，模型与历史数据边界唯一见02。
- 后续用户已授权DBUP-002迁移，Workspace三表全部列值原样保留，完整旧库备份与事务规则见02 历史映射。
- Workspace仅使用原生Pi Session，不依赖退役服务或工具。
- 验收覆盖当时的7表、旧库拒写、原生执行/附件/恢复。

</details>

## 1. 已确定的产品定义

<details>
<summary>展开详细规则</summary>

**SETTINGS-001**

- 工作区配置页面与独立项目设置共享21的主画布布局及保存/取消反馈，继续使用本章已有配置API和幂等键，失败保留草稿，提交中禁用关闭/取消。
- 切换对象后晚响应不重新导航。
- WSP-019（待复验）：管理员从工作区设置确认一次直接删除工作区及所属数据库记录，无需先清空会话、专属助手或成员。成功移除对应选择与导航，失败保留设置与数据。确认时说明保留磁盘文件、同目录独立项目及其他工作区。事务和运行边界见 02、03、04。
- 共享交互的定向验收见16 SETTINGS-001：settings-layout-behavior覆盖工作区提交中禁用、失败保留、同载荷重试保持幂等键、未修改不提交及晚响应隔离。
- workspace-settings-api验证HTTP字段投影。
- 此子项完成不代表WSP-017整体验收。

1. Workspace 是项目集合，包含归属于该工作区的 WorkspaceProject。
   - 不同工作区各自的项目、工作区项目与独立项目 Project 均为独立业务记录，各自创建和管理，记录、配置及生命周期互不联动。
   - 路径允许重复，不以路径判定项目身份。
2. 每个 Workspace 允许创建多个独立 Session。
   - 每个 Session 独占一个 Pi Session，在同一会话中直接跨项目读取、修改代码和验证。
   - Workspace 不派发任务、不生成项目 Session。
3. 在 Workspace 新建会话时，用户指定默认工作目录，目录从项目集合中选取。
4. 新建会话选择主项目，省略取成员列表首项；助手当前身份选择按14，不加载应用旧规则文件。
5. 首期保留 Pi 默认编码提示词，补充应用构建的工作区结构体。
   - 项目信息仅包含身份、目录派生名称和目录，不包含描述字段，不依赖 Markdown 说明文件。
6. 系统提示词中的工作区结构体声明工作区、默认工作目录及项目信息，字段以 14 为准。
7. 本文不保存旧设计、旧方案、旧验证记录或归档副本；追溯使用 git 历史。

```text
Workspace ── 项目集合 ── WorkspaceProject *
    └─ Session * ── 每个 Session 独占一个 Pi Session / Pi Tree
           └─ 默认工作目录：从项目集合选取

系统提示词：Pi 默认编码提示词 + Workspace 结构体
```

- Workspace 与 Session 是一对多关系。
- 已有会话时仍可创建新的独立会话。
- 每个会话分别选择默认项目，拥有自己的 Pi 身份、原生树与历史。
- 一个 Session 内的跨项目工作不拆分为项目 Session。
- 新建会话不替换其他会话的原生身份，也不清空或删除其历史。

</details>

## 2. 模型事实与 Pi 归属

<details>
<summary>展开详细规则</summary>

[查看模型与约束](02-data-model.md#workspace)

</details>

## 4. Pi 原生编码工具

<details>
<summary>展开详细规则</summary>

- Workspace 会话默认使用 Pi SDK 原生 read、bash、edit、write，沿用原生参数、返回值和执行行为。
- 用户本轮显式开启时额外装配SEARCH-002工具搜索。
- 不注册任何 workspace_* 或 project_* 工具，不自动启用工作区专属 codemode 扩展。
- 项目集合只通过系统提示词的结构体提供，不提供模型查询项目清单的工具。

- Pi cwd 固定为会话默认项目目录。
- 原生工具相对路径从该目录解析，跨项目使用结构体提供的绝对路径，bash 可按用户意图在目标目录执行命令。
- 工具访问采用可信单用户宿主的进程权限，不声称 cwd 或项目清单提供文件系统沙箱，不建立自定义多目录权限层、跨项目路径锁或命令拒绝占位工具。
- 执行修改遵循用户意图。

- 应用 API 仍校验 Workspace/Session 归属。
- 附件目录浏览和文件引用 API 仍校验项目及真实路径，只属于页面附件选择，不注册为模型工具。
- PSES-024：Workspace项目参考由服务端按该WorkspaceProject.rootPath生成位置，沿用03位置描述与按需读取契约。
- 提示模型用现有Pi原生read/bash读取当前文件，不注入文件全文。
- REF-REMOVE-001已由BOT-REMOVE-001整体退役覆盖，旧验收以git历史为准。
- 只保留Project/Workspace位置引用与上传附件能力。
- 原生消息、工具参数、结果、thinking 和所有分支完整投影到所属 Session 的唯一 Pi Tree，不生成项目子会话。

</details>

## 5. 持久化设计边界

<details>
<summary>展开详细规则</summary>

[查看模型与约束](02-data-model.md#workspace-storage)

</details>

## 6. 工作区 API 契约

<details>
<summary>展开详细规则</summary>

- 工作区客户端请求键的 HTTP 兼容生成沿用 03 的 OPS-004。
- 表单修改后换键、同一提交重试复用原键的规则保持不变，不改变工作区持久模型或 Pi 身份。

- 以下为首期正式契约，路径相对 /api。
- 成功 {data:...}，错误沿用通用 error envelope。
- 可信单用户长驻部署沿用 `03`。
- 读操作 no-store，无模型调用。
- 创建 POST 要求 Idempotency-Key，同键同载荷返回相同记录、异载荷 409。
- 配置 PUT 要求 If-Match。未知字段拒绝。

| 用户意图 | 应读取或改变的模型 | Pi 边界 |
| --- | --- | --- |
| 管理 Workspace 与项目集合 | Workspace及其有序WorkspaceProject；目录由目录选择器提交，名称由服务端派生，不接收项目name/description或资源默认项目 | 不调用 Pi，资源与项目集合在同一事务保存，不读写独立项目作为集合成员 |
| 在 Workspace 新建独立会话，可多次创建 | Workspace、默认 WorkspaceProject、工作区 Session | 创建业务记录不调用 prompt；原生初始化时机沿用通用流程并补专属契约 |
| 打开或恢复会话 | 指定 Session 与其精确 nativeRef | 只创建或恢复该会话的唯一句柄，不派生项目 Session |
| 发送用户消息 | Workspace 项目事实与默认目录 | 保留 Pi 默认编码提示词并补充工作区结构体，再调用该Session独占的Pi prompt；助手装配见14 |
| 查看、纠正、停止和恢复 | 同一 Session 的原生证据 | 复用通用 Tree、abort、检查与恢复能力；运行中纠正按WSP-020调用steer |

| 方法/路径 | 输入与返回 | 事务、许可和副作用 |
| --- | --- | --- |
| GET /workspaces；GET /workspaces/:id | WorkspaceDTO（id/name/defaultProjectId/projects/writeETag；defaultProjectId只从成员首项派生） | 只读本范围；旧库不伪装空列表 |
| POST /workspaces | name、projects[{rootPath}] → WorkspaceDTO | 1..32 项、名称 1..120 字；服务端检查所选项为可访问目录，不查询其他范围路径；同事务插入工作区及有序项目 |
| PUT /workspaces/:id | name、projects[{id?,rootPath}] → WorkspaceDTO | If-Match；整组保存，受引用默认目录固定；无运行/压缩 才允许，不同步其他范围 |
| POST /workspaces/directories | 管理员提交 `{parent,name}`，成功 201 `{path}` | 仅在已确认的规范绝对父目录下创建一级目录。名称去首尾空白，禁止空名、`.`、`..`、分隔符及控制字符。参数错误 400、同名 409、父目录不可用 422、权限不足 403。以目标路径独占创建，无单独幂等键，不自动重试或覆盖。 |
| GET /workspaces/directories?path= | DirectoryDTO（path/parent/directories[{name,path}]） | 仅目录元数据，不读文件；缺省为服务 cwd；可信部署边界，不授予模型权限 |
| GET/POST /workspaces/:id/sessions | POST defaultProjectId?、purpose?、assistantId? → WorkspaceSessionDTO | 主项目省略取首项，助手省略用默认；同一行保存Session及当前助手，表结构与历史映射见14 PROMPT-010，重复创建返回同一记录；GET 返回本工作区会话 |
| GET /workspaces/:id/sessions/:sid | WorkspaceSessionDTO（id/workspaceId/defaultProjectId/purpose/status/allowedActions） | 核验精确工作区归属，不下发 nativeRef |
| POST S/runtime/open、pong、close；GET S/events | 沿用 `04` 租约与订阅 DTO；open 允许无正文、零字节请求流或 {}，pong/close 仍要求各自参数 | 复用 SessionPresence/SessionEvents；后台请求持有使用权，断线、切换或退出登录不停止执行，重连不重发 |
| GET/POST S/messages | GET 完整 Tree；POST 参数见 04 连接与消息 → 202 accepted | 有效 lease；<br>正文不改写，附件格式及跨轮上下文见04 消息材料，项目位置参考按PSES-024，消息请求不经过空Next Proxy，沿用PSES-023完整请求体及额度校验；<br>非图片上传按PSES-025接受任意文件类型（包括pcap/pcapng），可处理性由模型及工具决定，客户端租约失效恢复按03 PSES-026，项目引用限本 Workspace；<br>messages遇会话busy返回409；运行中纠正使用WSP-020的steer入口 |
| POST S/interrupt、restore、end | 无业务正文（无正文、零字节请求流或 {}）→ SessionDTO | interrupt 调用 abort 并等待；restore 只恢复可确定失败状态，end 仅空闲，保留历史 |
| GET S/context；POST S/compact、compact/cancel | 通用 NativeContextInspection | 此API为手动入口，压缩与消息互斥；自动压缩按03 PSES-021由唯一Pi会话执行 |
| POST S/recover | 已退役 | 404，不读写历史日志或Pi |

- 无业务正文的操作按实际读取的字节数判断空请求，不能依据 request.body 是否存在。
- 零字节等价 {}，非空正文必须是合法 JSON 对象且不含未知字段。
- 仅空白、损坏 JSON、数组、null 仍返回 INVALID_JSON，正文容量限制不变。
- 创建、消息及其他必填正文接口继续拒绝空正文。

- S=/workspaces/:id/sessions/:sid。
- 配置 JSON ≤64KiB，目录元数据 ≤2000 子项，purpose ≤500 字符。
- 保存前文件检查在事务外，最终归属/ETag/幂等与 SQL 写入在同一短事务。
- 输出字段来自本范围记录或 Pi 原生证据，工具和 Tree 保留全部原文，不下发原生文件路径或句柄。

- 消息在本会话运行互斥内校验当前归属、lease、输入及工具选项，然后直接调用Pi prompt；同键保护仅进程内。
- 正常或异常结束释放锁并直接报告结果，不写操作准备/结果文件，不制造未知状态。
- 已有文件副作用及Pi历史保留，不自动重发。
- 错误沿用通用输入、归属、租约、互斥及Runtime错误。

模型工具沿用 Pi 原生参数；相对路径对应会话 cwd，跨项目使用系统提示词中的绝对路径。不把项目 ID 作为自定义工具参数。

</details>

## 7. 页面投影与代码职责

<details>
<summary>展开详细规则</summary>

**共享同步**

- UI-048工具结果折叠与跨实时/历史同步的浏览状态沿用21，复用同一Conversation，无新增Workspace模型或API，验收状态见 13。
- UI-047 thinking空正文提示和完整原始块展开沿用21及05，复用同一Conversation，不新增API。
- UI-046方向键用户输入回填复用21的交互及05的验收要求，数据仅来自当前Workspace Session已有GET messages全树快照，浏览位置与草稿不跨会话混用，不新增Workspace API或持久模型。
- 状态见 13。PSES-021自动压缩和UI-045会话滚动按01～05 和 21 实施与验收，Workspace无关闭自动压缩的独立配置。
- 历史Bot Runtime也采用Pi默认压缩参数，不扩展旧Bot产品范围。

**PSES-010、PSES-027**

- 工作区整个对话区接受文件拖放和粘贴，边界与21一致。
- 工作区Composer无文件项的粘贴文字超过10行显示可展开/移除的“已粘贴 N 行”正文块，10行及以内直接显示。
- 均随完整content发送，复制保留原文，不转附件或占附件额度。
- 图片/真实文件仍按既有上传附件处理。
- 通用入参映射见04、投影见21，不新增Workspace模型或API，不改写历史附件。

- 首期 UI 同步范围明确包括左侧导航的列表展示、选择与切换，以及中间会话区域。
- Workspace 与 Project 在这些通用部分复用组件、布局、样式及交互。
- 后续通用 UI 调整须同步适用于两种会话入口。
- Workspace 的新增页面及创建业务流程独立定义，不属于与现有 Project 新增页面同步的范围。

| 区域 | 同步与复用要求 | Workspace 的数据差异 |
| --- | --- | --- |
| 左侧导航 | 复用分区、条目、展开/收起、会话列表、选中态与切换交互；新增入口进入 Workspace 自己的创建流程 | 按 Workspace 展示其所属 Session；Project 导航继续展示独立项目 Session，不重复列出 Workspace Session |
| 会话区域 | 复用完整 Pi Tree、消息、thinking、工具展示、输入框、流式反馈、错误与恢复反馈，以及停止、文件弹窗、会话检查的树标题导航与 Session 设置 | 读取选中 Workspace Session 的 DTO、原生树及事件，动作调用其所属 API；模型切换及未接入项见 WSP-017，跨项目工具操作展示目标项目身份 |

- Workspace 的新增页面主体是项目列表，每行展示所选目录和由最后一级目录名派生的项目名称，不提供资源默认项目控件。
- 新增与设置页的路径输入统一放在“添加项目目录”弹窗，主页面不另放路径输入框。
- 弹窗提供绝对路径输入框，按 Enter 或点击“跳转”调用既有 GET /workspaces/directories?path=，成功后显示服务端返回的规范目录及子目录，再点击“选择此目录”添加。
- 工作区专属批选操作按WSET-003将本次目录元数据中的子目录批量加入项目草稿，仍统一通过原POST/PUT保存。
- 请求失败显示错误并保留输入，不误选此前目录。
- 不从独立项目列表选择，不提供项目名称输入框或描述字段。
- 路径在保存时沿用 POST/PUT 的服务端真实目录校验。
- 失败保留列表并显示 API 错误。
- 更新请求只提交name及projects[{id?,rootPath}]，不回传读取 DTO 的 workspaceId、项目 name、时间或 writeETag。
- 条件凭据通过 If-Match 传递。
- 列表提交为有序工作区项目集合，由服务端派生名称，不执行跨工作区或跨模式路径去重。

- Workspace 的新增页面按 Workspace 自身的模型和 API 定义，不以现有 Project 的新增页面、表单字段、会话创建流程或资源配置作为业务依据。
- 新建工作区与在工作区中新建会话是各自明确的用户意图，不通过既有项目创建流程代办，也不顺带创建项目 Session。

- 工作区新增项目直接管理当前 Workspace 的 WorkspaceProject，不从独立项目列表选取或建立绑定。
- 左侧工作区项目列表与独立项目列表各自展示所属 API 数据，编辑和刷新不改变另一侧记录。

- 工作区新建会话时预选成员列表首项，主项目选择限于其WorkspaceProject集合。
- 助手选择及页面投影见14。
- 通用展示组件可复用，创建入参、许可、事务和返回值必须由 Workspace API 自身定义。

- Workspace 导航允许列出并选择多个独立 Session。
- 当前选中 Session 展示一个会话画布及其唯一 Pi Tree，切换会话时展示对应的独立历史。
- 所有左侧按钮和实际会话身份变化按 `21` 先关闭现有弹窗。
- 文件预览与文件检查的窗口行为统一遵循21及13 OPT-006，共用resizable AuxiliaryDialog的初始位置/尺寸、移动、八方向缩放、最大化/还原、关闭及重开复位。
- 文件与会话检查使用21定义的等高非模态浮窗，标题栏支持指针拖动及键盘移动，复用AuxiliaryDialog的位置边界和生命周期。
- 保持Composer和左侧可交互，左侧任意单击关闭浮窗，不为主会话保留辅助右侧列。
- 跨项目操作展示目标项目，不生成项目会话标签或子会话。
- 首期不新增Agent.md 管理入口，页面只能投影已定义 API 的真实结果。

- 会话树复用21的Pi TUI样式投影（分叉连线、平齐单链、选中游标与活动路径），不改变工作区API或Pi分支。
- 会话区移除打开/关闭文字和开闭按钮。
- 会话检查入口、设置容器、Session信息和模型/上下文统一复用21的投影。
- 会话检查各选项卡遵循 21 UI-059，不呈现操作按钮外观。
- Session设置移除助手分区，名称与更换仅投影Composer引用入口。
- 模型运行忙碌原因按21显示自然语言而非SESSION_BUSY。
- Session设置不展示“待核对操作”及核对/承认未知入口，recover API及应用操作日志/未知门禁已整体退役，不自动重放。

- 共享组件通过 DTO 和 API 适配接入两种会话，不在组件中推导归属、目录权限或第二份运行状态。
- 服务端差异包括会话归属、默认 cwd、Pi 原生工具 cwd，以及系统提示词中的 Workspace 结构体。

- 新增 UI 使用 Tailwind CSS。
- 已检索官方 AI Elements File Tree（https://elements.ai-sdk.dev/components/file-tree）。
- 它可表达目录树，但不提供服务端目录选择、工作区项目列表的业务流程。
- 本期用Tailwind列表和目录选择器Feature Wrapper，官方支持对应受控选择流程或项目引入配套组件体系时复核。
- 会话复用已有 Conversation/PromptInput/上下文检查，不复制消息渲染。
- 新建工作区使用主画布项目列表，页面只显示当前Workspace及Session API；磁盘历史文件保留。
- Workspace 用例、数据库、Pi 装配及页面分别遵守 application/domain/ports/infrastructure/web 的依赖方向，route/page 只做入口装配。

</details>

## 8. 需求与验收状态

<details>
<summary>验收细节与记录</summary>

**v1.0.0 提交复核**

- tests/workspace-model.test.cjs
  - tests/workspace-storage-migration.test.cjs
  - tests/workspace-session-api.test.cjs
  - tests/workspace-settings-api.test.cjs
  - tests/workspace-empty-body-api.test.cjs
  - tests/workspace-request-journal.test.cjs
  - tests/workspace-context.test.cjs
  - tests/workspace-runtime.test.cjs
  - tests/workspace-tools.test.cjs
  - tests/workspace-selection.test.cjs
  - tests/session-deletion.test.cjs
  - tests/file-link-preview.test.cjs
  - tests/markdown-response.test.cjs 共 32 项通过。
- npm run typecheck 和 git diff --check 通过。
- 全部使用临时数据库/目录、受控流或 DOM，不操作用户服务和数据库，不调用真实模型，不执行全量测试或生产构建。

- 工作区 v1.0.0 是此前已确认的交付基线，Git 标签 workspace-v1.0.0。
- 不覆盖本轮应用记忆退役与会话检查整改。
- 当时覆盖成员项目、独立 Pi 会话、XML 系统上下文、原生工具、会话删除及源码链接预览。请求日志随后退役。
- 历史库曾按 §5.2 的旧目标升级，新退役结构已按另行授权的DBUP-002迁移。
- 用户现场确认 Markdown 渲染及部分模型采用工作区定义的效果。
- DeepSeek/GLM 的项目定位遵循效果仍有差异，保留当前 XML 方案。
- 下表中的“浏览器未验收/真实模型未验收”表示未由自动化测试覆盖，不撤销本次用户确认。
- 未运行生产构建或全量测试。
- §9所列退役计划不属于当前功能。

| ID | 已确认目标与验收方向 | 状态 |
| --- | --- | --- |
| WSP-001 | Workspace 显式表达所属 WorkspaceProject 集合；<br>不同工作区的项目及独立 Project 均使用独立记录，各自创建和修改，互不联动；<br>项目位置来自工作区项目真实记录 | 模型/API 已接入，临时库归属与独立配置验证通过；首期不开放归档 |
| WSP-002 | 每个 Workspace 可创建多个独立 Session；<br>每个 Session 独占一个 Pi，并在该会话内跨项目修改代码；<br>无派发或生成项目 Session，新建不替换其他会话历史 | 已接入；多会话与 Pi 精确恢复、跨项目工具定向验证通过；真实模型未验收 |
| WSP-003 | 子目录批量选择按WSET-003；<br>新增与设置页为项目列表，路径输入统一在添加目录弹窗，支持输入路径后 Enter/跳转，并在验证成功后选择；<br>保存时服务端验证目录；名称取最后一级目录名，无名称输入和描述字段；<br>资源不保存默认项目，新建会话主项目省略取列表首项，既有会话不随排序变化改写cwd | Tailwind 页面与条件保存已接入；派生名称、默认项归属及不可变 cwd 定向验证通过；浏览器未验收 |
| WSP-006 | 助手当前配置、SDK分区与工作区XML装配统一见14；默认继承SDK，replace替换基础正文，素白为空；Session主项目及nativeRef固定 | 当前受控Runtime API证据见14 §15；真实模型效果未验收 |
| WSP-007 | 单 Pi 使用原生 read/bash/edit/write 跨项目操作，相对路径取会话 cwd，跨项目取系统提示词中的绝对路径；无自定义项目工具或跨范围路径锁 | 原生工具与提示词装配按 §4 实现，定向验收见下方记录 |
| WSP-008 | Pi Tree 保留全部分支和原文；工作区会话不借独立项目记录承载归属，不读写独立项目会话 | 专属归属和完整树读取已接入；本次解除退役绑定待 WSP-018 验收 |
| WSP-009 | 本文只保留当前定义，旧设计不作为正文或归档副本保留 | 本次文档已更新；未代表功能验收 |
| WSP-013 | 首期左侧列表导航和会话区域与 Project 同步复用通用展示及交互；<br>Workspace 新增页面和创建流程独立定义，不沿用 Project 创建业务；<br>归属、数据和动作来自各自 API，切换时不混入其他 Session 的历史或事件，Workspace Session 不重复列入独立项目导航 | 共用会话组件、输入与 Pi Tree 已接入；Workspace 选择隔离测试通过；浏览器未验收 |
| WSP-014 | 不同工作区之间、工作区与独立项目之间可登记相同或重叠根目录；<br>不跨范围去重、合并、同步或判定路径占用，不以其他范围的相同路径运行产生 PROJECT_BUSY；<br>验证两个工作区的项目配置分别修改且互不联动 | 相同目录的工作区及独立项目记录并存、配置独立测试通过；未设置跨范围路径锁 |

- 当前助手、系统提示词及本地历史清理验收统一见14 §15，旧角色／规则测试不作为当前证据。
- Workspace API验证资源归属、租约、幂等、条件更新、主项目及原生身份保护。
- 使用临时数据库与受控Runtime。
- 应用只对空库初始化，其他环境旧库须显式处理，不自动迁移。
- 浏览器及真实模型效果未验收。

- 设置更新的请求字段回归由 tests/workspace-settings-api.test.cjs 验证：读取完整 WorkspaceDTO 后通过客户端更新名称和默认项目成功，项目身份保持不变。
- 客户端只发送允许的写字段，服务端仍拒绝直接提交只读字段。
- 该定向测试、修改页 TSX 语法检查与差异检查通过。
- 未操作用户数据库或启动服务。

- 空正文兼容验证由 tests/workspace-empty-body-api.test.cjs 覆盖：runtime/open 接受无正文、零字节流和 {}，interrupt 接受零字节流。
- 损坏 JSON、未知字段及容量超限仍拒绝，消息接口保持正文必填。
- 该文件与 tests/workspace-session-api.test.cjs 共 5 项测试、类型检查和差异检查通过，使用内存库及受控 Runtime，未操作用户会话或数据库。

- 原生工具与系统提示词的当前验收使用tests/assistant-prompt-runtime-api.test.cjs，实际SDK及受控provider检查当前有效系统分区、工具、空提示词和轮次配置。
- 记录与限制见14 §15。
- 不以此前旧提示词装配测试替代当前证据。

请求日志的旧实现及相关验收规则已退役，历史追溯使用Git。

</details>

## 9. 已退役计划

<details>
<summary>展开详细规则</summary>

- WSP-004、WSP-005、WSP-011、WSP-012随旧协作模型整体退役，不保留接入路线。
- WSP-010若需实施须独立定义项目说明模型及API，当前没有实现授权。
- 旧结论以git历史为准。

</details>

## WSP-015｜用户删除工作区会话

<details>
<summary>展开详细规则</summary>

- Next 工作区 catch-all 路由显式导出 DELETE。
- tests/session-deletion.test.cjs 通过该入口验证请求转发与删除，共 6 项通过，git diff --check 通过。
- 现场只读 OPTIONS 检查的 Allow 已包含 DELETE。
- 未对现场会话发送删除请求。

- 每个工作区会话行提供相邻的删除按钮。
- 确认提示会话移除，磁盘 Pi 历史保留。
- DELETE /api/workspaces/:id/sessions/:sid 无正文或幂等键，调用方为导航，服务端校验同 Workspace，成功 {data:{deleted:true,sessionId}}，不存在或跨工作区 NOT_FOUND/404，重复删除 404。

**DEL-001**

- 用户确认删除会话拥有最高操作优先级。
- 已校验归属后在首次await前建立删除门禁。
- 打开、运行、压缩、模型不可用或journal未知/损坏均不作为拒绝删除条件。
- 不新增持久状态或表。先阻止目标会话的新操作，终止prompt/工具循环及自动或手动压缩，等待正在初始化、配置修改和其他已接受操作收尾，再释放句柄并在短事务中删除本会话行。
- DELETE保持请求等待，完成前不返回202或成功。
- 并发同会话DELETE共用同一结果，完成后再次DELETE为404。
- 停止/释放或SQL失败如实报错并保留会话记录，解除删除门禁，不伪造成功。
- 不强行丢弃运行句柄、不伪造未知操作成功，不改写/删除原生历史、journal、附件或项目文件。
- 目标会话其余新操作在删除期间返回SESSION_BUSY/409。
- 页面确认后全局阻止点击、输入和导航直到请求结束，成功后移除记录并退出已删会话，失败解除屏障并显示错误。
- Workspace使用相同DEL-001验收：只DELETE workspace_sessions指定id/workspace_id行，禁止修改Workspace、WorkspaceProject、其他会话或nativeRef。
- 实际FK错误SESSION_REFERENCED并回滚。
- 成功清理租约和临时状态，配置保存必须在提交前复核删除门禁，删除不等待用户核对journal。

- 页面成功后移除条目，删除当前会话时回到所属工作区。
- 失败保留条目和当前选择并显示 API 错误。
- 按钮复用共享 Button及 lucide Trash2，不新增组件。
- DEL-001当前验证：tests/session-deletion.test.cjs共12项通过，覆盖本节优先删除、取消等待、并发复用、失败与数据保留。
- 详情见17 DEL-001。
- 浏览器进度屏障待实机验收。

**状态**

- 以下为既有删除能力的历史验证，不证明本轮解除绑定、单行删除或旧库门禁完成。
- 新事务与退役边界须按 WSP-018 重新验收。
- tests/session-deletion.test.cjs 覆盖 HTTP 归属/未知字段、空与 ended 删除、运行/unknown/压缩拒绝、并发打开拦截、释放失败与 FK 事务回滚、租约清理及 Pi/journal/项目文件保留。
- 结合 tests/workspace-session-api.test.cjs
  - tests/project-session-lifecycle.test.cjs
  - tests/session-presence.test.cjs 共 12 项通过，类型检查和差异检查通过。
- 只使用临时数据库/目录和受控 Runtime，未操作用户库或服务；浏览器未验收。

</details>

## WFILE-001｜工作区文件检查

<details>
<summary>成员选择、文件引用和 Git 差异</summary>

**操作**

1. 打开“文件检查”，默认选中会话主项目。找不到时选择第一个成员。
2. 用方向键、Home 或 End 切换成员。只加载当前成员的目录，同名路径分开显示。
3. 预览文件后可下载原件或设置参考。窄屏关闭预览即可返回目录。
4. 单击左侧、按 Esc 或切换会话关闭浮窗，忽略迟到的响应。

成员页签按 `Workspace.projects` 排序，保留 `tablist`、`tab`、`tabpanel` 和单一键盘焦点。长名称显示完整提示，页签可横向滚动，预览时仍可见。

**权限与写入**

- 切换成员不改变会话主项目、助手范围或 `cwd`。
- 列表、预览和下载分别读取成员目录下的 `files`、`files/content`、`files/download`。服务端核验成员和真实路径。
- 设置参考时，`tree.addContextFiles` 通过 `POST S/context-files` 提交 `{projectId,path}`，成功后同步输入区，不上传预览正文。
- 无权限、未就绪、重复引用、运行、压缩或停止期间禁用设置。格式和容量沿用引用接口，失败保留原清单。

**FILE-004｜Git 差异与错误**

`GET /api/workspaces/:id/projects/:projectId/changes` 只读当前成员。管理员无需请求正文、租约或幂等键。响应不缓存，不修改索引、文件或 SQL，不调用 Pi。

| 条件 | 结果 |
| --- | --- |
| 成员有效 | 从成员 `rootPath` 读取 `ProjectChanges`，不查独立项目 |
| 成员不存在或归属不符 | 404 `NOT_FOUND` |
| 根目录身份改变 | 403 `PATH_OUTSIDE_WORKSPACE` |
| Git 读取失败或超时 | 500 `GIT_READ_FAILED` 或 504 `GIT_TIMEOUT` |
| 缺少读取器 | 503 `SERVICE_RESTART_REQUIRED`，不自动重启服务 |

- `ProjectFileListing` 返回真实的 `isGitRepository` 和 `gitState`。排序、截断、容量和空仓库行为见 [文件 API](04-api.md#文件与变更)。
- 页面通过 `workspaceApi.projectChanges` 提供差异按钮。复用 `FileBrowser`、`FilePreviewPane`、`Button` 和 `AuxiliaryDialog`，组件选型见 [架构](01-architecture.md#5-ai-elements-组件治理)。
- 文件检查与会话检查、回复文件预览互斥，后台对话仍可操作。无新增持久对象或迁移。

**验收**

- 核对工具栏顺序、键盘切换、按需读取、同名路径隔离、预览与下载、重复引用和晚响应处理。
- 既有 `tests/workspace-project-git-api.test.cjs` 记录覆盖临时仓库、首次提交前、暂存区和工作树、缺少 Git、非仓库、成员隔离及只读副作用。
- 当时类型与差异检查通过。预览引用调整未运行 API 测试，浏览器交互待验。缓存旧 `workspaceServices` 的进程需重启才能加载新装配。

</details>

## WSP-016｜回复文件链接预览

<details>
<summary>展开详细规则</summary>

- 点击回复中本地文件链接（绝对路径或默认项目相对路径）阻止浏览器导航，在独立非模态文件浮窗内复用 FilePreviewPane。
- 绝对路径按当前 Workspace 项目根目录的最长边界匹配。
- 相对路径按本会话 defaultProjectId 定位。
- #L84、#L84-L90 或路径末尾 :84 定位行号。
- 项目范围外的本地链接仅交给FILE-003当前会话目录API核验。
- 也不属于会话目录、非法编码或读取失败时显示错误，不跳转、不搜索其他目录。
- HTTP(S) 和纯锚点保留原行为。
- 选择变化后丢弃过期预览响应。

- GET /api/workspaces/:id/projects/:projectId/files/content?path=项目相对路径，无正文/幂等键，可信单用户只读，返回 FilePreview {path,content,size}。
- 先校验 WorkspaceProject 归属，再校验规范根目录、相对路径和真实路径边界，拒绝越界符号链接。
- 预览格式、容量、二进制回退及下载按FILE-001扩展，替代原仅UTF-8限制。
- 错误沿用FILE-001及工作区归属/根路径校验。
- 不写数据库、不调用 Pi 或模型。
- 基础设施实现文件读取，application 校验归属，route 只装配。
- 复用现有预览组件，无新持久模型或迁移。

**状态**

- 既有读取与链接映射由 tests/file-link-preview.test.cjs 与 tests/markdown-response.test.cjs 共 5 项通过，覆盖跨项目路径与默认项目相对路径、行号、非法路径、API 归属/越界符号链接/大小/二进制限制、DOM 点击阻止导航、预览行滚动及高亮。
- 类型检查与差异检查通过。
- 只使用临时文件和受控 DOM，未调用模型、启动服务或写用户数据。
- 文件弹窗容器与主动关闭规则尚待 WSP-017 验收，既有测试不证明新投影完成。

**OPT-017**

- Workspace文件预览/检查复用21的返回上一级操作，只使用当前成员项目既有files API及个人文件既有API，不跨项目/根目录或新增附件list接口。
- 验收见19。

</details>

## WSP-017｜会话检查、应用级模型配置与独立弹窗

<details>
<summary>展开详细规则</summary>

**OPT-016**

- POST /api/workspaces/:id/sessions/:sessionId/context/clear使用04 共享入参、同源、有效key与lease以及归属/互斥校验。
- 返回200 {inspection}。
- 同键只在进程内复用Promise，失败直接报告原错误，不设置未知门禁。
- 清空至finally占用context锁，直接调用Pi clearContext，完整旧树与身份保留，无SQL或应用操作日志写入。
- 成功通知context_changed。

当前工作区会话支持模型、上下文、连接恢复和检查。派生与导出是 GAP-006 的未接入项，以下单列其目标条件。

### 归属与 Pi

- 工作区模型设置同步支持04 会话检查的可选thinkingLevel，返回共享思考等级DTO。
- 同一进程内switch-model请求摘要包含显式等级，互斥/恢复语义不变，只写所属Pi的thinking_level_change。
- 定向验证tests/workspace-model-recovery.test.cjs新增HTTP等级透传、同键异等级冲突和非法值拒绝。
- 实际Pi持久化/冷恢复与共享UI验证记录见18 PSES-019。
- 不代表WSP-017其余功能已整体验收。

- 工作区会话共享应用级配置来源，不从 WorkspaceProject.rootPath 或会话默认 cwd 查找模型与设置文件。
- settings 默认模型、完整模型参数、原生会话选择与容量的语义沿用通用规则，Workspace XML、原生工具及 cwd 不受模型切换改变。
- 所有动作仅操作当前 workspace_sessions 的唯一 Pi 身份，不借独立项目 sessions 承载。

#### 待实现的工作区派生与导出

- 派生时沿用 03 派生与导出 的隔离 manager 与原始祖先路径校验。
- 不能对源 Runtime 的 manager 直接调用 createBranchedSession。
- 派生会话继续归源 workspace_id，default_project_id 保持原值，拥有新 id 和新 Pi sessionId/文件，继承选定节点祖先路径及该路径模型。
- 工作区来源没有独立 Agent 引用，派生不添加 Agent 或项目 Session。
- 源工作区配置、会话归属、原生身份和叶子均不变。
- 新会话接下来按当前工作区结构体装配提示词。

- 派生本身不新增表；退役所需结构变更见 §5。
- 派生创建在一笔事务内只 INSERT workspace_sessions 新行，default_project_id 组合外键须同 Workspace，首次 native_ref_json 保存独立身份，purpose 沿用源值，时间为新值，创建键与载荷摘要按已有创建约束绑定到源 Session/entryId。
- SQL失败回滚插入，保留已生成原生候选文件且直接报告错误。
- 不删除来源或自动重发，不建立操作日志或人工恢复流程。
- 继承的原生旧custom节点只按完整树展示。

### 型号失效恢复修复（WSP-017 模型子项）

**MCFG-003／MCFG-002**

- Workspace与通用规则一致，仅Pi当前分支无model_change的首次初始化使用当前默认。
- 已有会话冷恢复、复用句柄、重连沿用原生模型和思考等级，默认变化不覆盖。
- 空闲打开／发送／压缩校验当前注册、enabledModels及认证，不可用时保留模型／历史、不回退默认。
- 已有nativeRef核验完整后open返回status=unavailable恢复lease，显式切型号后继续。
- 默认无效不影响已有可用型号。
- 运行／压缩保留本轮快照，无新模型／表／迁移。
- 验收与状态见 12。

**MODEL-FAIL-001**

- 共享Pi在可靠终结并落盘后报告已知模型请求失败，Workspace直接报告原错误并释放运行锁，不自动重发，不改变默认cwd/nativeRef/模型配置。
- 错误不引入未知门禁。两类会话均不提供应用操作核对入口。
- 模型列表及切换同样按enabledModels过滤。
- GET models 仍返回当前原生选择、可用列表与来源。
- canSwitch 仅在有精确nativeRef、有效租约、无配置写入/打开/主请求/压缩/切换时允许。
- 没有原生身份的新会话仍需先成功初始化，不以模型恢复入口创建替代树。

- PUT model的正文、归属、租约及输入校验沿用03。
- 操作在本会话互斥内进行，当前进程同键同载荷复用Promise、异载荷409。
- 失败直接返回原错误，保留实际原生模型，不引入未知门禁或重发。
- 只持久化Pi原生模型/思考等级，不写应用日志或SQL副本。

- 设置投影复用模型选择组件，显示失效的当前型号和可用选项，必须用户点击应用。
- 成功刷新树/会话并重新打开订阅，错误保留选择及服务端门禁。
- 此修复只验收模型子项，不代表GAP-006、派生/导出或WSP-017全部完成。
- 旧进程缓存尚无模型恢复方法时，模型入口返回SERVICE_RESTART_REQUIRED/503，要求用户重启应用以加载修复，不在热更新中替换旧运行协调器。

- 模型子项本轮使用tests/workspace-model-recovery.test.cjs验证HTTP归属/租约/输入/等级、进程内去重、失败后新键与删除等待。
- 旧日志恢复验收退役。最终结果见本轮完成记录。

### API 映射

- S=/api/workspaces/:id/sessions/:sid。
- 每个入口先校验真实调用方许可及 workspace_sessions.workspace_id，与 Project 的同名接口共享行为，通过所属 application/ports 适配，不转换成独立项目 API。

| 方法/路径 | 工作区专属边界 |
| --- | --- |
| GET S/messages | 复用本工作区会话完整树，标题点击仅客户端正文定位 |
| GET S/models；PUT S/model | 输入和 SessionModelView 见 04，交互见 03；<br>PUT 要求有效本会话 lease，核验 Workspace 可用、本会话 idle ；<br>仅 Pi 原生模型变化，不写工作区配置、SQL 模型副本或默认项目 |
| **未接入** POST S/fork | entryId 与 Idempotency-Key 沿用通用契约，源节点属于本树；<br>本会话无运行/压缩，且 Workspace 无配置写入；<br>事务按本节的工作区会话表完成，返回 201 安全 WorkspaceSessionDTO |
| **未接入** GET S/export?format=…&scope=… | 同本工作区会话读取许可，参数、下载与范围沿用通用契约；只读原生快照，不调用模型 |

- 归属错误返回 NOT_FOUND，忙碌修改返回 SESSION_BUSY，删除按 DEL-001 优先执行。
- `restore` 恢复已有原生会话，`recover` 已退役。
- 工作区分派器没有 `fork` 或 `export` 分支，下面对应条件仅作待验目标。

### 验收

- 两种会话使用相同等高非模态文件/会话检查浮窗和左侧任意单击主动关闭逻辑。
- 所有全树标题、节点定位、设置状态、模型选择、压缩、派生与导出以本范围 API 投影。
- 临时工作区验证配置来源与 cwd 无关、模型完整参数与上下文窗口生效、跨工作区拒绝、独立派生身份与单行事务、事务回滚、无日志副作用与失败后的新意图、全树/分支下载，以及左侧按钮与会话切换丢弃旧弹窗响应。
- 文档一致性检查通过不代表实现或测试通过，完成状态须以实际定向验收证据更新。

</details>

## WSP-018｜删除工作区会话的应用记忆依赖

<details>
<summary>展开详细规则</summary>

- WSP-018 沿用 SREM-001～003。
- 新工作区会话不创建 SessionMemory，不改写历史 Pi 文件。
- 已存在库的兼容与迁移须按 [02](02-data-model.md#workspace-storage) 单独核验。

</details>

## SEARCH-002｜工作区工具搜索

<details>
<summary>展开详细规则</summary>

- 工作区POST S/messages同步接受toolSearch?:boolean（默认false），消息哈希仅在true时增加toolSearch。
- 引用04 SEARCH-002的配置预检、错误、工具参数（SEARCH-003单一必填input及旧格式归一化）、Bing和本机网页读取、代理、限额和生命周期。
- 与webSearch独立校验。
- 沿用工作区归属、cwd和共享输入框，不新增表/会话或替换原生四个编程工具。
- 搜索工具只在本轮显式开启后可用。
- 状态：已整改为单一web_fetch（无URL时访问Bing），定向验证与限制见07 SEARCH-002。
- 真实Bing/Ubuntu出网与浏览器待验。

</details>

## SEARCH-001｜工作区服务端搜索

<details>
<summary>展开详细规则</summary>

SEARCH-005：工作区复用03实时事件契约及共享页面投影，不新增持久记录。

- 工作区POST S/messages同步接受webSearch:boolean（默认false），共享04 SEARCH-001的协议校验、错误、请求扩展、原生回答及会话检查搜索选项投影。
- 模型内置搜索不再写server_web_search custom节点，SDK未保留的搜索调用及来源元数据不另存，历史节点只读保留。
- 支持OpenAI Responses和Google GenerateContent/Vertex，Workspace不另建协议适配器。
- 校验在调用prompt前完成。
- true进入原body摘要，false/省略沿用旧摘要。
- 工作区归属、默认cwd、项目集合、原生身份保持不变，不写操作日志。
- 不新增Bot或搜索服务表。

**状态**

- 已实现，定向验证与实际限制见07 SEARCH-001。
- 真实模型和浏览器待验。

</details>

## WSP-020｜运行中纠正

<details>
<summary>展开详细规则</summary>

- 同步PSES-029文字输入、Pi队列时序、终态清除与共享Composer投影。
- POST S/steer，输入{content}，返回202 {data:{accepted:true,sessionId,delivery:"steer"}}，要求所属Workspace/Session、有效lease及Idempotency-Key。
- 不接受附件/搜索，不调用prompt，不新建身份或写SQL。
- 活动主请求允许纠正，配置中/压缩/删除SESSION_BUSY，空闲/停止中SESSION_NOT_RUNNING，不绕过其他未知请求。

- steer直接调用同一Pi句柄。
- 当前进程按Session、操作及key保存摘要与Promise，并发/重复同键复用结果、异载荷冲突。
- 失败直接报告，不阻塞其他新键。
- queued仅证明接收，消费与队列清理由Pi处理。
- 无日志、SQL或额外原生custom写入。
- 验收覆盖HTTP归属/租约、去重、失败后新键和删除等待。

</details>

## CTX-001｜Session持续参考文件

<details>
<summary>展开详细规则</summary>

- Workspace采用02/03/04/21/13 的 CTX-001模型/API/投影，归属WorkspaceSession。
- 按当前WorkspaceProject核验来源后保存快照。
- 替代新选择仅传路径，保留旧历史。
- 显式context files，不隐式加载。
- 写入受运行/打开/关闭/配置门禁保护。

助手标签说明与按用户输入整理文字统一见14；只装配已知目录关系，不主动调查项目或补全额外内容，不保留项目规则生成API。

</details>

## REF-ASSIST-001｜会话助手选择

<details>
<summary>展开详细规则</summary>

- 会话输入工具栏使用助手当前身份，选择、权限与装配按[14系统提示词契约](14-system-prompt-tags.md)执行。
- Skill 接口保留，输入区不提供引用入口。

- 选择器复用现有弹窗；助手使用既有会话选择模型，失败保留旧选择，运行/压缩/停止/提交或无有效lease时禁用选择。
- 读取失败可重试，切换会话取消本地请求，不自动重放PUT。

**REF-ASSIST-001**

- 助手当前API验收见14 §15。
- 旧准备接口及其测试已退役，不作为当前证据。
- Skill独立接口及浏览器交互须按各自范围验收。

**PSES-011接口核对**

- tests/session-entry-link-api.test.cjs的Workspace application/SSE场景通过，受控模型流执行临时文件write/edit，流式assistant和工具结果均唯一关联最终原生树。
- 具体共享验收记录见13 PSES-011。
- 未复现终态残留，生成中的未确认标记不表示项目文件保存失败；真实浏览器未验。

</details>

## WSET-003｜添加项目时批量选择直接子目录

<details>
<summary>展开详细规则</summary>

**需求与验收**

- 仅工作区新建/设置的添加项目目录弹窗，在当前规范路径后提供“全选子目录”。
- 未点击时不显示复选框；点击后全选当前目录列表中的直接子目录并显示复选框，可逐项取消/恢复，不递归、不将父目录作为本批项目。
- 全部勾选时按钮显示“取消全选”，单击清空勾选并保留复选框，方便逐项选择。
- 部分或未勾选时显示“全选子目录”。未勾选时禁用添加。
- 点击“添加选中目录”将每个选中路径作为独立项目加入表单草稿并关闭弹窗。
- 只有保存工作区才持久化。
- 切换到子目录、返回上级、路径跳转或编辑路径时，立即清空此前选中项并退出复选模式。
- 失败、加载及输入路径未确认时禁止批选和添加，旧请求响应不得恢复选择。
- 取消不更改项目草稿。未进入批选时仍支持选择当前目录。
- 独立项目入口仍为单目录选择，不显示批选按钮。
- WSP-020（待复验）：项目和工作区共用目录选择器提供「新建目录」，在当前目录输入名称后创建并选用，工作区保留已勾选的子目录并遵守 32 项上限。失败保留输入与列表。实际创建立即生效，取消表单或删除资源均保留目录。

**模型与API**

- 复用Workspace/WorkspaceProject及§6既有GET /workspaces/directories、POST/PUT配置契约。
- 选择集合只为当前目录DTO的临时投影，不持久化选择状态、不新增字段/表/接口，不调用Pi。
- 批量追加顺序沿用目录DTO顺序，保留列表顺序，首项仅为新会话主项目的默认候选。
- 原配置总计1..32项限制继续生效。
- 全选可超过剩余额度，但明确提示并禁止添加，须减少勾选，不截取一部分、不拆分保存、不跨范围查重。
- 服务端仍在原保存事务前逐项验证真实目录，失败保持原已保存配置。

**组件**

- 复用现有DirectoryPicker、原生checkbox、共用Button和FORM-001控件。
- 官方File Tree评估与例外沿用§7，不新增组件体系。状态：代码已接入。
- npm run typecheck与git diff --check通过。
- API契约未变，不新增或运行API及组件测试。
- 浏览器待验收，重点核对默认无复选框、全选/取消、跨目录清空、批量添加及32项超限提示。

</details>

## WSET-002｜工作区设置

<details>
<summary>展开详细规则</summary>

资源表单沿用既有布局；参考助手、项目说明、系统地图和完整预览统一见14。成员列表不提供旧规则管理入口。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

**OPT-002**　新建工作区会话的默认项目选项只显示项目名称，不拼接绝对路径；提交仍使用原项目ID。

**OPT-012**

- 工作区添加项目时，在路径后提供一键全选直接子目录。
- 首次操作前隐藏复选框，切换目录清空选择，选中目录批量加入项目列表。
- 模型见 02，API 与验收见 [06 WSET-003](06-workspace.md#wset-003添加项目时批量选择直接子目录)，不在本文复制契约。
- 代码已接入，类型与差异检查通过，浏览器待验收。

</details>
