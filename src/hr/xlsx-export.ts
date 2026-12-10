import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import archiver from "archiver";

export const MAX_EXCEL_ROWS = 200_000;
const MAX_CELL_LENGTH = 32_767;
const SHEET_CHUNK_LENGTH = 64 * 1024;

export class ExportContentError extends Error {}

export interface ExportColumn {
  id: string;
  label: string;
  dataType: string;
}

const workbookEntries = {
  "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
  "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
  "xl/workbook.xml": '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="查询结果" sheetId="1" r:id="rId1"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
};

function columnReference(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

function xmlText(value: string): string {
  if (value.length > MAX_CELL_LENGTH) {
    throw new ExportContentError("存在超过 Excel 单元格长度上限的值，请减少导出字段后重试。");
  }

  return value
    .replace(/_x[a-f0-9]{4}_/giu, (match) => "_x005F_" + match.slice(1))
    .replace(/[\x00-\x08\x0a-\x1f\ufffe\uffff]/gu, (character) =>
      character === "\n" ? character : "_x" + character.charCodeAt(0).toString(16).padStart(4, "0") + "_",
    )
    .replace(/[&<>]/gu, (character) => character === "&" ? "&amp;" : character === "<" ? "&lt;" : "&gt;");
}

function textValue(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return value.toString("base64");
  if (typeof value === "object") {
    throw new ExportContentError("结果包含 Excel 导出不支持的数据类型，请减少导出字段。");
  }
  return String(value);
}

function cell(reference: string, value: unknown): string {
  if (value == null) return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    return `<c r="${reference}"><v>${value}</v></c>`;
  }
  if (typeof value === "boolean") {
    return `<c r="${reference}" t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  // Inline text preserves leading zeroes and treats strings beginning with "=" as text.
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlText(textValue(value))}</t></is></c>`;
}

export async function writeExportWorkbook(
  path: string,
  columns: readonly ExportColumn[],
  rows: AsyncIterable<Record<string, unknown>>,
): Promise<number> {
  if (!columns.length || columns.length > 16_384) {
    throw new ExportContentError("导出字段数量超出 Excel 支持范围，请重新选择字段。");
  }

  const references = columns.map((_, index) => columnReference(index));
  let rowCount = 0;
  async function* worksheet() {
    yield '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
    yield `<row r="1">${columns.map((column, index) => cell(references[index] + "1", column.label)).join("")}</row>`;
    let chunk = "";
    for await (const row of rows) {
      if (++rowCount > MAX_EXCEL_ROWS) {
        throw new ExportContentError("查询结果超过 200,000 行，请缩小筛选范围后重新导出。");
      }
      const excelRow = rowCount + 1;
      const values = columns.map((column, index) => cell(references[index] + String(excelRow), row[column.id]));
      chunk += `<row r="${excelRow}">${values.join("")}</row>`;
      if (chunk.length >= SHEET_CHUNK_LENGTH) {
        yield chunk;
        chunk = "";
      }
    }
    yield chunk + "</sheetData></worksheet>";
  }

  const sheet = Readable.from(worksheet(), { objectMode: false, highWaterMark: 64 * 1024 });
  const zip = archiver("zip", { zlib: { level: 3 } });
  const write = pipeline(zip, createWriteStream(path, { flags: "wx", mode: 0o600 }));
  sheet.on("error", (error) => zip.destroy(error));
  try {
    for (const [name, xml] of Object.entries(workbookEntries)) {
      zip.append(xml, { name });
    }
    zip.append(sheet, { name: "xl/worksheets/sheet1.xml" });
    await Promise.all([zip.finalize(), write]);
    return rowCount;
  } catch (error) {
    sheet.destroy();
    zip.destroy();
    await write.catch(() => undefined);
    throw error;
  }
}
