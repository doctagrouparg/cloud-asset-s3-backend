import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Compares openapi.json with the one of the last published version, and fails if a change breaks who
// already uses the API.
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();

// Without the whole history the versions are missing, and any change would seem right.
if (git("rev-parse", "--is-shallow-repository") === "true") {
  throw new Error("The published versions are not here. Run git fetch --unshallow --tags");
}

const [version] = git("tag", "--list", "v*", "--sort=-version:refname").split("\n");
if (version) {
  console.log(`Comparing openapi.json with the one of ${version}`);
  const program = fileURLToPath(import.meta.resolve("@oasdiff/oasdiff/bin/oasdiff.js"));
  const accepted = "BREAKING_CHANGES.md";
  const { status } = spawnSync(
    process.execPath,
    [
      ...[program, "breaking", `${version}:openapi.json`, "openapi.json"],
      // Where our conventions are not the ones of oasdiff.
      ...["--severity-levels", fileURLToPath(new URL("openapi-levels.txt", import.meta.url))],
      ...["--err-ignore", accepted, "--warn-ignore", accepted],
      // Each change in one line, as BREAKING_CHANGES.md needs it.
      ...["--fail-on", "WARN", "--format", "singleline"],
    ],
    { stdio: "inherit" },
  );
  if (status) console.error('What to do is in the README, in "Contract"');
  process.exitCode = status ?? 1;
} else {
  console.log("No version is published yet, so there is nothing to compare with");
}
