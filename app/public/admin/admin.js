import { setupRelationships } from "./relationships.js";

const byId = (id) => document.getElementById(id);
const login = byId("login");
const workspace = byId("workspace");
const logout = byId("logout");
const publication = byId("publication");
const objects = byId("objects");
const columns = byId("columns");
const roleList = byId("role-list");
const grantObjects = byId("grant-objects");
const publish = byId("publish");
const unpublish = byId("unpublish");
const saveGrants = byId("save-grants");
const status = byId("status");
let datasets = [];
let sourceObjects = [];
let objectRequest = 0;
let grantRequest = 0;

function notify(message, failure = false) {
  status.textContent = message;
  status.hidden = !message;
  status.classList.toggle("error", failure);
}

async function call(path, method = "GET", body) {
  const response = await fetch("/admin/api" + path, {
    method,
    ...(body === undefined ? {} : {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
  if (response.status === 204) return;
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "操作失败。");
  return payload;
}

function element(tag, text = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function setOptions(select, entries, initial) {
  select.replaceChildren(new Option(initial, ""), ...entries.map(({ name, id }) => new Option(name, id)));
}

function checkbox(name, checked, label) {
  const input = element("input");
  input.name = name;
  input.type = "checkbox";
  input.checked = checked;
  input.setAttribute("aria-label", label);
  return input;
}

function textbox(name, value, placeholder, label, maxLength) {
  const input = element("input");
  input.name = name;
  input.value = value;
  input.placeholder = placeholder;
  input.maxLength = maxLength;
  input.setAttribute("aria-label", label);
  return input;
}

function access(loggedIn) {
  login.hidden = loggedIn;
  workspace.hidden = !loggedIn;
  logout.hidden = !loggedIn;
}

function selectedField(parent, name) {
  return parent.querySelector('[name="' + name + '"]');
}

async function displayColumns() {
  const chosen = objects.value;
  const request = ++objectRequest;
  publish.disabled = true;
  unpublish.hidden = true;
  columns.replaceChildren();
  byId("publication-state").textContent = "";
  const current = datasets.find((entry) => entry.id === chosen);
  const source = sourceObjects.find((entry) => entry.name === chosen);
  for (const [key, fallback] of Object.entries({ label: "", scope: "department", grain: "" })) {
    publication.elements.namedItem(key).value = current?.[key] ?? fallback;
  }
  publication.elements.namedItem("description").value = current?.descriptionOverride ?? "";
  publication.elements.namedItem("description").placeholder = source?.description ?? "";
  if (!chosen) return;
  const { columns: known } = await call("/objects/" + encodeURIComponent(chosen) + "/columns");
  if (request !== objectRequest) return;
  const published = new Map(current?.fields.map((field) => [field.name, field]));
  // Sorting keys are declared in displayed order; keep any configured order when re-editing.
  const order = new Map(current?.sortFields.map((id, index) => [id, index]));
  known.sort((left, right) => (order.get(left.name) ?? Infinity) - (order.get(right.name) ?? Infinity));
  for (const column of known) {
    const field = published.get(column.name);
    const row = element("tr");
    row.dataset.name = column.name;
    const cells = [
      checkbox("active", current ? Boolean(field) : true, "开放字段 " + column.name),
      element("span", column.name + " · " + column.dataType),
      textbox("fieldLabel", field?.label ?? "", column.name, column.name + " 的显示名称", 256),
      textbox("fieldDescription", field?.descriptionOverride ?? "", column.description, column.name + " 的说明", 2000),
      checkbox("sort", current?.sortFields.includes(column.name) ?? false, column.name + " 用于分页排序"),
      checkbox("filter", field?.filterValues ?? false, column.name + " 允许查询候选值"),
    ];
    for (const control of cells) {
      const cell = element("td");
      cell.append(control);
      row.append(cell);
    }
    const [active, , label, description, sort, filter] = cells;
    const refresh = () => {
      for (const input of [label, description, sort, filter]) input.disabled = !active.checked;
    };
    active.addEventListener("change", refresh);
    refresh();
    columns.append(row);
  }
  byId("publication-state").textContent = current ? "已发布" : "未发布";
  publish.disabled = known.length === 0;
  unpublish.hidden = !current;
}

async function displayGrants() {
  const roleId = roleList.value;
  const request = ++grantRequest;
  grantObjects.replaceChildren();
  saveGrants.disabled = true;
  if (!roleId) return;
  const { grants } = await call("/roles/" + encodeURIComponent(roleId) + "/grants");
  if (request !== grantRequest) return;
  const selected = new Map(grants.map((grant) => [grant.datasetId, new Set(grant.fieldIds)]));
  for (const dataset of datasets.filter(({ scope }) => scope === "department")) {
    const allowed = selected.get(dataset.id);
    const group = element("fieldset");
    group.dataset.datasetId = dataset.id;
    const legend = element("legend");
    const caption = element("label", dataset.label);
    const datasetCheck = checkbox("dataset", Boolean(allowed), "授予 " + dataset.label);
    caption.prepend(datasetCheck);
    legend.append(caption);
    const choices = element("div");
    choices.className = "grant-columns";
    const fields = dataset.fields.map((field) => {
      const option = element("label", field.label);
      const input = checkbox("field", allowed?.has(field.id) ?? true, dataset.label + " 的 " + field.label);
      input.value = field.id;
      option.prepend(input);
      choices.append(option);
      return input;
    });
    const refresh = () => {
      for (const input of fields) input.disabled = !datasetCheck.checked;
    };
    datasetCheck.addEventListener("change", refresh);
    refresh();
    group.append(legend, choices);
    grantObjects.append(group);
  }
  if (grantObjects.childElementCount === 0) grantObjects.textContent = "暂无可按角色授权的发布对象。";
  saveGrants.disabled = false;
}

async function reloadDatasets() {
  ({ datasets } = await call("/datasets"));
  relationships.syncDatasets();
}

async function loadWorkspace() {
  const [availableObjects, availableRoles] = await Promise.all([call("/objects"), call("/roles"), reloadDatasets()]);
  sourceObjects = availableObjects.objects;
  setOptions(objects, sourceObjects.map(({ name }) => ({ id: name, name })), "选择表或视图");
  setOptions(roleList, availableRoles.roles, "选择角色");
  access(true);
  await Promise.all([displayColumns(), displayGrants()]);
}

function handle(target, eventName, action) {
  target.addEventListener(eventName, (event) => {
    event.preventDefault();
    notify("");
    void Promise.resolve().then(action).catch((error) => notify(error.message, true));
  });
}

handle(login, "submit", async () => {
  await call("/session", "POST", Object.fromEntries(new FormData(login)));
  login.reset();
  await loadWorkspace();
});
handle(logout, "click", async () => {
  await call("/session", "DELETE");
  access(false);
});
handle(objects, "change", displayColumns);
handle(roleList, "change", displayGrants);
handle(publication, "submit", async () => {
  const model = Object.fromEntries(new FormData(publication));
  const chosen = [...columns.rows].filter((row) => selectedField(row, "active").checked);
  await call("/datasets", "PUT", {
    name: objects.value,
    scope: model.scope,
    label: model.label,
    description: model.description,
    grain: model.grain,
    sortFields: chosen.filter((row) => selectedField(row, "sort").checked).map((row) => row.dataset.name),
    fields: chosen.map((row) => ({
      name: row.dataset.name,
      label: selectedField(row, "fieldLabel").value,
      description: selectedField(row, "fieldDescription").value,
      filterValues: selectedField(row, "filter").checked,
    })),
  });
  await reloadDatasets();
  await Promise.all([displayColumns(), displayGrants()]);
  notify("发布配置已保存。");
});
handle(unpublish, "click", async () => {
  if (!confirm("取消发布后，Agent 将无法访问此对象，同时清除该对象的角色授权。继续吗？")) return;
  await call("/datasets/" + encodeURIComponent(objects.value), "DELETE");
  await reloadDatasets();
  await Promise.all([displayColumns(), displayGrants()]);
  notify("对象已取消发布。");
});
handle(byId("grants"), "submit", async () => {
  const roleId = roleList.value;
  const grants = [...grantObjects.querySelectorAll("fieldset")]
    .filter((group) => selectedField(group, "dataset").checked)
    .map((group) => ({
      datasetId: group.dataset.datasetId,
      fieldIds: [...group.querySelectorAll('[name="field"]:checked')].map((field) => field.value),
    }));
  await call("/roles/" + encodeURIComponent(roleId) + "/grants", "PUT", { grants });
  notify("角色授权已保存。");
});
const relationships = setupRelationships({ call, handle, notify, setOptions, datasets: () => datasets });

for (const button of document.querySelectorAll("button[data-page]")) {
  button.addEventListener("click", () => {
    if (button.dataset.page === "relationships") void relationships.load().catch((error) => notify(error.message, true));
    for (const option of document.querySelectorAll("button[data-page]")) {
      const selected = option === button;
      if (selected) option.setAttribute("aria-current", "page");
      else option.removeAttribute("aria-current");
      byId(option.dataset.page).hidden = !selected;
    }
  });
}

try {
  await call("/session");
  await loadWorkspace();
} catch {
  access(false);
}
