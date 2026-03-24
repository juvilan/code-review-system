import { execSync } from "node:child_process";
import { readdirSync, statSync, existsSync } from "node:fs";
import { resolve, relative, extname } from "node:path";

export interface FileCollectorOptions {
  readonly includePatterns: readonly string[];
  readonly excludePatterns: readonly string[];
  readonly maxDepth?: number;
}

export interface CollectedFile {
  readonly absolutePath: string;
  readonly relativePath: string;
  readonly extension: string;
  readonly sizeBytes: number;
}

export function collectFiles(
  projectPath: string,
  options: FileCollectorOptions
): readonly CollectedFile[] {
  const { includePatterns, excludePatterns, maxDepth = 10 } = options;
  const results: CollectedFile[] = [];

  walkDirectory(projectPath, projectPath, results, {
    includePatterns,
    excludePatterns,
    maxDepth,
    currentDepth: 0,
  });

  return results;
}

interface WalkOptions {
  readonly includePatterns: readonly string[];
  readonly excludePatterns: readonly string[];
  readonly maxDepth: number;
  readonly currentDepth: number;
}

function walkDirectory(
  rootPath: string,
  currentPath: string,
  results: CollectedFile[],
  options: WalkOptions
): void {
  if (options.currentDepth > options.maxDepth) return;

  const relPath = relative(rootPath, currentPath);

  if (relPath && shouldExclude(relPath, options.excludePatterns)) return;

  let entries: import("node:fs").Dirent<string>[];
  try {
    entries = readdirSync(currentPath, { withFileTypes: true, encoding: "utf-8" });
  } catch {
    return;
  }

  for (const entry of entries) {
    const entryPath = resolve(currentPath, entry.name as string);
    const entryRel = relative(rootPath, entryPath);

    if (shouldExclude(entryRel, options.excludePatterns)) continue;

    if (entry.isDirectory()) {
      walkDirectory(rootPath, entryPath, results, {
        ...options,
        currentDepth: options.currentDepth + 1,
      });
    } else if (entry.isFile()) {
      if (shouldInclude(entryRel, options.includePatterns)) {
        try {
          const stat = statSync(entryPath);
          results.push({
            absolutePath: entryPath,
            relativePath: entryRel,
            extension: extname(entry.name as string).toLowerCase(),
            sizeBytes: stat.size,
          });
        } catch {
          // stat 실패 무시
        }
      }
    }
  }
}

function shouldInclude(
  filePath: string,
  patterns: readonly string[]
): boolean {
  if (patterns.length === 0) return true;
  return patterns.some((pattern) => matchGlob(filePath, pattern));
}

function shouldExclude(
  filePath: string,
  patterns: readonly string[]
): boolean {
  return patterns.some((pattern) => matchGlob(filePath, pattern));
}

function matchGlob(filePath: string, pattern: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  if (pattern.startsWith("**/")) {
    const suffix = pattern.slice(3);
    if (suffix.startsWith("*.")) {
      const ext = suffix.slice(1);
      return normalized.endsWith(ext) || normalized.includes("/" + suffix.replace("*", ""));
    }
    return normalized.includes(suffix) || normalized.endsWith(suffix);
  }

  if (pattern.endsWith("/**")) {
    const prefix = pattern.slice(0, -3);
    return normalized.startsWith(prefix + "/") || normalized === prefix;
  }

  if (pattern.startsWith("*.")) {
    const ext = pattern.slice(1);
    return normalized.endsWith(ext);
  }

  if (pattern.includes("*")) {
    const regexStr = pattern
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*");
    return new RegExp(`^${regexStr}$`).test(normalized);
  }

  return normalized === pattern || normalized.startsWith(pattern + "/");
}

export function groupFilesByDirectory(
  files: readonly CollectedFile[],
  maxFilesPerUnit: number
): readonly (readonly CollectedFile[])[] {
  const dirMap = new Map<string, CollectedFile[]>();

  for (const file of files) {
    const parts = file.relativePath.split("/");
    const topDir = parts.length > 1 ? (parts[0] ?? "") : "";
    const existing = dirMap.get(topDir) ?? [];
    dirMap.set(topDir, [...existing, file]);
  }

  const groups: (readonly CollectedFile[])[] = [];

  for (const [, dirFiles] of dirMap) {
    for (let i = 0; i < dirFiles.length; i += maxFilesPerUnit) {
      groups.push(dirFiles.slice(i, i + maxFilesPerUnit));
    }
  }

  return groups;
}

export function filterByExtensions(
  files: readonly CollectedFile[],
  extensions: readonly string[]
): readonly CollectedFile[] {
  if (extensions.length === 0) return files;
  const extSet = new Set(extensions.map((e) => e.toLowerCase()));
  return files.filter((f) => extSet.has(f.extension));
}

export function getGitChangedFiles(
  projectPath: string,
  diffBase: string
): readonly string[] {
  if (!existsSync(resolve(projectPath, ".git"))) return [];

  try {
    const output = execSync(`git diff --name-only ${diffBase}...HEAD`, {
      cwd: projectPath,
      encoding: "utf-8",
      stdio: "pipe",
    });
    return output.trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
}
