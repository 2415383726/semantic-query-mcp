// Only normalize known argument positions. A filter value is always data,
// even if it looks like JSON or an operator.
type Args = Record<string, unknown>;
function object(value: unknown): value is Args {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const operators = new Map(Object.entries({
  "=": "eq", "==": "eq", equals: "eq", "!=": "ne", "<>": "ne",
  ">": "gt", ">=": "gte", "<": "lt", "<=": "lte",
  ...Object.fromEntries(["eq", "ne", "gt", "gte", "lt", "lte", "like", "contains", "in", "notIn",
    "isNull", "isNotNull", "between", "and", "or"].map(op => [op.toLowerCase(), op])),
}));

function empty(value: unknown) {
  return value === null || value === "" || (object(value) && !Object.keys(value).length);
}

export function normalizeQuery(raw: unknown): unknown {
  return normalize(raw, "hr_query");
}

export function normalizeExport(raw: unknown): unknown {
  return normalize(raw, "hr_export_query");
}

function normalize(raw: unknown, tool: "hr_query" | "hr_export_query"): unknown {
  if (!object(raw)) return raw;
  const fixes = new Set<string>();
  const args = { ...raw };
  function decode(value: unknown): unknown {
    if (typeof value !== "string" || value.length > 65536 || !/^\s*[\[{]/u.test(value)) return value;
    try {
      const parsed: unknown = JSON.parse(value);
      // Reject duplicate keys rather than letting JSON.parse erase conditions.
      const keys = value.replace(/"(?:[^"\\]|\\.)*"/gu, "").split(":").length - 1;
      let count = 0;
      const stack = [parsed];
      while (stack.length) {
        const item = stack.pop();
        if (typeof item === "number" && Number.isInteger(item) && !Number.isSafeInteger(item)) return value;
        if (object(item)) count += Object.keys(item).length;
        if (object(item) || Array.isArray(item)) stack.push(...Object.values(item));
      }
      if (count !== keys) return value;
      fixes.add("json");
      return parsed;
    } catch {
      return value;
    }
  }
  function condition(value: unknown, depth = 0): unknown {
    if (depth > 4) return value;
    let item = decode(value);
    if (Array.isArray(item) && item.length === 1) {
      fixes.add("singleFilter");
      item = item[0];
    }
    if (!object(item)) return item;
    const result = { ...item };
    if (typeof item.op === "string") {
      const op = operators.get(item.op.toLowerCase());
      if (op && op !== item.op) {
        result.op = op;
        fixes.add("operator");
      }
    }
    if (Array.isArray(item.filters) && item.filters.length <= 12)
      result.filters = item.filters.map(child => condition(child, depth + 1));
    return result;
  }
  for (const key of tool === "hr_query" ? ["query", "intent", "refine"] : ["intent"]) {
    if (Object.hasOwn(args, key)) args[key] = decode(args[key]);
  }
  if (object(args.intent)) {
    const intent = { ...args.intent };
    args.intent = intent;
    if (object(intent.filter) && !("filters" in intent)) {
      intent.filters = intent.filter;
      delete intent.filter;
      fixes.add("intent.filter");
    }
    if ("filters" in intent) {
      const filters = decode(intent.filters);
      const items = object(filters) ? [filters] : filters;
      if (object(filters)) fixes.add("intent.filters");
      intent.filters = Array.isArray(items) ? items.map(item => {
        if (object(item) && typeof item.op === "string" && operators.get(item.op.toLowerCase()) === "eq") {
          const { op, ...equality } = item;
          fixes.add("intent.eq");
          return equality;
        }
        return item;
      }) : items;
    }
  }
  if (tool === "hr_export_query") {
    if (fixes.size && process.env.HR_TOOL_LOG === "1") console.info(JSON.stringify({ tool, fixes: [...fixes] }));
    return args;
  }
  const hasBoth = object(args.query) && Object.hasOwn(args, "intent");
  const intentType = args.intent === null ? "null" : Array.isArray(args.intent) ? "array" : typeof args.intent;
  for (const key of ["query", "intent"]) {
    const other = key === "query" ? args.intent : args.query;
    if (Object.hasOwn(args, key) && empty(args[key]) &&
        ((object(other) && !empty(other)) || args.queryRef || args.cursor)) {
      delete args[key];
      fixes.add("empty." + key);
    }
  }
  const ignoredEmptyIntent = fixes.has("empty.intent");
  const query = object(args.query) ? { ...args.query } : undefined;
  if (query) {
    args.query = query;
    if ("filters" in query && !("filter" in query)) {
      query.filter = query.filters;
      delete query.filters;
      fixes.add("filters");
    }
    if ("filter" in query) query.filter = condition(query.filter);
  }
  const refine = object(args.refine) ? { ...args.refine } : undefined;
  if (refine) {
    args.refine = refine;
    if ("addFilter" in refine) refine.addFilter = condition(refine.addFilter);
  }
  for (const target of [query, refine]) {
    if (!target || !Array.isArray(target.orderBy)) continue;
    target.orderBy = target.orderBy.map(entry => {
      if (!object(entry) || typeof entry.direction !== "string" || !/^(ASC|DESC)$/iu.test(entry.direction)) return entry;
      const direction = entry.direction.toLowerCase();
      if (entry.direction !== direction) fixes.add("direction");
      return { ...entry, direction };
    });
  }
  // A page size never limits an export. Do not reinterpret limits for validateOnly.
  if (!("pageSize" in args) && !args.validateOnly && (query || object(args.intent))) {
    const sizes: [Args, string][] = [[args, "limit"]];
    if (query) sizes.push([query, "limit"], [query, "pageSize"]);
    const supplied = sizes.filter(([owner, key]) => Object.hasOwn(owner, key));
    if (supplied.length === 1) {
      const [owner, key] = supplied[0]!;
      args.pageSize = owner[key];
      delete owner[key];
      fixes.add("pageSize");
    }
  }
  if (process.env.HR_TOOL_LOG === "1" && (hasBoth || fixes.size)) {
    console.info(JSON.stringify({ tool, fixes: [...fixes], ...(hasBoth && { intentType, ignoredEmptyIntent }) }));
  }
  return args;
}
