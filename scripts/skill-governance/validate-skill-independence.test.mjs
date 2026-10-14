import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { validateSkillIndependence } from "./validate-skill-independence.mjs";

async function createSkill(root, name, body, reference) {
  const packageDir = path.join(root, name);
  await mkdir(path.join(packageDir, "references"), { recursive: true });
  await writeFile(
    path.join(packageDir, "SKILL.md"),
    `---\nname: ${name}\ndescription: test\n---\n\n${body}\n`,
  );
  if (reference) {
    await writeFile(
      path.join(packageDir, "references", "details.md"),
      reference,
    );
  }
}

test("accepts standalone packages with internal references", async (t) => {
  const root = await mkdtemp(
    path.join(os.tmpdir(), "skill-independence-good-"),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  await createSkill(
    root,
    "alpha",
    "[Details](references/details.md)",
    "Local only.",
  );

  const result = await validateSkillIndependence(root);

  assert.equal(result.status, "passed");
  assert.deepEqual(result.issues, []);
});

test("rejects a named dependency on another package", async (t) => {
  const root = await mkdtemp(
    path.join(os.tmpdir(), "skill-independence-cross-"),
  );
  t.after(() => rm(root, { recursive: true, force: true }));
  await createSkill(root, "alpha", "Requires beta before execution.");
  await createSkill(root, "beta", "Runs independently.");

  const result = await validateSkillIndependence(root);

  assert.equal(result.status, "failed");
  assert.deepEqual(result.issues, [
    {
      type: "cross_skill_name",
      package: "alpha",
      dependency: "beta",
      file: "alpha/SKILL.md",
    },
  ]);
});

const optionalStructureReference =
  "可选参考（不作为执行前置）：`code-structure-standards`。目录规则由该规范维护；仅在同环境可用时读取，本 skill 可独立使用。";

test("accepts optional structure routing in the two craft entrypoints", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "skill-optional-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const name of [
    "engineering-craft-principles",
    "universal-craft-principles",
  ]) {
    await createSkill(root, name, optionalStructureReference);
  }
  // 不安装可选主责 skill 时，两个入口仍能独立通过。
  assert.equal((await validateSkillIndependence(root)).status, "passed");
  await createSkill(root, "code-structure-standards", "结构规范。");
  assert.equal((await validateSkillIndependence(root)).status, "passed");
});

test("optional routing does not exempt hard dependencies or other files", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "skill-optional-hard-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await createSkill(root, "code-structure-standards", "结构规范。");
  await createSkill(
    root,
    "engineering-craft-principles",
    `${optionalStructureReference}\nRequires code-structure-standards.`,
    optionalStructureReference,
  );
  await createSkill(root, "alpha", optionalStructureReference);
  const result = await validateSkillIndependence(root);
  assert.equal(result.status, "failed");
  assert.deepEqual(
    result.issues.map(({ file }) => file).sort(),
    [
      "alpha/SKILL.md",
      "engineering-craft-principles/SKILL.md",
      "engineering-craft-principles/references/details.md",
    ],
  );
});

test("still rejects missing and external local references", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "skill-links-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await createSkill(
    root,
    "alpha",
    "[Missing](references/absent.md) [External](../beta/SKILL.md)",
  );
  await createSkill(root, "beta", "Independent.");
  const result = await validateSkillIndependence(root);
  assert.equal(result.status, "failed");
  assert.ok(result.issues.some(({ type }) => type === "missing_local_link"));
  assert.ok(result.issues.some(({ type }) => type === "external_local_link"));
});
