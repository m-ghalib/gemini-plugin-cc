/**
 * Simple .env file parser for loading Gemini-specific environment variables.
 *
 * Supports:
 * - KEY=value format
 * - Comments (lines starting with #)
 * - Quoted values (single and double quotes)
 * - export prefix
 * - Empty lines
 *
 * Security: Only loads whitelisted Gemini-specific variables.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveWorkspaceRoot } from "./workspace.mjs";

// Whitelist of environment variables we allow from .env files
const ALLOWED_ENV_VARS = new Set([
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "GOOGLE_CLOUD_PROJECT",
  "GCLOUD_PROJECT",
  "GOOGLE_CLOUD_LOCATION"
]);

/**
 * Parse a single .env file and return key-value pairs.
 * Only returns whitelisted environment variables for security.
 *
 * @param {string} filePath - Absolute path to .env file
 * @returns {{ vars: Record<string, string>, exists: boolean, error: string | null, warning?: string | null }}
 */
export function parseEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) {
    return { vars: {}, exists: false, error: null };
  }

  try {
    const stat = fs.statSync(filePath);
    const warning = process.platform !== "win32" && (stat.mode & 0o004)
      ? ".env file is world-readable; consider chmod 600"
      : null;
    const content = fs.readFileSync(filePath, "utf8");
    const vars = {};

    const lines = content.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();

      // Skip empty lines and comments
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }

      // Remove optional "export " prefix
      let processedLine = trimmed;
      if (processedLine.startsWith("export ")) {
        processedLine = processedLine.slice(7).trim();
      }

      // Parse KEY=value
      const equalsIndex = processedLine.indexOf("=");
      if (equalsIndex === -1) {
        continue;
      }

      const key = processedLine.slice(0, equalsIndex).trim();
      let value = processedLine.slice(equalsIndex + 1).trim();

      // Only process whitelisted variables
      if (!ALLOWED_ENV_VARS.has(key)) {
        continue;
      }

      // Remove quotes if present
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      vars[key] = value;
    }

    return { vars, exists: true, error: null, warning };
  } catch (error) {
    return {
      vars: {},
      exists: true,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

/**
 * Load and merge .env files from user-level and project-level locations.
 *
 * Precedence (highest to lowest):
 * 1. process.env (shell exports)
 * 2. <repo>/.gemini/.env (project-level)
 * 3. ~/.gemini/.env (user-level)
 *
 * @param {string} cwd - Current working directory
 * @returns {{ env: Record<string, string>, sources: Array<{path: string, loaded: boolean, error: string | null, warning?: string | null}> }}
 */
export function loadGeminiEnv(cwd) {
  const workspaceRoot = resolveWorkspaceRoot(cwd ?? process.cwd());

  // Define .env file locations (order matters for precedence)
  const envFiles = [
    {
      path: path.join(os.homedir(), ".gemini", ".env"),
      label: "user-level"
    },
    {
      path: path.join(workspaceRoot, ".gemini", ".env"),
      label: "project-level"
    }
  ];

  // Start with empty env - we'll build it up from lowest to highest precedence
  const mergedEnv = {};
  const sources = [];

  // Load .env files in order (earlier files have lower precedence)
  // User-level first, then project-level will override
  for (const { path: filePath, label } of envFiles) {
    const result = parseEnvFile(filePath);
    sources.push({
      path: filePath,
      label,
      loaded: result.exists && !result.error,
      exists: result.exists,
      error: result.error,
      warning: result.warning ?? null
    });

    // Merge variables (later files override earlier ones)
    for (const [key, value] of Object.entries(result.vars)) {
      mergedEnv[key] = value;
    }
  }

  // Finally, process.env values override everything (highest precedence)
  for (const key of ALLOWED_ENV_VARS) {
    if (process.env[key]) {
      mergedEnv[key] = process.env[key];
    }
  }

  return { env: mergedEnv, sources };
}

/**
 * Create a complete environment object by merging .env files with process.env.
 * This is suitable for passing to child_process.spawn().
 *
 * @param {string} cwd - Current working directory
 * @returns {{ env: Record<string, string>, sources: Array<{path: string, loaded: boolean, error: string | null, warning?: string | null}> }}
 */
export function buildGeminiEnv(cwd) {
  const { env: geminiVars, sources } = loadGeminiEnv(cwd);

  // Merge with full process.env, with geminiVars taking precedence
  const fullEnv = {
    ...process.env,
    ...geminiVars
  };

  return { env: fullEnv, sources };
}
