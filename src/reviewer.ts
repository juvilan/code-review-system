import { resolve } from "node:path";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { orchestrate, type LoopResult } from "./core/loop.js";
import { deriveState, getProgressString } from "./core/state-machine.js";
import { generateReport } from "./core/reporter.js";
import { loadConfig } from "./config/loader.js";
import { configureLogger } from "./utils/logger.js";
import { generateMetricsReport } from "./utils/cost-tracker.js";
import type { ReviewMode } from "./config/schema.js";

export interface ReviewOptions {
  readonly projectPath?: string;
  readonly mode?: ReviewMode;
  readonly diffBase?: string;
  readonly categories?: readonly string[];
  readonly fix?: boolean;
  readonly verbose?: boolean;
  readonly includePatterns?: readonly string[];
  readonly excludePatterns?: readonly string[];
}

export async function startReview(options: ReviewOptions = {}): Promise<LoopResult> {
  const projectPath = resolve(options.projectPath ?? process.cwd());
  const config = loadConfig(projectPath);

  const mergedConfig = {
    ...config,
    review: {
      ...config.review,
      mode: options.mode ?? config.review.mode,
      diffBase: options.diffBase ?? config.review.diffBase,
      categories: options.categories
        ? [...options.categories]
        : config.review.categories,
      includePatterns: options.includePatterns
        ? [...options.includePatterns]
        : config.review.includePatterns,
      excludePatterns: options.excludePatterns
        ? [...options.excludePatterns]
        : config.review.excludePatterns,
    },
    fix: {
      ...config.fix,
      enabled: options.fix ?? config.fix.enabled,
    },
  };

  if (options.verbose) {
    configureLogger({
      level: "debug",
      filePath: resolve(projectPath, ".review", "crev.log"),
    });
  }

  ensureReviewDir(projectPath);

  return orchestrate(projectPath, mergedConfig);
}

export function status(projectPath?: string): void {
  const resolvedPath = resolve(projectPath ?? process.cwd());

  try {
    const config = loadConfig(resolvedPath);
    const state = deriveState(resolvedPath, config.fix.enabled);

    console.log("\n  crev 상태");
    console.log("  ──────────────────");
    console.log(`  프로젝트: ${resolvedPath}`);
    console.log(`  상태:     ${getProgressString(state)}`);
    console.log(`  총 태스크: ${state.totalTasks}`);
    console.log(`  완료:     ${state.completedTasks}`);
    console.log(`  수정 대상: ${state.hasUnfixedIssues ? "있음" : "없음"}`);
    console.log();
  } catch (error) {
    console.error(
      `\n  상태 조회 실패: ${error instanceof Error ? error.message : String(error)}\n`
    );
  }
}

export async function resume(projectPath?: string): Promise<LoopResult> {
  const resolvedPath = resolve(projectPath ?? process.cwd());
  const config = loadConfig(resolvedPath);
  const state = deriveState(resolvedPath, config.fix.enabled);

  if (state.phase === "init") {
    return {
      success: false,
      totalTasks: 0,
      completedTasks: 0,
      abortReason: ".review/ 디렉토리가 없습니다. crev init을 먼저 실행하세요.",
      durationMs: 0,
    };
  }

  return orchestrate(resolvedPath, config);
}

export async function regenerateReport(options: {
  readonly projectPath?: string;
  readonly format?: "markdown" | "json";
  readonly groupBy?: "severity" | "category" | "file";
}): Promise<void> {
  const resolvedPath = resolve(options.projectPath ?? process.cwd());
  const config = loadConfig(resolvedPath);

  const mergedConfig = {
    ...config,
    report: {
      ...config.report,
      format: options.format ?? config.report.format,
      groupBy: options.groupBy ?? config.report.groupBy,
    },
  };

  const state = deriveState(resolvedPath, config.fix.enabled);

  if (state.totalTasks === 0) {
    console.log("\n  리뷰 데이터 없음 (리뷰를 먼저 실행하세요)\n");
    return;
  }

  await generateReport(state, mergedConfig);
  console.log("\n  리포트 재생성 완료: .review/REVIEW-REPORT.md\n");
}

export function showMetrics(projectPath?: string): void {
  const resolvedPath = resolve(projectPath ?? process.cwd());
  const reviewDir = resolve(resolvedPath, ".review");
  console.log(generateMetricsReport(reviewDir));
}

function ensureReviewDir(projectPath: string): void {
  const reviewDir = resolve(projectPath, ".review");
  mkdirSync(reviewDir, { recursive: true });
}

export function initProject(projectPath?: string): void {
  const resolvedPath = resolve(projectPath ?? process.cwd());
  const reviewDir = resolve(resolvedPath, ".review");

  mkdirSync(reviewDir, { recursive: true });

  const projectName = resolvedPath.split("/").pop() ?? "my-project";
  const configContent = `version: 1

forge:
  path: ~/.claude

project:
  name: ${projectName}
  taskTimeout: 300000
  maxTurns: 10

review:
  mode: full
  categories: [quality, security]
  maxFilesPerUnit: 15

fix:
  enabled: false
  requireApproval: true

safety:
  maxRetries: 3
  maxTotalSessions: 100

verification:
  enabled: true

report:
  format: markdown
  groupBy: severity
`;

  const configPath = resolve(reviewDir, "config.yaml");
  if (!existsSync(configPath)) {
    writeFileSync(configPath, configContent);
    console.log(`\n  .review/ 초기화 완료 (${resolvedPath})`);
    console.log(`  다음 단계: crev review -p ${resolvedPath}\n`);
  } else {
    console.log(`\n  이미 초기화됨: ${configPath}\n`);
  }
}
