import type { RoutingRule } from "./schema.js";

export const DEFAULT_REVIEW_ROUTING: readonly RoutingRule[] = [
  {
    keywords: ["quality", "품질", "readability", "가독성", "structure", "구조"],
    agent: "code-reviewer",
    rules: ["golden-principles", "coding-style"],
  },
  {
    keywords: ["security", "보안", "auth", "인증", "vulnerability", "취약점", "xss", "sql"],
    agent: "security-reviewer",
    rules: ["security", "golden-principles"],
    model: "opus",
  },
  {
    keywords: ["refactor", "리팩토링", "cleanup", "정리", "duplication", "중복"],
    agent: "refactor-cleaner",
    rules: ["coding-style", "golden-principles"],
  },
  {
    keywords: ["architecture", "아키텍처", "design", "설계", "coupling", "의존성"],
    agent: "architect",
    rules: ["golden-principles"],
    model: "opus",
  },
  {
    keywords: ["database", "db", "sql", "query", "migration", "schema", "스키마"],
    agent: "database-reviewer",
    rules: ["security"],
  },
  {
    keywords: ["test", "테스트", "tdd", "coverage", "커버리지"],
    agent: "tdd-guide",
    rules: ["golden-principles", "verification"],
  },
];

export const DEFAULT_RULES = [
  "golden-principles",
  "coding-style",
  "security",
] as const;
