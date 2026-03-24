import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { routeReview } from "../../src/forge-bridge/agent-router.js";
import { resolveForge } from "../../src/forge-bridge/paths.js";
import type { RoutingRule } from "../../src/config/schema.js";

function createMockForge(): { forgePath: string; cleanup: () => void } {
  const forgePath = resolve(tmpdir(), `crev-forge-${Date.now()}`);
  const agentsDir = resolve(forgePath, "agents");
  const rulesDir = resolve(forgePath, "rules");

  mkdirSync(agentsDir, { recursive: true });
  mkdirSync(rulesDir, { recursive: true });

  writeFileSync(
    resolve(agentsDir, "code-reviewer.md"),
    `---\nname: code-reviewer\ndescription: 코드 품질 리뷰어\n---\n코드 품질을 꼼꼼히 리뷰한다.`
  );

  writeFileSync(
    resolve(agentsDir, "security-reviewer.md"),
    `---\nname: security-reviewer\ndescription: 보안 리뷰어\n---\n보안 취약점을 검토한다.`
  );

  return {
    forgePath,
    cleanup: () => rmSync(forgePath, { recursive: true, force: true }),
  };
}

const ROUTING_TABLE: readonly RoutingRule[] = [
  {
    keywords: ["quality", "품질"],
    agent: "code-reviewer",
    rules: ["golden-principles", "coding-style"],
  },
  {
    keywords: ["security", "보안"],
    agent: "security-reviewer",
    rules: ["security"],
    model: "opus",
  },
];

describe("routeReview", () => {
  let forgePath: string;
  let cleanup: () => void;

  beforeEach(() => {
    const mock = createMockForge();
    forgePath = mock.forgePath;
    cleanup = mock.cleanup;
  });

  afterEach(() => {
    cleanup();
  });

  it("routes quality category to code-reviewer", () => {
    const forgePaths = resolveForge(forgePath);
    const result = routeReview("quality", [".ts"], ROUTING_TABLE, forgePaths);
    expect(result.matched).toBe(true);
    expect(result.agent?.name).toBe("code-reviewer");
  });

  it("routes security category to security-reviewer", () => {
    const forgePaths = resolveForge(forgePath);
    const result = routeReview("security", [".ts"], ROUTING_TABLE, forgePaths);
    expect(result.matched).toBe(true);
    expect(result.agent?.name).toBe("security-reviewer");
    expect(result.model).toBe("opus");
  });

  it("returns no match for unknown category", () => {
    const forgePaths = resolveForge(forgePath);
    const result = routeReview("unknown-category", [".ts"], ROUTING_TABLE, forgePaths);
    expect(result.matched).toBe(false);
    expect(result.agent).toBeNull();
  });

  it("loads rules for matched route", () => {
    const forgePaths = resolveForge(forgePath);
    const result = routeReview("quality", [".ts"], ROUTING_TABLE, forgePaths);
    expect(result.rules).toContain("golden-principles");
    expect(result.rules).toContain("coding-style");
  });
});
