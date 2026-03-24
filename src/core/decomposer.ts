import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { runClaude } from "../utils/claude-runner.js";
import { buildDecomposePrompt } from "../prompt/builder.js";
import {
  collectFiles,
  groupFilesByDirectory,
} from "../utils/file-collector.js";
import { logger } from "../utils/logger.js";
import type { ReviewConfig } from "../config/schema.js";

export interface DecomposedGroup {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly units: readonly DecomposedUnit[];
}

export interface DecomposedUnit {
  readonly id: string;
  readonly title: string;
  readonly files: readonly string[];
  readonly category: string;
}

export async function decomposeCodebase(
  projectPath: string,
  config: ReviewConfig
): Promise<void> {
  logger.info("코드베이스 분해 시작");

  const reviewDir = resolve(projectPath, ".review");
  const scanPath = resolve(reviewDir, "PROJECT-SCAN.md");
  const scanContent = readFileSync(scanPath, "utf-8");

  const decomposition = await generateDecomposition(
    projectPath,
    scanContent,
    config
  );

  writeReviewPlan(reviewDir, decomposition);
  createGroupDirectories(reviewDir, decomposition);

  logger.info("코드베이스 분해 완료", {
    groups: decomposition.length,
    totalUnits: decomposition.reduce((n, g) => n + g.units.length, 0),
  });
}

async function generateDecomposition(
  projectPath: string,
  scanContent: string,
  config: ReviewConfig
): Promise<readonly DecomposedGroup[]> {
  try {
    const prompt = buildDecomposePrompt(scanContent, config.review.categories);
    const result = await runClaude({
      prompt,
      cwd: projectPath,
      timeout: config.project.taskTimeout,
      maxTurns: 5,
    });

    if (result.success && result.output.trim()) {
      const parsed = parseDecompositionOutput(result.output);
      if (parsed.length > 0) {
        return parsed;
      }
    }
  } catch (error) {
    logger.warn("LLM 분해 실패, 자동 분해로 폴백", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return autoDecompose(projectPath, config);
}

function parseDecompositionOutput(output: string): readonly DecomposedGroup[] {
  const groups: DecomposedGroup[] = [];

  const groupMatches = output.matchAll(
    /^##\s+G(\d+)[:\s]+(.+?)$([\s\S]*?)(?=^##\s+G\d+|$)/gm
  );

  for (const match of groupMatches) {
    const groupNum = match[1]?.padStart(2, "0") ?? "01";
    const title = match[2]?.trim() ?? `그룹 ${groupNum}`;
    const body = match[3] ?? "";

    const units = parseUnitsFromBody(body, `G${groupNum}`);

    if (units.length > 0) {
      groups.push({
        id: `G${groupNum}`,
        title,
        description: body.trim().split("\n")[0] ?? "",
        units,
      });
    }
  }

  return groups;
}

function parseUnitsFromBody(
  body: string,
  groupId: string
): readonly DecomposedUnit[] {
  const units: DecomposedUnit[] = [];
  const unitMatches = body.matchAll(
    /^###\s+U(\d+)[:\s]+(.+?)$([\s\S]*?)(?=^###\s+U\d+|$)/gm
  );

  let unitIdx = 1;
  for (const match of unitMatches) {
    const unitNum = match[1]?.padStart(2, "0") ?? String(unitIdx).padStart(2, "0");
    const title = match[2]?.trim() ?? `유닛 ${unitNum}`;
    const unitBody = match[3] ?? "";

    const files = extractFilesFromText(unitBody);
    const category = extractCategoryFromText(unitBody);

    units.push({
      id: `U${unitNum}`,
      title,
      files,
      category,
    });
    unitIdx++;
  }

  return units;
}

function extractFilesFromText(text: string): readonly string[] {
  const files: string[] = [];
  const matches = text.matchAll(/`([^`]+\.[a-zA-Z0-9]+)`/g);
  for (const match of matches) {
    if (match[1]) files.push(match[1]);
  }
  return files;
}

function extractCategoryFromText(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("security") || lower.includes("보안")) return "security";
  if (lower.includes("refactor") || lower.includes("리팩토링")) return "refactoring";
  if (lower.includes("test") || lower.includes("테스트")) return "test";
  if (lower.includes("database") || lower.includes("db")) return "database";
  return "quality";
}

function autoDecompose(
  projectPath: string,
  config: ReviewConfig
): readonly DecomposedGroup[] {
  logger.info("자동 분해 실행");

  const files = collectFiles(projectPath, {
    includePatterns: config.review.includePatterns,
    excludePatterns: config.review.excludePatterns,
  });

  const fileGroups = groupFilesByDirectory(files, config.review.maxFilesPerUnit);
  const groups: DecomposedGroup[] = [];

  for (let gi = 0; gi < config.review.categories.length; gi++) {
    const category = config.review.categories[gi] ?? "quality";
    const groupId = `G${String(gi + 1).padStart(2, "0")}`;
    const units: DecomposedUnit[] = [];

    for (let ui = 0; ui < fileGroups.length; ui++) {
      const fileGroup = fileGroups[ui] ?? [];
      const unitId = `U${String(ui + 1).padStart(2, "0")}`;

      units.push({
        id: unitId,
        title: `${fileGroup[0]?.relativePath.split("/")[0] ?? "파일 그룹"} (${ui + 1})`,
        files: fileGroup.map((f) => f.relativePath),
        category,
      });
    }

    groups.push({
      id: groupId,
      title: `${category} 리뷰`,
      description: `${category} 카테고리 전체 코드베이스 리뷰`,
      units,
    });
  }

  return groups;
}

function writeReviewPlan(
  reviewDir: string,
  groups: readonly DecomposedGroup[]
): void {
  const planPath = resolve(reviewDir, "REVIEW-PLAN.md");
  const totalUnits = groups.reduce((n, g) => n + g.units.length, 0);

  const lines = [
    "# Review Plan",
    "",
    `총 그룹: ${groups.length}, 총 유닛: ${totalUnits}`,
    "",
  ];

  for (const group of groups) {
    lines.push(`## ${group.id}: ${group.title}`);
    lines.push("");
    lines.push(group.description);
    lines.push("");

    for (const unit of group.units) {
      lines.push(`### ${unit.id}: ${unit.title}`);
      lines.push(`- category: ${unit.category}`);
      lines.push(`- files: ${unit.files.length}개`);
      lines.push("");
    }
  }

  writeFileSync(planPath, lines.join("\n"));
}

