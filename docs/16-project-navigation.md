# 16｜项目与侧栏导航

展开分组只改变列表可见性，选择会话才切换画布。排序和归档都不打断执行。

[最近会话](#最近会话) · [分区和条目独立展开](#分区和条目独立展开) · [新建与选择](#新建与选择) · [项目资料](#项目资料) · [列表摘要和运行标识](#列表摘要和运行标识) · [排序和归档](#排序和归档) · [MCP 配置与连接](#mcp-配置与连接) · [资源归属](#资源归属)

**已知限制**　MCP 只能管理配置，连接测试尚未接入。

## 功能与验收标准

未单独标注的项目均待复验。

### DEL-002｜直接删除普通项目（待复验）

管理员在项目设置确认一次即可删除项目，无需逐一移除会话和专属助手。明确提示数据库记录清理范围、磁盘文件保留。成功移除导航条目和对应选择，失败保留设置与数据。预置日常项目受保护。事务与运行边界见 02、03、04。

### 最近会话

`RECENT-001`

- 刷新后进入日常项目，未选会话时不创建记录。
- 单击新建只创建一条会话，默认使用素白。访客须有授权。

### 分区和条目独立展开

`UI-060`

- 同时展开两个项目和两个工作区。收起一行，其余三行和当前会话不变。
- 首次进入及刷新后，项目和工作区分区均收起。页面内收起再打开分区恢复原展开项。

### 新建与选择

`UI-001、UI-043、THEME-001、OPT-001、OPT-005`

- THEME-001（待浏览器复验）侧栏底部提供浅色与深色切换，位置和视觉验收见 [21](21-ui-layout.md)。切换即时生效，刷新后恢复同源浏览器的选择。仅使用浏览器本地偏好，存储不可用时本页仍能切换。不改变会话、草稿或设置权限，不写业务模型，不调用服务端 API 或 Pi。

- 名称与箭头只切换展开状态。加号和齿轮分别触发一次操作并关闭旧浮窗。
- 选择会话才切换画布。无资源的访客看不到创建项目入口。

### 项目资料

`CAT-001、项目 SETTINGS-001/002`

- 新建后进入项目设置，未改动时不写入。
- 用过期 ETag 保存会被拒绝，已有会话归属不变。

### 列表摘要和运行标识

`SLIST-001/002、UI-054`

- 标题取最新用户输入，无内容时显示“新会话”。
- 拖动排序不改变最后打开时间。
- 折叠后仍显示运行数量，失联时不显示虚假的零值。

### 排序和归档

`OPT-009/010`

- 拖动或按 Alt 加方向键调整同组顺序，刷新后保持。
- 跨组移动被拒绝，归档运行中的会话不打断执行。

### MCP 配置与连接

`BASELINE-001` · **连接未接入**

- 管理入口能区分不同配置。
- 测试已有配置返回 `503 MCP_RUNTIME_UNAVAILABLE`，页面不显示成功。

### 资源归属

`RES-001、RES-002、RES-003、UI-018、SEC-001` · **部分待设计**

- 会话选择助手时校验身份与范围，越权选择被拒绝。
- 其他资源模板库和通用调试页面仍待设计。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/application/catalog-service.ts](../src/application/catalog-service.ts)
- [web/workspace/sidebar/project-navigation.tsx](../web/workspace/sidebar/project-navigation.tsx)
- [web/workspace/sidebar/navigation-row.tsx](../web/workspace/sidebar/navigation-row.tsx)
- [web/workspace/workspaces/workspace-navigation.tsx](../web/workspace/workspaces/workspace-navigation.tsx)
- [src/application/session-organization-service.ts](../src/application/session-organization-service.ts)
- [src/app/api/mcps/[mcpId]/test/route.ts](../src/app/api/mcps/[mcpId]/test/route.ts)

可用于核对接口的现有文件（本轮未执行）

