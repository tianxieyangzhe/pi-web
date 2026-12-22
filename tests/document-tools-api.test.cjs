require('./register.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { GET } = require('../src/app/api/tools/route.ts');
const { prepareToolRun } = require('../src/bootstrap/tool-configuration.server.ts');
const { registerDocumentTools } = require('../src/infrastructure/pi/document-tools.server.ts');

async function setup(t) {
  const root = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'pi-documents-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const cwd = join(root, 'project');
  await fs.mkdir(cwd);
  const tools = new Map();
  const check = await prepareToolRun({ enabledTools: ['docx_tool', 'xlsx_tool', 'pdf_tool'], decisionEnabled: true }, false, () => [cwd]);
  registerDocumentTools({ registerTool: tool => tools.set(tool.name, tool) }, cwd, join(root, 'immutable'), check.checkPath);
  return { cwd, root, tools, check };
}

async function run(tools, name, input, signal) {
  const result = await tools.get(name).execute('test', input, signal);
  assert.equal(result.isError, undefined, JSON.stringify(result.details));
  return result.details;
}

test('tool catalog presents defaults, Office capabilities and symmetric incompatibilities', async () => {
  const response = GET(new Request('http://localhost/api/tools'));
  const { data: { items } } = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(items.filter(item => item.defaultSelected).map(item => item.id), ['read', 'edit', 'write', 'bash', 'generate_image', 'edit_image']);
  for (const id of ['docx_tool', 'xlsx_tool', 'pdf_tool']) assert.equal(items.find(item => item.id === id).available, true);
  const decision = items.find(item => item.kind === 'path_decision');
  assert.equal(decision.defaultSelected, false);
  assert.ok(decision.incompatibleWith.includes('bash'));
  assert.ok(items.find(item => item.id === 'bash').incompatibleWith.includes(decision.id));
  await assert.rejects(prepareToolRun({ enabledTools: ['bash'], decisionEnabled: true }, false, () => { throw Error('unexpected roots read'); }), { code: 'TOOL_CONFIGURATION_CONFLICT' });
  await assert.rejects(prepareToolRun({ enabledTools: [], decisionEnabled: true }, false, () => []), { code: 'PATH_RULES_UNAVAILABLE' });
  assert.deepEqual(await prepareToolRun({ enabledTools: [], decisionEnabled: false }, false, () => []), { enabledTools: [], checkPath: undefined, checkWritePath: undefined, guestBash: false });
});

test('Office ToolDefinitions create, edit and read document bytes under shared path checks', async t => {
  const { cwd, root, tools } = await setup(t);
  const docx = 'out/report.docx';
  await run(tools, 'docx_tool', { path: docx, operation: 'update_doc', content: '第一段', params: { mode: 'structured', level: 'Heading1' } });
  await run(tools, 'docx_tool', { path: docx, operation: 'update_doc', content: '左侧好右侧', params: { mode: 'replace', old_text: '第一段', style: { bold: true } } });
  await run(tools, 'docx_tool', { path: docx, operation: 'update_doc', content: '第二段' });
  const pixel = await require('sharp')({ create: { width: 2, height: 2, channels: 3, background: '#f00' } }).png().toBuffer();
  await fs.writeFile(join(cwd, 'image.png'), pixel);
  await run(tools, 'docx_tool', { path: 'copy.docx', source_path: docx, operation: 'update_doc', params: { mode: 'add_image', image_path: 'image.png' } });
  assert.deepEqual((await run(tools, 'docx_tool', { path: docx, operation: 'extract_text' })).data.blocks.map(block => block.text), ['左侧好右侧', '第二段']);
  assert.ok(Object.keys(require('fflate').unzipSync(await fs.readFile(join(cwd, 'copy.docx')))).some(name => /^word\/media\/.+\.png$/.test(name)));

  const xlsx = 'out/report.xlsx';
  await run(tools, 'xlsx_tool', { path: xlsx, operation: 'create_workbook', sheets: [{ name: '数据', rows: [['标题', 2]] }, { name: '保留', rows: [[true]] }] });
  assert.deepEqual((await run(tools, 'xlsx_tool', { path: xlsx, operation: 'list_worksheets' })).data.worksheets.map(sheet => sheet.name), ['数据', '保留']);
  assert.deepEqual((await run(tools, 'xlsx_tool', { path: xlsx, operation: 'get_columns' })).data.columns, ['标题', '2']);
  await run(tools, 'xlsx_tool', { path: xlsx, operation: 'update_cell', row: 3, col: 1, value: '标题补充' });
  assert.deepEqual((await run(tools, 'xlsx_tool', { path: xlsx, operation: 'find_text', search_text: '标题' })).data.matches, [{ row: 1, col: 1 }, { row: 3, col: 1 }]);
  await run(tools, 'xlsx_tool', { path: xlsx, operation: 'update_range', range: 'A2:B2', values: [[4, { formula: 'A2*2' }]] });
  const cells = (await run(tools, 'xlsx_tool', { path: xlsx, operation: 'get_range', range: 'A1:B2' })).data.values;
  assert.deepEqual(cells.map(row => row.map(cell => cell.value)), [['标题', 2], [4, null]]);
  assert.equal(cells[1][1].formula, 'A2*2');
  assert.equal((await run(tools, 'xlsx_tool', { path: xlsx, operation: 'get_cell', worksheet: '保留', row: 1, col: 1 })).data.cell.value, true);
  await run(tools, 'xlsx_tool', { path: 'copy.xlsx', source_path: xlsx, operation: 'save' });
  assert.equal((await tools.get('xlsx_tool').execute('bad', { path: xlsx, operation: 'create_workbook', sheets: [{ name: 'Sheet', rows: [] }] })).details.code, 'FILE_EXISTS');

  const pdf = 'out/report.pdf';
  await run(tools, 'pdf_tool', { path: pdf, operation: 'create_pdf', content: '中文文档验收' });
  assert.match((await run(tools, 'pdf_tool', { path: pdf, operation: 'extract_text' })).data.pages[0].text, /中文文档验收/);
  const withoutImages = await run(tools, 'pdf_tool', { path: pdf, operation: 'extract_images', output_dir: 'out/no-images' });
  assert.deepEqual(withoutImages.data.images, []);
  await assert.rejects(fs.stat(join(cwd, 'out', 'no-images')), { code: 'ENOENT' });
  const PDF = require('pdfkit');
  const imagePdf = new PDF();
  const chunks = [];
  const complete = new Promise(resolve => { imagePdf.on('data', chunk => chunks.push(chunk)); imagePdf.on('end', resolve); });
  const firstImage = imagePdf.openImage(pixel);
  const distinctImage = imagePdf.openImage(pixel);
  imagePdf.image(firstImage, 20, 30).image(firstImage, 40, 50).addPage().image(firstImage, 20, 30).image(distinctImage, 80, 90).end();
  await complete;
  await fs.writeFile(join(cwd, 'image.pdf'), Buffer.concat(chunks));
  const extracted = (await run(tools, 'pdf_tool', { path: 'image.pdf', operation: 'extract_images', output_dir: 'chosen' })).data.images;
  assert.equal(extracted.length, 2);
  assert.match(extracted[0].path, /^chosen\/pdf-images-/);
  assert.deepEqual(extracted[0].pages, [1, 2]);
  assert.deepEqual(extracted[1].pages, [2]);
  assert.equal((await require('sharp')(join(cwd, extracted[0].path)).metadata()).width, 2);

  const denied = await tools.get('pdf_tool').execute('outside', { path: join(root, 'outside.pdf'), operation: 'create_pdf', content: 'blocked' });
  assert.equal(denied.isError, true);
  assert.equal(denied.details.code, 'TOOL_DECISION_DENIED');
  await assert.rejects(fs.stat(join(root, 'outside.pdf')), { code: 'ENOENT' });
  const cancelled = await tools.get('pdf_tool').execute('cancel', { path: 'cancel.pdf', operation: 'create_pdf', content: 'blocked' }, AbortSignal.abort());
  assert.equal(cancelled.details.code, 'EXECUTION_CANCELLED');
  assert.ok(!(await fs.readdir(join(cwd, 'out'))).some(name => name.startsWith('.pi-')));
});

test('a later path refusal leaves the editable source untouched and creates no output', async t => {
  const { cwd, root, tools } = await setup(t);
  const path = 'source.docx';
  await run(tools, 'docx_tool', { path, operation: 'update_doc', content: '原文' });
  const original = await fs.readFile(join(cwd, path));
  const staged = new Map();
  registerDocumentTools({ registerTool: tool => staged.set(tool.name, tool) }, cwd, join(root, 'immutable'), async paths => {
    const temporary = paths.find(path => path.includes('.pi-document-'));
    return temporary ? { allowed: false, code: 'PATH_DENIED', path: temporary, description: '此临时位置不允许写入' } : { allowed: true };
  });
  const result = await staged.get('docx_tool').execute('staged', { path, operation: 'update_doc', content: '不会追加' });
  assert.equal(result.isError, true);
  assert.equal(result.details.code, 'TOOL_DECISION_DENIED');
  assert.deepEqual(await fs.readFile(join(cwd, path)), original);
  assert.deepEqual(await fs.readdir(cwd), [path]);
  const malformed = await tools.get('pdf_tool').execute('invalid', { path: 'source.pdf', operation: 'extract_images' });
  assert.equal(malformed.details.code, 'INVALID_INPUT');
});
