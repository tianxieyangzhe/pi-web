const { parentPort } = require('node:worker_threads');
const { randomUUID } = require('node:crypto');
const { dirname, join, sep } = require('node:path');
const { Unzip, UnzipInflate, zipSync, strFromU8, strToU8 } = require('fflate');
const { DOMParser } = require('linkedom');

const fileLimit = 50_000_000;
class DocumentFailure extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const fail = (code, message) => { throw new DocumentFailure(code, message); };
const xml = bytes => {
  const text = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('UNSUPPORTED_FEATURE', '不支持带 DTD 或实体声明的 XML');
  return new DOMParser().parseFromString(text, 'text/xml');
};
const tags = (node, name) => Array.from(node.getElementsByTagName(name));
const children = (node, name) => Array.from(node.children).filter(child => child.tagName === name);
const textOf = node => tags(node, 'w:t').map(part => part.textContent).join('');

function unpack(bytes) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) fail('DOCUMENT_ENCRYPTED', '不支持加密的 Office 文件');
  const entries = Object.create(null);
  const seen = new Set();
  let total = 0;
  const unzip = new Unzip(file => {
    if (seen.size >= 10000) fail('LIMIT_EXCEEDED', 'ZIP 条目过多');
    if (seen.has(file.name) || /[\\:\0]|^\/|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/.test(file.name)) fail('DOCUMENT_INVALID', 'ZIP 条目重复或路径非法');
    seen.add(file.name);
    const chunks = [];
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      total += chunk.length;
      if (total > fileLimit) fail('LIMIT_EXCEEDED', 'ZIP 展开超过 50 MB');
      chunks.push(chunk);
      if (final) entries[file.name] = Buffer.concat(chunks);
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  for (let offset = 0; offset < bytes.length; offset += 16384) unzip.push(bytes.subarray(offset, offset + 16384), offset + 16384 >= bytes.length);
  if (!entries['[Content_Types].xml']) fail('DOCUMENT_INVALID', '缺少 Office 内容类型');
  for (const [name, contents] of Object.entries(entries)) {
    if (/\.(?:xml|rels)$/i.test(name) && /<!DOCTYPE|<!ENTITY/i.test(strFromU8(contents))) fail('UNSUPPORTED_FEATURE', '不支持带 DTD 或实体声明的 XML');
  }
  return entries;
}

async function word(input, bytes, image) {
  const parts = bytes && unpack(bytes);
  if (parts && !parts['word/document.xml']) fail('DOCUMENT_INVALID', '缺少 Word 正文');
  const document = parts && xml(parts['word/document.xml']);
  const body = document && tags(document, 'w:body')[0];
  if (document && !body) fail('DOCUMENT_INVALID', '缺少 Word 正文');
  if (input.operation === 'extract_text') {
    const blocks = [];
    for (const node of body.children) {
      if (node.tagName === 'w:p') {
        const level = /^Heading([1-6])$/.exec(tags(node, 'w:pStyle')[0]?.getAttribute('w:val') ?? '');
        blocks.push(level ? { type: 'heading', level: Number(level[1]), text: textOf(node) } : { type: 'paragraph', text: textOf(node) });
      } else if (node.tagName === 'w:tbl') {
        blocks.push({ type: 'table', rows: children(node, 'w:tr').map(row => children(row, 'w:tc').map(cell => children(cell, 'w:p').map(textOf).join('\n'))) });
      }
    }
    return { data: { blocks }, notice: ['仅投影正文段落和表格，省略页眉页脚、批注、文本框及其他结构。'] };
  }
  const mode = input.params?.mode ?? 'append';
  const style = input.params?.style ?? {};
  const { Document, Packer, Paragraph, TextRun, ImageRun } = require('docx');
  const runStyle = { bold: style.bold, italics: style.italic, underline: style.underline === undefined ? undefined : { type: style.underline ? 'single' : 'none' }, size: style.size && style.size * 2, color: style.color };
  if (body && (Object.keys(parts).some(name => /^_xmlsignatures\/|^word\/(?:embeddings\/|vbaProject\.)/i.test(name)) ||
    ['w:ins', 'w:del', 'w:fldChar', 'w:fldSimple', 'w:object'].some(tag => tags(body, tag).length))) {
    fail('UNSUPPORTED_FEATURE', '文档含修订、域、签名、宏或嵌入对象');
  }
  if (mode === 'replace') {
    const matches = [];
    for (const paragraph of tags(body, 'w:p')) {
      const nodes = tags(paragraph, 'w:t');
      const text = textOf(paragraph);
      const old = input.params.old_text;
      for (let start = text.indexOf(old); start !== -1; start = text.indexOf(old, start + 1)) {
        matches.push({ paragraph, nodes, start, end: start + old.length });
        if (matches.length > 1) fail('EDIT_TARGET_AMBIGUOUS', '替换文本出现多次');
      }
    }
    if (!matches.length) fail('EDIT_TARGET_NOT_FOUND', '没有找到要替换的文本');
    const { paragraph, nodes, start, end } = matches[0];
    if (!nodes.every(node => node.parentNode.tagName === 'w:r' && node.parentNode.parentNode === paragraph) ||
      ['w:tab', 'w:br', 'w:drawing', 'w:hyperlink'].some(tag => tags(paragraph, tag).length)) fail('UNSUPPORTED_FEATURE', '无法安全替换该段落');
    let offset = 0;
    for (const node of nodes) {
      const text = node.textContent;
      const next = offset + text.length;
      if (offset < end && next > start) {
        const before = text.slice(0, Math.max(0, start - offset));
        const after = text.slice(Math.min(text.length, end - offset));
        const replacement = offset <= start ? input.content : '';
        node.setAttribute('xml:space', 'preserve');
        if (replacement && Object.keys(style).some(key => key !== 'alignment')) {
          const originalRun = node.parentNode;
          if (children(originalRun, 'w:t').length !== 1 || Array.from(originalRun.children).some(child => !['w:t', 'w:rPr'].includes(child.tagName))) fail('UNSUPPORTED_FEATURE', '无法安全分割带样式的文字');
          const styledRun = originalRun.cloneNode(true);
          const styledText = children(styledRun, 'w:t')[0];
          styledText.textContent = replacement;
          let properties = children(styledRun, 'w:rPr')[0];
          if (!properties) { properties = document.createElement('w:rPr'); styledRun.prepend(properties); }
          for (const [tag, value] of Object.entries({ b: style.bold, i: style.italic, u: style.underline === undefined ? undefined : style.underline ? 'single' : 'none', sz: runStyle.size, color: style.color })) {
            if (value === undefined) continue;
            let property = children(properties, `w:${tag}`)[0];
            if (!property) { property = document.createElement(`w:${tag}`); properties.appendChild(property); }
            property.setAttribute('w:val', typeof value === 'boolean' ? String(Number(value)) : String(value));
          }
          node.textContent = before;
          originalRun.after(styledRun);
          if (after) { const suffix = originalRun.cloneNode(true); children(suffix, 'w:t')[0].textContent = after; styledRun.after(suffix); }
        } else node.textContent = before + replacement + after;
      }
      offset = next;
    }
    if (style.alignment) {
      let properties = children(paragraph, 'w:pPr')[0];
      if (!properties) { properties = document.createElement('w:pPr'); paragraph.prepend(properties); }
      let alignment = children(properties, 'w:jc')[0];
      if (!alignment) { alignment = document.createElement('w:jc'); properties.appendChild(alignment); }
      alignment.setAttribute('w:val', style.alignment === 'justified' ? 'both' : style.alignment);
    }
  } else {
    const paragraphs = [];
    if (mode === 'add_image') {
      const metadata = await require('sharp')(image, { limitInputPixels: 20_000_000 }).metadata();
      if (!['png', 'jpeg'].includes(metadata.format)) fail('UNSUPPORTED_FEATURE', '仅支持 PNG 或 JPEG 插图');
      const width = input.params.width ?? (input.params.height ? Math.round(metadata.width * input.params.height / metadata.height) : metadata.width);
      const height = input.params.height ?? (input.params.width ? Math.round(metadata.height * input.params.width / metadata.width) : metadata.height);
      if (width < 1 || height < 1 || width > 4096 || height > 4096) fail('LIMIT_EXCEEDED', '插图宽度或高度超过限制');
      paragraphs.push(new Paragraph({ children: [new ImageRun({ type: metadata.format === 'jpeg' ? 'jpg' : 'png', data: image, transformation: { width, height } })] }));
    }
    if (input.content) for (const line of input.content.split(/\r?\n/)) {
      paragraphs.push(new Paragraph({ heading: mode === 'structured' ? input.params.level : undefined, alignment: style.alignment === 'justified' ? 'both' : style.alignment, children: [new TextRun({ ...runStyle, text: line })] }));
    }
    const generated = await Packer.toBuffer(new Document({ sections: [{ children: paragraphs }] }));
    if (!parts) return { data: { mode, created: true }, bytes: generated };
    const fragment = unpack(generated);
    const fragmentBody = tags(xml(fragment['word/document.xml']), 'w:body')[0];
    if (mode === 'add_image') {
      const media = Object.keys(fragment).find(name => name.startsWith('word/media/') && !name.endsWith('/'));
      const embed = tags(fragmentBody, 'a:blip')[0];
      const relPath = 'word/_rels/document.xml.rels';
      const rels = xml(parts[relPath] ?? strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'));
      const id = `rId${randomUUID().replaceAll('-', '')}`;
      const extension = media.split('.').at(-1);
      const target = `media/${id}.${extension}`;
      const rel = rels.createElement('Relationship');
      rel.setAttribute('Id', id);
      rel.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image');
      rel.setAttribute('Target', target);
      rels.documentElement.appendChild(rel);
      parts[relPath] = strToU8(rels.toString());
      parts[`word/${target}`] = fragment[media];
      const contentTypes = xml(parts['[Content_Types].xml']);
      if (!tags(contentTypes, 'Default').some(node => node.getAttribute('Extension') === extension)) {
        const type = contentTypes.createElement('Default');
        type.setAttribute('Extension', extension);
        type.setAttribute('ContentType', extension === 'png' ? 'image/png' : 'image/jpeg');
        contentTypes.documentElement.appendChild(type);
        parts['[Content_Types].xml'] = strToU8(contentTypes.toString());
      }
      embed.setAttribute('r:embed', id);
      const ids = tags(body, 'wp:docPr').map(node => Number(node.getAttribute('id')) || 0);
      tags(fragmentBody, 'wp:docPr')[0].setAttribute('id', String(Math.max(0, ...ids) + 1));
    }
    const namespaces = xml(fragment['word/document.xml']).documentElement.attributes;
    for (const attr of namespaces) if (attr.name.startsWith('xmlns:') && !document.documentElement.hasAttribute(attr.name)) document.documentElement.setAttribute(attr.name, attr.value);
    const section = children(body, 'w:sectPr')[0] ?? null;
    for (const node of children(fragmentBody, 'w:p')) body.insertBefore(document.importNode(node, true), section);
  }
  parts['word/document.xml'] = strToU8(document.toString());
  return { data: { mode, created: Boolean(input.source_path) }, bytes: zipSync(parts) };
}

function cellResult(value, notice) {
  const formula = value && typeof value === 'object' && !Array.isArray(value) && ('formula' in value || 'sharedFormula' in value) ? value : null;
  const cached = formula ? formula.result : value;
  let type = cached == null ? 'empty' : typeof cached;
  let result = cached ?? null;
  if (cached instanceof Date) { type = 'date'; result = cached.toISOString(); }
  else if (cached?.error) { type = 'error'; result = cached.error; }
  else if (type === 'object') {
    notice.add('部分单元格使用已存显示文本。');
    type = 'string'; result = cached.text ?? cached.richText?.map(run => run.text).join('') ?? String(cached);
  }
  return { type, value: result, formula: formula?.formula ?? null };
}

function cellRange(range) {
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/i.exec(range);
  if (!match) fail('INVALID_INPUT', '请输入单个 A1 矩形区域');
  const col = letters => [...letters.toUpperCase()].reduce((value, char) => value * 26 + char.charCodeAt(0) - 64, 0);
  const bounds = [Number(match[2]), col(match[1]), Number(match[4] ?? match[2]), col(match[3] ?? match[1])];
  const [top, left, bottom, right] = bounds;
  if (bottom < top || right < left || bottom > 1048576 || right > 16384) fail('INVALID_INPUT', '工作表范围无效');
  if ((bottom - top + 1) * (right - left + 1) > 100000) fail('LIMIT_EXCEEDED', '区域超过 100000 格');
  return bounds;
}

async function spreadsheet(input, bytes) {
  const { Workbook } = require('exceljs');
  const workbook = new Workbook();
  const operation = input.operation;
  const writes = ['create_workbook', 'update_cell', 'update_range', 'save'].includes(operation);
  const notice = new Set();
  if (bytes) {
    const parts = unpack(bytes);
    if (!parts['xl/workbook.xml']) fail('DOCUMENT_INVALID', '缺少 Excel 工作簿');
    const standard = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:app|core)\.xml|xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|theme\/theme\d+\.xml|worksheets\/sheet\d+\.xml))$/;
    // ExcelJS emits these two empty style defaults even for a plain workbook.
    const defaultStyleExtensions = '<extLst>' +
      '<ext uri="{EB79DEF2-80B8-43e5-95BD-54CBDDF9020C}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:slicerStyles defaultSlicerStyle="SlicerStyleLight1"/></ext>' +
      '<ext uri="{9260A510-F301-46a8-8635-F512D64BE5F5}" xmlns:x15="http://schemas.microsoft.com/office/spreadsheetml/2010/11/main"><x15:timelineStyles defaultTimelineStyle="TimeSlicerStyleLight1"/></ext></extLst>';
    const unsupported = Object.entries(parts).some(([name, value]) => {
      if (!name.endsWith('/') && !standard.test(name)) return true;
      if (!name.startsWith('xl/') || !name.endsWith('.xml')) return false;
      const text = strFromU8(value);
      return /<(?:[\w]+:)?(?:extLst|AlternateContent|externalReferences|pivotTableParts)\b/.test(name === 'xl/styles.xml' ? text.replace(defaultStyleExtensions, '') : text);
    });
    if (unsupported && writes) fail('UNSUPPORTED_FEATURE', '工作簿包含无法保证保留的结构');
    if (unsupported) notice.add('仅读取支持的工作表和单元格结构。');
    // Parse the same entries the streaming size check inspected.
    await workbook.xlsx.load(zipSync(parts));
  }
  let data;
  if (operation === 'create_workbook') {
    let count = 0;
    const names = new Set();
    for (const { name, rows } of input.sheets) {
      if (/[\\/?*\[\]:]|^'|'$/.test(name) || names.has(name.toLowerCase()) || name.toLowerCase() === 'history') fail('INVALID_INPUT', '工作表名称无效或重复');
      if (rows.some(row => row.length !== rows[0].length)) fail('INVALID_INPUT', '工作表数据应为矩形');
      count += rows.length * (rows[0]?.length ?? 0);
      if (count > 100000) fail('LIMIT_EXCEEDED', '工作簿超过 100000 个输入单元格');
      names.add(name.toLowerCase());
      workbook.addWorksheet(name).addRows(rows);
    }
    data = { worksheets: workbook.worksheets.map(sheet => sheet.name) };
  } else if (operation === 'list_worksheets') {
    data = { worksheets: workbook.worksheets.map((sheet, index) => ({ name: sheet.name, index, row_count: sheet.rowCount, column_count: sheet.columnCount })) };
  } else if (operation === 'save') {
    data = { worksheet: null, updated_cells: 0 };
  } else {
    const sheet = input.worksheet === undefined ? workbook.worksheets[0] : workbook.getWorksheet(input.worksheet);
    if (!sheet) fail('WORKSHEET_NOT_FOUND', '工作表不存在');
    const worksheet = sheet.name;
    const cell = (row, col) => sheet.findRow(row)?.findCell(col);
    const readCell = (row, col) => {
      const existing = cell(row, col);
      const result = cellResult(existing?.value, notice);
      if (existing?.formula) result.formula = existing.formula;
      return result;
    };
    switch (operation) {
      case 'get_columns': data = { worksheet, columns: Array.from({ length: sheet.columnCount }, (_, index) => cell(1, index + 1)?.text ?? '') }; break;
      case 'get_cell': data = { worksheet, row: input.row, col: input.col, cell: readCell(input.row, input.col) }; break;
      case 'find_text': {
        const matches = [];
        const compare = value => input.case_sensitive ? value : value.toLowerCase();
        const query = compare(input.search_text);
        sheet.eachRow((row, rowNumber) => row.eachCell((value, col) => {
          if (compare(value.text).includes(query)) matches.push({ row: rowNumber, col });
          if (matches.length > 10000) fail('LIMIT_EXCEEDED', '匹配超过 10000 格');
        }));
        data = { worksheet, matches }; break;
      }
      case 'update_cell': {
        if (cell(input.row, input.col)?.isMerged) fail('UNSUPPORTED_FEATURE', '此操作无法更新合并单元格');
        sheet.getCell(input.row, input.col).value = input.value;
        data = { worksheet, updated_cells: 1 }; break;
      }
      case 'get_range':
      case 'update_range': {
        const [top, left, bottom, right] = cellRange(input.range);
        const height = bottom - top + 1, width = right - left + 1;
        if (operation === 'get_range') {
          data = { worksheet, range: input.range.toUpperCase(), values: Array.from({ length: height }, (_, row) => Array.from({ length: width }, (_, col) => readCell(row + top, col + left))) };
        } else {
          if (input.values.length !== height || input.values.some(row => row.length !== width)) fail('INVALID_INPUT', '数据尺寸与 A1 范围不一致');
          input.values.forEach((row, rowIndex) => row.forEach((value, colIndex) => {
            const target = sheet.getCell(rowIndex + top, colIndex + left);
            if (target.isMerged) fail('UNSUPPORTED_FEATURE', '此操作无法更新合并单元格');
            target.value = value;
          }));
          data = { worksheet, updated_cells: height * width };
        }
        break;
      }
    }
  }
  return { data, notice: [...notice], ...(writes ? { bytes: await workbook.xlsx.writeBuffer() } : {}) };
}

