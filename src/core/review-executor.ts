import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { runClaude } from "../utils/claude-runner.js";
import { buildReviewPrompt } from "../prompt/builder.js";
import {
  assembleFileContents,
  extractFilePathsFromPlan,
} from "../prompt/context-assembler.js";
import { routeReview } from "../forge-bridge/agent-router.js";
import { loadRules } from "../forge-bridge/rules-loader.js";
import { resolveForge } from "../forge-bridge/paths.js";
import { recordSession } from "../utils/cost-tracker.js";
import { logger } from "../utils/logger.js";
import type { ReviewState, ReviewTaskInfo } from "./state-machine.js";
import type { ReviewConfig, ReviewFinding } from "../config/schema.js";

export interface ReviewTaskResult {
  readonly taskId: string;
  readonly success: boolean;
  readonly findings: readonly ReviewFinding[];
  readonly output: string;
  readonly durationMs: number;
}

export async function executeReviewTask(
  state: ReviewState,
  task: ReviewTaskInfo,
  config: ReviewConfig
): Promise<ReviewTaskResult> {
  logger.info(`리뷰 태스크 실행: ${task.id} (${task.category})`);

  const taskPlan = readFileSync(task.planPath, "utf-8");
  const filePaths = extractFilePathsFromPlan(taskPlan);

  const context = assembleFileContents(state.projectPath, filePaths);

  if (context.includedFiles.length === 0) {
    logger.warn(`리뷰 대상 파일 없음: ${task.id}`);
    return writeSkippedResult(state.reviewDir, task);
  }

  const forgePaths = resolveForge(config.forge.path);
  const routing = routeReview(
    task.category,
    context.includedFiles.map((f) => f.split(".").pop() ?? ""),
    config.routing,
    forgePaths
  );

  const rules = loadRules(forgePaths, routing.rules);

  const prompt = buildReviewPrompt({
    unitPlan: taskPlan,
    fileContents: context.fileContents,
    projectPath: state.projectPath,
    category: task.category,
    routing,
    rules,
  });

  const startTime = Date.now();

  const result = await runClaude({
    prompt,
    cwd: state.projectPath,
    timeout: config.project.taskTimeout,
    maxTurns: config.project.maxTurns,
    allowedTools: ["Read"],
  });

  const durationMs = Date.now() - startTime;

  recordSession(state.reviewDir, {
    taskId: task.id,
    agent: routing.agent?.name ?? null,
    durationMs,
    exitCode: result.exitCode,
    timestamp: new Date().toISOString(),
  });

  const findings = parseFindings(result.output, task.category);

  writeTaskResult(state.reviewDir, task, result.output, findings);

  return {
    taskId: task.id,
    success: result.success,
    findings,
    output: result.output,
    durationMs,
  };
}

function parseFindings(
  output: string,
  defaultCategory: string
): readonly ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const findingPattern =
    /\[FINDING\]([\s\S]*?)(?=\[FINDING\]|$)/g;

  const matches = output.matchAll(findingPattern);

  for (const match of matches) {
    const block = match[1] ?? "";

    const fileMatch = /file:\s*(.+)/i.exec(block);
    const lineMatch = /line:\s*(\d+)/i.exec(block);
    const severityMatch = /severity:\s*(critical|high|medium|low|info)/i.exec(block);
    const categoryMatch = /category:\s*(.+)/i.exec(block);
    const messageMatch = /message:\s*(.+)/i.exec(block);
    const suggestionMatch = /suggestion:\s*([\s\S]+?)(?=\n[a-z]+:|$)/i.exec(block);
    const fixableMatch = /fixable:\s*(true|false)/i.exec(block);

    if (!fileMatch || !messageMatch) continue;

    findings.push({
      id: `F${String(findings.length + 1).padStart(3, "0")}`,
      file: fileMatch[1]?.trim() ?? "",
      line: lineMatch ? parseInt(lineMatch[1] ?? "0", 10) : undefined,
      severity: (severityMatch?.[1]?.toLowerCase() ?? "medium") as ReviewFinding["severity"],
      category: categoryMatch?.[1]?.trim() ?? defaultCategory,
      message: messageMatch[1]?.trim() ?? "",
      suggestion: suggestionMatch?.[1]?.trim(),
      fixable: fixableMatch?.[1] === "true",
    });
  }

  if (findings.length === 0) {
    return extractFindingsFromFreeText(output, defaultCategory);
  }

  return findings;
}

function extractFindingsFromFreeText(
  output: string,
  category: string
): readonly ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const lines = output.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const severityMatch = /(CRITICAL|HIGH|MEDIUM|LOW):/i.exec(line);
    if (!severityMatch) continue;

    findings.push({
      id: `F${String(findings.length + 1).padStart(3, "0")}`,
      file: "unknown",
      severity: severityMatch[1]?.toLowerCase() as ReviewFinding["severity"] ?? "medium",
      category,
      message: line.replace(severityMatch[0], "").trim(),
      fixable: false,
    });
  }

  return findings;
}

function writeTaskResult(
  reviewDir: string,
  task: ReviewTaskInfo,
  rawOutput: string,
  findings: readonly ReviewFinding[]
): void {
  const resultPath = resolve(
    reviewDir,
    "groups",
    task.groupId,
    "units",
    task.unitId,
    "tasks",
    `${task.id}-RESULT.md`
  );

  const lines = [
    `# ${task.id} 리뷰 결과`,
    "",
    `카테고리: ${task.category}`,
    `발견된 이슈: ${findings.length}개`,
    `완료 시각: ${new Date().toISOString()}`,
    "",
    "## 발견된 이슈",
    "",
  ];

  if (findings.length === 0) {
    lines.push("이슈 없음");
  } else {
    for (const finding of findings) {
      lines.push(`### ${finding.id} [${finding.severity.toUpperCase()}]`);
      lines.push(`- file: \`${finding.file}\``);
      if (finding.line) lines.push(`- line: ${finding.line}`);
      lines.push(`- severity: ${finding.severity}`);
      lines.push(`- category: ${finding.category}`);
      lines.push(`- message: ${finding.message}`);
      if (finding.suggestion) lines.push(`- suggestion: ${finding.suggestion}`);
      lines.push(`- fixable: ${finding.fixable}`);
      lines.push("");
    }
  }

  lines.push("## 원본 출력");
  lines.push("");
  lines.push(rawOutput);

  writeFileSync(resultPath, lines.join("\n"));
}

function writeSkippedResult(
  reviewDir: string,
  task: ReviewTaskInfo
): ReviewTaskResult {
  const resultPath = resolve(
    reviewDir,
    "groups",
    task.groupId,
    "units",
    task.unitId,
    "tasks",
    `${task.id}-RESULT.md`
  );

  writeFileSync(
    resultPath,
    `# ${task.id} 리뷰 결과\n\n리뷰 대상 파일 없음 (스킵됨)\n`
  );

  return {
    taskId: task.id,
    success: true,
    findings: [],
    output: "",
    durationMs: 0,
  };
}
