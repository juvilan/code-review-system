import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export type Phase =
  | "init"
  | "scanning"
  | "decomposing"
  | "reviewing"
  | "fixing"
  | "verifying"
  | "reporting"
  | "done";

export interface ReviewTaskInfo {
  readonly id: string;
  readonly unitId: string;
  readonly groupId: string;
  readonly planPath: string;
  readonly resultPath: string;
  readonly completed: boolean;
  readonly category: string;
}

export interface ReviewUnitInfo {
  readonly id: string;
  readonly groupId: string;
  readonly planPath: string;
  readonly tasks: readonly ReviewTaskInfo[];
  readonly completed: boolean;
}

export interface ReviewGroupInfo {
  readonly id: string;
  readonly planPath: string;
  readonly units: readonly ReviewUnitInfo[];
  readonly completed: boolean;
}

export interface ReviewState {
  readonly phase: Phase;
  readonly reviewDir: string;
  readonly projectPath: string;
  readonly groups: readonly ReviewGroupInfo[];
  readonly currentGroup: ReviewGroupInfo | null;
  readonly currentUnit: ReviewUnitInfo | null;
  readonly currentTask: ReviewTaskInfo | null;
  readonly totalTasks: number;
  readonly completedTasks: number;
  readonly hasUnfixedIssues: boolean;
  readonly fixEnabled: boolean;
}

export function deriveState(
  projectPath: string,
  fixEnabled = false
): ReviewState {
  const reviewDir = resolve(projectPath, ".review");

  const base = {
    reviewDir,
    projectPath,
    groups: [] as readonly ReviewGroupInfo[],
    currentGroup: null,
    currentUnit: null,
    currentTask: null,
    totalTasks: 0,
    completedTasks: 0,
    hasUnfixedIssues: false,
    fixEnabled,
  };

  if (!existsSync(reviewDir)) {
    return { ...base, phase: "init" };
  }

  const scanPath = resolve(reviewDir, "PROJECT-SCAN.md");
  if (!existsSync(scanPath)) {
    return { ...base, phase: "scanning" };
  }

  const planPath = resolve(reviewDir, "REVIEW-PLAN.md");
  if (!existsSync(planPath)) {
    return { ...base, phase: "decomposing" };
  }

  const groups = scanGroups(reviewDir);
  const allTasks = groups.flatMap((g) => g.units.flatMap((u) => u.tasks));
  const totalTasks = allTasks.length;
  const completedTasks = allTasks.filter((t) => t.completed).length;

  if (totalTasks === 0) {
    const firstGroup = groups[0] ?? null;
    return {
      ...base,
      phase: "reviewing",
      groups,
      currentGroup: firstGroup,
      totalTasks,
      completedTasks,
    };
  }

  const currentTask = allTasks.find((t) => !t.completed) ?? null;

  if (currentTask) {
    const currentUnit =
      groups
        .flatMap((g) => g.units)
        .find((u) => u.id === currentTask.unitId) ?? null;
    const currentGroup =
      groups.find((g) => g.id === currentTask.groupId) ?? null;

    return {
      ...base,
      phase: "reviewing",
      groups,
      currentGroup,
      currentUnit,
      currentTask,
      totalTasks,
      completedTasks,
    };
  }

  const hasUnfixedIssues = checkUnfixedIssues(reviewDir, groups);

  if (fixEnabled && hasUnfixedIssues) {
    const fixedPath = resolve(reviewDir, "FIXES-APPLIED.md");
    if (!existsSync(fixedPath)) {
      return {
        ...base,
        phase: "fixing",
        groups,
        totalTasks,
        completedTasks,
        hasUnfixedIssues,
      };
    }

    const verifiedPath = resolve(reviewDir, "VERIFICATION.md");
    if (!existsSync(verifiedPath)) {
      return {
        ...base,
        phase: "verifying",
        groups,
        totalTasks,
        completedTasks,
        hasUnfixedIssues,
      };
    }
  }

  const reportPath = resolve(reviewDir, "REVIEW-REPORT.md");
  if (!existsSync(reportPath)) {
    return {
      ...base,
      phase: "reporting",
      groups,
      totalTasks,
      completedTasks,
      hasUnfixedIssues,
    };
  }

  return {
    ...base,
    phase: "done",
    groups,
    totalTasks,
    completedTasks,
    hasUnfixedIssues,
  };
}

