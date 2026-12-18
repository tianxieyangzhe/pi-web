# 07｜联网搜索与模型协议

默认使用内置搜索。每轮只选一种方式，访客不能选择工具搜索。

[搜索方式](#搜索方式) · [网页工具输入](#网页工具输入) · [供应商协议与展示](#供应商协议与展示)

## 功能与验收标准

未单独标注的项目均待复验。

### 搜索方式

`SEARCH-001/002、UI-059`

- 默认选中内置搜索。切换后仅保留一种方式。
- 工具搜索与 `web_fetch` 联动。选择无搜索时关闭两种搜索。
- 访客看不到工具搜索。

### 网页工具输入

`SEARCH-003`

- 搜索和打开网页共用 `input`。
- 空输入或缺少配置时报错，不自动切换供应商。

### 供应商协议与展示

`SEARCH-004/005/006`

- Responses 和 Google 分别使用对应协议，不兼容时拒绝请求。
- 事件按调用归组，不额外写入自定义历史节点。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/infrastructure/pi/server-web-search.ts](../src/infrastructure/pi/server-web-search.ts)
- [src/infrastructure/pi/tool-search-client.ts](../src/infrastructure/pi/tool-search-client.ts)
- [web/workspace/conversation/prompt-input.tsx](../web/workspace/conversation/prompt-input.tsx)

可用于核对接口的现有文件（本轮未执行）

- [google-web-search-api.test.cjs](../tests/google-web-search-api.test.cjs)
- [pi-tool-options-api.test.cjs](../tests/pi-tool-options-api.test.cjs)


本文是协议选型参考，不新增模型或 API 契约。应用架构、持久事实、请求流程、页面、验收及 Workspace 仍分别以 `01`～`06` 为唯一权威；搜索实施契约见 `03` SEARCH-001，证据归属见 `02`，Workspace 引用 `06`。

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 1. 供应商与协议不同

<details>
<summary>展开详细规则</summary>

- Pi 的 `provider` 标识供应商，`api` 标识请求适配协议。
- 模型名称不能决定协议，第三方网关可能将 Gemini 转为 OpenAI 协议。
- 以当前会话由 Pi 解析后的 `model.api` 分派，不按 `gemini-*` 或供应商名称改写协议，也不修改用户 models.json。

当前 Pi 内置聊天协议共10种；本文仅覆盖 OpenAI、Google 两个协议族，不退役其他模型协议。

| 协议族 | Pi `api` | 接口 | 本次内置搜索适配 |
| --- | --- | --- | --- |
| OpenAI | `openai-completions` | Chat Completions；Google 官方也提供此兼容接口 | 不支持，不能直接加入 Responses 的 web_search；可明确选应用端工具搜索 |
| OpenAI | `openai-responses` | Responses；当前 Pi 的内置 xAI/Grok 也使用它 | 保留现有 `{type:"web_search"}` 注入；网关/型号是否接受由上游决定 |
| Google | `google-generative-ai` | Google 原生 GenerateContent / StreamGenerateContent | 在 Pi 的 Google SDK payload.config.tools 添加 `{googleSearch:{}}` |
| Google | `google-vertex` | Vertex AI 的 GenerateContent | 同上，认证、项目及位置继续交给 Pi |

- `azure-openai-responses`、`openai-codex-responses` 是 Pi 的其他 OpenAI 专用适配类型，本次不扩展它们的内置搜索许可。
- 其他协议仍返回 WEB_SEARCH_UNSUPPORTED，不静默改协议或降级为工具搜索。

</details>

## 2. Google 官方接口

<details>
<summary>展开详细规则</summary>

- **GenerateContent**：原生接口，Google 仍支持。
  - 当前 Pi 的 `google-generative-ai` 调用 Google GenAI SDK 的 `models.generateContentStream`。
- **Interactions API**：Google 推荐的新原生接口，与 GenerateContent 不同。
  - 当前 Pi 没有独立的对应聊天协议，本次不新增 Pi adapter。
- **OpenAI compatibility**：官方示例使用 `chat/completions`，对应 Pi `openai-completions`。
  - 本次查阅的兼容文档未确认官方支持 OpenAI Responses。
  - Gemini 经 Responses 网关接入不代表 Google 原生支持。
- **Vertex AI**：Google Cloud 接入方式，在 Pi 中有单独的 `google-vertex` 类型。

</details>

## 3. 搜索结构与证据

<details>
<summary>展开详细规则</summary>

- OpenAI Responses 使用 `tools:[{type:"web_search"}]`。
- Google GenerateContent 的 JavaScript SDK 使用 `config.tools:[{googleSearch:{}}]`。
- REST 文档使用 `tools:[{google_search:{}}]`。
- Pi 的 hook 接收到的是 SDK 参数，不是 REST 原始 JSON，因此本应用使用 camelCase，不能把 Google 参数加到 OpenAI payload 中。

