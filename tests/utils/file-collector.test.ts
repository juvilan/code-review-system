import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  collectFiles,
  groupFilesByDirectory,
} from "../../src/utils/file-collector.js";

function createTestProject(): { projectPath: string; cleanup: () => void } {
  const projectPath = resolve(tmpdir(), `crev-files-${Date.now()}`);

  mkdirSync(resolve(projectPath, "src/core"), { recursive: true });
  mkdirSync(resolve(projectPath, "src/utils"), { recursive: true });
  mkdirSync(resolve(projectPath, "node_modules/pkg"), { recursive: true });
  mkdirSync(resolve(projectPath, "tests"), { recursive: true });

  writeFileSync(resolve(projectPath, "src/core/main.ts"), "// main");
  writeFileSync(resolve(projectPath, "src/core/auth.ts"), "// auth");
  writeFileSync(resolve(projectPath, "src/utils/logger.ts"), "// logger");
  writeFileSync(resolve(projectPath, "tests/main.test.ts"), "// test");
  writeFileSync(resolve(projectPath, "node_modules/pkg/index.js"), "// dep");
  writeFileSync(resolve(projectPath, "package.json"), "{}");

  return {
    projectPath,
    cleanup: () => rmSync(projectPath, { recursive: true, force: true }),
  };
}

describe("collectFiles", () => {
  let projectPath: string;
  let cleanup: () => void;

  beforeEach(() => {
    const test = createTestProject();
    projectPath = test.projectPath;
    cleanup = test.cleanup;
  });

  afterEach(() => {
    cleanup();
  });

  it("collects TypeScript files with include pattern", () => {
    const files = collectFiles(projectPath, {
      includePatterns: ["**/*.ts"],
      excludePatterns: ["node_modules/**"],
    });
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((f) => f.extension === ".ts")).toBe(true);
  });

  it("excludes node_modules", () => {
    const files = collectFiles(projectPath, {
      includePatterns: ["**/*.js", "**/*.ts"],
      excludePatterns: ["node_modules/**"],
    });
    expect(files.every((f) => !f.relativePath.includes("node_modules"))).toBe(true);
  });

  it("returns relative paths", () => {
    const files = collectFiles(projectPath, {
      includePatterns: ["**/*.ts"],
      excludePatterns: ["node_modules/**"],
    });
    expect(files.every((f) => !f.relativePath.startsWith("/"))).toBe(true);
  });

  it("includes file extension info", () => {
    const files = collectFiles(projectPath, {
      includePatterns: ["**/*.ts"],
      excludePatterns: [],
    });
    expect(files.every((f) => f.extension === ".ts")).toBe(true);
  });
});

describe("groupFilesByDirectory", () => {
  it("groups files by top-level directory", () => {
    const files = [
      { absolutePath: "/p/src/a.ts", relativePath: "src/a.ts", extension: ".ts", sizeBytes: 100 },
      { absolutePath: "/p/src/b.ts", relativePath: "src/b.ts", extension: ".ts", sizeBytes: 100 },
      { absolutePath: "/p/tests/c.ts", relativePath: "tests/c.ts", extension: ".ts", sizeBytes: 100 },
    ];

    const groups = groupFilesByDirectory(files, 10);
    expect(groups.length).toBeGreaterThan(0);
  });

  it("splits groups when maxFilesPerUnit exceeded", () => {
    const files = Array.from({ length: 5 }, (_, i) => ({
      absolutePath: `/p/src/file${i}.ts`,
      relativePath: `src/file${i}.ts`,
      extension: ".ts",
      sizeBytes: 100,
    }));

    const groups = groupFilesByDirectory(files, 2);
    expect(groups.length).toBe(3);
  });
});
