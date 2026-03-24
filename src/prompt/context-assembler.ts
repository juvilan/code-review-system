import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { logger } from "../utils/logger.js";

const MAX_FILE_SIZE_BYTES = 50_000;
const MAX_TOTAL_SIZE_BYTES = 200_000;

export interface AssembledContext {
  readonly fileContents: string;
  readonly includedFiles: readonly string[];
  readonly truncatedFiles: readonly string[];
  readonly totalSizeBytes: number;
}

export function assembleFileContents(
  projectPath: string,
  relativePaths: readonly string[]
): AssembledContext {
  const includedFiles: string[] = [];
  const truncatedFiles: string[] = [];
  const sections: string[] = [];
  let totalSizeBytes = 0;

  for (const relPath of relativePaths) {
    if (totalSizeBytes >= MAX_TOTAL_SIZE_BYTES) {
      truncatedFiles.push(relPath);
      continue;
    }

    const absPath = resolve(projectPath, relPath);
    if (!existsSync(absPath)) {
      logger.warn(`파일 없음: ${relPath}`);
      continue;
    }

    try {
      const content = readFileSync(absPath, "utf-8");
      const sizeBytes = Buffer.byteLength(content, "utf-8");

      let fileContent = content;
      let wasTruncated = false;

      if (sizeBytes > MAX_FILE_SIZE_BYTES) {
        fileContent = content.slice(0, MAX_FILE_SIZE_BYTES);
        fileContent += `\n\n... (파일 크기 초과로 ${sizeBytes - MAX_FILE_SIZE_BYTES} 바이트 잘림)`;
        wasTruncated = true;
      }

      sections.push(formatFileSection(relPath, fileContent));
      totalSizeBytes += Math.min(sizeBytes, MAX_FILE_SIZE_BYTES);
      includedFiles.push(relPath);

      if (wasTruncated) {
        truncatedFiles.push(relPath);
      }
    } catch (error) {
      logger.warn(`파일 읽기 실패: ${relPath}`, {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    fileContents: sections.join("\n\n"),
    includedFiles,
    truncatedFiles,
    totalSizeBytes,
  };
}

function formatFileSection(relativePath: string, content: string): string {
  const lang = detectLanguage(relativePath);
  return [
    `## 파일: ${relativePath}`,
    "",
    "```" + lang,
    content,
    "```",
  ].join("\n");
}

function detectLanguage(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const langMap: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    py: "python",
    go: "go",
    rs: "rust",
    java: "java",
    kt: "kotlin",
    swift: "swift",
    rb: "ruby",
    php: "php",
    cs: "csharp",
    cpp: "cpp",
    c: "c",
    sh: "bash",
    yaml: "yaml",
    yml: "yaml",
    json: "json",
    toml: "toml",
    sql: "sql",
    md: "markdown",
  };
  return langMap[ext] ?? ext;
}

export function extractFilePathsFromPlan(planContent: string): readonly string[] {
  const paths: string[] = [];
  const lines = planContent.split("\n");

  for (const line of lines) {
    const match = /^-\s+`?([^\s`]+\.[a-zA-Z0-9]+)`?/.exec(line.trim());
    if (match?.[1]) {
      paths.push(match[1]);
    }
  }

  return paths;
}
