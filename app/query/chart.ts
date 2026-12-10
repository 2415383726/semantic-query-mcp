export type ChartDisplay = "line" | "pie" | "bar";

export interface ChartPoint {
  label: string;
  value: number;
}

export interface ChartData {
  points: ChartPoint[];
  valueLabel: string;
}

const integerFormat = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 17 });
const axisFormat = new Intl.NumberFormat("zh-CN", { maximumSignificantDigits: 3 });
const percentFormat = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const colors = ["#2373c2", "#ad6020", "#3a856b", "#8b5db1", "#b84961", "#477a90", "#7a6c24", "#467441"];

export function formatValue(value: number): string {
  return integerFormat.format(value);
}

export function pieShares(points: readonly ChartPoint[]): number[] {
  const max = Math.max(0, ...points.map(({ value }) => value));
  if (max === 0 || points.some(({ value }) => value < 0)) return [];
  const weights = points.map(({ value }) => value / max);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / total);
}

export function formatShare(value: number): string {
  return value > 0 && value < 0.001 ? "<0.1%" : percentFormat.format(value);
}

export function pieColor(index: number): string {
  return colors[index % colors.length]!;
}

export function drawChart(canvas: HTMLCanvasElement, display: ChartDisplay, points: readonly ChartPoint[]): boolean {
  const context = canvas.getContext("2d");
  if (!context) return false;
  const { width, height } = canvas.getBoundingClientRect();
  if (width < 120 || height === 0) return false;
  const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.font = "12px system-ui, sans-serif";
  if (display === "pie") drawPie(context, width, height, points);
  else drawCartesian(context, width, height, display, points);
  return true;
}

function drawPie(context: CanvasRenderingContext2D, width: number, height: number, points: readonly ChartPoint[]) {
  const shares = pieShares(points);
  const x = width / 2;
  const y = height / 2;
  const radius = Math.min(x, y) - 12;
  let start = -Math.PI / 2;
  context.textAlign = "center";
  context.textBaseline = "middle";
  for (const [index, share] of shares.entries()) {
    if (share === 0) continue;
    const end = start + share * 2 * Math.PI;
    context.beginPath();
    context.moveTo(x, y);
    context.arc(x, y, radius, start, end);
    context.closePath();
    context.fillStyle = pieColor(index);
    context.fill();
    context.strokeStyle = "Canvas";
    context.lineWidth = 2;
    context.stroke();
    // Match the slice number to the text key below, independent of colour.
    if (share >= 0.035) {
      const middle = (start + end) / 2;
      const labelX = x + Math.cos(middle) * radius * 0.7;
      const labelY = y + Math.sin(middle) * radius * 0.7;
      context.fillStyle = "#172133";
      context.beginPath();
      context.arc(labelX, labelY, 10, 0, 2 * Math.PI);
      context.fill();
      context.fillStyle = "#fff";
      context.fillText(String(index + 1), labelX, labelY);
    }
    start = end;
  }
}

function fitLabel(context: CanvasRenderingContext2D, label: string, width: number): string {
  if (context.measureText(label).width <= width) return label;
  const characters = Array.from(label);
  while (characters.length && context.measureText(characters.join("") + "…").width > width) characters.pop();
  return characters.join("") + "…";
}

function drawCartesian(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  display: "line" | "bar",
  points: readonly ChartPoint[],
) {
  const left = 66;
  const right = width - 18;
  const top = 20;
  const bottom = height - 43;
  const magnitude = Math.max(1, ...points.map(({ value }) => Math.abs(value)));
  const scaled = points.map(({ value }) => value / magnitude);
  const low = Math.min(0, ...scaled);
  const high = Math.max(0, ...scaled);
  const span = high - low || 1;
  const y = (value: number) => bottom - (value - low) * (bottom - top) / span;
  const step = (right - left) / points.length;
  const x = (index: number) => left + (index + 0.5) * step;

  context.textAlign = "right";
  context.textBaseline = "middle";
  for (let tick = 0; tick <= 4; tick++) {
    if (low === high && tick > 0) break;
    const value = low + (high - low) * tick / 4;
    const line = y(value);
    context.beginPath();
    context.strokeStyle = "GrayText";
    context.globalAlpha = value === 0 ? 0.65 : 0.25;
    context.moveTo(left, line);
    context.lineTo(right, line);
    context.stroke();
    context.globalAlpha = 1;
    context.fillStyle = "CanvasText";
    context.fillText(axisFormat.format(value * magnitude), left - 8, line, left - 12);
  }

  if (display === "bar") {
    context.fillStyle = colors[0]!;
    const barWidth = Math.min(step * 0.62, 52);
    for (const [index, value] of scaled.entries()) {
      const zero = y(0);
      const position = y(value);
      if (position !== zero) context.fillRect(x(index) - barWidth / 2, Math.min(position, zero), barWidth, Math.abs(position - zero));
    }
  } else {
    context.strokeStyle = colors[0]!;
    context.fillStyle = colors[0]!;
    context.lineWidth = 2;
    context.beginPath();
    for (const [index, value] of scaled.entries()) {
      if (index === 0) context.moveTo(x(index), y(value));
      else context.lineTo(x(index), y(value));
    }
    context.stroke();
    for (const [index, value] of scaled.entries()) {
      context.beginPath();
      context.arc(x(index), y(value), 3, 0, 2 * Math.PI);
      context.fill();
    }
  }

  context.textAlign = "center";
  context.fillStyle = "CanvasText";
  const tickStride = Math.max(1, Math.ceil(66 / step));
  const tickWidth = Math.min(step * tickStride, 120);
  for (let index = 0; index < points.length; index += tickStride) {
    const point = points[index]!;
    const labelX = Math.max(left + tickWidth / 2, Math.min(x(index), right - tickWidth / 2));
    context.fillText(fitLabel(context, point.label, tickWidth - 8), labelX, bottom + 20);
  }
  if (points.length <= 7 && step >= 42) {
    for (const [index, point] of points.entries()) {
      const ordinate = y(scaled[index]!);
      const labelY = point.value < 0 && ordinate < bottom - 10 ? ordinate + 12 : ordinate - 10;
      context.fillText(axisFormat.format(point.value), x(index), labelY, step - 4);
    }
  }
}
