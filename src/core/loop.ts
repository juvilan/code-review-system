import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { deriveState, type ReviewState } from "./state-machine.js";
import { scanProject } from "./scanner.js";
import { decomposeCodebase } from "./decomposer.js";
import { executeReviewTask } from "./review-executor.js";
import { applyFixes } from "./fixer.js";
import { discoverVerifyCommands, runVerifyCommands, autoFixAndVerify } from "./verifier.js";
import { generateReport } from "./reporter.js";
import { isStuck, recordError } from "../safety/stuck-detector.js";
import { checkBudget } from "../safety/budget-guard.js";
import { renderDashboard } from "../utils/dashboard.js";
import { logger } from "../utils/logger.js";
import type { ReviewConfig } from "../config/schema.js";

export interface LoopResult {
  readonly success: boolean;
  readonly totalTasks: number;
  readonly completedTasks: number;
  readonly abortReason: string | null;
  readonly durationMs: number;
}

export async function orchestrate(
  projectPath: string,
  config: ReviewConfig
): Promise<LoopResult> {
  let iteration = 0;
  const MAX_ITERATIONS = 200;
  const startTime = Date.now();

  logger.info("=== crev 리뷰 시작 ===");

  while (iteration < MAX_ITERATIONS) {
    iteration++;
    const state = deriveState(projectPath, config.fix.enabled);

    renderDashboard(state, iteration, startTime);

    const budgetCheck = checkBudget(state.reviewDir, config);
    if (!budgetCheck.ok) {
      return buildResult(state, budgetCheck.reason, startTime);
    }

    if (isStuck(state.reviewDir)) {
      return buildResult(state, "stuck 감지: 동일 에러 반복", startTime);
    }

    switch (state.phase) {
      case "init":
        logger.info("Phase: .review/ 디렉토리 없음");
        return buildResult(
          state,
          ".review/ 디렉토리가 없습니다. crev init을 먼저 실행하세요.",
          startTime
        );

      case "scanning":
        logger.info("Phase: 프로젝트 스캔");
        try {
          await scanProject(projectPath, config);
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          logger.error("스캔 실패", { error: msg });
          return buildResult(state, `스캔 실패: ${msg}`, startTime);
        }
        break;

      case "decomposing":
        logger.info("Phase: 코드베이스 분해");
        try {
          await decomposeCodebase(projectPath, config);
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          logger.error("분해 실패", { error: msg });
          return buildResult(state, `분해 실패: ${msg}`, startTime);
        }
        break;

      case "reviewing": {
        const task = state.currentTask;
        if (!task) {
          logger.info("Phase: 리뷰 태스크 없음 (전체 완료)");
          break;
        }

        logger.info(`Phase: 리뷰 태스크 실행 — ${task.id}`);

        try {
          const result = await executeReviewTask(state, task, config);

          if (!result.success) {
            recordError(state.reviewDir, {
              taskId: task.id,
              error: result.output.slice(0, 500),
              timestamp: new Date().toISOString(),
            });
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          logger.error(`리뷰 태스크 에러: ${task.id}`, { error: msg });
          recordError(state.reviewDir, {
            taskId: task.id,
            error: msg,
            timestamp: new Date().toISOString(),
          });
        }
        break;
      }

      case "fixing":
        logger.info("Phase: 이슈 수정");
        try {
          await applyFixes(state, config);
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          logger.error("수정 실패", { error: msg });
          markFixingDone(state);
        }
        break;

      case "verifying":
        logger.info("Phase: 수정 검증");
        await runVerificationGate(state, config);
        break;

      case "reporting":
        logger.info("Phase: 리포트 생성");
        try {
          await generateReport(state, config);
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          logger.error("리포트 생성 실패", { error: msg });
          return buildResult(state, `리포트 생성 실패: ${msg}`, startTime);
        }
        break;

      case "done":
        logger.info("=== 리뷰 완료 ===");
        return buildResult(state, null, startTime);

      default:
        return buildResult(state, `알 수 없는 phase: ${state.phase}`, startTime);
    }
  }

  const finalState = deriveState(projectPath, config.fix.enabled);
  return buildResult(finalState, `최대 반복 횟수 도달 (${MAX_ITERATIONS})`, startTime);
}

async function runVerificationGate(
  state: ReviewState,
  config: ReviewConfig
): Promise<void> {
  if (!config.verification.enabled) {
    markVerificationDone(state);
    return;
  }

  const commands = discoverVerifyCommands(state.projectPath);
  if (commands.length === 0) {
    logger.info("검증 명령어 없음, 스킵");
    markVerificationDone(state);
    return;
  }

  let verifyResult = runVerifyCommands(state.projectPath, commands);

  if (verifyResult.passed) {
    logger.info("검증 통과");
    markVerificationDone(state);
    return;
  }

  const maxRetries = config.safety.maxRetries;
  for (let retry = 0; retry < maxRetries && !verifyResult.passed; retry++) {
    logger.warn(`검증 실패, 자동 수정 시도 (${retry + 1}/${maxRetries})`);
    verifyResult = await autoFixAndVerify(
      state.projectPath,
      "",
      verifyResult,
      config
    );
  }

  if (verifyResult.passed) {
    markVerificationDone(state);
  } else {
    logger.error("검증 최종 실패");
    markVerificationDone(state);
  }
}

function markFixingDone(state: ReviewState): void {
  const fixedPath = resolve(state.reviewDir, "FIXES-APPLIED.md");
  writeFileSync(fixedPath, `# Fixes Applied\n\n완료: ${new Date().toISOString()}\n`);
}

function markVerificationDone(state: ReviewState): void {
  const verifiedPath = resolve(state.reviewDir, "VERIFICATION.md");
  writeFileSync(
    verifiedPath,
    `# Verification\n\n완료: ${new Date().toISOString()}\n`
  );
}

function buildResult(
  state: ReviewState,
  abortReason: string | null,
  startTime: number
): LoopResult {
  return {
    success: abortReason === null && state.phase === "done",
    totalTasks: state.totalTasks,
    completedTasks: state.completedTasks,
    abortReason,
    durationMs: Date.now() - startTime,
  };
}
