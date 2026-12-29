# 01｜架构：模型与 Pi 的归属

每个业务会话独占一棵 Pi 会话树。页面只发出操作意图，服务端校验归属并执行。

[会话与 Pi 归属](#1-会话与-pi-归属) · [资源归属](#2-资源归属) · [应用级 Pi 配置来源](#3-应用级-pi-配置来源) · [分层与文件职责](#4-分层与文件职责) · [AI Elements 组件治理](#5-ai-elements-组件治理)

## 代码分工

| 要改什么 | 从哪里看 |
| --- | --- |
| 页面入口与登录 | [src/app/page.tsx](../src/app/page.tsx) 挂载登录检查和工作台 |
| 导航、对话、检查浮窗 | [web/workspace](../web/workspace) 管理选择和交互，展示 API 返回的数据 |
| 浏览器请求与订阅 | [web/api](../web/api) 发送 HTTP 请求、接收 SSE 事件 |
| 路由与请求分派 | [src/app/api](../src/app/api) 对应 URL，[src/shared/protocol](../src/shared/protocol) 处理共享协议与动作分派 |
| 业务流程 | [src/application](../src/application) 核验权限与归属，协调并发、事务和会话执行 |
| 业务类型与校验 | [src/domain](../src/domain) 定义业务对象、约束、错误和部分共享类型 |
| 服务装配 | [src/bootstrap](../src/bootstrap) 创建应用服务，注入仓储、运行时和文件读写实现 |
| 存储与外部调用 | [src/infrastructure](../src/infrastructure) 实现 SQLite、Pi、文件系统及外部服务访问 |

## 一次对话

两类会话共用 Pi 运行时，消息受理路径各自独立。

| 阶段 | 独立项目 | 工作区 |
| --- | --- | --- |
| 请求分派 | [projectSessionAction](../src/shared/protocol/project-session-api.server.ts) | [createWorkspaceApi](../src/shared/protocol/workspace-api.server.ts) |
| 受理消息 | [session-tools-service](../src/application/session-tools-service.ts) | [workspace-service](../src/application/workspace-service.ts) |
| 调用运行时 | [session-execution-service](../src/application/session-execution-service.ts) 调用 `runtime.send` | `workspace-service` 调用 `rt.send` |
| 注入依赖 | [composition-root.server.ts](../src/bootstrap/composition-root.server.ts) | [workspace.server.ts](../src/bootstrap/workspace.server.ts) |

首次打开建立 Pi 身份，后续按 `nativeRef` 恢复。发送时固定本轮配置，执行进度通过事件返回。详见 [会话生命周期](03-interaction-logic.md#会话生命周期)。

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 1. 会话与 Pi 归属

<details>
<summary>展开详细规则</summary>

- 每个独立项目 Session 对应独立 Pi AgentSession/SessionManager，cwd 为所属 Project.rootPath，按精确 nativeRef 恢复并复用句柄。
- Workspace 的专属 cwd 和归属见 06。
- 用户消息、完整 Session Tree、全部分支、活动指针、模型变化与压缩结果只归 Pi，不维护第二份持久对话或应用摘要上下文。

**PSES-024**

- 项目文件位置由infrastructure/projects按所属项目根解析，application只接收内部定位描述并装配参考文本，不读取正文。
- 上传/粘贴图片继续解析内容快照。
- 非图片按PSES-025存储并提供位置。
- 两者均经所属Pi sendCustomMessage记录，再prompt原样用户意图。
- 模型通过已有read读取必要片段、bash/rg搜索，cwd/nativeRef/session文件/恢复身份与工具权限不变，不注册新工具。
- PSES-025附件存储位于infrastructure/references，接收任意文件类型，解析能力交给模型及实际工具。
- ZIP/XML提取仅为可选辅助，使用fflate和现有linkedom。
- 文件归属/生命周期见02，API及失败边界见04。
- Pi适配在prompt前按原生sessionId物化文件，独立项目和Workspace均使用Pi原生read读取附件位置。
- 附件存储校验不构成原生工具的文件系统沙箱。

- 会话主线为“验证归属及运行许可 → Pi prompt 原样用户文本 → 原生历史与回复”。
- 不运行回答后的应用级自动总结，不创建记忆对象或模板，不以摘要改写提示词。
- Pi 原生手动上下文压缩继续保留，它与被删除的应用记忆能力是不同的操作。

- 项目 Runtime 的 AgentSession 初始化共用 infrastructure/pi/create-session.server.ts，在 SDK 初始化期间避免重复追加相同原生配置。
- 比较及失败规则见 03 的 PSES-009，不改 Pi SDK 或已有 transcript。

**PSES-028**

- 独立项目直接装配Pi原生read/bash/edit/write，与Workspace一致，不注册project_*或额外Bot协作工具。
- cwd为所属Project.rootPath，原生工具按宿主进程权限执行，cwd不是路径沙箱。
- Agent仅附加指导，不决定工具许可。
- 内部read请求在prompt前仅激活read，排除可写命令工具。
- 终结后恢复原工具集。
- project_*包装与Bot功能全部删除，不保留旧Runtime或协作装配，目标模型及历史数据边界见02 BOT-REMOVE-001，专属入口退役见06 BOT-REMOVE-001。
- 历史工具节点原样保留，当前系统说明以实际Pi工具为准。

</details>

## 2. 资源归属

<details>
<summary>展开详细规则</summary>

- Agent 保存当前配置，包括内置、通用型、项目和工作区范围。
- 身份关系见 [02](02-data-model.md#assistant)，装配见 [14](14-system-prompt-tags.md)。
- 助手不拥有 transcript，范围不授予文件系统权限。

</details>

## 3. 应用级 Pi 配置来源

PCFG-001 项目和工作区 Pi 会话创建或恢复时按本节选定的 settings.json 初始化 HTTP 和重试配置。模型 HTTP 请求按 CLI 规则使用进程代理变量和 NO_PROXY，只有选中全局目录时才以其中的 httpProxy 补充未设置的代理。按 Pi 的 httpIdleTimeoutMs、retry 及 retry.provider 取值与默认值执行，使用 SDK 原生重试。缺省不指定代理地址，不写环境变量，不替换全局 fetch，不更改搜索或其他工作流的网络和重试策略。设置只在服务端使用，不随 DTO 返回。

<details>
<summary>展开详细规则</summary>

- [配置根](../src/infrastructure/application-config-root.ts)取启动时的 `INIT_CWD`，未设置时使用 `process.cwd()`。见[运行数据目录](02-data-model.md#运行数据目录)。
- 它与业务 Project.rootPath、Workspace 默认目录、Pi Session cwd 及工具中的 cd 无关。
- 所有会话共享同一来源策略，不逐项目查找。
- 源码运行时从项目根启动。独立部署时从发布根启动，避免继承上级 npm 命令的 `INIT_CWD`。

| 文件 | 运行目录 | 两项本地文件均缺失时的全局目录 |
| --- | --- | --- |
| models.json | `<applicationConfigRoot>/models.json` | `~/.pi/agent/models.json` |
| settings.json | `<applicationConfigRoot>/settings.json` | `~/.pi/agent/settings.json` |

- 两个文件共用一个来源目录。
- 运行目录存在任一配置文件时只读取运行目录，两份均不存在（ENOENT）时才检查全局目录。
- 选定目录缺少的文件采用缺省值。
- 空文件、JSON 损坏、权限错误、字段无效均报告配置错误，不以回退掩盖。
- 两级均缺失时按 Pi 原生无自定义文件的行为解析。
- 新会话首次初始化必须采用可确定且可用的默认模型，缺少默认模型或认证时明确报错，不任取首项。
- 已有会话打开及后续空闲操作按当前原生选择校验，默认变化不覆盖已有选择。

- 模型通过当前依赖版本的 Pi ModelRuntime/ModelRegistry 原生解析和认证机制装配，完整支持 Pi 支持的模型、供应商及嵌套参数，不建立缩水白名单或丢弃未知字段后假装兼容。
- Pi 不支持的字段按其校验规则报错。
- 包括 api、baseUrl、认证与环境变量引用、headers、兼容参数、reasoning、input、cost、contextWindow、maxTokens 等，新增 Pi 参数随依赖的原生契约适配。
- 协议不限于单一供应商或 Chat Completions。
- 凭据、配置全文、请求头和原生路径只在服务端使用。

- settings.json采用defaultProvider、defaultModel及enabledModels，不从另一份文件补值。
- enabledModels按Pi原生模型scope模式匹配（支持provider/id、通配与thinking后缀），用于模型列表及执行选择的过滤。
- 省略或空数组不限制，非空但无匹配时无可用模型，字段类型错误报告配置错误。
- 默认模型同样必须通过过滤及认证。
- 已有 Session 模型不可用时按下文 MCFG-002 处理。
- 不任意挑选其他模型，不重发失败请求。
- 自动压缩必须开启并采用Pi默认参数，工具边界仍由应用契约决定。
- 应用不再从环境文件中的固定模型三元组生成模型或提供备用模型。
- Pi 配置内显式声明的环境变量引用正常生效。

**MCFG-003**

- 只有当前Pi分支尚无model_change的新会话首次初始化才采用当前有效默认模型。
- 已有模型事实的打开、重连、冷恢复和派生均沿用该分支保存的provider/model及thinking_level_change，不按默认变更覆盖、不重复追加相同模型。
- 无需保存默认配置旧值或默认／手动来源标记。

**MCFG-002**

- 空闲打开、发送与压缩重新校验当前型号的注册、enabledModels及认证，参数更新交给Pi。
- 型号不可用返回MODEL_UNAVAILABLE，保留原生模型与历史，不自动回退默认，已有身份可取得仅恢复用途lease后显式切型号。
- 运行/压缩中保持本轮快照。
- 用户切换只调用本会话的 Pi setModel，并保存原生 model_change，不写默认配置或 SQL 模型副本。
- 会话思考等级通过Pi getSupportedThinkingLevels/getAvailableThinkingLevels及setThinkingLevel读取和修改，持久事实仅为原生thinking_level_change，不写SQL或默认配置。
- 接口见04 PSES-019。
- 手动压缩使用当前会话模型。
- Agent 编辑器使用默认模型。
- 自定义润色无工具，项目生成按WAGENT-010在目标cwd使用读取工具。

- 显式 contextWindow 和 maxTokens 必须进入实际 Runtime，分别用于上下文容量和最大输出限制，禁止应用硬编码容量或输出上限覆盖配置。
- 缺省使用 Pi 解析结果。
- 容量不能确认时指标为未知。
- 配置读取发生在应用初始化、模型列表请求及后续操作的配置校验边界。
- 运行中的模型/工具循环固定本次快照，变更在下一次空闲操作时生效，不在流中热替换。
- 重新解析失败必须报告，不能用旧缓存伪装成功。
- 管理员可通过 [12｜设置](12-settings-design.md) 显式修改选定目录中的配置。

</details>

## 4. 分层与文件职责

### 前端状态

| 文件或目录 | 职责 |
| --- | --- |
| [workspace.tsx](../web/workspace/workspace.tsx) | 持有当前 `WorkspaceSelection`，协调导航、画布和展开状态 |
| [use-workspace-state.ts](../web/workspace/use-workspace-state.ts) | 加载、订阅资源列表，封装项目、助手和 MCP 的保存与删除 |
| [sidebar](../web/workspace/sidebar)、[workspaces](../web/workspace/workspaces) | 项目导航、工作区导航和工作区专属会话视图 |
| [conversation](../web/workspace/conversation)、[inspector](../web/workspace/inspector)、[files](../web/workspace/files) | 消息与输入、会话检查、文件浏览与预览 |
| [web/domain](../web/domain) | 浏览器侧数据和事件类型。部分请求直接复用服务端的类型声明 |
| [web/components](../web/components)、[web/styles](../web/styles) | 共享控件与全局样式 |

### 服务端边界

- **请求处理**　Next.js 提供页面与同源 API。[项目列表路由](../src/app/api/projects/route.ts) 直接调用服务，会话动作则通过共享协议分派。
- **接口与实现**　[application/ports](../src/application/ports) 定义仓储、运行时等能力接口。装配代码位于 `src/bootstrap` 下的多个模块。
- **持久化**　[database](../src/infrastructure/database) 管理 SQL 和仓储，[sessions](../src/infrastructure/sessions) 保存归档与打开时间，[references](../src/infrastructure/references) 处理引用和附件。
- **Pi 调用**　[pi](../src/infrastructure/pi) 管理原生会话、提示词、模型配置和上下文。页面不直接访问 Pi、SQLite 或宿主文件系统。

### 当前实现中的直接依赖

设计上，应用服务优先通过端口使用外部能力。以下代码仍直接引用其他层。

- [模型设置服务](../src/application/model-settings-service.ts) 直接使用 `infrastructure/pi` 的配置读取、解析和写入实现。
- 项目与工作区会话服务直接引用 `bootstrap/tool-configuration.server` 和 `infrastructure/auth` 的访客工具及活动管理逻辑。

<details>
<summary>文件预览与 Git 变更</summary>

项目和工作区分别使用所属范围的文件接口。目录列表不依赖 Git 状态。

**FILE-001**

- 文件读取/下载用例在application/project-file-service，bootstrap/project-files装配基础设施，route仅映射请求/响应。
- Workspace按原application端口校验归属。
- DOCX结构提取在infrastructure/references/file-preview，响应DTO在domain/file-preview。
- 不新增UI组件，复用以下已登记的FilePreviewPane与文件浮窗，以原生标题/表格/代码和按钮投影API，无新增依赖。

**FILE-004**

- 复用现有Project files/changes只读API和FileBrowser。
- 不调用Pi、不新增存储。
- 已重新检索官方Code Block（https://elements.ai-sdk.dev/components/code-block），支持Shiki与行号，但引入项目未采用的组件依赖且不含现有文件行号定位/生命周期。
- 采用web/workspace/files/file-code-preview.tsx封装已有Shiki依赖，按需加载并以React文本token安全渲染。
- 统一组件体系支持现有定位契约时复核。
- Git diff在既有FileBrowser中用pre和共享Button展示，不新增浮窗。

</details>

## 5. AI Elements 组件治理

<details>
<summary>展开详细规则</summary>

| 场景 | 组件语义 | 现有例外或替代 |
| --- | --- | --- |
| 全局滚动条 | Conversation / ScrollArea | 复核 [Conversation](https://elements.ai-sdk.dev/components/conversation)，其滚动容器不覆盖现有嵌套列表、表单和弹窗。由 web/components/scrollbars.tsx 在原滚动元素上绘制光带，不替换原生视口。原生滚动条能跨浏览器统一绘制渐变时复核。 |
| 断链后全页刷新门禁 | Confirmation / 通用模态 | 已重新检索官方Confirmation（https://elements.ai-sdk.dev/components/confirmation），组件表达工具审批而非连接失效。<br>采用web/components/connection-gate.tsx、原生dialog与共用Button，状态来自现有SSE错误，网页仅整页刷新可解锁；<br>统一Dialog基础组件具备不可取消门禁时复核。 |
| 全应用按钮 | 原生Button / Prompt Input / Confirmation | 已重新检索官方组件目录（https://elements.ai-sdk.dev/components），其Prompt Input与Confirmation内含按钮但不提供独立应用级按钮入口；<br>未引入shadcn依赖。<br>由web/components/button.tsx集中包装原生button，上传触发器复用buttonStyles；<br>以21 BUTTON-001为唯一外观规范。引入统一基础组件库时复核。 |
| Session 消息与 Markdown 回复 | Conversation / Message / Response | 已复核官方Message（https://elements.ai-sdk.dev/components/message），其MessageResponse使用Streamdown并支持KaTeX数学公式；<br>现有 `web/workspace/conversation/ai-elements/response.tsx` 保留安全Markdown子集与本地文件链接行为，MATH-001在此接入KaTeX及公式保护。UI-007 复用此渲染器和图片加载器，由 `parse5` 解析 HTML 片段，`response-html.tsx` 按展示语义生成 React 节点，沿用现有路径权限。<br>整体迁入Streamdown时复核替换 |
| 项目会话等待响应 | Loader / Spinner | 已检索官方 [Loader](https://elements.ai-sdk.dev/components/loader)，当前指向 shadcn Spinner，匹配加载语义；<br>项目尚未引入 shadcn 组件体系，复用现有 lucide `LoaderCircle` 和 `.spin`，在项目会话 Feature Wrapper 中配合可访问状态文本；<br>统一基础组件体系引入时复核。 |
| Pi Session Tree entry（含工具） | Conversation / Message / Tool | 会话栏按 `03` 投影整棵树；<br>工具内容及其他节点不得过滤，现有 `conversation.tsx` 可使用原生 disclosure 展开完整内容，官方组件能够承载节点和分支关系时复核 |
| 原生上下文用量 | Context | 已检索官方 Context（https://ai-sdk.dev/elements/components/context）；<br>依赖 AI SDK/shadcn HoverCard 与进度组件，项目尚未引入配套系统且需表达未知容量与最后可信值。<br>当前以 `web/workspace/inspector/native-context-section.tsx` Feature Wrapper 和原生 progress 显示；<br>配套依赖与未知值映射可用时复核替换 |
| 会话树标题导航 | Tree / Conversation | 复核官方 File Tree 与 Conversation 的节点语义；<br>文件目录选择不能直接表达 Pi 分支及正文定位，采用会话树 Feature Wrapper。<br>实现前须重新检索官方目录并记录适配结果；官方支持 Pi 节点导航时复核 |
| Project / Workspace 设置 | 通用表单布局 | 已检索官方sitemap（https://elements.ai-sdk.dev/sitemap.xml）的Panel/Confirmation/File Tree等目录，无业务设置页壳或宿主目录选择语义；<br>复用原生form/main/header/footer，以web/workspace/settings-page.tsx共享版式和操作，DirectoryPicker从工作区页面提取共享；<br>采用统一应用表单基础组件时复核。 |
| Project 导航折叠 | 通用导航触发器 | 官方 AI Elements 无匹配通用 App Shell Sidebar Trigger；沿用原生按钮与现有图标，导航重做时复核 |
| Markdown 图表 | [AI Elements Message](https://elements.ai-sdk.dev/components/message) | 官方组件基于 Streamdown。为保留现有 Markdown 和文件权限处理，在 `response.tsx` 的围栏分支按需加载 beautiful-mermaid，通过 img 展示静态 SVG。迁入 Streamdown 时复核。 |
| 对话总览条 | [Conversation](https://elements.ai-sdk.dev/components/conversation) | 官方滚动按钮用于回到底部，缺少按视口位置显示用户输入的刻度。`web/workspace/conversation/conversation-overview.tsx` 复用对话流布局和用户消息投影，官方提供消息总览时复核。 |
| 会话命令复制 | [Code Block / CodeBlockCopyButton](https://elements.ai-sdk.dev/components/code-block) | 官方按钮依赖代码块上下文，现有 Response 与 Bash 参数展示不使用 Shiki。由 `web/workspace/conversation/ai-elements/copy-code-button.tsx` 共用 Button，统一代码块渲染时复核。 |
| 项目文件树与预览 | File Tree / Code Block | 只读且受 Project Path Guard 约束；Git 只是可选状态 |
| 图片原图预览 | [AI Elements Image](https://elements.ai-sdk.dev/components/image) | 官方 Image 渲染生成图像。原图预览需要视口适配、模态关闭与文件操作，复用 `web/components/preview-dialog.tsx` 中的原生 dialog 和共享 Button。统一对话框组件接入时复核。 |
| 会话与输入错误气泡 | 通用错误通知 | 已检索官方 [AI Elements 组件目录](https://elements.ai-sdk.dev/components)，Confirmation 表达审批，未发现通用 Toast。<br>使用 `web/workspace/conversation/error-toast.tsx` 共享 Feature Wrapper，以 React portal、原生 alert 和关闭/重试按钮显示现有错误；<br>引入统一通知基础组件时复核。 |
| 本轮参考文件 | [Prompt Input Attachments](https://elements.ai-sdk.dev/components/prompt-input) / [File Tree](https://elements.ai-sdk.dev/components/file-tree) | 官方附件组件面向浏览器上传、File Tree 只提供树投影，均未覆盖本项目的草稿门禁及服务端项目范围；<br>沿用 Composer Feature Wrapper、原生多文件输入和模态目录浏览。<br>统一基础组件支持这些门禁时复核。 |
| 项目对话输入与发送快捷键 | Prompt Input | 已检索官方 [Prompt Input](https://elements.ai-sdk.dev/components/prompt-input)：提供文本输入和 Enter 发送/Shift+Enter 换行，语义符合原有键位习惯；<br>组件还引入项目未使用的 AI SDK/shadcn 输入依赖，且不能直接承载现有会话草稿与运行门禁。<br>保留 `web/workspace/conversation/prompt-input.tsx` Feature Wrapper；<br>PSES-010 的光标内联附件由 `inline-composer-editor.tsx` 使用原生 contentEditable/Selection/Range 承载，官方 Prompt Input Attachments 未提供本项目所需的混合光标文档与项目文件引用，故不引入依赖。<br>DOM 仅承载浏览器草稿，不构成持久消息。<br>Enter 发送、Shift+Enter 换行，并同时检查 composition 状态、`nativeEvent.isComposing` 与旧浏览器 `keyCode=229`，防止候选确认误发。<br>浏览器输入法覆盖或统一基础输入组件接入时复核 |
| 文件 / 会话检查弹窗 | 通用模态与会话设置 | 原生可访问 dialog + Feature Wrapper，文件和会话检查分别装配，Context 仅映射用量。<br>本轮已重新检索官方 Model Selector（https://elements.ai-sdk.dev/components/model-selector）、File Tree 与 Conversation：Model Selector 依赖 CommandDialog/shadcn 体系，File Tree 不表达 Pi 节点关系；<br>当前复用原生 dialog/select 与 web/workspace/auxiliary-dialog.tsx、inspector/session-inspection.tsx Feature Wrapper，API 许可由服务端提供；<br>引入统一组件体系或官方支持 Pi 树定位时复核 |
| 项目导航与会话布局 | 通用应用布局 | AI Elements 不提供应用布局语义；主会话只保留导航与对话，辅助内容使用独立模态。Agent 编辑工作区的 Markdown 列按自身契约保留 |

- AI Elements 不承担 API、SSE解析、持久状态或权限校验。
- Tailwind CSS 与现有项目样式系统承载视觉样式。

**MODEL-FAIL-001**

- 基础设施Pi send在可靠终结并落盘后标记本次错误的requestSettled。
- application/session-execution-service通过本次send的内部失败回调保留原DomainError，公开事件只发code/message，不从事件重新构造错误后丢失证据。
- session-tools-service按03记录已知模型请求失败，保持同一会话可切型号。
- 确定未调用的模型注册/认证错误以noSideEffects传递。
- 不从供应商文案推断unknown、不添加Runtime或替代树、不改默认配置。
- 项目错误不生成持久unknown，不提供人工核对门禁。

**IMG-FAIL-001**

- Pi适配层仅在明确图片能力错误及可靠终结/落盘后返回MODEL_IMAGE_UNSUPPORTED，application按03记录已知失败并保持会话可用。
- 不靠页面隐藏unknown、不改写历史。

</details>

## 6. 持久化与运行边界

<details>
<summary>展开详细规则</summary>

**DEL-001**

- 删除优先级由application共享删除门禁及两类会话服务协调，Pi适配提供终止且禁止句柄继续启动prompt/compact的能力。
- SQL删除仍在各Repository短事务。
- 页面使用现有应用壳的inert及删除进度屏障，不新增业务状态或可见组件，Pi归属与持久文件保留。

- OPS-006～OPS-010 的独立发布目录、构建隔离、桌面启动器和平台打包流程统一见 [15 打包与桌面运行](15-packaging.md)。
- 桌面入口沿用本章的应用配置来源和 Pi 归属。

**OPS-005**

- next.config.mjs 默认允许任意IPv4地址及多段域名（Next模式 **.*）、本机主机名和本机IPv6地址访问开发资源与HMR，不硬编码部署IP。
- AI_WORKSPACE_ALLOWED_DEV_ORIGINS 继续作为追加来源，以逗号分隔并去掉首尾空白及空项。
- 只配置开发资源/HMR 校验，不改变监听地址、业务 API、持久模型或 Pi 归属，不调用 Pi。

**OPS-004**

- web/api/random-uuid.ts 统一提供浏览器 API 请求键和本地附件标识的安全随机 UUID，兼容公网 HTTP。
- 不依赖 Node crypto，不修改全局 crypto，不创建持久模型或调用 Pi。

**OPS-003**

- Next配置采用next.config.mjs，构建manifest插件采用显式.cjs导入，不依赖配置加载阶段的TypeScript扩展解析或SWC原生二进制。
- 保留开发manifest原子替换行为。
- 旧glibc平台的SWC回退与后续原生模块兼容性由部署环境验证，不自动升级系统库。

**OPS-002**

- 开发、生产及systemd默认监听0.0.0.0:3000，接受所有IPv4网卡上的访问，PM2继承npm脚本监听配置。
- 可显式指定任意本机IPv4或IPv6监听地址，不设来源IP白名单。
- 监听由Next CLI与启动脚本配置，不新增跨域API或修改业务归属校验。

**OPS-001**

- Linux systemd以单实例长驻Node运行生产Next服务。
- scripts/start-systemd.sh定位仓库根作为WorkingDirectory与INIT_CWD，exec已选Node的next start，保持配置、.data及Pi恢复身份，不调用Pi或迁移数据库。
- scripts/systemd.cjs仅生成/安装unit（user默认，system显式指定非root运行用户），安装只写unit并daemon-reload，不自动构建/启动/enable。
- 服务保留运行用户HOME与可执行PATH，不启用会遮蔽用户项目/家目录/临时文件的沙箱。
- 停止信号传给Node进程组，stdout/stderr交journald。
- 使用说明在scripts/systemd-guide.md。
- 版本升级构建与服务启停由操作者单独执行，不由应用启动隐式完成。

- SLIST-002由application的SessionOpenHistory端口、infrastructure/sessions/session-open-history.server.ts版本化原子文件实现持久最近打开时间。
- bootstrap为两类会话注入同一端口，按scope/owner/session隔离。
- 不调用Pi或增改SQL。

- SLIST-001列表预览由infrastructure/pi只读所属原生树，domain纯函数派生最新用户文本/消息时间，application装配安全DTO。
- 运行时最多缓存256条派生预览，不缓存完整树。
- 每次核对精确nativeRef、createdAt及文件dev/ino/size/mtimeNs/ctimeNs，读前后指纹一致才缓存。
- 文件变化、缺失或读取失败立即失效，无TTL兜底旧值。
- 无新存储或替代摘要；Pi身份和会话归属不变。

**SCONN-001**

- 当前Session的open/closed是连接使用权投影，不是SQL持久生命周期。
- 历史ended_at不作为执行门禁。
- 具体模型和兼容关闭入口见02/03。
- Runtime内部活动、SSE订阅和页面连接分别由application协调，打开后页面通过事件及事件触发的快照读取更新，不运行进度轮询。

- 数据库固定为 .data/ai-workspace-v5.sqlite。
- 目标表与退役映射由 02/06 定义。
- 结构调整不等于历史库迁移授权，启动不对历史库自动执行 DDL、清库或重建。
- 仅全新空库按目标 Schema 初始化。
- 已有原生身份不可替换，不删除 Pi 文件或将损坏历史伪装为空会话。

- 运行环境是单个长驻 Node 进程、单个 SQLite 数据库。
- 会话执行互斥、连接租约、订阅和后台使用权在进程内共享，Route 不创建各自的独立锁。
- 不声称支持请求结束即冻结的部署或多副本部署。
- 数据库条件更新仍是写入屏障。
- 独立项目会话不持久记录应用操作证据，使用SQL现有创建摘要及进程内请求保护、锁和租约。
- Workspace同用途日志也退役，见06。
- Agent 编辑对话只持有客户端候选。
- 项目生成按WAGENT-010使用逐项目临时Pi会话，自定义润色无工具，均不创建业务Session或持久编辑会话。

- 会话安全 DTO 不单独暴露原生路径、句柄或凭据。
- messages 和导出按 03 保留全部原生节点及原文，不能因内部节点、thinking 或敏感工具结果而过滤。

</details>

## 7. Pi 上下文与会话检查

<details>
<summary>展开详细规则</summary>

**OPT-016**

- 清空上下文复用所属Runtime、cwd/nativeRef/sessionFile，Pi SessionManager.resetLeaf建立空根分支，追加当前model_change、thinking_level_change及context_cleared自定义证据。
- 用AgentSession.refreshContext同步空消息，persistManager耐久落盘。
- 旧树完整保留，不新建Session/文件、不调用prompt/compact/摘要。
- 只清消息上下文，系统提示词/助手/持续参考配置保持。
- 应用端口PiContextPort负责clearContext，应用层同发送共用锁（项目无操作journal，Workspace见06），HTTP契约见04，Workspace见06。

- Pi 管理原生有效窗口、压缩边界和完整历史，应用只调用原生 getContextUsage、compact、abortCompaction 和精确恢复能力。
- PSES-021：所有业务Session开启Pi原生自动压缩，SettingsManager不传compaction覆盖，阈值、预留、保留近期Token及溢出恢复使用当前依赖版本Pi默认值。
- 应用及页面无关闭入口，不写用户settings文件。
- 自动压缩由所属Pi会话触发、落盘及续跑，应用不建立额外摘要或重试循环。
- 用户仍可在会话设置中手动压缩。

- 应用上下文端口负责用量、手动压缩、取消与恢复投影。
- 与发送、模型切换、派生、删除及配置写入共用会话互斥，取消保持原操作锁直到 Pi 确认结束。
- 不运行自动总结或回答后辅助任务。

- 会话检查由树标题导航和 Session 设置组成。
- 树复用 messages 快照及订阅。
- 点击只滚动定位，不调用 navigateTree 或 branch。
- 创建派生会话由独立的临时 SessionManager 调用 createBranchedSession，禁止在源 Runtime 正在使用的 manager 上调用：当前 SDK 会替换调用方的 sessionId、sessionFile、entries 和叶子，并重建 label。
- 适配层从源树只读快照准备隔离候选，按 03 校验并恢复候选中的完整祖先路径，保存新的业务身份和独立 nativeRef，源会话不变。
- 模型切换调用 setModel。
- 导出使用 Pi 原生能力及全树只读序列化适配，不能把分支文件冒充完整树。
- API 许可及失败恢复见 04，状态变化见 03。

</details>

## 8. 页面壳与导航清理

<details>
<summary>展开详细规则</summary>

- 主会话只保留左侧导航和中间对话，文件及会话检查是互斥的独立模态弹窗，投影见 21。
- 页面壳统一在任意左侧按钮和实际会话切换前关闭现有弹窗，取消本地读取或忽略迟到响应。
- 关闭不撤销已接受的后台操作。

- 会话名称使用 API 返回的 purpose，空白时显示“新会话”，不生成或缓存模型摘要。
- Agent 编辑工作区的只读 Markdown 列按自身契约保留，不与会话辅助弹窗混为一体。

</details>

## SEARCH-002｜应用执行工具搜索

<details>
<summary>展开详细规则</summary>

- 基础设施只提供一个默认inactive的web_fetch工具，通过显式Pi扩展按本轮toolSearch意图激活并在finally恢复原工具集。
- 按04 SEARCH-003的input契约区分URL与查询词：URL由部署主机直接抓取，查询词访问https://www.bing.com/search并解析自然搜索结果，不依赖额外搜索服务或搜索Key。
- 使用Undici联网、linkedom解析、Mozilla Readability提取正文，不执行脚本或加载子资源。
- HTTP_PROXY/HTTPS_PROXY/NO_PROXY显式生效，代理快照固定本轮并关闭dispatcher。
- Ubuntu部署即使用Ubuntu网络。
- Pi原生工具调用/结果拥有全部历史，不另建SQL、Session或摘要。
- 内置搜索沿用SEARCH-001，不自动互相降级。

- UI在已有PromptInput包装内复用原生select，不新增组件或依赖。
- 官方PromptInput工具栏承载选择动作，但当前未引入配套依赖，使用原生select表达单选。
- 选项及默认值见21 SEARCH-002，统一输入基础组件时复核。

</details>

## SEARCH-001｜服务端联网搜索

<details>
<summary>展开详细规则</summary>

**SEARCH-005**

- 在现有搜索扩展和会话SSE内转发临时供应商搜索事件，不持久化。协议见04。
- 投影复用现有details/pre（已评估AI Elements Tool，其自定义工具语义不适合模型能力；统一过程组件时复核）。

- 共享Runtime显式装配请求级搜索扩展，不开放外部扩展发现。
- infrastructure/pi/server-web-search按api适配openai-responses的web_search及google-generative-ai/google-vertex的Google Search。
- 协议参考见07（非新增契约），许可与hook参数以03为准。
- 保留编程工具，由供应商执行搜索。
- 开关固定本轮工具循环，finally清除，不用于压缩或其他会话。
- 模型内置搜索只通过供应商协议启用，不注册应用自定义工具，仅按SEARCH-005订阅provider_stream_event转发临时状态，不追加搜索记录，不调用appendEntry写server_web_search。
- 回答只由Pi原生assistant消息持有。
- 当前SDK未保留的搜索调用、引用元数据及groundingMetadata不另存副本，不承诺完整搜索证据。
- 历史custom节点只读保留，不迁移或隐藏。
- cwd/nativeRef和恢复身份不变。

**组件评估**

- 已检索官方Prompt Input（https://elements.ai-sdk.dev/components/prompt-input）的工具栏。
- 最终输入投影使用SEARCH-002登记的原生select和lucide图标，选项与默认值见21，不增加独立开关或组件。
- 统一基础输入组件时复核。

</details>

## PSES-029｜运行中纠正

<details>
<summary>展开详细规则</summary>

- 同一 Session 的文字纠正由 application 校验归属、lease、活动主请求及幂等证据，经 PiRuntimePort.steer 调用现有 AgentSession.steer。
- 不创建 Session、不释放主请求锁、不重新装配工具或模型。
- 队列由 Pi 拥有，终态/停止/删除清除未消费输入，不能带入后续 prompt。
- 接口及失败规则见04，模型见02。
- Workspace专属映射见06。

**CTX-001**

- 仅参考项目文件改为Session持续上下文。
- 上传、粘贴保持原逻辑。infrastructure/references保存明确清单，application校验，入口仅分派。
- Pi根请求前将完整正文装配context files。
- 不自动发现目录文档。

</details>

## 会话图片创作

项目与工作区的图片创作归当前 Pi Session。工具在原生回合执行，原件归会话文件目录，详见 [08](08-conversation-images.md#模型与归属)。

## 按需求编号查补充规则

<details>
<summary>配置、性能与旧功能</summary>

- 助手与系统提示词的功能与验收见 [14｜系统提示词 XML 标签与开发契约](14-system-prompt-tags.md)（PROMPT-001～010）。
- 该范围内旧助手版本、AGENTS.md规则及相关装配契约由14替代。
- 通用Session、权限和数据保护规则继续适用。
- 当前配置实现、验收及本地历史清理结果见14。
- 其他环境仍须单独处理。

**被替代条目**

- AGENT-002、AGENT-003、ASSIST-011。
- 当前助手模型见 02，API 及投影见 14，历史追溯使用Git。

**SDK-001**

- Pi SDK 依赖基线见 [20 SDK-001](20-platform.md#运行依赖与编译)，同源 pi-ai/pi-agent-core 由锁文件解析并核对。
- 1.8的SessionManager.open自定义存储目录语义、OpenRouter图片API命名及1.9的提示词分区适配按实际调用核对。
- 提示词专项验收见14 §6.1.1。
- 沿用现有infrastructure/pi适配、Session归属、cwd/nativeRef/原生文件与恢复身份，不新增模型、表、HTTP API或页面能力。
- 1.6～1.7移除的旧notice/遥测方法不再可用，应用不得依赖它们。
- 供应商及工具行为跟随SDK原生修复，既有权限与幂等门禁保留。
- 不改SDK源码，不自动迁移或改写用户历史，不调用真实模型。
- 类型检查和相关受控API验证通过后记录验收，部署另行授权。

**PERF-002**

- 按用户最新反馈优先保证开发API增量编译速度，恢复Next默认filesystem缓存、MemoryWithGcCachePlugin编译代数、并行度及闲置页面保留策略。
- 不再通过关闭/缩减缓存换取内存。
- 保留HMR、源码映射、manifest原子替换、仅生产构建的Office依赖追踪，以及仅开发的服务端大依赖外置。
- 生产打包配置不变，npm run memory继续只读观测RSS。
- 用户允许改动完成后重启本地开发服务查看效果，不扩展为迁移或213部署授权。
- 重启不删除缓存/历史数据，不自动重发会话操作。
- 按原启动规则重置临时登录状态，用户需重新登录。
- 验证配置恢复、实际启动、页面及auth/session只读响应，分别记录冷编译与暖请求耗时，不以暖请求耗时证明HMR编译性能。
- 实际持续开发内存/速度仍待观察。

**ROUTE-CLEAN-001**

- 删除退役记忆/模板固定404路由、旧记忆改名脚本、未接入生产调用链的NDJSON适配、轮询器、旧会话组件及其专用测试。
- 移除源码树内空目录。当前原生Pi/SSE、租约、恢复、Agent采用、导出和已完成迁移脚本保留。
- 不操作数据库、备份、原生历史或构建/发布产物。

- 应用架构与通用组件治理见本文。
- 所有持久模型见 [02](02-data-model.md)，工作区功能见 [06](06-workspace.md)。

各功能的需求与验收按 [05 功能目录](05-requirements.md) 查找。

### PUSH-001｜页面共享推送

- application/application-changes维护进程内变更通知。
- Repository仅在成功提交后通知，SessionEvents在活动变化/原生落盘/终态通知，提示词生成任务保存进度后通知。
- bootstrap/application-events装配只读快照解析。
- shared/protocol/application-event-response传输一条多资源SSE，web/api/application-events按页面共享连接并分发。
- 导航快照只读SQL归属与SessionEvents当前活动，不读transcript或创建Pi句柄。
- 目录及会话列表直接复用所属DTO，助手设置与生成按14定义的DTO投影。
- 无新增持久事实或Pi调用。

</details>

<details>
<summary>导航、输入与展示</summary>

**RECENT-001**

- 沿用普通预置Project和现有项目会话全链路，application/recent-project-service显式准备资源。
- infrastructure负责子目录和固定身份记录/版本写入。
- 目录为applicationConfigRoot/daily，固定ID区分预置而非路径/名称猜测。
- Pi每个Session独立、cwd严格恢复。
- 增加显式empty提示词模式，工具装配独立。
- 复用ProjectNavigation/SessionList/ProjectSessionView/现有Button与选择弹窗，不复制会话引擎。

**OPT-009/010**

- 会话整理规则位于application/session-organization-service，归档类型化文件在infrastructure/sessions，排序SQL在database。
- Project/Workspace服务注入相同端口，route仅分派。
- 两操作不调用Pi，cwd/nativeRef/session文件/恢复身份不变。
- OPT-011复用既有FilePreviewPane错误投影，不新增组件体系。

</details>

<details>
<summary>会话与实时同步</summary>

**PSES-023**

- 移除不执行逻辑的src/proxy.ts，消息请求直接进入Route Handler，避免Next Proxy默认10MB缓冲截断base64 JSON。
- 认证与同源校验仍由application/protocol负责。
- jsonBody按既有MAX_MESSAGE_BODY_BYTES流式限额读取，不新增模型、Pi调用或中间缓冲层。

**CONTEXT-VIEW-001**

- application沿用native-context-service与Workspace服务核验归属，通过PiContextPort.readContextContent只读当前句柄。
- infrastructure/pi同步复制AgentSession.systemPrompt、messages和state.tools声明字段，不调用refreshContext、restore、prompt或扩展事件，不持久化或捕获请求。
- cwd/nativeRef/session文件与Pi归属不变。
- 已检索官方AI Elements Code Block（https://elements.ai-sdk.dev/components/code-block），其代码高亮不含上下文分区及按需挂载。
- 复用SessionInspection、Disclosure、Button和pre实现web/workspace/inspector/session-context-content.tsx，统一组件支持此语义时复核。

**OPERATION-JOURNAL-REMOVE-001**

- 按用户要求，删除项目与Workspace操作证据日志的基础设施实现、端口和所有调用，不采集operationEvidence，不拥有额外Pi transcript。
- 应用只保留进程内请求保护、运行互斥与连接租约。
- Pi SDK继续维护唯一原生历史。
- 持久事实见02、Workspace专属事实见06，接口见04。

**PUSH-002**

- 共享推送解析器增加所属Session的messages与context-files资源，复用原application用例及Pi全树读取。
- 参考文件变更用独立进程内通知，不随每条Pi节点读取。
- use-session-tree接收快照并按entryId消除临时节点，不在每个事件后发起成对GET。
- Pi身份/历史归属不变。

</details>

<details>
<summary>文件、工具与访客</summary>

**FILE-006**

- application/admin-file-service核验管理员身份，bootstrap装配infrastructure/projects/admin-files，协议只分派预览/下载/打开。
- 复用FilePreviewPane及文件DTO，无新组件，不调用Pi，不改变会话身份。

**USER-032**

- 访客当前Pi会话附件的读写例外统一见[11用户设计](11-users-design.md) USER-032。
- Runtime从实际Pi身份限定附件范围，读取和写入均经检查，Office仅豁免该范围不可变限制。
- 管理员和其他会话规则不变，无SQL/HTTP变化或迁移。

**USER-031**

- 访客独立Session的需求、Pi 归属和接口分流见 [11](11-users-design.md)，表结构与历史映射见 [访客会话模型](02-data-model.md#users)。
- 本文原sessions／workspace_sessions契约继续适用于管理员。
- 访客不再共享其历史。新表未获单独迁移授权，不自动改写已有库。

**FILE-005 / INPUT-001**

- 复用FilePreviewPane、Button、contentEditable及Blob生命周期，不新增可见组件体系。
- 文件流和系统文件管理器调用位于infrastructure，application核验归属，route只装配。
- 不调用Pi，不改cwd、nativeRef、session文件或恢复身份。

**TOOLS-001～012**

- Office文档工具的专属设计入口为[Tools开发设计](10-tools-design.md)，Pi归属和分层见该文档§3、§6。
- 统一决策开关默认关闭，开启后在显式选中工具中注入路径检查，冲突组合在执行前拒绝，read/edit/write继承原生执行。
- 内部只读轮次保留，用户与角色功能不在此次设计范围。
**UI-049/UI-050**

- 连续工具调用复用现有Conversation/Disclosure。
- 已重新检索官方Tool（https://elements.ai-sdk.dev/components/tool），其单工具折叠不能直接表达Pi多分支历史与跨实时/历史的连续组，沿用原生details及既有折叠样式，统一组件体系支持该语义时复核。
- 等待沿用已评估的Loader/Spinner与WaitingIndicator。
- 单轮统计按RUN-001由application/session-run-metrics收集Runtime公开message_end用量并计时，通过既有SSE发送。
- RUN-002由application/session-events保留最新轮次进程内快照，重订阅恢复。
- 取消统计文件，冷打开由application/session-run-metrics结合原生usage和执行边界（两类均仅进程内）派生latestRunUsage，重启不恢复耗时。
- 页面只显示最近一轮及Session累计。
- application复用messages已读取的全树派生tokenUsage，不另读历史或增加前端遍历。
- 无新增Pi调用或持久模型。

**FILE-003**

- 会话文件只读用例位于application/session-file-service，基础设施复用会话附件目录与有界文件读取，bootstrap注入SQL Session查询。
- 不通过项目文件API绕过归属、不改变Pi/文件归属。

**FILE-002**

- Excel/PPT结构提取复用infrastructure/references/file-preview中的受限ZIP/XML数据解析。
- PDF使用浏览器原生查看器与现有下载端口，不引入Office服务/第三方上传或新依赖。
- 复用已有FilePreviewPane和原生iframe，不新增可见组件。

**CHANGE-001**

- application/session-file-changes只读投影所属Pi树中的原生edit差异，复用根请求边界（两类均仅进程内）。
- Project/Workspace用例通过既有runtime.readTree读取。
- 不新增Pi Session、工具、快照存储或目录扫描，不调用模型生成差异，不依赖Git。
- 移除文件采集端口、存储与执行包装。
- 沿用已评估的AuxiliaryDialog、Button和原生pre显示差异。
- 官方Code Block（https://elements.ai-sdk.dev/components/code-block）与Tool不提供所需根轮次/多次edit投影语义，通用组件支持时复核。

</details>
