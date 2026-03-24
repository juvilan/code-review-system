import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { execSync } from "node:child_process";
import { collectFiles, type FileCollectorOptions } from "../utils/file-collector.js";
import { runClaude } from "../utils/claude-runner.js";
import { loadTemplate, fillTemplate } from "../prompt/builder.js";
import { logger } from "../utils/logger.js";
import type { ReviewConfig } from "../config/schema.js";

export interface ProjectScan {
  readonly projectName: string;
  readonly projectPath: string;
  readonly techStack: readonly string[];
  readonly totalFiles: number;
  readonly filesByExtension: Record<string, number>;
  readonly availableScripts: readonly string[];
  readonly hasGit: boolean;
  readonly recentChangedFiles: readonly string[];
  readonly summary: string;
}

export async function scanProject(
  projectPath: string,
  config: ReviewConfig
): Promise<ProjectScan> {
  logger.info("프로젝트 스캔 시작", { projectPath });

  const collectorOptions: FileCollectorOptions = {
    includePatterns: config.review.includePatterns,
    excludePatterns: config.review.excludePatterns,
  };

  const files = collectFiles(projectPath, collectorOptions);

  const filesByExtension = countByExtension(files.map((f) => f.extension));
  const techStack = detectTechStack(projectPath, filesByExtension);
  const availableScripts = detectScripts(projectPath);
  const hasGit = existsSync(resolve(projectPath, ".git"));
  const recentChangedFiles = hasGit ? getRecentChangedFiles(projectPath) : [];

  const scanData: Omit<ProjectScan, "summary"> = {
    projectName: config.project.name,
    projectPath,
    techStack,
    totalFiles: files.length,
    filesByExtension,
    availableScripts,
    hasGit,
    recentChangedFiles,
  };

  const summary = await generateScanSummary(scanData, config);

  const scan: ProjectScan = { ...scanData, summary };

  writeScanResult(projectPath, scan);

  logger.info("프로젝트 스캔 완료", { totalFiles: files.length });

  return scan;
}

function countByExtension(extensions: readonly string[]): Record<string, number> {
  const result: Record<string, number> = {};
  for (const ext of extensions) {
    result[ext] = (result[ext] ?? 0) + 1;
  }
  return result;
}

function detectTechStack(
  projectPath: string,
  filesByExt: Record<string, number>
): readonly string[] {
  const stack: string[] = [];

  const pkgPath = resolve(projectPath, "package.json");
  if (existsSync(pkgPath)) {
    stack.push("Node.js");
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps["typescript"]) stack.push("TypeScript");
      if (deps["react"] || deps["next"]) stack.push("React");
      if (deps["vue"]) stack.push("Vue");
      if (deps["express"] || deps["fastify"] || deps["hono"]) stack.push("Backend");
      if (deps["prisma"] || deps["drizzle-orm"]) stack.push("ORM");
      if (deps["vitest"] || deps["jest"]) stack.push("Testing");
    } catch {
      // 무시
    }
  }

  if (existsSync(resolve(projectPath, "pyproject.toml")) || filesByExt[".py"]) {
    stack.push("Python");
  }
  if (existsSync(resolve(projectPath, "go.mod")) || filesByExt[".go"]) {
    stack.push("Go");
  }
  if (existsSync(resolve(projectPath, "Cargo.toml")) || filesByExt[".rs"]) {
    stack.push("Rust");
  }

  return stack;
}

function detectScripts(projectPath: string): readonly string[] {
  const scripts: string[] = [];

  const pkgPath = resolve(projectPath, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
      const pkgScripts = pkg.scripts ?? {};
      if (pkgScripts["test"]) scripts.push("npm test");
      if (pkgScripts["lint"]) scripts.push("npm run lint");
      if (pkgScripts["typecheck"] || pkgScripts["type-check"]) {
        scripts.push("npm run " + (pkgScripts["typecheck"] ? "typecheck" : "type-check"));
      }
      if (pkgScripts["build"]) scripts.push("npm run build");
    } catch {
      // 무시
    }
  }

  if (existsSync(resolve(projectPath, "Makefile"))) {
    try {
      const content = readFileSync(resolve(projectPath, "Makefile"), "utf-8");
      if (content.includes("test:")) scripts.push("make test");
      if (content.includes("lint:")) scripts.push("make lint");
    } catch {
      // 무시
    }
  }

  return scripts;
}

function getRecentChangedFiles(projectPath: string): readonly string[] {
  try {
    const output = execSync("git log --name-only --pretty=format: -10 HEAD", {
      cwd: projectPath,
      encoding: "utf-8",
      stdio: "pipe",
      timeout: 10_000,
    });
    return [...new Set(output.trim().split("\n").filter(Boolean))].slice(0, 20);
  } catch {
    return [];
  }
}

async function generateScanSummary(
  scanData: Omit<ProjectScan, "summary">,
  config: ReviewConfig
): Promise<string> {
  try {
    const template = loadTemplate("scan-project");
    const prompt = fillTemplate(template, {
      PROJECT_NAME: scanData.projectName,
      PROJECT_PATH: scanData.projectPath,
      TECH_STACK: scanData.techStack.join(", "),
      TOTAL_FILES: String(scanData.totalFiles),
      FILE_TYPES: Object.entries(scanData.filesByExtension)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 10)
        .map(([ext, count]) => `${ext}: ${count}`)
        .join(", "),
      SCRIPTS: scanData.availableScripts.join(", "),
    });

    const result = await runClaude({
      prompt,
      cwd: scanData.projectPath,
      timeout: config.project.taskTimeout,
      maxTurns: 3,
    });

    if (result.success && result.output.trim()) {
      return result.output.trim();
    }
  } catch (error) {
    logger.warn("스캔 요약 생성 실패, 기본 요약 사용", {
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return buildDefaultSummary(scanData);
}

function buildDefaultSummary(scanData: Omit<ProjectScan, "summary">): string {
  return [
    `프로젝트: ${scanData.projectName}`,
    `기술 스택: ${scanData.techStack.join(", ") || "미감지"}`,
    `총 파일: ${scanData.totalFiles}개`,
    `Git: ${scanData.hasGit ? "있음" : "없음"}`,
  ].join("\n");
}

function writeScanResult(projectPath: string, scan: ProjectScan): void {
  const reviewDir = resolve(projectPath, ".review");
  mkdirSync(reviewDir, { recursive: true });

  const scanPath = resolve(reviewDir, "PROJECT-SCAN.md");
  const content = [
    "# Project Scan",
    "",
    `**프로젝트**: ${scan.projectName}`,
    `**경로**: ${scan.projectPath}`,
    `**기술 스택**: ${scan.techStack.join(", ") || "미감지"}`,
    `**총 파일 수**: ${scan.totalFiles}`,
    `**Git**: ${scan.hasGit ? "있음" : "없음"}`,
    "",
    "## 파일 타입별 분포",
    "",
    ...Object.entries(scan.filesByExtension)
      .sort(([, a], [, b]) => b - a)
      .map(([ext, count]) => `- ${ext || "(no ext)"}: ${count}개`),
    "",
    "## 사용 가능한 스크립트",
    "",
    ...scan.availableScripts.map((s) => `- \`${s}\``),
    "",
    "## 요약",
    "",
    scan.summary,
    "",
    `*스캔 시각: ${new Date().toISOString()}*`,
  ].join("\n");

  writeFileSync(scanPath, content);
}
