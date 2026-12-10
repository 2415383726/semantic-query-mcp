import assert from "node:assert/strict";
import test from "node:test";
import { drawChart, formatShare, pieShares } from "../app/query/chart.ts";

const points = [
  { label: "2024-01", value: 1 },
  { label: "2024-02", value: 3 },
];

test("饼图占比使用完整统计值，保留零值并处理大数", () => {
  assert.deepEqual(pieShares([...points, { label: "未指定", value: 0 }]), [0.25, 0.75, 0]);
  assert.deepEqual(pieShares([{ value: Number.MAX_VALUE }, { value: Number.MAX_VALUE }]), [0.5, 0.5]);
  assert.deepEqual(pieShares([{ value: -1 }, { value: 3 }]), []);
  assert.deepEqual(pieShares([{ value: 0 }]), []);
  assert.equal(formatShare(0.0001), "<0.1%");
});

function mockCanvas(width) {
  const draws = [];
  const context = {
    setTransform() {}, beginPath() {}, closePath() {}, stroke() {}, fill() {}, moveTo() {}, lineTo() {},
    arc(...args) { draws.push(["arc", ...args]); },
    fillRect(...args) { draws.push(["rect", ...args]); },
    fillText(label) { draws.push(["text", label]); },
    measureText(label) { return { width: label.length * 6 }; },
  };
  return {
    getContext: () => context,
    getBoundingClientRect: () => ({ width, height: 248 }),
    draws,
  };
}

test("折线、柱状和饼图都用给定记录绘制，空间不足时退回表格", () => {
  const line = mockCanvas(320);
  assert.equal(drawChart(line, "line", points), true);
  assert.equal(line.draws.filter(([type]) => type === "arc").length, points.length);
  assert.ok(line.draws.some(([type, label]) => type === "text" && label === "2024-02"));

  const bar = mockCanvas(320);
  assert.equal(drawChart(bar, "bar", points), true);
  assert.equal(bar.draws.filter(([type]) => type === "rect").length, points.length);

  const pie = mockCanvas(320);
  assert.equal(drawChart(pie, "pie", points), true);
  assert.ok(pie.draws.some(([type, label]) => type === "text" && label === "2"));

  const tooSmall = mockCanvas(90);
  assert.equal(drawChart(tooSmall, "line", points), false);
  assert.equal(tooSmall.draws.length, 0);
});