function scanGroups(reviewDir: string): readonly ReviewGroupInfo[] {
  const groupsDir = resolve(reviewDir, "groups");
  if (!existsSync(groupsDir)) return [];

  const entries = readdirSync(groupsDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && /^G\d+$/.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => scanGroup(groupsDir, e.name));
}

function scanGroup(groupsDir: string, groupId: string): ReviewGroupInfo {
  const gDir = resolve(groupsDir, groupId);
  const planPath = resolve(gDir, "PLAN.md");
  const units = scanUnits(gDir, groupId);
  const allUnitsDone = units.length > 0 && units.every((u) => u.completed);

  return {
    id: groupId,
    planPath,
    units,
    completed: allUnitsDone,
  };
}

function scanUnits(groupDir: string, groupId: string): readonly ReviewUnitInfo[] {
  const unitsDir = resolve(groupDir, "units");
  if (!existsSync(unitsDir)) return [];

  const entries = readdirSync(unitsDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && /^U\d+$/.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) => scanUnit(unitsDir, groupId, e.name));
}

function scanUnit(
  unitsDir: string,
  groupId: string,
  unitId: string
): ReviewUnitInfo {
  const uDir = resolve(unitsDir, unitId);
  const planPath = resolve(uDir, "PLAN.md");
  const tasks = scanTasks(uDir, groupId, unitId);
  const allTasksDone = tasks.length > 0 && tasks.every((t) => t.completed);

  return {
    id: unitId,
    groupId,
    planPath,
    tasks,
    completed: allTasksDone,
  };
}

function scanTasks(
  unitDir: string,
  groupId: string,
  unitId: string
): readonly ReviewTaskInfo[] {
  const tasksDir = resolve(unitDir, "tasks");
  if (!existsSync(tasksDir)) return [];

  const entries = readdirSync(tasksDir);
  const planFiles = entries.filter((f) => /^R\d+-PLAN\.md$/.test(f));

  return planFiles
    .sort()
    .map((f) => {
      const id = f.replace("-PLAN.md", "");
      const planPath = resolve(tasksDir, f);
      const resultPath = resolve(tasksDir, `${id}-RESULT.md`);
      const category = extractCategory(planPath);

      return {
        id,
        unitId,
        groupId,
        planPath,
        resultPath,
        completed: existsSync(resultPath),
        category,
      };
    });
}

function extractCategory(planPath: string): string {
  try {
    const content = readFileSync(planPath, "utf-8");
    const match = /^category:\s*(.+)$/m.exec(content);
    return match?.[1]?.trim() ?? "quality";
  } catch {
    return "quality";
  }
}

function checkUnfixedIssues(
  reviewDir: string,
  groups: readonly ReviewGroupInfo[]
): boolean {
  for (const group of groups) {
    for (const unit of group.units) {
      for (const task of unit.tasks) {
        if (!task.completed) continue;
        try {
          const content = readFileSync(task.resultPath, "utf-8");
          if (
            content.includes("severity: critical") ||
            content.includes("severity: high") ||
            content.includes("fixable: true")
          ) {
            return true;
          }
        } catch {
          // 읽기 실패 무시
        }
      }
    }
  }
  return false;
}

export function readTaskPlan(task: ReviewTaskInfo): string {
  if (!existsSync(task.planPath)) {
    throw new Error(`리뷰 계획 파일 없음: ${task.planPath}`);
  }
  return readFileSync(task.planPath, "utf-8");
}

export function getProgressString(state: ReviewState): string {
  const { completedTasks, totalTasks, phase } = state;
  const pct =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
  return `[${phase}] ${completedTasks}/${totalTasks} (${pct}%)`;
}
