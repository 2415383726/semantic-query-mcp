import { z } from "zod/v4";

const identifier = z.string().min(1).max(128);
const scalar = z.union([z.string().max(4096), z.number(), z.boolean()]);

type QueryValue = z.infer<typeof scalar>;
type Comparison = "eq" | "ne" | "gt" | "gte" | "lt" | "lte";

export type Filter =
  | { field: string; op: Comparison; value: QueryValue }
  | { field: string; op: "in" | "notIn"; value: QueryValue[] }
  | { field: string; op: "between"; value: [QueryValue, QueryValue] }
  | { field: string; op: "isNull" | "isNotNull" }
  | { op: "and" | "or"; filters: Filter[] };

const fieldFilterSchema = z.union([
  z.strictObject({ field: identifier, op: z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]), value: scalar }),
  z.strictObject({ field: identifier, op: z.enum(["in", "notIn"]), value: z.array(scalar).min(1).max(250) }),
  z.strictObject({ field: identifier, op: z.literal("between"), value: z.tuple([scalar, scalar]) }),
  z.strictObject({ field: identifier, op: z.enum(["isNull", "isNotNull"]) }),
]);

function filterSchema(depth: number): z.ZodType<Filter> {
  if (depth === 0) return fieldFilterSchema;
  return z.union([
    fieldFilterSchema,
    z.strictObject({ op: z.enum(["and", "or"]), filters: z.array(filterSchema(depth - 1)).min(1).max(12) }),
  ]);
}

export const querySchema = z.strictObject({
  dataset: identifier,
  fields: z.array(identifier).min(1).max(100).optional(),
  filter: filterSchema(4).optional(),
  orderBy: z.array(z.strictObject({
    field: identifier,
    direction: z.enum(["asc", "desc"]).optional(),
  })).max(12).optional(),
});

export type QuerySpec = z.infer<typeof querySchema>;

export const queryInputSchema = z.object({
  query: querySchema.optional(),
  queryRef: z.uuid().optional(),
  cursor: z.uuid().optional(),
  pageSize: z.number().int().min(1).max(50).optional(),
  validateOnly: z.boolean().optional(),
}).superRefine((input, context) => {
  const sources = [input.query, input.queryRef, input.cursor].filter((source) => source !== undefined);
  if (sources.length !== 1) {
    context.addIssue({ code: "custom", message: "请在 query、queryRef、cursor 中选一项。" });
  }
  if (input.validateOnly && input.query === undefined) {
    context.addIssue({ code: "custom", path: ["validateOnly"], message: "validateOnly 用于提交新查询。" });
  }
});

export type QueryInput = z.infer<typeof queryInputSchema>;