async function pdf(input, bytes, font) {
  if (input.operation === 'create_pdf') {
    const PDFDocument = require('pdfkit');
    const options = input.params ?? {};
    const document = new PDFDocument({ font, size: options.page_size ?? 'A4', margin: options.margin ?? 36, info: { Title: options.title ?? '' } });
    const chunks = [];
    let size = 0, pageCount = 1;
    const done = new Promise((resolve, reject) => {
      document.on('pageAdded', () => { pageCount++; });
      document.on('data', chunk => {
        size += chunk.length;
        if (size > fileLimit) document.destroy(new DocumentFailure('LIMIT_EXCEEDED', 'PDF 超过 50 MB'));
        else chunks.push(chunk);
      });
      document.on('error', reject);
      document.on('end', () => resolve(Buffer.concat(chunks)));
    });
    document.fontSize(options.font_size ?? 12);
    for (const character of input.content) {
      if (!/\s/u.test(character) && !document._font.font.hasGlyphForCodePoint(character.codePointAt(0))) fail('UNSUPPORTED_FEATURE', '固定字体缺少正文所需字符');
    }
    document.text(input.content);
    document.end();
    return { data: { page_count: pageCount }, bytes: await done };
  }
  const { getDocument, OPS, ImageKind } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const resources = dirname(require.resolve('pdfjs-dist/package.json'));
  const loading = getDocument({
    data: new Uint8Array(bytes), useSystemFonts: false, stopAtErrors: true, maxImageSize: 20_000_000,
    cMapUrl: join(resources, 'cmaps') + sep, cMapPacked: true,
    standardFontDataUrl: join(resources, 'standard_fonts') + sep,
    wasmUrl: join(resources, 'wasm') + sep, iccUrl: join(resources, 'iccs') + sep,
  });
  try {
    const document = await loading.promise;
    if (document.numPages > 200) fail('LIMIT_EXCEEDED', 'PDF 超过 200 页');
    const pages = [], images = new Map(), objectImages = new Map(), notice = [];
    let size = 0, resultSize = 0;
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      if (input.operation === 'extract_text') {
        const { items } = await page.getTextContent();
        const text = items.map(item => (item.str ?? '') + (item.hasEOL ? '\n' : '')).join('');
        resultSize += Buffer.byteLength(text);
        if (resultSize > 512 * 1024) fail('LIMIT_EXCEEDED', 'PDF 文本超过结果限额');
        if (!text.trim()) notice.push(`第 ${number} 页没有可提取文本。`);
        pages.push({ page: number, text });
      } else {
        const list = await page.getOperatorList();
        for (const [index, op] of list.fnArray.entries()) {
          if ([OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintInlineImageXObjectGroup, OPS.paintSolidColorImageMask].includes(op)) fail('UNSUPPORTED_FEATURE', '不支持此 PDF 图片或蒙版结构');
          if (![OPS.paintImageXObject, OPS.paintImageXObjectRepeat, OPS.paintInlineImageXObject].includes(op)) continue;
          const source = list.argsArray[index][0];
          const objectId = typeof source === 'string' ? (source.startsWith('g_') ? source : `${number}:${source}`) : null;
          const known = objectId && objectImages.get(objectId);
          if (known) { if (!known.pages.includes(number)) known.pages.push(number); continue; }
          const image = typeof source === 'string' ? await new Promise(resolve => (source.startsWith('g_') ? page.commonObjs : page.objs).get(source, resolve)) : source;
          if (!image?.data) fail('UNSUPPORTED_FEATURE', '图片无法转换为栅格数据');
          const { width, height, kind } = image;
          if (width * height > 20_000_000) fail('LIMIT_EXCEEDED', '图片像素超过限制');
          let raw = image.data, channels = 0;
          if (kind === ImageKind.RGB_24BPP) channels = 3;
          else if (kind === ImageKind.RGBA_32BPP) channels = 4;
          else if (kind === ImageKind.GRAYSCALE_1BPP) {
            channels = 1; raw = Buffer.alloc(width * height);
            const stride = Math.ceil(width / 8);
            for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw[y * width + x] = (image.data[y * stride + (x >> 3)] & (128 >> (x % 8))) ? 255 : 0;
          } else fail('UNSUPPORTED_FEATURE', '不支持的 PDF 图片编码');
          const reference = image.ref;
          const identity = typeof reference === 'string' ? `ref:${reference}` : objectId ?? Symbol();
          let decoded = images.get(identity);
          if (!decoded) {
            if (images.size >= 100) fail('LIMIT_EXCEEDED', '图片超过 100 张');
            const output = await require('sharp')(raw, { raw: { width, height, channels } }).png().toBuffer();
            size += output.length;
            if (size > fileLimit) fail('LIMIT_EXCEEDED', '图片输出超过 50 MB');
            decoded = { width, height, bytes: output, pages: [] }; images.set(identity, decoded);
          }
          if (objectId) objectImages.set(objectId, decoded);
          if (!decoded.pages.includes(number)) decoded.pages.push(number);
        }
      }
      page.cleanup();
    }
    return input.operation === 'extract_text' ? { data: { pages }, notice } : { images: [...images.values()] };
  } finally { await loading.destroy(); }
}

