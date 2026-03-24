import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { runClaude } from "../utils/claude-runner.js";
import { buildFixPrompt } from "../prompt/builder.js";
import { assembleFileContents } from "../prompt/context-assembler.js";
import { logger } from "../utils/logger.js";
import type { ReviewState, ReviewGroupInfo } from "./state-machine.js";
import type { ReviewConfig, ReviewFinding } from "../config/schema.js";

export interface FixResult {
  readonly success: boolean;
  readonly fixedCount: number;
  readonly failedCount: number;
  readonly durationMs: number;
}

export async function applyFixes(
  state: ReviewState,
  config: ReviewConfig
): Promise<FixResult> {
  logger.info("이슈 수정 시작");

  const allFindings = collectAllFindings(state);
  const fixableFindings = allFindings.filter((f) => f.fixable);

  if (fixableFindings.length === 0) {
    logger.info("수정 가능한 이슈 없음");
    markFixesApplied(state.reviewDir, []);
    return { success: true, fixedCount: 0, failedCount: 0, durationMs: 0 };
  }

  const fileGroups = groupFindingsByFile(fixableFindings);
  let fixedCount = 0;
  let failedCount = 0;
  const startTime = Date.now();

  for (const [filePath, findings] of fileGroups) {
    const result = await fixFileIssues(
      state.projectPath,
      filePath,
      findings,
      config
    );

    if (result) {
      fixedCount += findings.length;
    } else {
      failedCount += findings.length;
    }
  }

  const durationMs = Date.now() - startTime;

  markFixesApplied(state.reviewDir, fixableFindings);

  logger.info("이슈 수정 완료", { fixedCount, failedCount });

  return {
    success: failedCount === 0,
    fixedCount,
    failedCount,
    durationMs,
  };
}

function collectAllFindings(state: ReviewState): readonly ReviewFinding[] {
  const findings: ReviewFinding[] = [];

  for (const group of state.groups) {
    for (const unit of group.units) {
      for (const task of unit.tasks) {
        if (!task.completed) continue;

        try {
          const content = readFileSync(task.resultPath, "utf-8");
          const parsed = parseFindingsFromResult(content);
          findings.push(...parsed);
        } catch {
          // 읽기 실패 무시
        }
      }
    }
  }

  return findings;
}

function parseFindingsFromResult(content: string): readonly ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const sections = content.split("### F");

  for (let i = 1; i < sections.length; i++) {
    const section = "F" + (sections[i] ?? "");
    const idMatch = /^(F\d+)/.exec(section);
    const fileMatch = /- file:\s*`?([^`\n]+)`?/i.exec(section);
    const severityMatch = /- severity:\s*(\w+)/i.exec(section);
    const categoryMatch = /- category:\s*(\w+)/i.exec(section);
    const messageMatch = /- message:\s*(.+)/i.exec(section);
    const fixableMatch = /- fixable:\s*(true|false)/i.exec(section);

    if (!fileMatch || !messageMatch) continue;

    findings.push({
      id: idMatch?.[1] ?? `F${String(i).padStart(3, "0")}`,
      file: fileMatch[1]?.trim() ?? "",
      severity: (severityMatch?.[1]?.toLowerCase() ?? "medium") as ReviewFinding["severity"],
      category: categoryMatch?.[1]?.trim() ?? "quality",
      message: messageMatch[1]?.trim() ?? "",
      fixable: fixableMatch?.[1] === "true",
    });
  }

  return findings;
}

function groupFindingsByFile(
  findings: readonly ReviewFinding[]
): Map<string, readonly ReviewFinding[]> {
  const map = new Map<string, ReviewFinding[]>();

  for (const finding of findings) {
    const existing = map.get(finding.file) ?? [];
    map.set(finding.file, [...existing, finding]);
  }

  return map;
}

async function fixFileIssues(
  projectPath: string,
  filePath: string,
  findings: readonly ReviewFinding[],
  config: ReviewConfig
): Promise<boolean> {
  const context = assembleFileContents(projectPath, [filePath]);

  if (context.includedFiles.length === 0) {
    logger.warn(`수정 대상 파일 없음: ${filePath}`);
    return false;
  }

  const findingsText = findings
    .map(
      (f) =>
        `[${f.severity.toUpperCase()}] ${f.message}${f.suggestion ? `\n  제안: ${f.suggestion}` : ""}`
    )
    .join("\n\n");

  const prompt = buildFixPrompt({
    findings: findingsText,
    fileContents: context.fileContents,
    projectPath,
  });

  logger.info(`파일 수정: ${filePath} (${findings.length}개 이슈)`);

  const result = await runClaude({
    prompt,
    cwd: projectPath,
    timeout: config.project.taskTimeout,
    maxTurns: config.project.maxTurns,
  });

  return result.success;
}

function markFixesApplied(
  reviewDir: string,
  findings: readonly ReviewFinding[]
): void {
  const fixedPath = resolve(reviewDir, "FIXES-APPLIED.md");
  const content = [
    "# Fixes Applied",
    "",
    `적용 시각: ${new Date().toISOString()}`,
    `수정된 이슈: ${findings.length}개`,
    "",
    ...findings.map((f) => `- [${f.severity}] ${f.file}: ${f.message}`),
  ].join("\n");

  writeFileSync(fixedPath, content);
}
