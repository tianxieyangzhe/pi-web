# 09｜路径决策

逐项核对工具涉及的路径。任一路径被拒绝，立即停止该阶段，保留已提交的文件。

[路径集合与装配](#路径集合与装配) · [执行前复核](#执行前复核)

## 功能与验收标准

未单独标注的项目均待复验。

### 路径集合与装配

`PATH-001/002`

- 去重后按输入顺序报告第一个被拒绝的路径。
- 关闭时不执行决策。并发请求之间不共享可变规则。

### 执行前复核

`PATH-003/004/005`

- 分别核验普通路径、通配符、越界、符号链接和目标变化。
- 任一检查失败即停止，不发布未提交的产物。

## 实现与验证入口

<details>
<summary>代码与接口测试</summary>

- [src/application/path-decision-service.ts](../src/application/path-decision-service.ts)
- [src/application/tool-catalog-service.ts](../src/application/tool-catalog-service.ts)

可用于核对接口的现有文件（本轮未执行）

- [path-decision-api.test.cjs](../tests/path-decision-api.test.cjs)


状态：独立判定接口、Node 文件系统适配、Session 规则装配和六工具接入已实现。独立接口与定向集成验证通过，浏览器和生产环境待验。

</details>

[功能目录](05-requirements.md) · [数据库模型](02-data-model.md) · [交互模型](03-interaction-logic.md) · [API](04-api.md) · [页面](21-ui-layout.md)

## 1. 职责与依赖

<details>
<summary>展开详细规则</summary>

- 路径决策、Tools、后续用户模块各自独立。
- 决策只判断外部规则是否允许路径，不认识工具、操作、文档格式、用户实体或Pi。
- 应用集成层取得配置或未来用户授权信息，转换为规则，bootstrap创建决策实例并向Tools注入函数。
- 工具自己负责提取路径、处理结果和实际文件操作。

- 不增加用户表、审批任务、文档版本、独立transcript或对模型开放的决策调用工具。
- UI的“路径决策”只是配置项，工具描述与配置见[10｜Tools](10-tools-design.md)§6.1～6.4。

</details>

## 2. 接口

<details>
<summary>展开详细规则</summary>

```ts
type PathDecisionResult =
  | { allowed: true }
  | { allowed: false; code: "PATH_INPUT_INVALID"; path: null; description: string }
  | {
      allowed: false;
      code: "PATH_DENIED" | "PATH_INVALID" | "PATH_UNPROVABLE" | "PATH_CHECK_UNAVAILABLE";
      path: string;
      description: string;
    };
interface PathDecision {
  decide(paths: string[]): Promise<PathDecisionResult>;
}
type PathDecisionRules = { allowedRoots: string[] };
type CheckPath = (path: string[]) => Promise<PathDecisionResult>;
// 实例初始化错误独立于调用返回值。
type PathDecisionSetupError = {
  code: "PATH_RULES_UNAVAILABLE";
  description: string;
};
```

- 调用参数只有路径数组，不传工具名、操作、access、角色或身份。
- 1～128项，去重后判定。
- 每项非空、不含NUL、UTF-8≤4096字节，总计≤64KiB。
- 非数组、空数组、项数或总量超限属于整体调用错误，checkPath直接返回带有PATH_INPUT_INVALID、path:null和description的拒绝结果，不抛出供工具自行猜测的普通异常。
- 某一具体字符串无效则返回PATH_INVALID并保留该输入字符串。
- 共享规则统一校验整个数组。
- 任一项无效、不允许或无法证明即直接返回拒绝，工具不得开始实际操作，也不得只放行数组中的其他路径。
- 拒绝结果只标识第一个失败路径并以description说明原因。
- 所有项允许才返回allowed:true。
- allowed:true是应用内部的继续执行信号，不进入模型消息或工具结果，不显示“路径检查成功”。

- 规则为1～128项，适用相同字符串限额，由服务端传入，创建实例时验证。
- 空规则、无效规则或根目录不可用使初始化失败，抛出携带PathDecisionSetupError的类型化异常。
- 它没有具体工具访问路径，不属于PathDecisionResult，不填造path。
- 应用在消息受理、准备journal和调用Pi之前捕获该异常，返回HTTP 409 PATH_RULES_UNAVAILABLE及description。
- 关闭决策时不初始化、不验证这套规则。
- 实例建立后，对具体访问路径的底层检查IO错误由checkPath直接返回PATH_CHECK_UNAVAILABLE，并带该访问路径和description。
- 规则匹配和路径身份检查的可预期失败都通过PathDecisionResult返回错误原因。
- 工具不得把任何失败当作允许。
- PathDecisionSetupError不会进入工具执行阶段，工具只接收已经成功创建的共享checkPath。
- 工具调用checkPath时必须捕获非预期异常并转换为TOOL_DECISION_UNAVAILABLE。
- 不得让异常冒泡为成功工具结果，也不得在异常后调用原生execute或格式引擎。
- 不缓存异常为允许，不自动重试文件副作用。

- 决策模块独立于六个工具。
- Office工具或read/edit/write执行前，统一检查本轮是否启用路径决策：未启用则按普通模式执行，不创建决策实例、不获取允许目录、不调用decide。
- 启用则把本次访问路径数组交给同一个共享决策实例检查。
- 工具不导入决策实现，也不各自复制规则。
- 该启用判断通过应用装配层提供的共享checkPath入口完成：关闭时入口直接允许，开启时入口委托decide。
- 工具不读取页面状态、用户配置或数据库。
- 开关、规则快照及其生命周期属于应用装配层，不同执行不得通过全局“当前用户／当前规则”变量共享可变配置。

</details>

## 3. 绝对路径与通配语法

<details>
<summary>展开详细规则</summary>

- 工具在执行具体操作前，先通过共享checkPath入口判断决策是否启用。
- 仅启用时才将本阶段已知路径数组传给decide，运行中新增路径另行检查。
- allowed:true时工具静默继续，不向模型显示决策结果。
- 决策返回拒绝时，工具直接返回工具自身的拒绝结果，保留失败路径和description，不进入被拒绝阶段的读取、解析或写入。
- 首次检查拒绝时不调用格式引擎或原生execute。
- 运行中新增路径被拒绝时停止后续操作、清理本次临时文件，不发布产物，不声称此前已完成的输入读取被撤回。
- 路径决策是六个工具共用的前置规则，不是六个工具各自独立实现的检查。

- 首期规则和请求均采用宿主平台的绝对路径，不接受URI、相对路径、~、环境变量或shell展开。
- 工具按所属cwd并复用原生路径解释后转换成绝对路径，再传数组。规范化分隔符为/。
- Windows驱动器与UNC的处理交给平台路径适配器，未通过该平台验收不得宣称支持。
- 路径段比较大小写敏感，不按用户字符串自行转小写。
- 存在文件使用真实身份辅助核验。

**支持glob**

- *匹配单段内零个或多个字符，?匹配单段单个字符，独立段**匹配零个或多个完整路径段；均可匹配点开头名称。**不能嵌在其他字符中。
- 拒绝否定模式、花括号、字符类、extglob及包含..的模式。
- 普通具体路径可先规范化其中的.和..，但不能逃出任何允许规则。

- 路径规则不支持反斜线转义通配符，含字面*或?的文件名本期返回PATH_INVALID，不猜测其意图。
- 模式固定前缀必须至少包含一个可定位的实际目录，禁止以通配覆盖卷根或系统根而没有明确固定目录。

**规则项的语义**

- 普通目录允许自身及全部后代。
- 带通配的项只允许其匹配集合。
- 普通规则必须是存在目录。
- 例：/srv/app允许该目录下全部内容。
- /srv/app/docs/*.docx只允许docs中该类文件。
- /srv/app/**允许该目录及后代。

</details>

## 4. 判定算法

<details>
<summary>展开详细规则</summary>

### 4.1 具体路径

1. 校验并规范化路径，拒绝不支持语法。规则集合按输入顺序检查。
2. 对具体路径，普通目录规则按路径段边界判断后代，glob规则按§3匹配，不用字符串startsWith判断目录归属。
3. 检查实际目录链：允许根自身在装配时解析真实位置并固定身份。
   - 根之下出现符号链接或目录联接点，首期一律拒绝，包括指向范围内的链接。
   - 这样不引入“词法在范围内、真实位置在范围外”的放行分歧。
4. 创建目标不存在时检查最近存在父目录的真实位置及身份，并把剩余后缀作为待创建位置匹配规则；不存在不等于允许。
   - 权限或身份不能确认时返回检查错误。
5. 当前路径命中第一条允许规则后立即返回该路径允许，不再继续检查其余规则。
   - 没有任何规则命中才返回PATH_DENIED。
   - 多个输入路径按输入顺序逐个处理，第一条失败立即返回，成功路径不进入结果，也不重复循环检查。

相同物理根可属于不同项目；这里仅在本次规则中去重，不修改项目关系或拒绝已有重叠项目。

### 4.2 请求本身含通配

本期采用可实现的保守覆盖证明，不做任意glob语言包含算法，也不扫描当前文件列表证明未来范围：

- 请求规范化模式与某条规范化glob规则完全相同，可通过范围覆盖检查。
- 某条普通目录规则，或某条“固定目录/**”规则，覆盖请求固定前缀，且请求不含..，可通过范围覆盖检查。
- 其他组合返回PATH_UNPROVABLE，即使多个细规则可能共同覆盖请求，也不尝试自动证明。
  - 例如允许docs/*.docx而请求docs/**必须拒绝。
  - 允许docs/*.docx而请求docs/report?.docx本期也保守拒绝，调用方可改用具体路径。

- 固定前缀及匹配时涉及的存在目录仍按§4.1核验。
- 返回允许仅批准这个路径表达式，决策不替工具展开glob或执行批量IO。
- 实际访问位置由工具再次检查。
- 原生read/edit/write仍为单文件参数，不因决策支持数组与通配而增加批量语义。

### 4.3 检查与使用

- decide不返回文件句柄，不承诺消除检查至访问竞态。
- 各工具在实际读取／发布前须重新核对文件和目录身份，变化时拒绝。
- 原生工具包装只可在原生execute前复查，不改写SDK算法，因此不承诺对恶意并发文件系统改动具备系统沙箱强度。
- 需要这种保证时另行设计执行层隔离，不在本期伪装已经解决。

</details>

## 5. 当前应用装配

<details>
<summary>展开详细规则</summary>

- 页面勾选“路径决策”只提交decisionEnabled:true，不提交目录。
- 服务端根据发送消息的Session归属读取允许目录数组allowedRoots：独立项目Session使用[所属Project.rootPath]。
- Workspace Session使用所属Workspace全部当前成员项目的rootPath数组，不能只使用默认项目cwd，不能使用页面先前选中的其他项目。
- Session归属由服务端核验，不由模型或客户端指定规则。
- 应用层从数据库读取并在本轮固定数组及开关，再装配共享决策实例。
- 页面不显示、编辑或下发allowedRoots。
- 未启用决策时不读取该规则数组、不创建决策实例，普通工具仍按原有方式执行。
- Workspace专属映射见06的TOOLS-011。

- 管理员显式决策只允许这些项目根。
- 访客Workspace按11 USER-033可额外读取成员的同级普通依赖目录，仍不授权父目录本身。
- 不能为方便工具访问而自动加入应用目录、HOME、全局缓存或其他会话目录。
- 管理员显式决策时会话上传附件在范围外仍返回路径拒绝。
- 访客强制决策的当前Pi会话附件读写特例见11 USER-032：Runtime按真实Pi身份逐路径核验后叠加读写，不修改本服务allowedRoots规则，也不放行其他会话。
- 工具对附件编辑的处理见10§3。

- 用户模块未来提供规则来源，应用层负责转换，不将userId或用户对象加入decide参数。开关默认关闭。
- 运行中不热换规则，下一次空闲请求读取新快照。
- 即时撤权另由未来用户集成设计规定。

</details>

## 6. 代码位置与验收

<details>
<summary>验收细节与记录</summary>

- application/ports/path-decision.ts定义接口，application/path-decision-service.ts负责校验与判定。
- 路径身份检查由infrastructure提供。
- 规则来源和开关在bootstrap与应用集成层装配。
- Tools只声明CheckPath能力，模块之间不导入彼此业务实现。

| ID | 验收条件 | 状态 |
| --- | --- | --- |
| PATH-001 | path数组校验、去重、全部通过／任一拒绝、稳定首错；不依赖用户或工具实体。 | 独立接口验证通过 |
| PATH-002 | 注入真实／直接允许实现，关闭不调用决策；并发不串用快照。 | 已实现；关闭分支已验证 |
| PATH-003 | 六工具调用同一个共享规则；任一路径不符合即返回一个失败路径和description，不进入被拒绝阶段；<br>首次拒绝不执行工具，后续拒绝停止并清理临时文件、不发布产物；允许结果静默放行，空规则初始化失败。 | 已实现；决策拒绝接口已验证 |
| PATH-004 | 覆盖*、?、**、点文件、模式包含的保守拒绝、越界、符号链接、目标不存在与身份变化。 | macOS 独立接口验证通过 |
| PATH-005 | 替换规则来源或checkPath无需改六工具；项目单根和工作区多根装配正确，页面无路径字段。 | 已实现；消息接口已验证 |

- `tests/path-decision-api.test.cjs` 使用临时目录验证独立判定接口，共两项通过，覆盖批次输入校验、去重和稳定首错、目录边界、多根规则、通配覆盖、尚未创建的路径、符号链接及根目录身份变化。
- 验证运行于 macOS。
- 当前适配器使用 POSIX 绝对路径。
- Windows 路径决策在目录中标记不可用。
- 项目单根、工作区多根、工具结果和恢复的定向验证见[10 §8](10-tools-design.md#8-node能力验证门槛与实施)。

</details>