Google Interactions 的 `tools:[{type:"google_search"}]` 不适用于当前 GenerateContent adapter。

- 保留原有编程工具、系统配置、thinking、abort signal及每轮生命周期。
- Google 返回 `candidates[].groundingMetadata`，包含查询、来源、引用关系和 Search Suggestions 等。
- 应用不再将此字段复制为custom节点，持久化限制以04 SEARCH-001为准。
- 仅启用工具不等于模型实际搜索。
- Google 模型对内置工具与 function calling 组合的支持受型号限制。
- 官方当前列出 Gemini 3/4 支持组合，旧型号或网关可能拒绝，不自动移除编程工具绕过。

- 当前Pi SDK未原生保留的来源元数据不另存，不能承诺完整来源证据。
- 历史HTML证据仍作为原文而非可执行页面。
- Google Search 的显示及使用条款须在真实供应商与浏览器验收时核对，本次受控测试不证明生产使用、Search Suggestions 展示或引用质量已经验收。

</details>

## 4. 官方来源

<details>
<summary>展开详细规则</summary>

本次实现前读取：

- [Google OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai)
- [Google GenerateContent](https://ai.google.dev/gemini-api/docs/text-generation?generate-content=true)
- [Google Interactions](https://ai.google.dev/gemini-api/docs/interactions)
- [Google Search grounding / GenerateContent](https://ai.google.dev/gemini-api/docs/google-search?generate-content=true)
- [Google tool combinations](https://ai.google.dev/gemini-api/docs/tool-combination)
- [OpenAI web search](https://platform.openai.com/docs/guides/tools-web-search)：本次抓取返回403，OpenAI分支沿用既有已记录契约，不宣称重新验证官网内容。

接口版本与型号能力以供应商最新文档及实际端点为准。本文不记录密钥、用户端点或会话运行句柄。

</details>

## 逐项条件与既有记录

<details>
<summary>验收细节与记录</summary>

以下保留需求细节及当时的验证范围。历史状态不代表当前版本已通过。

</details>

## SEARCH-003｜网页工具调用参数修复

<details>
<summary>展开详细规则</summary>

**状态**

- 已实现，定向验证通过。web_fetch改为单一必填input，HTTP(S)地址直接读取，文本查询Bing。
- 旧url/query在prepareArguments归一化，旧两字段并存时URL优先。
- 空参数不得联网，参数说明和schema保持一致，避免可选互斥参数导致模型反复重试。
- 验收包括schema必填、网址/查询路由、旧格式和空白归一化、实际Pi工具循环与工具参数持久记录，不修改用户历史。

**实际验证**

- tests/tool-search.test.cjs共6项通过（受控fetch/模型流、临时目录）。
- npm run typecheck、git diff --check通过。
- 未调用真实模型或Bing，用户报告的四次调用缺少原始toolCall.arguments，不能确认每次的具体参数。

</details>

## SEARCH-002｜内置搜索与工具搜索

<details>
<summary>展开详细规则</summary>

**状态**

- 已整改，定向验证通过；真实Bing/Ubuntu出网与浏览器待验。
- 会话检查使用同组单选按钮选择内置搜索/工具搜索/无搜索，默认内置搜索，选项标注执行方。
- 单一web_fetch直接访问Bing搜索或目标网页，适用于支持Pi工具调用的模型。
- 选择固定本轮、工具结果原生持久化。
- API严格布尔校验、配置预检、摘要包含开启意图，未开启不能调用，不自动降级。
- 验收包含Bing结果解析与直接网页读取、正文提取、代理/取消/限额/失败，实际Pi工具装配/循环/清理，两范围API和输入选择器。
- 真实供应商验证须另行记录，不改写用户配置或历史。

**SEARCH-002本轮验收**

- tests/tool-search.test.cjs（5项）
  - tests/server-web-search.test.cjs（2项）
  - tests/project-operation-recovery.test.cjs（7项）
  - tests/workspace-web-search.test.cjs（3项）
  - tests/prompt-input-submit.test.cjs（7项）
  - tests/inline-composer-editor.test.cjs（10项），合计34项通过。
- npm run typecheck、git diff --check通过。
- 覆盖单一web_fetch无Key/服务依赖、无URL请求Bing与编码查询/来源跳转解析、已知URL直接正文提取/不执行脚本、错误/响应上限/取消/公开地址及重定向/DNS校验、代理配置及dispatcher、每轮限额/隔离/工具恢复、实际Pi项目与工作区调用结果落盘。
- 保留内置搜索、API幂等、三种选择与光标恢复。
- 使用临时目录/内存库及受控fetch/模型流。
- 未访问真实Bing/网页、未验证Ubuntu出网/真实代理或浏览器、不启停服务/迁移用户库/生产构建。
- Bing验证码、限流和格式变化明确失败，无自动服务降级。

</details>

## SEARCH-001｜会话服务端联网搜索

<details>
<summary>展开详细规则</summary>

**SEARCH-006**

- OpenAI Responses内置搜索固定近似位置为中国CN、时区Asia/Shanghai，不指定省市。
- 新声明与已有web_search声明均生效，保留原其他参数，Google协议不变，仅搜索启用轮次生效。
- 验收沿用tests/google-web-search-api.test.cjs消息API受控请求，核对位置、工具声明保留、重复注入与关闭隔离。
- 不验证真实搜索覆盖或排序。状态：已实现。
- tests/google-web-search-api.test.cjs的消息协议分派用例通过，覆盖CN位置、已有声明参数保留与不变性、重复注入、关闭隔离和Google协议不变。
- git diff --check通过。
- 同文件全量3项中2项通过，Google失败清理用例仍断言已退役workspace_request_result持久日志而失败，未改该历史断言。
- 未调用真实模型、生产构建或部署。

**SEARCH-005补充**

- 标题按调用ID汇总供应商终结事件，搜索全部完成即显示“搜索已完成”。
- 后续新调用恢复执行中，轮次终止不代替搜索成功。
- 已实现，npm run typecheck及git diff --check通过。
- 本次只调整现有事件的页面派生状态，未新增或运行API测试，未做浏览器/真实模型验收。

**SEARCH-005**

- 接通模型内置搜索实时事件与页面投影，契约见04，验收为受控消息API验证事件转发、无custom写入和结束后隔离；状态：已实现。
- tests/google-web-search-api.test.cjs共3项通过，覆盖OpenAI/Google两类协议的临时事件DTO、非搜索事件不转发、关闭搜索/结束后隔离、无custom写入和原许可/幂等/失败中止清理。
- npm run typecheck及git diff --check通过。
- 未做真实供应商或浏览器验收，不保证上游实时透传，不宣称搜索耗时改善。

**SEARCH-004**

- 模型内置搜索原生归属：供应商搜索仅通过协议启用，不作为应用自定义工具，不再追加server_web_search custom节点。
- 回答沿用Pi原生assistant消息。
- 当前SDK未保留的搜索过程、引用元数据及groundingMetadata不另存，不承诺完整来源。
- 历史custom节点保持可读，不迁移或隐藏。
- HTTP入参、许可、幂等及本轮清理不变。

**验收**

- 受控消息API覆盖三种协议启用、无搜索custom写入、成功/失败/中止后隔离与幂等。状态：已实现。
- tests/google-web-search-api.test.cjs共3项通过，使用临时内存库及受控Runtime覆盖OpenAI/Google GenerateContent/Vertex搜索注入、无custom写入、幂等、失败/中止清理和不支持协议拒绝。
- 夹具隔离宿主认证配置。未调用真实模型或联网、未改写用户历史、未生产构建或部署。
- 本条取代下文历史验收中搜索证据另存的目标，历史测试记录仅描述当时行为。

**状态**

- OpenAI原适配定向验证通过。
- 本次Google GenerateContent/Vertex协议适配已接入。
- tests/google-web-search-api.test.cjs共3项通过，使用临时内存数据库和受控Runtime，经Workspace消息/中止API验证OpenAI与两类Google的请求分派、SDK参数保留、不重复注入、grounding原始证据、幂等、成功/上游失败/停止后清理，以及不支持协议在journal前拒绝。
- 该测试不调用真实Google SDK网络或模型，不证明网关支持、来源质量或Search Suggestions展示合规。
- 类型及差异检查通过；真实供应商与浏览器待验。
- 项目/工作区输入框增加默认开启且标明服务端搜索的按钮，按当前Pi model.api透传OpenAI Responses web_search或Google GenerateContent/Vertex googleSearch。
- Google SDK config及原编程工具不变，携带groundingMetadata的原始流证据完整保存，其他协议明确拒绝，不按模型名改协议。
- 保留编程工具、仅本轮生效，非法参数和不支持协议拒绝，幂等区分搜索意图，失败无静默降级。
- 搜索调用和来源原文保留所属Pi树，未执行不得声称已搜索。
- 验收覆盖请求payload/隔离/清理、两类消息API、按钮及参数传递。
- 不调用真实模型或迁移用户库。

**SEARCH-001验证**

- tests/server-web-search.test.cjs
  - tests/prompt-input-submit.test.cjs共9项。
- tests/project-operation-recovery.test.cjs
  - tests/workspace-web-search.test.cjs
  - tests/message-references-composer.test.cjs共15项，合计24项通过。
- 覆盖按钮默认/关闭/切换重置、HTTP透传、项目/工作区参数和幂等/预检拒绝、实际Pi Runtime扩展装配、工具循环、原生搜索证据落盘与成功/失败清理。
- npm run typecheck及git diff --check通过。
- 使用临时目录/内存库/受控Pi流，无真实模型、服务启停、用户库改写、迁移或生产构建。
- 仅协议预检，不保证所有Responses型号或中转支持搜索。
- 上游失败按现有错误返回。

</details>
