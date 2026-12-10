export function setupRelationships({ call, handle, notify, setOptions, datasets }) {
  const relationForm = document.getElementById("relation-form");
  const metricForm = document.getElementById("metric-form");
  const relationSelect = document.getElementById("known-relations");
  const metricSelect = document.getElementById("known-metrics");
  const removeRelation = document.getElementById("remove-relation");
  const removeMetric = document.getElementById("remove-metric");
  let relations = [];
  let metrics = [];

  const control = (form, name) => form.elements.namedItem(name);
  const endpoints = [
    [relationForm, "fromDataset", "fromField"],
    [relationForm, "toDataset", "toField"],
    [metricForm, "datasetId", "field"],
  ];

  function fieldOptions(form, dataset, field) {
    const menu = control(form, field);
    const current = menu.value;
    const source = datasets().find(({ id }) => id === control(form, dataset).value);
    setOptions(menu, (source?.fields ?? []).map(({ id, label }) => ({ id, name: label })), "选择字段");
    menu.value = current || "";
  }

  function syncDatasets() {
    for (const [form, dataset, field] of endpoints) {
      const menu = control(form, dataset);
      const current = menu.value;
      setOptions(menu, datasets().map(({ id, label }) => ({ id, name: label })), "选择发布对象");
      menu.value = current || "";
      fieldOptions(form, dataset, field);
    }
  }

  function show(form, model) {
    form.reset();
    for (const [owner, dataset, field] of endpoints.filter(([owner]) => owner === form)) {
      control(owner, dataset).value = model?.[dataset] ?? "";
      fieldOptions(owner, dataset, field);
    }
    for (const [name, value] of Object.entries(model ?? {})) control(form, name).value = value;
  }

  const metricKey = ({ id, datasetId }) => JSON.stringify([datasetId, id]);
  function showRelation() {
    const selected = relations.find(({ id }) => id === relationSelect.value);
    show(relationForm, selected);
    removeRelation.disabled = !selected;
  }
  function showMetric() {
    const selected = metrics.find((metric) => metricKey(metric) === metricSelect.value);
    show(metricForm, selected);
    removeMetric.disabled = !selected;
  }

  async function load(relationId = relationSelect.value, metricId = metricSelect.value) {
    ({ relations, metrics } = await call("/relationships"));
    setOptions(relationSelect, relations.map(({ id, label }) => ({ id, name: label })), "新建关系");
    setOptions(metricSelect, metrics.map((metric) => ({
      id: metricKey(metric),
      name: metric.label + " · " + metric.datasetId,
    })), "新建指标");
    relationSelect.value = relationId;
    metricSelect.value = metricId;
    showRelation();
    showMetric();
  }

  for (const [form, dataset, field] of endpoints) {
    handle(control(form, dataset), "change", () => fieldOptions(form, dataset, field));
  }
  handle(relationSelect, "change", showRelation);
  handle(metricSelect, "change", showMetric);
  handle(relationForm, "submit", async () => {
    const model = Object.fromEntries(new FormData(relationForm));
    await call("/relationships", "PUT", model);
    await load(model.id);
    notify("联查关系已保存。");
  });
  handle(metricForm, "submit", async () => {
    const model = Object.fromEntries(new FormData(metricForm));
    await call("/metrics", "PUT", model);
    await load(relationSelect.value, metricKey(model));
    notify("统计指标已保存。");
  });
  handle(removeRelation, "click", async () => {
    if (!confirm("删除关系后，引用该关系的查询需要重新配置。继续吗？")) return;
    await call("/relationships/" + encodeURIComponent(relationSelect.value), "DELETE");
    await load("");
    notify("联查关系已删除。");
  });
  handle(removeMetric, "click", async () => {
    if (!confirm("删除所选统计指标？")) return;
    const [dataset, id] = JSON.parse(metricSelect.value);
    await call("/metrics/" + encodeURIComponent(dataset) + "/" + encodeURIComponent(id), "DELETE");
    await load(relationSelect.value, "");
    notify("统计指标已删除。");
  });

  return { load, syncDatasets };
}
