import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { parseEnvFile, loadGeminiEnv, buildGeminiEnv } from "../plugins/gemini/scripts/lib/dotenv.mjs";
import { makeTempDir } from "./helpers.mjs";

test("parseEnvFile returns empty when file doesn't exist", () => {
  const result = parseEnvFile("/nonexistent/path/.env");
  assert.equal(result.exists, false);
  assert.deepEqual(result.vars, {});
  assert.equal(result.error, null);
});

test("parseEnvFile parses simple KEY=value pairs", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, "GEMINI_API_KEY=test-key-123\nGOOGLE_API_KEY=google-key-456\n");

  const result = parseEnvFile(envFile);
  assert.equal(result.exists, true);
  assert.equal(result.error, null);
  assert.equal(result.vars.GEMINI_API_KEY, "test-key-123");
  assert.equal(result.vars.GOOGLE_API_KEY, "google-key-456");
});

test("parseEnvFile handles quoted values", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, [
    'GEMINI_API_KEY="quoted-key-123"',
    "GOOGLE_API_KEY='single-quoted-key'",
    'GOOGLE_CLOUD_PROJECT="my-project"'
  ].join("\n"));

  const result = parseEnvFile(envFile);
  assert.equal(result.vars.GEMINI_API_KEY, "quoted-key-123");
  assert.equal(result.vars.GOOGLE_API_KEY, "single-quoted-key");
  assert.equal(result.vars.GOOGLE_CLOUD_PROJECT, "my-project");
});

test("parseEnvFile ignores comments and empty lines", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, [
    "# This is a comment",
    "",
    "GEMINI_API_KEY=test-key",
    "  # Another comment",
    "",
    "GOOGLE_API_KEY=google-key",
    ""
  ].join("\n"));

  const result = parseEnvFile(envFile);
  assert.equal(result.vars.GEMINI_API_KEY, "test-key");
  assert.equal(result.vars.GOOGLE_API_KEY, "google-key");
  assert.equal(Object.keys(result.vars).length, 2);
});

test("parseEnvFile handles export prefix", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, [
    "export GEMINI_API_KEY=test-key",
    "export GOOGLE_API_KEY=google-key"
  ].join("\n"));

  const result = parseEnvFile(envFile);
  assert.equal(result.vars.GEMINI_API_KEY, "test-key");
  assert.equal(result.vars.GOOGLE_API_KEY, "google-key");
});

test("parseEnvFile only loads whitelisted variables", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, [
    "GEMINI_API_KEY=test-key",
    "RANDOM_VAR=should-not-load",
    "PATH=/usr/bin",
    "GOOGLE_CLOUD_PROJECT=my-project"
  ].join("\n"));

  const result = parseEnvFile(envFile);
  assert.equal(result.vars.GEMINI_API_KEY, "test-key");
  assert.equal(result.vars.GOOGLE_CLOUD_PROJECT, "my-project");
  assert.equal(result.vars.RANDOM_VAR, undefined);
  assert.equal(result.vars.PATH, undefined);
});

test("parseEnvFile handles whitespace around values", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, [
    "  GEMINI_API_KEY=test-key  ",
    "GOOGLE_API_KEY  =  google-key",
    "  GOOGLE_CLOUD_PROJECT  =  my-project  "
  ].join("\n"));

  const result = parseEnvFile(envFile);
  assert.equal(result.vars.GEMINI_API_KEY, "test-key");
  assert.equal(result.vars.GOOGLE_API_KEY, "google-key");
  assert.equal(result.vars.GOOGLE_CLOUD_PROJECT, "my-project");
});

test("parseEnvFile returns error for unreadable file", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, "GEMINI_API_KEY=test");
  // Make file unreadable (only on Unix-like systems)
  if (process.platform !== "win32") {
    fs.chmodSync(envFile, 0o000);
    const result = parseEnvFile(envFile);
    assert.equal(result.exists, true);
    assert.notEqual(result.error, null);
    // Restore permissions for cleanup
    fs.chmodSync(envFile, 0o644);
  }
});

test("parseEnvFile warns when .env is world-readable", () => {
  const tmpDir = makeTempDir("dotenv-test-");
  const envFile = path.join(tmpDir, ".env");
  fs.writeFileSync(envFile, "GEMINI_API_KEY=test-key\n");

  if (process.platform !== "win32") {
    fs.chmodSync(envFile, 0o604);
    const result = parseEnvFile(envFile);
    assert.equal(result.error, null);
    assert.equal(result.vars.GEMINI_API_KEY, "test-key");
    assert.match(result.warning, /world-readable/);
    fs.chmodSync(envFile, 0o600);
  }
});

