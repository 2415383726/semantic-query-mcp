import { App } from "@modelcontextprotocol/ext-apps";
import { drawChart, formatShare, formatValue, pieColor, pieShares } from "./chart.js";
import type { ChartData, ChartDisplay } from "./chart.js";

type Display = "table" | ChartDisplay;
interface TableData {
  columns: { id: string; label: string }[];
  rows: Record<string, unknown>[];
  nextCursor?: string;
  warning?: string;
}

const viewChoice = document.getElementById("view-choice")!;
const selector = document.querySelector<HTMLSelectElement>("#display")!;
const status = document.getElementById("status")!;
const retry = document.querySelector<HTMLButtonElement>("#retry")!;
const tableView = document.getElementById("table-view")!;
const table = document.querySelector<HTMLTableElement>("#results")!;
const pageLabel = document.getElementById("page-label")!;
const previous = document.querySelector<HTMLButtonElement>("#previous")!;
const next = document.querySelector<HTMLButtonElement>("#next")!;
const chartView = document.getElementById("chart-view")!;
const chart = document.querySelector<HTMLCanvasElement>("#chart")!;
const chartHeading = document.getElementById("chart-heading")!;
const chartLegend = document.getElementById("chart-legend")!;
const chartDetails = document.querySelector<HTMLDetailsElement>("#chart-details")!;
const chartValues = document.querySelector<HTMLTableElement>("#chart-values")!;
const app = new App({ name: "HR 查询结果", version: "0.2.0" }, {}, { autoResize: true });

let queryRef: string | undefined;
let display: Display = "table";
let pageNumber = 0;
let pageCursors: (string | undefined)[] = [undefined];
let nextCursor: string | undefined;
let drawState: { display: ChartDisplay; data: ChartData } | undefined;
let requestVersion = 0;
let retryRequest: (() => void) | undefined;

