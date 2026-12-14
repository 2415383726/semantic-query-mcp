import { z } from "zod/v4";

const identifier = z.string().min(1).max(300);
const scalar = z.union([z.string().max(4096), z.number(), z.boolean()]);

type QueryValue = z.infer<typeof scalar>;
type Comparison = "eq" | "ne" | "gt" | "gte" | "lt" | "lte";

export type Filter =
  | { field: string; op: "contains" | "like"; value: string }
  | { field: string; op: Comparison; value: QueryValue }
  | { field: string; op: "in" | "notIn"; value: QueryValue[] }
  | { field: string; op: "between"; value: [QueryValue, QueryValue] }
  | { field: string; op: "isNull" | "isNotNull" }
  | { op: "and" | "or"; filters: Filter[] };

const fieldFilterSchema = z.union([
  z.strictObject({ field: identifier, op: z.enum(["contains", "like"]), value: z.string().min(1).max(256).regex(/\S/u) }),
  z.strictObject({ field: identifier, op: z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]), value: scalar }),
  z.strictObject({ field: identifier, op: z.enum(["in", "notIn"]), value: z.array(scalar).min(1).max(250) }),
  z.strictObject({ field: identifier, op: z.literal("between"), value: z.tuple([scalar, scalar]) }),
  z.strictObject({ field: identifier, op: z.enum(["isNull", "isNotNull"]) }),
]);

function filterSchema(depth: number): z.ZodType<Filter> {
  if (depth === 0) return fieldFilterSchema;
  return z.union([
    fieldFilterSchema,
    z.strictObject({
      op: z.enum(["and", "or"]),
      filters: z
        .array(filterSchema(depth - 1))
        .min(1)
        .max(12),
    }),
  ]);
}

const ordering = z
  .array(
    z.strictObject({
      field: identifier,
      direction: z.enum(["asc", "desc"]).optional(),
    }),
  )
  .max(12);
const equality = z.strictObject({ field: identifier, value: scalar });
export const equalities = z.array(equality).min(1).max(12);
const alias = z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,31}$/u);
export const intentSchema = z
  .strictObject({
    dataset: identifier.optional(),
    metric: identifier.optional(),
    fields: z.array(identifier).min(1).max(100).optional(),
    groupBy: z.array(identifier).min(1).max(12).optional(),
    filters: equalities.optional(),
  })
  .refine(
    (i) => (i.metric ? !i.fields : Boolean(i.dataset && i.fields && !i.groupBy)),
    "统计填 metric 和可选 groupBy，明细填 dataset 和 fields。",
  );

export const querySchema = z.strictObject({
  dataset: identifier,
  fields: z.array(identifier).min(1).max(100).optional(),
  joins: z
    .array(z.strictObject({ relation: identifier, reverse: z.boolean().optional() }))
    .max(3)
    .optional(),
  groupBy: z
    .array(
      z.strictObject({
        field: identifier,
        bucket: z.enum(["month", "year"]).optional(),
      }),
    )
    .max(12)
    .optional(),
  aggregations: z
    .array(
      z.union([
        z.strictObject({ metric: identifier }),
        z.strictObject({
          op: z.enum(["count", "countDistinct", "sum", "avg", "min", "max"]),
          field: identifier.optional(),
          as: alias,
        }),
      ]),
    )
    .max(20)
    .optional(),
  filter: filterSchema(4).optional(),
  orderBy: ordering.optional(),
});

export type QuerySpec = z.infer<typeof querySchema>;
export type Intent = z.infer<typeof intentSchema>;

export const queryInputSchema = z
  .strictObject({
    query: querySchema.optional(),
    intent: intentSchema.optional(),
    queryRef: z.uuid().optional(),
    cursor: z.uuid().optional(),
    refine: z
      .strictObject({
        addFilter: fieldFilterSchema.optional(),
        orderBy: ordering.optional(),
      })
      .refine((x) => x.addFilter || x.orderBy, "请添加筛选或指定排序。")
      .optional(),
    pageSize: z.number().int().min(1).max(50).optional(),
    validateOnly: z.boolean().optional().describe("只校验并取得导出引用"),
  })
  .superRefine((input, context) => {
    if ([input.query, input.intent, input.queryRef, input.cursor].filter(Boolean).length !== 1) {
      context.addIssue({ code: "custom", message: "请在 query、intent、queryRef、cursor 中选一项。" });
    }
    if (input.refine && !input.queryRef)
      context.addIssue({ code: "custom", message: "refine 只能与 queryRef 一起使用。" });
    if (input.validateOnly && !input.query && !input.intent && !input.refine) {
      context.addIssue({ code: "custom", path: ["validateOnly"], message: "validateOnly 用于提交新查询。" });
    }
  });

export type QueryInput = z.infer<typeof queryInputSchema>;
