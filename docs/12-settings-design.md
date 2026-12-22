# 12｜管理员模型设置

管理员维护模型配置。新会话使用默认值，已有会话沿用当前分支保存的选择。

[供应商管理](#供应商管理) · [配置来源](#配置来源) · [模型能力](#模型能力) · [默认值与已有会话](#默认值与已有会话)

## 功能与验收标准

未单独标注的项目均待复验。

### 供应商管理

`SETTINGS-001/003`

- 只有管理员可以修改供应商。保存后重新读取，核对配置已生效。
- 保留未编辑字段，版本冲突不覆盖他人改动。

### 配置来源

PCFG-001 项目和工作区会话的代理、HTTP 超时及重试采用 [01 的配置来源与隔离规则](01-architecture.md#3-应用级-pi-配置来源)。验收时核对全局配置、启动目录覆盖、未配置时的 Pi 默认值和新建／恢复句柄。无新增设置表单或 API。

`SETTINGS-002、PCFG-001`

- 分别检查本地两份配置齐全、仅一份和均不存在的情况。
- 只从选定目录读取，不跨目录补齐缺失文件。

### 模型能力

`SETTINGS-004、PCFG-002`

- 图片识别能力的未设置、支持、不支持三种值可原样保存和读取。
- 非法 `input` 被拒绝，模型参数由 Pi 解析。
- SETTINGS-004 模型编辑表单为有效协议为 `openai-responses` 或 `azure-openai-responses` 的模型提供「输出详略」。未配置时选「未设置」，可选低、中、高。清空后检查 `models.json` 和下次请求均省略该显式配置，并保留同层的其他参数。浏览器待验。
- SETTINGS-004 模型编辑表单的最大输出 Token 未显式配置时预填 128000；已有显式值优先。保存通过现有 model 操作提交 maxTokens，清空仍表示交给 Pi 解析。

### 默认值与已有会话

- SETTINGS-005 管理员在「默认模型」分别保存默认对话模型和默认图片模型。供应商列表右区提供「对话模型」「图片模型」选项卡。图片候选来自当前配置中使用图片生成协议的模型，独立于对话模型范围 `enabledModels`。图片默认可清空。会话内的图片工具读取应用默认值，模型标识不作为工具参数。配置和页面已接入，`tests/model-settings-api.test.cjs` 7 项通过。浏览器待验。图片工具读取这一默认配置，执行契约见 [08](08-conversation-images.md#工具与-api)。

`PCFG-003、MCFG-002/003`

- 新会话使用有效默认值，刷新已有会话时保留原生选择。
- 配置无效时显示具体原因。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/app/api/settings/models/route.ts](../src/app/api/settings/models/route.ts)
- [src/application/model-settings-service.ts](../src/application/model-settings-service.ts)
- [web/workspace/model-settings-page.tsx](../web/workspace/model-settings-page.tsx)

可用于核对接口的现有文件（本轮未执行）

- [model-settings-api.test.cjs](../tests/model-settings-api.test.cjs)
- [session-open-default-model-api.test.cjs](../tests/session-open-default-model-api.test.cjs)

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 1. 需求

<details>
<summary>展开详细规则</summary>

| ID | 验收条件 |
| --- | --- |
| SETTINGS-001 | 管理员通过退出上方的「设置」管理模型供应商、自定义模型、默认模型和启用范围。<br>供应商可以按名称和 ID 搜索，删除供应商时一并删除其自定义模型。<br>`hasGuest=false` 时沿用可信单管理员身份，无需登录即可显示入口并读取、保存配置。<br>启用访客模式时使用已登录身份，访客不能打开页面或调用 API。 |
| SETTINGS-002 | 模型与默认设置共用一个目录。运行目录存在任一配置文件时，两项均只读运行目录；两份都缺失才检查 `~/.pi/agent`。选定目录里缺少的文件采用 Pi 缺省值。 |
| SETTINGS-004 | 新增与编辑模型提供“图片识别”选项（Pi缺省/支持/不支持），分别省略input、写入[text,image]、写入[text]。<br>编辑预填，未提交input保留旧值；<br>API拒绝空数组/重复/未知类型，Pi重新读取后能力一致，其他配置不变。<br>状态：新增/编辑表单及API已接入；<br>tests/model-settings-api.test.cjs共5项通过，其中图片能力用例覆盖开启/关闭/Pi缺省、Pi重新解析、编辑保留与非法值拒绝；<br>类型/差异检查通过，浏览器及真实模型识图待验，未构建/部署。 |
| SETTINGS-003 | 保存后由既有 Pi 装配读取生效。无 SQL、迁移、会话改写或模型调用；保留文件里未编辑的字段。 |

</details>

## 2. 模型与架构

<details>
<summary>展开详细规则</summary>

[查看模型与约束](02-data-model.md#settings)

- 设置页与运行时共用文件来源和 Pi ModelRuntime。
- 配置元数据读取与候选校验使用禁止模型网络刷新、禁止读取认证结果的模型目录，不执行对话。
- 新写入的 API Key 允许字面值和环境变量引用。
- Pi 命令型 Key 由宿主配置维护，已有值保留。
- API 不下发 API Key、headers、原始配置、绝对路径或 auth.json。
- API Key 替换值仅在当前表单提交时发给服务器。

</details>

## 3. API

<details>
<summary>展开详细规则</summary>

- `GET /api/settings/models` 返回来源（local/global/native）、revision、供应商及显式模型的可编辑字段、默认模型和 enabledModels、Pi 解析后已启用的对话模型、`imageModels` 候选和 `imageDefault`（`{provider, modelId}` 或 `null`）。
- no-store。配置无效返回 MODEL_CONFIGURATION_ERROR，报告文件问题而不回退。
- 配置身份为二文件内容和位置的进程内签名，供 If-Match 使用。

- `PATCH /api/settings/models` 仅管理员，同源，必须提交 If-Match。
- 正文为一种操作：defaults（provider、modelId、enabledModels；两个身份均为 null 表示清除）、provider（id、现有或新增供应商的 name、api、baseUrl、可选替换 apiKey）、model（provider、id、name、contextWindow、maxTokens、reasoning、input、verbosity），delete-model（provider、id），或 delete-provider（id）。
- 空字符串选填项、null Token 参数表示沿用 Pi 缺省。
- input为可选的非空去重数组，只含text/image。
- null移除显式input并使用Pi缺省，省略保留已有值。
- GET显式模型投影可选input，未配置保持缺省。
- 图片识别支持对应[text,image]，不支持对应[text]。
- GET 在显式模型投影中返回 Pi 解析后的有效 `api`，支持时投影显式 `verbosity`。model 操作省略 `verbosity` 保留原值，`low`、`medium`、`high` 写入 `providers.<id>.models[].samplingParams.text.verbosity`，`null` 删除该键并移除因此变空的父对象。其他值或向不支持的协议设置等级返回 `INVALID_INPUT` 400。供应商协议变更如果会使已配置等级的模型失去支持，先清空该模型的等级再切换协议。继续沿用 If-Match、Pi 解析校验及一次原子文件写入，无 SQL 或模型请求。
- 未提供的 API Key 保留。
- 模型与供应商标识不可改名。
- API 协议和接口地址在供应商表单维护。
- 协议使用下拉框，提供当前 Pi 内置协议及应用的图片协议。
- 已有配置的其他协议作为该供应商的当前选项保留。
- 留空使用 Pi 缺省。新模型继承这两项，已有模型文件中的同名覆盖值保留。
- delete-model 移除所选显式模型定义。
- delete-provider 在一次 models.json 原子写入中移除对应 providers 项及其全部模型、覆盖值和供应商设置。
- 缺少该项返回 NOT_FOUND。
- Pi 内置目录和 settings.json 仍由既有逻辑读取。
- 默认对话模型必须是 Pi 目录中已启用的对话模型。`defaults` 操作接受可选 `imageDefault`，省略保留，`null` 清除 `settings.json` 中的 `defaultImageProvider` 和 `defaultImageModel`，提交身份写入两键。图片候选按有效 `openai-images-v1` 或 `google-generate-content-v1` 协议识别。图片模型缺失或协议不匹配返回 `MODEL_NOT_FOUND` 422。修改或删除模型、供应商时，禁止使原来有效的图片默认值失效。
- 保留已有效的默认身份时，模型修改不能使它变为无效。无查询参数。
- 返回保存后的 GET 投影和 ETag。

- 先读取快照、验证输入及 Pi 候选配置，再同步核对来源、目录与版本，将候选文件以同目录临时文件原子替换。
- 版本过期返回 VERSION_CONFLICT，缺 If-Match 返回 PRECONDITION_REQUIRED，已选写目标为链接或不可写返回 MODEL_CONFIGURATION_WRITE_FAILED。
- 失败时显示具体错误且保留草稿。
- 并发 API 保存通过提交前同步版本复核串行化，宿主手工写配置须与页面写入协调。
- 部署继续采用当前单进程模式。
- 无需数据库事务、幂等键或更新原生会话历史。

</details>

## 4. 页面

<details>
<summary>展开详细规则</summary>

- 左导航底部显示「设置」，使用完整主画布。
- 显示退出时，「设置」位于退出上方。
- 页内展示配置来源。左侧「默认模型」表单包含默认对话模型、默认图片模型及对话启用范围。右侧「供应商与自定义模型」以「对话模型」和「图片模型」选项卡筛选对应供应商及模型。跨类型供应商按有效协议显示各自的模型。
- 各供应商的自定义模型列表可独立折叠。对话模型默认收起，图片模型默认展开，切到「图片模型」即可看到模型名称并编辑或删除。
- 供应商名称和供应商级操作始终可见。
- 新增和编辑供应商、模型共用原生模态 dialog、表单及控件。
- 编辑时预填当前配置。模型表单在推理能力旁增加“图片识别”下拉框，选项为Pi缺省/支持/不支持，说明这是图片输入理解能力，保存以API返回为准。
- 选择取消或按 Esc 关闭，保存成功关闭，失败在弹窗中显示错误并保留表单值。保存期间禁止关闭。
- 供应商搜索在当前列表按名称或 ID 忽略大小写匹配。
- 删除确认显示供应商与其自定义模型数量，成功后以 API 返回刷新列表。
- 默认对话模型候选来自 Pi 已启用的对话模型。默认图片模型候选来自图片协议目录。管理员手工配置了已失效的图片默认值时，显示该值及不可用状态，可更换或清除。保存失败显示既有 ErrorToast。
- 使用 SettingsPage、Button 和共用表单控件。
- 已查阅 AI Elements 官方组件目录，Model Selector 是对话用户选模组件，Prompt Input 是对话输入组件，均无法承载持久配置编辑表单。
- 继续复用现有设置组件，在统一管理表单组件出现时复核。
- 无新增基础可见组件。

</details>

## 5. 验收

<details>
<summary>验收细节与记录</summary>

- 已运行 `tests/model-settings-api.test.cjs`、`tests/users-api.test.cjs` 和 `tests/session-open-default-model-api.test.cjs`，共 21 项 API 测试通过，类型检查与差异检查通过。
- 使用临时运行目录和全局目录调用 HTTP Route，覆盖互斥来源、默认保存、模型增改删、全局及本地保存、保留认证和其他字段、版本冲突、访客拒绝、无效候选回滚与 Pi 重新读取。
- 另以 `tests/model-settings-api.test.cjs` 验证 `hasGuest=false` 时不初始化登录服务，无 Cookie 的同源 GET／PATCH 可读取和落盘，跨来源写入拒绝。
- 该文件三项通过。浏览器与真实模型调用待验收。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

- **PCFG-001 · 共用配置目录**　对 models.json/settings.json 验证两项共用来源，本地存在任一文件即只读本地。
- 不合并字段、不从业务 cwd 查找。
- 损坏、空白、权限和无效配置均报错。
- 删除固定环境模型及备用来源规则

原记录状态　临时配置与定向 API 验证通过

- **PCFG-002 · Pi 参数完整支持**　使用原生解析器，协议、认证引用、headers、compat、reasoning、input、cost 等完整进入 Pi。
- 显式 contextWindow/maxTokens 在新建、恢复、切换、请求和压缩中生效，不受应用写死数值覆盖。
- 验证不同容量/输出上限、缺省及非法参数，未知容量如实呈现；不暴露配置凭据

原记录状态　代码已实现；受控Pi定向通过，真实认证待验

- **PCFG-003 · 默认设置与精确恢复**　采用选中settings文件的defaultProvider/defaultModel/enabledModels，不读另一文件补值。
- 新会话首次初始化按MCFG-003使用默认。
- 已有会话及派生沿用原生模型／思考等级。
- 空闲操作按MCFG-002校验当前型号，失效返回unavailable，不自动回退默认。
- 默认设置与会话 cwd、工具边界、自动压缩互不混淆

原记录状态　代码已实现；受控Pi定向通过

- MCFG-003（代码已接入，定向API验证通过；浏览器待验收）：新会话首次初始化且Pi当前分支无model_change时使用当前默认。
- 已有会话打开、刷新、重连、冷恢复及派生沿用分支最后保存模型和思考等级。
- 默认配置变化不覆盖已有模型，无需保存旧默认或来源标记。
- 验收覆盖两类会话的首次初始化、默认变更后的冷／热打开、重复打开不追加、思考等级保持、原生身份和历史保真。
- 已有模型可用时默认不可用不影响打开。
- 仅临时库与受控Runtime验证，不迁移用户数据。

- MCFG-002（代码已接入，定向API验证通过；浏览器待验收）：settings.enabledModels沿用Pi scope语法。
- 当前型号不存在、被过滤或认证不可用时返回MODEL_UNAVAILABLE，不自动回退默认、不改模型／思考等级或历史、不发送。
- 已有身份的open可取得unavailable恢复lease，models只读返回实际选择及可用列表，显式切换后原lease可继续。
- 验收覆盖两类open、messages、model及compact相关入口的许可与副作用。
- 配置解析错误仍MODEL_CONFIGURATION_ERROR。
- 旧自动回退验收已被本规则取代。

**MCFG-002／003本次验证**

- `tests/session-open-default-model-api.test.cjs` 4项application API测试通过，覆盖两类首次初始化、默认变化与默认无效时冷／热重开、metadata-only思考等级保持、当前型号被过滤／移除时unavailable与历史不变。
- `tests/model-request-failure-api.test.cjs` 5项API测试通过，含当前型号不可用而默认仍有效时不prompt／不改模型或历史，显式原lease切型号后恢复发送，以及既有失败／unknown边界。
- `tests/workspace-model-recovery.test.cjs`仅按名称运行HTTP model recovery、uncertain switch、prevalidation failure、Workspace HTTP四项API场景，均通过。
- 整文件初次运行因既有互斥／删除等待场景超时，未将该场景计为通过。
- 类型检查与差异检查通过。
- 仅临时目录、内存SQLite及受控Pi，未调用真实供应商、修改用户历史／数据库、启停服务或生产构建。
- 浏览器、真实模型及压缩端到端仍待验收。

</details>
