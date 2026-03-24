#!/usr/bin/env node

import { Command } from "commander";
import {
  startReview,
  status,
  resume,
  regenerateReport,
  showMetrics,
  initProject,
} from "./reviewer.js";

const program = new Command();

program
  .name("crev")
  .description("Anvil 기반 코드 검토/개선 CLI — 코드베이스를 분해하고 fresh context에서 전문 에이전트가 리뷰")
  .version("0.1.0");

program
  .command("init")
  .description("프로젝트에 .review/ 디렉토리 초기화")
  .option("-p, --project <path>", "프로젝트 디렉토리 경로")
  .action((opts) => {
    initProject(opts.project);
  });

program
  .command("review")
  .description("코드 리뷰 파이프라인 전체 실행 (스캔→분해→리뷰→리포트)")
  .option("-p, --project <path>", "프로젝트 디렉토리 경로")
  .option(
    "-m, --mode <mode>",
    "리뷰 모드: full (전체), diff (변경 파일만), category (카테고리 집중)",
    "full"
  )
  .option("--diff-base <ref>", "diff 모드 기준 git ref (예: main, HEAD~5)")
  .option(
    "--categories <cats>",
    "리뷰 카테고리 (쉼표 구분, 예: quality,security)",
    "quality,security"
  )
  .option("--fix", "발견된 이슈 자동 수정 활성화", false)
  .option("-v, --verbose", "상세 로그 출력")
  .option("--include <patterns>", "포함 파일 패턴 (쉼표 구분)")
  .option("--exclude <patterns>", "제외 파일 패턴 (쉼표 구분)")
  .action(async (opts) => {
    try {
      const result = await startReview({
        projectPath: opts.project,
        mode: opts.mode as "full" | "diff" | "category",
        diffBase: opts.diffBase,
        categories: opts.categories
          ? (opts.categories as string).split(",").map((s: string) => s.trim())
          : undefined,
        fix: opts.fix as boolean,
        verbose: opts.verbose as boolean,
        includePatterns: opts.include
          ? (opts.include as string).split(",").map((s: string) => s.trim())
          : undefined,
        excludePatterns: opts.exclude
          ? (opts.exclude as string).split(",").map((s: string) => s.trim())
          : undefined,
      });

      if (result.success) {
        console.log(
          `\n  완료: ${result.completedTasks}/${result.totalTasks} 태스크\n`
        );
        console.log("  리포트: .review/REVIEW-REPORT.md\n");
      } else {
        console.log(
          `\n  중단: ${result.abortReason}\n  진행: ${result.completedTasks}/${result.totalTasks}\n`
        );
        process.exit(1);
      }
    } catch (error) {
      console.error(
        `\n  에러: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exit(1);
    }
  });

program
  .command("status")
  .description("현재 리뷰 진행 상태 확인")
  .option("-p, --project <path>", "프로젝트 디렉토리 경로")
  .action((opts) => {
    status(opts.project);
  });

program
  .command("resume")
  .description("중단된 리뷰 이어서 실행")
  .option("-p, --project <path>", "프로젝트 디렉토리 경로")
  .action(async (opts) => {
    try {
      const result = await resume(opts.project);

      if (result.success) {
        console.log(
          `\n  완료: ${result.completedTasks}/${result.totalTasks} 태스크\n`
        );
      } else {
        console.log(
          `\n  중단: ${result.abortReason}\n  진행: ${result.completedTasks}/${result.totalTasks}\n`
        );
        process.exit(1);
      }
    } catch (error) {
      console.error(
        `\n  에러: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exit(1);
    }
  });

program
  .command("report")
  .description("기존 리뷰 데이터로 리포트 재생성")
  .option("-p, --project <path>", "프로젝트 디렉토리 경로")
  .option("--format <fmt>", "출력 형식: markdown 또는 json", "markdown")
  .option(
    "--group-by <key>",
    "그룹 기준: severity, category, 또는 file",
    "severity"
  )
  .action(async (opts) => {
    try {
      await regenerateReport({
        projectPath: opts.project,
        format: opts.format as "markdown" | "json",
        groupBy: opts.groupBy as "severity" | "category" | "file",
      });
    } catch (error) {
      console.error(
        `\n  에러: ${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exit(1);
    }
  });

program
  .command("metrics")
  .description("세션 사용량 리포트")
  .option("-p, --project <path>", "프로젝트 디렉토리 경로")
  .action((opts) => {
    showMetrics(opts.project);
  });

program
  .command("clean")
  .description(".review/ 디렉토리 제거")
  .option("-p, --project <path>", "프로젝트 디렉토리 경로")
  .action(async (opts) => {
    const { resolve } = await import("node:path");
    const { rmSync, existsSync } = await import("node:fs");
    const projectPath = resolve(opts.project ?? process.cwd());
    const reviewDir = resolve(projectPath, ".review");

    if (!existsSync(reviewDir)) {
      console.log(`\n  .review/ 디렉토리 없음\n`);
      return;
    }

    rmSync(reviewDir, { recursive: true, force: true });
    console.log(`\n  .review/ 제거 완료\n`);
  });

program.parse();
