import { z } from "zod";

export const RoutingRuleSchema = z.object({
  keywords: z.array(z.string()),
  agent: z.string(),
  rules: z.array(z.string()).default([]),
  model: z.string().optional(),
});

export const ReviewConfigSchema = z.object({
  version: z.literal(1),

  forge: z
    .object({
      path: z.string().default("~/.claude"),
    })
    .default({}),

  project: z
    .object({
      name: z.string().default(""),
      taskTimeout: z.number().default(300_000),
      maxTurns: z.number().default(10),
    })
    .default({}),

  review: z
    .object({
      mode: z.enum(["full", "diff", "category"]).default("full"),
      categories: z.array(z.string()).default(["quality", "security"]),
      includePatterns: z
        .array(z.string())
        .default(["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "**/*.py", "**/*.go"]),
      excludePatterns: z
        .array(z.string())
        .default([
          "node_modules/**",
          "dist/**",
          "build/**",
          ".git/**",
          "*.min.js",
          "*.lock",
          "**/*.d.ts",
        ]),
      maxFilesPerUnit: z.number().default(15),
      diffBase: z.string().optional(),
    })
    .default({}),

  fix: z
    .object({
      enabled: z.boolean().default(false),
      requireApproval: z.boolean().default(true),
      maxFixAttempts: z.number().default(3),
    })
    .default({}),

  routing: z.array(RoutingRuleSchema).default([]),

  safety: z
    .object({
      maxRetries: z.number().default(3),
      maxTotalSessions: z.number().default(100),
      stuckThreshold: z.number().default(3),
    })
    .default({}),

  verification: z
    .object({
      enabled: z.boolean().default(true),
      autoFix: z.boolean().default(true),
    })
    .default({}),

  report: z
    .object({
      format: z.enum(["markdown", "json"]).default("markdown"),
      includeCodeSnippets: z.boolean().default(true),
      groupBy: z.enum(["severity", "category", "file"]).default("severity"),
    })
    .default({}),
});

export type ReviewConfig = z.infer<typeof ReviewConfigSchema>;
export type RoutingRule = z.infer<typeof RoutingRuleSchema>;

export type ReviewMode = "full" | "diff" | "category";
export type Severity = "critical" | "high" | "medium" | "low" | "info";

export interface ReviewFinding {
  readonly id: string;
  readonly file: string;
  readonly line?: number;
  readonly severity: Severity;
  readonly category: string;
  readonly message: string;
  readonly suggestion?: string;
  readonly fixable: boolean;
}
