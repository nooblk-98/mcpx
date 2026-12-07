#!/usr/bin/env node
// Enables the shared Git hooks in .githooks for this clone.
//
// Git only reads hooks from core.hooksPath. Run `bun run hooks:install` once
// per clone (the root `prepare` script also does it after `bun install`).
// Hooks are a local safety net, not a CI gate: `--no-verify` still skips them,
// so pull requests are validated by the workflows in .github/workflows.
import { execFileSync } from "node:child_process";

try {
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], {
    stdio: "ignore",
  });
  console.log("Git hooks enabled: core.hooksPath=.githooks");
} catch {
  // Not a Git checkout (for example an extracted tarball); nothing to do.
}