- [recent-project-api.test.cjs](../tests/recent-project-api.test.cjs)
- [session-organization-api.test.cjs](../tests/session-organization-api.test.cjs)
- [session-preview-api.test.cjs](../tests/session-preview-api.test.cjs)

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 操作边界

<details>
<summary>展开详细规则</summary>

- 项目使用 `/api/projects` 和 `/api/projects/:projectId`。
  - 准备日常项目使用 `POST /api/recent-project`。
  - 点击展开只影响页面和列表订阅，不打开 Runtime。
- 会话整理使用所属会话的 `PATCH organization`。
  - 按 `If-Match` 复核版本，归档与排序一次只提交一种意图。
  - 保存失败保留原顺序，按最新快照重试。
- `GET/POST /api/mcps` 管理配置。
  - `POST /api/mcps/:mcpId/test` 能定位配置后仍返回服务不可用，配置存在不能证明已连接。
- 本文的项目 SETTINGS-001/002 是旧项目设置和导航编号，管理员模型设置的同名编号见 [12](12-settings-design.md)。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

**RECENT-001**

- 预置项目会话：使用普通Project“日常”承载，目录为应用启动根下daily子目录。
- 页面入口“最近会话”排首位且与工作区/项目同级，日常不在普通项目列表重复。
- 不新增Session scope/表/SQL迁移。
- 顶部按钮依次新建会话、新建项目/工作区会话。
- 项目和工作区在同一弹窗分组选择并复用各自创建流程。
- 每次刷新统一进入最近会话默认入口，不恢复之前选择或临时展开状态，不自动创建空会话。
- 未选择有效会话时仅显示选择／新建提示，不挂载空对话流、输入框、“会话已关闭”状态或会话辅助工具。
- 选择有效会话后显示原对话界面。
- 此项已接入页面条件，差异检查通过，无API变化或新增测试，浏览器待验收。
- 最近列表始终展开，样式与工作区一致，默认五条未归档会话，可展开更多。
- 新会话默认“素白”助手且显式空提示词，不回退Pi默认或注入addendum；可换助手。
- 复用现有项目会话全部能力及权限。
- 新建最近会话点击即以空对象创建并进入，无弹窗或任何输入，准备/创建期间防重复点击。
- 列表沿用最新输入预览。验收覆盖预置幂等/目录与链接拒绝/原库不改、默认空提示词及换助手、导航与直接/统一选择创建入口、归属及权限、cwd和恢复身份。

**状态**

- 已实现，接口验收通过，浏览器验收待完成。
- 当前接口及Runtime验证文件与实际结果统一见14 §15，旧统一助手测试不再作为当前证据。
- 导航与创建入口已实现但未作浏览器验收。
- 后续按用户要求改为直接创建、最近列表常开/默认五条及刷新复位，复用原API，无新增或运行接口测试。
- 本次投影调整npm run typecheck及git diff --check通过，未做浏览器验收、生产构建或部署。
- 未验证真实模型压缩。

- **UI-001 · 项目导航与历史会话**　Project 是独立项目入口。
- “新建项目”按钮在 Project 分区标题行，不放在顶部快捷操作。
- 独立Session侧栏按SLIST-002显示最新用户输入与最后打开时间，空会话显示“新会话”。
- 左侧动作与会话切换按 UI-043 关闭现有弹窗。

原记录状态　导航已接入；主动关闭最小DOM通过，真实浏览器待验

- **UI-043 · 所有左侧动作主动关闭**　任意左侧按钮含展开、当前会话、新建、删除、资源与设置，均先关闭现有弹窗再执行原动作。
- 实际会话变化也关闭；过期响应不能重新打开或污染新会话，不中止已接受服务端操作

原记录状态　代码已实现；最小DOM通过，真实浏览器待验

**SLIST-002（实现中）**