test("loadGeminiEnv merges user and project .env files with correct precedence", () => {
  const tmpHome = makeTempDir("dotenv-home-");
  const tmpProject = makeTempDir("dotenv-project-");

  // Create user-level .env
  const userGeminiDir = path.join(tmpHome, ".gemini");
  fs.mkdirSync(userGeminiDir, { recursive: true });
  fs.writeFileSync(path.join(userGeminiDir, ".env"), [
    "GEMINI_API_KEY=user-key",
    "GOOGLE_CLOUD_PROJECT=user-project"
  ].join("\n"));

  // Create project-level .env
  const projectGeminiDir = path.join(tmpProject, ".gemini");
  fs.mkdirSync(projectGeminiDir, { recursive: true });
  fs.writeFileSync(path.join(projectGeminiDir, ".env"), [
    "GEMINI_API_KEY=project-key",
    "GOOGLE_CLOUD_LOCATION=us-central1"
  ].join("\n"));

  // Make tmpProject a git repo so resolveWorkspaceRoot finds it
  spawnSync("git", ["init"], { cwd: tmpProject });

  // Temporarily change HOME
  const originalHome = process.env.HOME;
  process.env.HOME = tmpHome;

  try {
    const result = loadGeminiEnv(tmpProject);

    // Project-level should override user-level for GEMINI_API_KEY
    assert.equal(result.env.GEMINI_API_KEY, "project-key");
    // User-level should provide GOOGLE_CLOUD_PROJECT
    assert.equal(result.env.GOOGLE_CLOUD_PROJECT, "user-project");
    // Project-level should provide GOOGLE_CLOUD_LOCATION
    assert.equal(result.env.GOOGLE_CLOUD_LOCATION, "us-central1");

    // Check sources
    assert.equal(result.sources.length, 2);
    assert.equal(result.sources[0].label, "user-level");
    assert.equal(result.sources[0].loaded, true);
    assert.equal(result.sources[1].label, "project-level");
    assert.equal(result.sources[1].loaded, true);
  } finally {
    process.env.HOME = originalHome;
  }
});

test("loadGeminiEnv respects process.env over .env files", () => {
  const tmpHome = makeTempDir("dotenv-home-");
  const tmpProject = makeTempDir("dotenv-project-");

  // Create user-level .env
  const userGeminiDir = path.join(tmpHome, ".gemini");
  fs.mkdirSync(userGeminiDir, { recursive: true });
  fs.writeFileSync(path.join(userGeminiDir, ".env"), "GEMINI_API_KEY=file-key\n");

  // Make tmpProject a git repo
  spawnSync("git", ["init"], { cwd: tmpProject });

  const originalHome = process.env.HOME;
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.HOME = tmpHome;
  process.env.GEMINI_API_KEY = "env-key";

  try {
    const result = loadGeminiEnv(tmpProject);
    // process.env should win
    assert.equal(result.env.GEMINI_API_KEY, "env-key");
  } finally {
    process.env.HOME = originalHome;
    if (originalKey !== undefined) {
      process.env.GEMINI_API_KEY = originalKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

test("buildGeminiEnv includes full process.env plus .env variables", () => {
  const tmpHome = makeTempDir("dotenv-home-");
  const tmpProject = makeTempDir("dotenv-project-");

  const userGeminiDir = path.join(tmpHome, ".gemini");
  fs.mkdirSync(userGeminiDir, { recursive: true });
  fs.writeFileSync(path.join(userGeminiDir, ".env"), "GEMINI_API_KEY=test-key\n");

  spawnSync("git", ["init"], { cwd: tmpProject });

  const originalHome = process.env.HOME;
  process.env.HOME = tmpHome;

  try {
    const result = buildGeminiEnv(tmpProject);

    // Should have .env variable
    assert.equal(result.env.GEMINI_API_KEY, "test-key");
    // Should also have process.env variables like PATH
    assert.notEqual(result.env.PATH, undefined);
    // Should have all process.env keys
    for (const key of Object.keys(process.env)) {
      assert.ok(key in result.env, `Expected process.env.${key} in result.env`);
    }
  } finally {
    process.env.HOME = originalHome;
  }
});

test("loadGeminiEnv handles missing .env files gracefully", () => {
  const tmpHome = makeTempDir("dotenv-home-");
  const tmpProject = makeTempDir("dotenv-project-");

  spawnSync("git", ["init"], { cwd: tmpProject });

  const originalHome = process.env.HOME;
  process.env.HOME = tmpHome;

  try {
    const result = loadGeminiEnv(tmpProject);

    // Should not error
    assert.equal(typeof result.env, "object");
    assert.equal(Array.isArray(result.sources), true);
    // Sources should show files as not loaded
    const loadedCount = result.sources.filter(s => s.loaded).length;
    assert.equal(loadedCount, 0);
  } finally {
    process.env.HOME = originalHome;
  }
});
