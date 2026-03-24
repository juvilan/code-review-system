import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { RoutingResult } from "../forge-bridge/agent-router.js";
import type { LoadedRules } from "../forge-bridge/rules-loader.js";

const PROMPTS_DIR = resolve(import.meta.dirname ?? ".", "..", "..", "prompts");

export function loadTemplate(templateName: string): string {
  const filePath = resolve(PROMPTS_DIR, `${templateName}.md`);
  return readFileSync(filePath, "utf-8");
}

export function fillTemplate(
  template: string,
  variables: Record<string, string>
): string {
  let result = template;
  for (const [key, value] of Object.entries(variables)) {
    result = result.replaceAll(`{{${key}}}`, value);
  }
  return result;
}

export function buildReviewPrompt(options: {
  readonly unitPlan: string;
  readonly fileContents: string;
  readonly projectPath: string;
  readonly category: string;
  readonly routing: RoutingResult;
  readonly rules: LoadedRules;
}): string {
  const systemPrompt = loadTemplate("system");
  const template = loadTemplate("review-unit");

  const agentPersona = options.routing.agent
    ? options.routing.agent.promptSection
    : "";

  return fillTemplate(template, {
    SYSTEM_PROMPT: systemPrompt,
    AGENT_PERSONA: agentPersona,
    RULES: options.rules.content,
    UNIT_PLAN: options.unitPlan,
    FILE_CONTENTS: options.fileContents,
    PROJECT_PATH: options.projectPath,
    CATEGORY: options.category,
  });
}

export function buildDecomposePrompt(
  scanContent: string,
  categories: readonly string[]
): string {
  const template = loadTemplate("decompose-review");
  return fillTemplate(template, {
    SCAN: scanContent,
    CATEGORIES: categories.join(", "),
  });
}

export function buildFixPrompt(options: {
  readonly findings: string;
  readonly fileContents: string;
  readonly projectPath: string;
}): string {
  const template = loadTemplate("fix-issues");
  return fillTemplate(template, {
    FINDINGS: options.findings,
    FILE_CONTENTS: options.fileContents,
    PROJECT_PATH: options.projectPath,
  });
}

export function buildVerifyPrompt(options: {
  readonly unitPlan: string;
  readonly verifyCommands: string;
  readonly failedChecks: string;
}): string {
  const template = loadTemplate("verify-fixes");
  return fillTemplate(template, {
    UNIT_PLAN: options.unitPlan,
    VERIFY_COMMANDS: options.verifyCommands,
    FAILED_CHECKS: options.failedChecks,
  });
}

export function buildReportPrompt(options: {
  readonly allFindings: string;
  readonly projectName: string;
  readonly categories: readonly string[];
  readonly groupBy: string;
}): string {
  const template = loadTemplate("generate-report");
  return fillTemplate(template, {
    ALL_FINDINGS: options.allFindings,
    PROJECT_NAME: options.projectName,
    CATEGORIES: options.categories.join(", "),
    GROUP_BY: options.groupBy,
  });
}