- 两类侧栏时间显示持久lastOpenedAt。
- 实际新开连接成功时记录，刷新/消息/心跳/打开幂等重试不变，失败不记录。
- 历史无记录明确显示。标题只来自最新用户输入，无消息显示新会话，无文本输入有占位，不再回退purpose。
- SessionOpenHistory事实与文件在02定义，API在04，Workspace映射06。
- 无SQL迁移、不改旧数据。

**SLIST-001性能修复**

- 未变化历史按01文件指纹复用派生预览。
- 验收列表重复读取不重解析、追加/替换/损坏/删除及身份变更立即失效，两类会话返回原DTO。
- 状态：tests/session-preview-api.test.cjs两项application列表接口测试通过，覆盖项目/Workspace重复读取、追加、同大小原子替换、损坏/修复/删除、精确身份及原文不改写。
- 差异检查通过。SCONN-001客户端在列表确认项目及目标会话前不组装订阅路径，避免新项目ID与旧会话ID组合。
- 真实浏览器速度及断流复验待执行，未构建或部署。

- SLIST-001（已实现，定向验收通过）：用户消息（原生/待确认/实时）右对齐，正文保持正常左对齐。
- 两类左侧会话显示最新原生用户输入预览，单行省略。
- 当前时间与空历史规则按SLIST-002，读取失败明确标记。
- 派生值来自所属Pi树，不写SQL或替代摘要。
- 测试覆盖整树追加顺序、消息时间、无消息和读取失败。

**实际验证**

- tests/session-list-preview.test.cjs（2项，纯派生、两类DTO、purpose/ETag保持）
  - tests/pi-session-fork-export.test.cjs（5项，扩充真实临时原生历史预览及身份读取失败）
  - tests/session-tree-presentation.test.cjs（2项，新增原生/待确认/实时用户右对齐）
  - tests/project-session-model-contract.test.cjs（4项）
  - tests/session-auxiliary-dialog.test.cjs（1项），五文件14项通过。
- npm run typecheck、git diff --check通过。
- 无真实模型请求、用户库写入或服务启停。

</details>

## UI-054／UI-055／UI-056｜导航运行投影与通知布局

<details>
<summary>展开详细规则</summary>

- 仅投影现有模型/API，不新增持久事实或接口。
- UI-054验收：多个项目会话同时执行时分别显示转圈及运行中，选中背景独立保留。
- 项目名称显示所属运行数量，收起仍显示，PUSH-001替代3秒轮询：完成／停止后由服务端推送收敛。
- 断线显示不可用、重连恢复快照，不伪造0。
- 运行通过PUSH-001推送，口径沿用主请求interrupt许可。
- Workspace专属映射及验收见06。
- UI-055验收：除助手目录／编辑页外，操作提示和错误在视口顶部居中，保留完整文字、关闭／既定重试。
- 长内容滚动、窄屏不越界。
- UI-056验收：快捷键提示单行显示，窄宽度省略，不挤压发送／停止按钮。
- 复用现有侧栏、lucide LoaderCircle及ErrorToast，不新增可见组件。

**状态**

- 代码已接入，`npm run typecheck`与`git diff --check`通过。
- 浏览器多会话与视觉验收待做，尚不标记整体验收完成。
- 本节原布局阶段无API契约变化。
- 后续PUSH-001订阅契约与接口验证见该需求。
- 未执行生产构建、真实模型或用户数据库操作。

- SETTINGS-002（已实现，定向验证通过）：单击左侧独立项目名称或展开箭头仅切换会话列表展开状态，不改变当前选择、中间会话栏或设置页，不触发打开/关闭会话。
- 齿轮按钮打开项目设置，单击会话条目才进入对应会话。
- 左侧单击关闭辅助浮窗仍沿用21规则。
- 不新增模型或API；此前名称点击打开设置的投影被本规则替代。
- tests/settings-layout-behavior.test.cjs和tests/session-auxiliary-dialog.test.cjs合计3项通过，覆盖名称连续点击只触发展开、箭头/齿轮/会话动作分离及浮窗关闭和设置回归。
- npm run typecheck、git diff --check通过。
- 只用受控API及DOM，不启停用户服务或写用户数据库，真实浏览器待验。

