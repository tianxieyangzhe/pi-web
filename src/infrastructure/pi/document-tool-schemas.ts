import { Type } from 'typebox';

const obj = <T extends Record<string, Parameters<typeof Type.Optional>[0]>>(fields: T) => Type.Object(fields, { additionalProperties: false });
const opt = Type.Optional;
const str = (maxLength = 4096) => Type.String({ minLength: 1, maxLength });
const int = (minimum: number, maximum: number) => Type.Integer({ minimum, maximum });
const file = { path: str() };
const editable = { ...file, source_path: opt(str()) };
const content = Type.String({ maxLength: 1048576 });
const nonblank = Type.String({ minLength: 1, maxLength: 1048576, pattern: '\\S' });
const style = opt(obj({
  bold: opt(Type.Boolean()), italic: opt(Type.Boolean()), underline: opt(Type.Boolean()),
  size: opt(int(1, 96)), color: opt(Type.String({ pattern: '^[0-9a-fA-F]{6}$' })),
  alignment: opt(Type.Union([Type.Literal('left'), Type.Literal('right'), Type.Literal('center'), Type.Literal('justified')])),
}));
const update = { ...editable, operation: Type.Literal('update_doc') };
const docx = Type.Union([
  obj({ ...file, operation: Type.Literal('extract_text') }),
  obj({ ...update, content: nonblank, params: opt(obj({ mode: opt(Type.Literal('append')), style })) }),
  obj({ ...update, content, params: obj({ mode: Type.Literal('replace'), old_text: str(1048576), style }) }),
  obj({ ...update, content: nonblank, params: obj({ mode: Type.Literal('structured'), level: Type.String({ pattern: '^Heading[1-6]$' }), style }) }),
  obj({ ...update, content: opt(content), params: obj({ mode: Type.Literal('add_image'), image_path: str(), width: opt(int(1, 4096)), height: opt(int(1, 4096)) }) }),
]);
const worksheet = { worksheet: opt(str(31)) };
const cell = { row: int(1, 1048576), col: int(1, 16384) };
const cellValue = Type.Union([Type.String({ maxLength: 32767 }), Type.Number(), Type.Boolean(), Type.Null(), obj({ formula: Type.String({ minLength: 1, maxLength: 8192, pattern: '^(?=.*\\S)[^=]' }) })]);
const rows = Type.Array(Type.Array(cellValue, { maxItems: 16384 }), { maxItems: 100000 });
const xlsx = Type.Union([
  obj({ ...file, operation: Type.Literal('list_worksheets') }),
  obj({ ...file, ...worksheet, operation: Type.Literal('get_columns') }),
  obj({ ...file, ...worksheet, operation: Type.Literal('get_range'), range: str(24) }),
  obj({ ...file, ...worksheet, operation: Type.Literal('find_text'), search_text: str(32767), case_sensitive: opt(Type.Boolean()) }),
  obj({ ...file, ...worksheet, ...cell, operation: Type.Literal('get_cell') }),
  obj({ ...editable, ...worksheet, ...cell, operation: Type.Literal('update_cell'), value: cellValue }),
  obj({ ...editable, operation: Type.Literal('save') }),
  obj({ ...file, operation: Type.Literal('create_workbook'), sheets: Type.Array(obj({ name: str(31), rows }), { minItems: 1, maxItems: 50 }) }),
  obj({ ...editable, ...worksheet, operation: Type.Literal('update_range'), range: str(24), values: rows }),
]);
const pdf = Type.Union([
  obj({ ...file, operation: Type.Literal('extract_text') }),
  obj({ ...file, operation: Type.Literal('extract_images'), output_dir: str() }),
  obj({ ...file, operation: Type.Literal('create_pdf'), content: nonblank, params: opt(obj({
    title: opt(Type.String({ maxLength: 200 })), page_size: opt(Type.Union([Type.Literal('A4'), Type.Literal('Letter')])),
    font_size: opt(int(8, 36)), margin: opt(int(18, 72)),
  })) }),
]);

export const documentSchemas = { docx_tool: docx, xlsx_tool: xlsx, pdf_tool: pdf };
export const documentDescriptions = {
  docx_tool: "读取、创建和更新DOCX文档。使用extract_text读取正文结构，使用update_doc按append、replace、structured或add_image模式修改文档。对于复杂Word结构，先读取并确认支持范围；不确定能否保留原有内容时停止并报告，不要通过重建文档静默丢失格式或内容。",
  xlsx_tool: "读取、创建和更新XLSX工作簿。使用list_worksheets、get_columns、get_range、find_text和get_cell读取，使用update_cell、update_range、create_workbook和save写入。使用工作表名称和A1区域定位数据；公式不会自动重算，复杂Excel特征不确定时不要覆盖原文件。",
  pdf_tool: "读取PDF文本和嵌入图片，或使用create_pdf生成基础PDF。使用extract_text读取文本，使用extract_images提取图片并通过output_dir指定输出位置。PDF文本提取不执行OCR，复杂版面和通用正文编辑不在支持范围内；需要修改时生成新的目标文件，不覆盖原PDF。",
};
export const controlledDocumentDescriptions = {
  docx_tool: "读取、创建和更新DOCX文档。使用extract_text读取标题、段落和表格，使用update_doc按append、replace、structured或add_image模式修改或创建文档。文档、source_path、image_path及输出位置按执行阶段经过统一路径检查，新增临时路径在使用前另行检查。首次检查拒绝时不读取或解析；后续检查拒绝时停止操作、清理临时文件且不发布产物。复杂Word结构无法安全保留时返回不支持错误，不通过重建正文静默丢失内容。",
  xlsx_tool: "读取、创建和更新XLSX工作簿。使用list_worksheets、get_columns、get_range、find_text、get_cell读取，使用update_cell、update_range、create_workbook和save写入。工作簿、source_path和输出位置按执行阶段经过统一路径检查，新增临时路径在使用前另行检查。首次检查拒绝时不打开工作簿；后续检查拒绝时停止操作、清理临时文件且不发布产物。使用A1区域和类型化值，公式不会自动重算；复杂或不支持的工作簿特征返回错误，不静默覆盖。",
  pdf_tool: "读取PDF文本和嵌入图片，或使用create_pdf生成基础PDF。使用extract_text、extract_images和create_pdf操作，使用output_dir指定图片提取位置。PDF源文件、模型指定的输出位置，以及运行中生成的临时目录和文件，按执行阶段经过统一路径检查。首次检查拒绝时不读取PDF；后续检查拒绝时停止操作、清理临时文件且不发布产物。生成使用服务端固定字体，不接受任意字体路径。PDF文本提取不执行OCR，复杂排版和通用正文编辑不在支持范围内。",
};