function createGroupDirectories(
  reviewDir: string,
  groups: readonly DecomposedGroup[]
): void {
  for (const group of groups) {
    const groupDir = resolve(reviewDir, "groups", group.id);
    mkdirSync(groupDir, { recursive: true });

    writeFileSync(
      resolve(groupDir, "PLAN.md"),
      `# ${group.id}: ${group.title}\n\n${group.description}\n`
    );

    for (const unit of group.units) {
      const unitDir = resolve(groupDir, "units", unit.id);
      const tasksDir = resolve(unitDir, "tasks");
      mkdirSync(tasksDir, { recursive: true });

      const unitPlan = [
        `# ${unit.id}: ${unit.title}`,
        "",
        `category: ${unit.category}`,
        "",
        "## 리뷰 대상 파일",
        "",
        ...unit.files.map((f) => `- \`${f}\``),
        "",
      ].join("\n");

      writeFileSync(resolve(unitDir, "PLAN.md"), unitPlan);

      const taskId = "R01";
      const taskPlan = [
        `# ${taskId}: ${unit.title} - ${unit.category} 리뷰`,
        "",
        `category: ${unit.category}`,
        "",
        "## 리뷰 대상 파일",
        "",
        ...unit.files.map((f) => `- \`${f}\``),
        "",
        "## 리뷰 지침",
        "",
        `${unit.category} 관점에서 각 파일을 철저히 검토하고 이슈를 RESULT 형식으로 출력하라.`,
      ].join("\n");

      writeFileSync(resolve(tasksDir, `${taskId}-PLAN.md`), taskPlan);
    }
  }
}