- SETTINGS-001创建后投影调整（已实现，定向验证通过）：新建Project成功后进入该项目设置页，以创建API返回的字段和writeETag初始化，未修改不提交。
- 后续编辑仍调用该Project的PATCH并携带返回ETag。
- 创建失败保留草稿，用户已切换页面时迟到的创建响应不抢回设置页。
- 不新增模型、API或自动创建会话。
- tests/settings-layout-behavior.test.cjs一项通过，覆盖新建成功后的设置字段/未改禁用/后续PATCH身份与ETag、创建失败草稿和迟到响应，以及原有编辑/删除/Workspace反馈。
- git diff --check通过。
- 只用受控API及JSDOM，不启动服务、不写用户数据库；真实浏览器待验。

- 共用选择器的「新建目录」与创建后选用规则见 [06 WSP-020](06-workspace.md)。
- SETTINGS-001（已实现，定向验收通过）：项目新建/设置与工作区新建/设置采用相同主画布布局、目录选择、保存/取消/关闭和等待/失败反馈。
- Project复用03现有CRUD契约，Workspace复用06配置API。
- 不增加模型、字段或接口，不调用Pi，不迁移SQL。
- 定向验收覆盖POST不含status、PATCH仅变化字段及If-Match、保存等待/失败保留、取消无写入、晚响应不跳回，以及工作区同类反馈。
- 实际运行tests/settings-layout-behavior.test.cjs
  - tests/workspace-settings-api.test.cjs
  - tests/catalog-contract.test.cjs
  - tests/session-auxiliary-dialog.test.cjs，四文件7项通过。
- 补充未修改不提交后再次运行settings-layout-behavior单文件通过。
- npm run typecheck、git diff --check通过。
- 只用JSDOM、受控API和临时库，未启动服务、调用模型或写用户数据。
- 未做真实浏览器视觉验收。

- **SEC-001 · 项目隔离**　Session 与执行资源的 projectId 一致。
- 跨项目资源 ID 或资源模板不能作为运行实例注入

原记录状态　待实现

- **OPT-001**　新建独立项目会话的弹窗首次在视口水平、垂直居中。
- 窄屏保留8px边距，内容超出时内部滚动，其他辅助浮窗仍保持原初始位置。

- **OPT-005**　访客无可用项目时只显示空态及联系管理员说明，不出现“新建项目”。
- 管理员保留原创建入口。许可来自既有身份DTO，直接API仍按11拒绝访客创建。

- **OPT-009**　同一项目/工作区的会话可拖到目标会话之前。
- 服务端直接调整SQL created_at，列表继续使用created_at,id升序、页面反转，不新增排序字段。
- 仅在时间间隔不足时原子重排同组时间，其他顺序保持。
- 禁止跨资源/身份拖动，失败保留原列表。
- 提供键盘上移/下移。

- **OPT-010**　会话可归档和取消归档。
- 默认只展示未归档记录，可展开已归档组并恢复。
- 归档不删除、停止或关闭会话，不改变Pi身份、历史、许可和最后打开时间，运行中也可归档。
- 刷新后保留，访客只操作本人会话。

- 本批新增会话整理API及明确的归档持久事实，模型/API分别见02/04，工作区见06，访客见11。无需DDL或迁移。
- 用户仅操作时显式调整相应会话时间，不在启动时改写历史。
- 第一批“无新HTTP端点”仅指OPT-001～008。

- 本批实际运行 `tests/session-organization-api.test.cjs`，4项API测试通过：两类HTTP接口的匿名/跨源/归属/If-Match/非法正文拒绝、直接调整created_at且其他列及Schema逐值保留、归档持久化与恢复、跨归档组拒绝、插入失败回滚，以及两类application接口的访客本人分区与原生身份保留。
- 全部使用临时内存库、临时目录和受控Runtime。

</details>