parentPort.once('message', async ({ format, input, bytes, image, font, validate }) => {
  try {
    const source = bytes && Buffer.from(bytes);
    if (validate) {
      if (format === 'docx') await word({ operation: 'extract_text' }, source);
      if (format === 'xlsx') await spreadsheet({ operation: 'list_worksheets' }, source);
      if (format === 'pdf') { const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs'); const loading = getDocument({ data: new Uint8Array(source) }); try { await loading.promise; } finally { await loading.destroy(); } }
      parentPort.postMessage({ result: {} }); return;
    }
    const result = format === 'docx' ? await word(input, source, image && Buffer.from(image)) : format === 'xlsx' ? await spreadsheet(input, source) : await pdf(input, source, font && Buffer.from(font));
    if (result.bytes?.length > fileLimit) fail('LIMIT_EXCEEDED', '最终文件超过 50 MB');
    parentPort.postMessage({ result });
  } catch (error) {
    const code = error.name === 'PasswordException' ? 'DOCUMENT_ENCRYPTED'
      : /Image exceeded maximum allowed size/.test(error.message) ? 'LIMIT_EXCEEDED'
      : ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ERR_DLOPEN_FAILED'].includes(error.code) ? 'ENGINE_UNAVAILABLE'
      : error instanceof DocumentFailure ? error.code : 'DOCUMENT_INVALID';
    const description = code === 'LIMIT_EXCEEDED' && !error.code ? '图片像素超过限制'
      : code === 'ENGINE_UNAVAILABLE' ? '文档引擎依赖不可用'
      : code === 'DOCUMENT_ENCRYPTED' ? '不支持加密文档'
      : error instanceof DocumentFailure ? error.message : '无法安全解析或生成文档';
    parentPort.postMessage({ error: { code, description } });
  }
});
