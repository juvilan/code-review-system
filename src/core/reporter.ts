import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { runClaude } from "../utils/claude-runner.js";
import { buildReportPrompt } from "../prompt/builder.js";
import { logger } from "../utils/logger.js";
import type { ReviewState } from "./state-machine.js";
import type { ReviewConfig, ReviewFinding, Severity } from "../config/schema.js";

export interface ReviewReport {
  readonly projectName: string;
  readonly totalFindings: number;
  readonly bySeverity: Record<Severity, number>;
  readonly byCategory: Record<string, number>;
  readonly critical: readonly ReviewFinding[];
  readonly high: readonly ReviewFinding[];
  readonly medium: readonly ReviewFinding[];
  readonly low: readonly ReviewFinding[];
  readonly info: readonly ReviewFinding[];
  readonly content: string;
}

export async function generateReport(
  state: ReviewState,
  config: ReviewConfig
): Promise<ReviewReport> {
  logger.info("리포트 생성 시작");

  const allFindings = collectAllFindings(state);
  const report = buildReport(allFindings, config.project.name, config);

  const content = await generateReportContent(allFindings, config, report);
  const finalReport = { ...report, content };

  writeReportFile(state.reviewDir, finalReport);

  logger.info("리포트 생성 완료", { totalFindings: finalReport.totalFindings });

  return finalReport;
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
    const lineMatch = /- line:\s*(\d+)/i.exec(section);
    const severityMatch = /- severity:\s*(\w+)/i.exec(section);
    const categoryMatch = /- category:\s*(\w+)/i.exec(section);
    const messageMatch = /- message:\s*(.+)/i.exec(section);
    const suggestionMatch = /- suggestion:\s*([\s\S]+?)(?=\n-|$)/i.exec(section);
    const fixableMatch = /- fixable:\s*(true|false)/i.exec(section);

    if (!fileMatch || !messageMatch) continue;

    findings.push({
      id: idMatch?.[1] ?? `F${String(i).padStart(3, "0")}`,
      file: fileMatch[1]?.trim() ?? "",
      line: lineMatch ? parseInt(lineMatch[1] ?? "0", 10) : undefined,
      severity: (severityMatch?.[1]?.toLowerCase() ?? "medium") as Severity,
      category: categoryMatch?.[1]?.trim() ?? "quality",
      message: messageMatch[1]?.trim() ?? "",
      suggestion: suggestionMatch?.[1]?.trim(),
      fixable: fixableMatch?.[1] === "true",
    });
  }

  return findings;
}

function buildReport(
  findings: readonly ReviewFinding[],
  projectName: string,
  config: ReviewConfig
): Omit<ReviewReport, "content"> {
  const bySeverity: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };

  const byCategory: Record<string, number> = {};

  for (const f of findings) {
    bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
    byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
  }

  return {
    projectName,
    totalFindings: findings.length,
    bySeverity,
    byCategory,
    critical: findings.filter((f) => f.severity === "critical"),
    high: findings.filter((f) => f.severity === "high"),
    medium: findings.filter((f) => f.severity === "medium"),
    low: findings.filter((f) => f.severity === "low"),
    info: findings.filter((f) => f.severity === "info"),
  };
}

async function generateReportContent(
  findings: readonly ReviewFinding[],
  config: ReviewConfig,
  report: Omit<ReviewReport, "content">
): Promise<string> {
  if (findings.length === 0) {
    return buildNoIssueReport(report.projectName);
  }

  const findingsText = findings
    .map(
      (f) =>
        `[${f.severity.toUpperCase()}] ${f.file}${f.line ? `:${f.line}` : ""} — ${f.message}`
    )
    .join("\n");

  try {
    const prompt = buildReportPrompt({
      allFindings: findingsText,
      projectName: report.projectName,
      categories: config.review.categories,
      groupBy: config.report.groupBy,
    });

    const result = await runClaude({
      prompt,
      cwd: process.cwd(),
      timeout: 120_000,
      maxTurns: 5,
    });

    if (result.success && result.output.trim()) {
      return result.output.trim();
    }
  } catch (error) {
    logger.warn("리포트 생성 실패, 기본 리포트 사용", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return buildDefaultReport(report);
}

function buildNoIssueReport(projectName: string): string {
  return [
    `# ${projectName} 코드 리뷰 리포트`,
    "",
    `생성 시각: ${new Date().toISOString()}`,
    "",
    "## 결과",
    "",
    "발견된 이슈가 없습니다. 코드 품질이 우수합니다.",
  ].join("\n");
}

function buildDefaultReport(report: Omit<ReviewReport, "content">): string {
  const severityOrder: Severity[] = ["critical", "high", "medium", "low", "info"];

  const lines = [
    `# ${report.projectName} 코드 리뷰 리포트`,
    "",
    `생성 시각: ${new Date().toISOString()}`,
    "",
    "## 요약",
    "",
    `총 이슈: **${report.totalFindings}개**`,
    "",
    "| 심각도 | 건수 |",
    "|--------|------|",
    ...severityOrder.map((s) => `| ${s} | ${report.bySeverity[s]} |`),
    "",
    "## 카테고리별",
    "",
    ...Object.entries(report.byCategory).map(([cat, count]) => `- ${cat}: ${count}개`),
    "",
  ];

  for (const severity of severityOrder) {
    const items = report[severity];
    if (items.length === 0) continue;

    lines.push(`## ${severity.toUpperCase()} (${items.length}개)`);
    lines.push("");

    for (const f of items) {
      lines.push(`### ${f.id}: ${f.file}${f.line ? `:${f.line}` : ""}`);
      lines.push(`- **카테고리**: ${f.category}`);
      lines.push(`- **메시지**: ${f.message}`);
      if (f.suggestion) lines.push(`- **제안**: ${f.suggestion}`);
      lines.push(`- **수정 가능**: ${f.fixable ? "예" : "아니오"}`);
      lines.push("");
    }
  }

  return lines.join("\n");
}

function writeReportFile(reviewDir: string, report: ReviewReport): void {
  const reportPath = resolve(reviewDir, "REVIEW-REPORT.md");
  writeFileSync(reportPath, report.content);
}
