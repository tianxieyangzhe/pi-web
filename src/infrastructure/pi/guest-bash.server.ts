import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import type { CheckPath } from '@/application/ports/path-decision';
import { Type } from 'typebox';
import { executeGuestBash } from '@/application/guest-bash-service';
import { createGuestBashFiles, guestRipgrep } from './guest-bash-files.server';

export const guestBashDescription = "在当前项目／工作区及当前用户允许的读取范围内执行只读文件检索和文本处理。此工具提供受控命令语法，不执行任意shell；不能创建、修改、删除文件或运行脚本。创建和编辑文本使用已授权的write／edit，处理Office文档使用对应文档工具，所有写入目标必须位于系统上下文给出的用户输出目录内。\n\n使用command提交命令，支持单引号、双引号及带空格的参数，支持&&按成功条件顺序执行，支持管道|把前一步标准输出交给下一步处理。例如：ls src && rg -n -F 'createSession' src | head -n 80。可以在一次调用中组合检索和过滤，减少重复工具调用。\n\n只支持以下命令与参数；未列出的命令、选项和组合会被拒绝：\n- pwd：无参数，显示固定的会话工作目录。\n- ls：支持-a、-A、-l及其组合，可传文件或目录；缺省浏览当前工作目录。\n- rg：支持-n、-i、-F、-l、-c、--files、--hidden、-e pattern、-g glob、-m N、--max-count N及--。用于搜索文本或列出文件；缺省在当前目录搜索，在管道中未提供文件路径时搜索输入文本。搜索表达式包含特殊字符时使用引号；按字面搜索优先使用-F。-g只过滤允许范围内的相对路径，不扩大访问范围。\n- head、tail：支持-n N或-nN，N为0～10000；读取已授权文件或管道输入，不支持tail -f。\n- cat：读取已授权文件或管道输入，支持--终止选项。\n- wc：支持-l、-w、-c及其组合，统计文件或管道输入。\n- sort：仅处理管道输入，支持-r和-u，不支持写文件或临时落盘排序。\n- uniq：仅处理管道输入，支持-c和-d。\n- cut：仅处理管道输入，支持-f LIST及-d CHAR；LIST使用从1开始的列号或正向区间，CHAR是单个分隔字符。\n\n相对文件路径从固定会话工作目录解析，也可提供允许范围内的绝对路径；不要使用cd改变目录。路径不得越界，不跟随符号链接，不读取设备、伪文件或凭据等受保护位置。--hidden不会放宽权限。命令路径不做shell通配展开，文件筛选使用rg --files或rg -g。\n\n不支持重定向、命令替换、变量展开、环境赋值、分号、||、后台执行、子shell或换行分隔命令；不能使用>、>>等方式生成文件，不能调用sh、bash、python、node、xargs或其他未列出的程序。引号内的搜索文本不会作为代码执行。\n\n&&按前一条管道最后阶段的退出码决定是否继续；单个程序退出不等于整条调用失败。独立rg没有匹配时退出码为1，会跳过后面的&&；rg ... | head则按head的退出码决定。管道只传标准输出，标准错误、各阶段退出码及跳过的分组分别返回。下游head完成限定行数时可以提前停止上游；请结合各阶段输出判断检索结果。\n\n整条命令在执行前进行语法、命令、选项和已知路径检查；执行中发现的新路径继续检查，拒绝时停止并返回原因，不自动改路径或重试。单次command不超过16KiB，最多8个&&分组、每条管道最多8阶段、总计最多32阶段。默认超时30秒，可设置timeout但最多120秒；遍历最多10000项，输出总计最多512KiB。超限、超时或取消会明确返回错误及已有输出，不能把不完整结果当成完整搜索。请优先缩小目录、增加检索条件或使用head限制结果。";

export function guestBashAvailable(): boolean { return guestRipgrep() !== null; }

export function registerGuestBash(pi: ExtensionAPI, cwd: string, check: CheckPath) {
  pi.registerTool({
    name: 'bash', label: 'bash', description: guestBashDescription,
    // Matches the installed Pi bash input shape; keep catalog reads independent
    // of SDK initialization and reject unknown fields in the application parser.
    parameters: Type.Object({ command: Type.String({ description: '受控只读检索命令' }), timeout: Type.Optional(Type.Number({ description: '超时秒数，默认30，最大120' })) }),
    async execute(_id, input, signal) {
      const result = await executeGuestBash(input, cwd, abort => createGuestBashFiles(check, abort), signal);
      return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: result, isError: result.isError };
    },
  });
}
