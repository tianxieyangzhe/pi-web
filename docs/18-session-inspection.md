# 18｜会话检查与上下文

会话检查集中查看会话树、上下文和设置。工具与联网搜索按权限显示。

[检查入口](#检查入口) · [树筛选与定位](#树筛选与定位) · [只读上下文](#只读上下文) · [压缩与清空](#压缩与清空) · [模型与思考等级](#模型与思考等级) · [独立项目派生](#独立项目派生) · [会话导出](#会话导出)

**范围限制**　派生和导出仅支持独立项目。派生只提供 API。

## 功能与验收标准

未单独标注的项目均待复验。

### 检查入口

`UI-042/043/057/059`

- 三个辅助浮窗互斥，单击左侧关闭。
- 同栏页签支持方向键、Home、End，关闭重开保留本轮选择。

### 树筛选与定位

`UI-044/053、OPT-013`

- 默认显示用户输入。切换筛选后按 `entryId` 定位工具和分叉节点。
- 定位不改变活动叶子。

### 只读上下文

`CONTEXT-VIEW-001、PCTX-001、UI-019/020`

- 打开或刷新只读取所属句柄，切走取消请求。项目和工作区切换助手成功后，已打开的当前上下文随 `context_changed` 重新读取系统提示词和快照，取消旧请求并忽略迟到响应，无需发送消息。
- 未知用量保持未知，不发模型请求。

### 压缩与清空

`PSES-004/021、OPT-016`

- 手动压缩与发送互斥，取消压缩不误停主回复。
- 清空后新请求不携带旧上下文，历史树仍可查看。

### 模型与思考等级

`PSES-014/019、MODEL-SWITCH-001`

- 模型与思考等级可分别应用，成功后保留租约和原生身份。PSES-019 两类会话所有已连接页面的 Session 设置随切换完成事件刷新当前模型、等级和容量，无需再发用户消息。UI-020 运行活动和上下文采样跟随会话状态及消息落盘更新，读取期间收到的新变化不能被旧响应吞掉，不按流式字符发请求。
- PSES-019 思考等级为 `off` 时，两类会话调用 Pi 的 `before_provider_request` 钩子，省略 OpenAI Responses 的 `reasoning` 或 Chat Completions 的 `reasoning_effort`。保留原生等级记录和其余请求参数，其他等级及其他协议仍由 Pi 处理。
- 原型号不可用时可显式切换，失败不覆盖应用默认值。

### 独立项目派生

`PSES-015` · **仅独立项目 API**

- `POST fork` 只复制指定祖先路径，为新会话分配独立原生身份。
- 源树不变，当前设置页没有派生按钮。

### 会话导出

`PSES-016` · **工作区未接入**

- 全树和当前分支分别导出 HTML、JSONL，共核对四种组合。
- 导出范围正确，全程不调用模型。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [web/workspace/inspector/session-inspection.tsx](../web/workspace/inspector/session-inspection.tsx)
- [web/workspace/inspector/project-session-inspector.tsx](../web/workspace/inspector/project-session-inspector.tsx)
- [src/application/native-context-service.ts](../src/application/native-context-service.ts)
- [src/application/session-tools-service.ts](../src/application/session-tools-service.ts)

可用于核对接口的现有文件（本轮未执行）

- [session-context-content-api.test.cjs](../tests/session-context-content-api.test.cjs)
- [session-clear-context-api.test.cjs](../tests/session-clear-context-api.test.cjs)
- [session-open-default-model-api.test.cjs](../tests/session-open-default-model-api.test.cjs)

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 两类会话的能力差异

<details>
<summary>展开详细规则</summary>

| 操作 | 独立项目 | 工作区 |
| --- | --- | --- |
| 全树、只读上下文、模型与压缩 | 支持 | 支持 |
| `POST fork` | 有接口，当前设置页无按钮 | 未接入 |
| `GET export` | 有设置入口 | 未接入 |
| `POST restore` | 按原生引用恢复 | 按原生引用恢复 |
| `POST recover` | 已退役 | 已退役 |

- [工具](10-tools-design.md)和[联网搜索](07-model-protocols.md)与会话树、当前上下文、Session 设置共享页签栏。
- 没有配置许可时隐藏工具页签和工具搜索选项。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

**UI-059**

- 会话按钮调整，待浏览器验收。
- 两类会话输入区无参考项目和技能按钮，工具与联网搜索作为会话检查同栏页签，样式和键盘导航与原页签一致。
- 验证关闭重开保留选择、切换会话复位、发送参数和权限不变。

**CONTEXT-VIEW-001**

- 接入项目及Workspace当前上下文只读查看。

**验收**

- 身份/归属隔离；无句柄409且不初始化/恢复。
- 200 no-store，系统提示词/工具声明/完整消息原文与SDK当前状态一致、复制隔离。
- 运行中可读且不调用模型/修改上下文/续租/锁输入。
- 压缩/清空后消息与完整历史区分，Pi身份/历史不变。
- 页面按21按需读取、刷新、折叠、复制、切换晚响应隔离。

**状态**

- 代码接入完成。
- tests/session-context-content-api.test.cjs四项HTTP API测试通过，覆盖两范围未认证401/无权限与跨归属404、无句柄409且不恢复、no-store、真实SDK消息/工具/系统提示词逐项一致及复制隔离、运行/压缩可读、读取不写SQL或原生文件、压缩摘要/保留消息与清空后完整历史/Pi身份保留。
- 使用临时SQLite及真实SDK会话，不调用模型。
- npm run typecheck与git diff --check通过。
- 页面按需加载/复制/键盘/晚响应隔离已接入。
- 后续按用户反馈改为10项分页目录、默认最后一页、仅选择后显示单条原文，刷新/切页清除选择，完整API及复制全部保留。
- 本次纯投影调整通过TSX语法与差异检查，无API变化未新增或运行测试；未做浏览器验收。
- 未构建、部署或改用户数据库/历史。

**OPT-016**

- Session设置在压缩右侧增加“清空上下文”，两范围共用。
- 只清当前有效消息窗口，保留完整旧树/导出、身份、模型、助手与持续参考，不调用模型。
- idle有上下文可用，短会话不依赖压缩许可，忙碌/未决/只读拒绝。
- 独立API及幂等、锁、unknown恢复见04/06，DTO见04，验收覆盖入参/lease/归属、短上下文、并发/重放、失败及保留历史/配置。状态：代码已接入。
- tests/session-clear-context-api.test.cjs四项HTTP API验证通过，覆盖两范围入参/归属/同源/租约、短会话、同键不重放、并发busy及失败unknown门禁、Pi完整历史/模型/原生身份保留和冷恢复。
- 类型与差异检查通过；浏览器待验收，未构建/部署，无数据库迁移。

**OPT-013/014**

- 会话检查三种前端筛选、默认选中“用户输入”，筛选栏固定在头部。
- “输入/输出”包含user和assistant并隐藏工具。
- 对话首条/单次工具和custom过程折叠，混合assistant消息正文/错误在外、toolCall/thinking收入后续工具组。
- 验收清单见13、18，投影规则见21。
- 无模型/API变化，完整原生树及导出不变。

**状态**

- 代码已接入，浏览器待验收。
- 无API变化不运行API及非API测试。

**MODEL-SWITCH-001**

- 修复模型／思考等级应用成功后被重新打开覆盖默认型号的问题。
- 成功保持同一lease、订阅及Pi身份，仅刷新树／上下文／列表。
- 当前型号不可用时显式目标切换成功也直接恢复原lease发送投影。
- 独立项目PUT响应在切换事务证据完成及互斥释放后计算许可，连续应用不误报自身SESSION_BUSY。

**验收**

- 原lease切换返回目标及canSwitch=true，无不可用原因。
- 相同lease可继续切换、发送，历史与身份保留。
- 页面成功流程不重开，主动重开仍遵循MCFG-003。
- Workspace共用页面修复，专属映射见06。状态：代码已修复。
- `tests/model-request-failure-api.test.cjs` 4项API测试通过，覆盖原lease切换返回目标型号及canSwitch=true、同键重放、连续调整思考等级、继续发送，以及已知失败／unknown恢复边界。
- `npm run typecheck`与`git diff --check`通过。
- 仅使用临时内存SQLite及受控Pi，不调用真实供应商、不改用户数据或服务。
- 两类页面的浏览器验收仍待做。

- UI-053（本轮修复，npm run typecheck、改动TSX语法及git diff --check通过；真实浏览器待验）：会话树只提取text导致纯工具调用assistant误显示no content。
- 验收：纯bash等toolCall标题显示工具类型/名称，thinking和其他非text内容显示对应类型，真实空节点才标无正文。
- 中止/错误保留，混合正文优先显示text。
- 两类会话共用，不改模型/API/历史，无新增或运行非API测试。

- **PSES-004 · 用户手动原生上下文压缩**　按PSES-021开启Pi默认自动压缩并保留手动入口。
- 压缩只改变Pi有效窗口，完整历史继续可恢复

原记录状态　代码已实现；压缩/取消API定向通过，真实模型待验

- **UI-019 · 原生上下文检查与压缩入口**　会话检查的设置页显示已用/容量/剩余 Token、占比、测量口径与时间、Pi默认自动压缩开启状态、最近压缩时间和手动按钮。
- 未知指标不伪造，繁忙禁用，完成刷新，失败可手动重试

原记录状态　代码已实现；上下文API定向通过，真实浏览器待验

- **PCTX-001 · Pi 原生上下文为主**　原生窗口用量读取 Pi getContextUsage。
- 压缩和取消调用 compact/abortCompaction，无第二份 transcript 或数据库窗口

原记录状态　代码已实现；受控Runtime定向通过，真实模型待验

- **UI-020 · 可操作的会话设置**　会话设置展示 Pi 上下文，用量与状态真实可辨。
- 支持刷新、手动压缩、取消及已有会话恢复。
- 未知值不补零，操作期间保留输入

原记录状态　代码已实现；上下文API定向通过，真实浏览器待验

**验收包括**

- 读取/刷新不触发模型或压缩。
- 未启动/不可恢复/只读正确限制。
- 取消压缩不会中止主回答、提前释放锁或自动恢复对话。
- 取消与成功竞态按 Pi 实际结果展示。
- 设置用量 DTO 不另行返回原生正文，完整树与导出仍保留全部原文。
- 原生操作不改变业务会话归属。
- 保留手动压缩入口，自动压缩按PSES-021采用Pi默认策略。
- 本次不新增应用级自动压缩算法、分支编辑或原生消息编辑功能。

- **UI-044 · 全树标题与正文定位**　全部分支节点标题可见，不展示正文或原始详情。
- 点击按 entryId 展开必要容器并滚动高亮，树选择与活动叶子区分，不调用 Pi 分支切换。
- 空树、未知类型、附件归组及异常节点仍可定位或明确报错

原记录状态　代码已实现；最小DOM通过，真实浏览器待验

- **PSES-014 · 会话模型切换**　API 核验归属、可用性、空闲和租约。
- 调用 Pi setModel 并原生保存，刷新容量和树。
- 同值不重复追加，跨会话不变，不写配置或 SQL 模型副本。
- 忙碌/unknown/认证失败/持久化不明按契约处理

原记录状态　代码已实现；受控Pi与API定向通过

- **PSES-016 · 明确范围导出**　HTML/JSONL 都支持全树或当前分支，完整保留所有选定节点及原文，不把原生 branch 导出标成 tree。
- 不调用模型、不写业务记录或源文件。
- 覆盖分叉、压缩、内部敏感节点、读取失败、断开清理和 ended 只读导出

原记录状态　代码已实现；导出范围/原文/清理定向通过

- PSES-019（已实现，定向验收通过）：两类Session设置提供模型对应的Pi思考等级，允许仅改等级。
- PUT model可选thinkingLevel、严格支持校验、请求幂等与互斥（项目去重仅进程内）、同一原生身份持久化，不改默认配置/SQL。
- 验收覆盖只读DTO、支持等级、相同值去重、冷恢复、同键异等级、忙碌/unknown和页面显式应用。
- 实际验证tests/pi-session-fork-export.test.cjs（5项，新增实际Pi思考等级持久化/恢复/不支持值拒绝）
  - tests/project-operation-recovery.test.cjs（5项，新增项目等级幂等与门禁）
  - tests/workspace-model-recovery.test.cjs（5项，新增HTTP等级透传与冲突）
  - tests/session-model-settings.test.cjs（1项，扩充同排控件/等级草稿与显式应用）
  - tests/session-auxiliary-dialog.test.cjs（1项）。
- 五文件17项通过。npm run typecheck、git diff --check通过。
- 仅临时文件和受控Runtime，无真实模型请求、用户数据库/配置写入或服务启停。

</details>

## PSES-021 / UI-045｜Pi默认自动压缩与会话滚动

<details>
<summary>展开详细规则</summary>

**状态**

- 已实现，定向验证通过；真实模型与浏览器视觉待验。

**PSES-021**

- 所有业务Session开启Pi原生自动压缩，无关闭入口，压缩参数使用Pi默认值。
- 创建/恢复/发送/手动压缩/句柄复用不得关闭。
- 验收实际Pi默认配置、热/冷恢复、受控自动压缩及事件/记录、手动入口后仍开启。

**UI-045**

- 单击会话（含当前会话）在所属历史载入后滚至底部。
- 提交提示词立即滚至底部，底部跟随实时内容，上翻阅读或树定位时不抢滚动，重新发送/点击恢复跟随。
- 两类会话共享实现，无新持久模型或API。

**实际验证**

- tests/pi-auto-compaction.test.cjs（项目与Workspace真实SDK默认参数、阈值压缩/事件/原生记录、settled顺序、手动调用后保持开启及冷恢复）
  - tests/pi-context.test.cjs（只读/取消互斥/成功竞态）
  - tests/session-conversation-scroll.test.cjs（共享视图选择/迟到快照/发送/增高跟随/上翻暂停）
  - tests/session-auxiliary-dialog.test.cjs（实际Workspace导航/树定位/非模态浮窗），共7项通过。
- npm run typecheck、git diff --check通过。
- 全部使用临时会话/受控流和模拟DOM，不调用真实模型、不启停服务、不改用户数据库或历史，不执行生产构建。

- **OPT-013**　会话检查提供“显示全部”“用户输入”“输入/输出”三个前端切换，默认选中“用户输入”，筛选栏固定头部，只有下方节点列表滚动。
- “输入/输出”同时显示user和含正文、思考、图片或错误的assistant，不显示纯工具调用及toolResult。
- 用户输入仅user，全部保留所有原生类型。
- 过滤后沿原父链连接最近可见祖先，保留所有分支、原ID和定位。
- 不改API/导出/对话流数据。

**补充修正**

- OPT-013按用户最新反馈默认选中“用户输入”，筛选栏固定头部，下方列表独立滚动。
- “输入/输出”包含用户输入和助手输出。
- OPT-014原先因activity在含正文时提前返回，首条混合消息的toolCall未进入组。
- 现在历史与实时消息先拆分正文/错误及工具/thinking投影，工具部分和后续结果共用首个toolCallId折叠组，原entry及定位不变。

**OPT-016**

- 会话设置在“压缩上下文”右侧增加“清空上下文”，独立项目和Workspace统一使用。
- 当前有效消息窗口清空后继续使用原会话，旧历史完整保留。
- 模型、助手、系统提示及持续参考不变，不调用模型、不迁移SQL。
- 空闲且有上下文即可操作，不依赖可压缩长度。
- 模型/Pi归属见01、DTO见04、独立接口及失败恢复见03，Workspace专属接口/请求日志见06，页面仅投影21。

**验收**

- tests/session-clear-context-api.test.cjs共4项HTTP API通过（两范围成功/拒绝与并发/unknown），验证有效租约与归属、额外字段/非法键/跨源拒绝，短消息可清空，同键重试不清掉后续新消息，新键可再次清空。
- 旧原生节点、模型及原生身份保留，同文件冷恢复为空消息上下文。
- 并发拒绝、失败保留未决证据且不重发。
- 使用临时库/临时文件及无网络模型的真实Pi适配层。
- 类型/差异检查通过；未运行非API测试、生产构建或浏览器验收，未部署。

</details>