function isDisplay(value: unknown): value is Display {
  return value === "table" || value === "line" || value === "pie" || value === "bar";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTable(value: unknown): TableData | undefined {
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return;
  const columns = value.columns.filter((entry) => isRecord(entry) && typeof entry.id === "string" && typeof entry.label === "string");
  if (columns.length !== value.columns.length || !value.rows.every(isRecord)) return;
  return {
    columns: columns as TableData["columns"],
    rows: value.rows,
    nextCursor: typeof value.nextCursor === "string" ? value.nextCursor : undefined,
    warning: typeof value.warning === "string" ? value.warning : undefined,
  };
}

function readChart(value: unknown): ChartData | undefined {
  if (!isRecord(value) || typeof value.valueLabel !== "string" || !Array.isArray(value.points)) return;
  if (!value.points.every((entry) => isRecord(entry) && typeof entry.label === "string" &&
      typeof entry.value === "number" && Number.isFinite(entry.value))) return;
  return { points: value.points, valueLabel: value.valueLabel };
}

function clearResults() {
  tableView.hidden = true;
  chartView.hidden = true;
  table.tHead!.replaceChildren();
  table.tBodies[0]!.replaceChildren();
  chartValues.tHead!.replaceChildren();
  chartValues.tBodies[0]!.replaceChildren();
  chartLegend.replaceChildren();
  drawState = undefined;
  chart.width = 0;
  chart.height = 0;
  nextCursor = undefined;
  previous.disabled = true;
  next.disabled = true;
}

function showStatus(message: string, retryAction?: () => void) {
  status.textContent = message;
  status.hidden = !message;
  retry.hidden = retryAction === undefined;
  retryRequest = retryAction;
}

function renderTable(target: HTMLTableElement, labels: readonly string[], rows: readonly (readonly unknown[])[]) {
  const heading = document.createElement("tr");
  for (const label of labels) {
    const header = document.createElement("th");
    header.scope = "col";
    header.textContent = label;
    heading.append(header);
  }
  target.tHead!.replaceChildren(heading);
  target.tBodies[0]!.replaceChildren(...rows.map((row) => {
    const tr = document.createElement("tr");
    for (const value of row) {
      const td = document.createElement("td");
      if (typeof value === "number") {
        td.className = "number";
        td.textContent = formatValue(value);
      } else td.textContent = typeof value === "string" ? value : value === true ? "是" : value === false ? "否" : "—";
      tr.append(td);
    }
    return tr;
  }));
}

function presentPage(data: TableData, index: number, cursor?: string) {
  const { columns, rows } = data;
  renderTable(table, columns.map(({ label }) => label), rows.map((row) => columns.map(({ id }) => row[id])));
  tableView.hidden = false;
  table.hidden = rows.length === 0;
  pageNumber = index;
  pageCursors = [...pageCursors.slice(0, index), cursor];
  nextCursor = data.nextCursor;
  previous.disabled = index === 0;
  next.disabled = !nextCursor;
  pageLabel.textContent = `第 ${index + 1} 页 · ${rows.length} 行`;
  showStatus(data.warning ?? (rows.length === 0 ? "没有符合条件的记录。" : ""));
}

function redraw() {
  if (!drawState) return;
  const { display: style, data } = drawState;
  const drawn = drawChart(chart, style, data.points);
  if (!drawn) chartDetails.open = true;
}

function presentChart(style: ChartDisplay, data: ChartData) {
  if (data.points.length === 0) {
    showStatus("没有可绘制的统计结果。");
    return;
  }
  const shares = style === "pie" ? pieShares(data.points) : [];
  if (style === "pie" && shares.length === 0) {
    showStatus("饼图需要非负统计值，且至少一个值大于零。");
    return;
  }
  chartHeading.textContent = data.valueLabel;
  const rows = data.points.map(({ label, value }, index) => {
    const share = shares[index];
    return share === undefined ? [label, value] : [label, value, formatShare(share)];
  });
  const headings = shares.length ? ["分组", data.valueLabel, "占比"] : ["分组", data.valueLabel];
  renderTable(chartValues, headings, rows);
  chartDetails.open = false;
  chartLegend.hidden = style !== "pie";
  if (style === "pie") {
    chartLegend.replaceChildren(...data.points.map(({ label, value }, index) => {
      const item = document.createElement("li");
      const key = document.createElement("span");
      key.className = "slice-key";
      key.style.backgroundColor = pieColor(index);
      key.textContent = String(index + 1);
      key.setAttribute("aria-hidden", "true");
      item.append(key, document.createTextNode(`${label} · ${formatValue(value)} · ${formatShare(shares[index]!)}`));
      return item;
    }));
  }
  chartView.hidden = false;
  drawState = { display: style, data };
  redraw();
  showStatus("");
}

async function load(style: Display, index = 0, cursor?: string, focusPage?: HTMLButtonElement) {
  if (!queryRef) return;
  const current = ++requestVersion;
  const reference = queryRef;
  clearResults();
  showStatus("正在读取查询结果…");
  try {
    const result = await app.callServerTool({
      name: "hr_read_visualization",
      arguments: { queryRef: reference, display: style, ...(cursor ? { cursor } : {}) },
    });
    if (current !== requestVersion) return;
    if (result.isError) {
      const detail = result.content.find((item) => item.type === "text");
      showStatus(detail?.text || "查询结果已不可用，请在对话中重新查询。", () => { void load(style, index, cursor, focusPage); });
      return;
    }
    if (style === "table") {
      const data = readTable(result.structuredContent);
      if (!data) throw new Error("无效的表格结果");
      presentPage(data, index, cursor);
      if (focusPage) (focusPage.disabled ? (previous.disabled ? selector : previous) : focusPage).focus();
    } else {
      const data = readChart(result.structuredContent);
      if (!data) throw new Error("无效的图表结果");
      presentChart(style, data);
    }
  } catch {
    if (current === requestVersion) {
      showStatus("无法读取查询结果，请重试。", () => { void load(style, index, cursor, focusPage); });
    }
  }
}

selector.addEventListener("change", () => {
  if (!isDisplay(selector.value)) return;
  display = selector.value;
  pageNumber = 0;
  pageCursors = [undefined];
  void load(display);
});
previous.addEventListener("click", () => {
  if (pageNumber > 0) void load("table", pageNumber - 1, pageCursors[pageNumber - 1], previous);
});
next.addEventListener("click", () => {
  if (nextCursor) void load("table", pageNumber + 1, nextCursor, next);
});
retry.addEventListener("click", () => retryRequest?.());
globalThis.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redraw);
new ResizeObserver(redraw).observe(chartView);

app.ontoolresult = ({ structuredContent, isError }) => {
  requestVersion++;
  clearResults();
  viewChoice.hidden = true;
  queryRef = undefined;
  if (isError || typeof structuredContent?.queryRef !== "string" || !isDisplay(structuredContent.display)) {
    showStatus("无法打开结果，请在对话中重新查询。");
    return;
  }
  queryRef = structuredContent.queryRef;
  display = structuredContent.display;
  selector.value = display;
  viewChoice.hidden = false;
  pageNumber = 0;
  pageCursors = [undefined];
  void load(display);
};

void app.connect().catch(() => showStatus("无法连接查询服务，请重新打开结果。"));
