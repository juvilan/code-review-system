import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { deriveState, getProgressString } from "../../src/core/state-machine.js";

function createTempDir(): string {
  const dir = resolve(tmpdir(), `crev-test-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("deriveState", () => {
  let projectPath: string;

  beforeEach(() => {
    projectPath = createTempDir();
  });

  afterEach(() => {
    rmSync(projectPath, { recursive: true, force: true });
  });

  it("returns init when .review/ does not exist", () => {
    const state = deriveState(projectPath);
    expect(state.phase).toBe("init");
  });

  it("returns scanning when PROJECT-SCAN.md does not exist", () => {
    mkdirSync(resolve(projectPath, ".review"), { recursive: true });
    const state = deriveState(projectPath);
    expect(state.phase).toBe("scanning");
  });

  it("returns decomposing when REVIEW-PLAN.md does not exist", () => {
    const reviewDir = resolve(projectPath, ".review");
    mkdirSync(reviewDir, { recursive: true });
    writeFileSync(resolve(reviewDir, "PROJECT-SCAN.md"), "# Scan");
    const state = deriveState(projectPath);
    expect(state.phase).toBe("decomposing");
  });

  it("returns reviewing when tasks exist and some are incomplete", () => {
    const reviewDir = resolve(projectPath, ".review");
    const taskDir = resolve(reviewDir, "groups", "G01", "units", "U01", "tasks");
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(resolve(reviewDir, "PROJECT-SCAN.md"), "# Scan");
    writeFileSync(resolve(reviewDir, "REVIEW-PLAN.md"), "# Plan");
    writeFileSync(resolve(taskDir, "R01-PLAN.md"), "# Review Task\ncategory: quality");
    const state = deriveState(projectPath);
    expect(state.phase).toBe("reviewing");
    expect(state.totalTasks).toBe(1);
    expect(state.completedTasks).toBe(0);
  });

  it("returns reporting when all tasks complete but no report", () => {
    const reviewDir = resolve(projectPath, ".review");
    const taskDir = resolve(reviewDir, "groups", "G01", "units", "U01", "tasks");
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(resolve(reviewDir, "PROJECT-SCAN.md"), "# Scan");
    writeFileSync(resolve(reviewDir, "REVIEW-PLAN.md"), "# Plan");
    writeFileSync(resolve(taskDir, "R01-PLAN.md"), "# Task\ncategory: quality");
    writeFileSync(resolve(taskDir, "R01-RESULT.md"), "# Result");
    const state = deriveState(projectPath);
    expect(state.phase).toBe("reporting");
    expect(state.completedTasks).toBe(1);
  });

  it("returns done when REVIEW-REPORT.md exists", () => {
    const reviewDir = resolve(projectPath, ".review");
    const taskDir = resolve(reviewDir, "groups", "G01", "units", "U01", "tasks");
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(resolve(reviewDir, "PROJECT-SCAN.md"), "# Scan");
    writeFileSync(resolve(reviewDir, "REVIEW-PLAN.md"), "# Plan");
    writeFileSync(resolve(taskDir, "R01-PLAN.md"), "# Task\ncategory: quality");
    writeFileSync(resolve(taskDir, "R01-RESULT.md"), "# Result");
    writeFileSync(resolve(reviewDir, "REVIEW-REPORT.md"), "# Report");
    const state = deriveState(projectPath);
    expect(state.phase).toBe("done");
  });
});

describe("getProgressString", () => {
  it("formats progress correctly", () => {
    const projectPath = createTempDir();
    const reviewDir = resolve(projectPath, ".review");
    const taskDir = resolve(reviewDir, "groups", "G01", "units", "U01", "tasks");
    mkdirSync(taskDir, { recursive: true });
    writeFileSync(resolve(reviewDir, "PROJECT-SCAN.md"), "# Scan");
    writeFileSync(resolve(reviewDir, "REVIEW-PLAN.md"), "# Plan");
    writeFileSync(resolve(taskDir, "R01-PLAN.md"), "# Task\ncategory: quality");
    writeFileSync(resolve(taskDir, "R01-RESULT.md"), "# Result");

    const state = deriveState(projectPath);
    const progress = getProgressString(state);
    expect(progress).toContain("reporting");
    expect(progress).toContain("1/1");

    rmSync(projectPath, { recursive: true, force: true });
  });
});
