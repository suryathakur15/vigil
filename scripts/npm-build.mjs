#!/usr/bin/env node
// Builds the npm packages for a release into dist/npm:
//   vigil-dashboard                  the launcher (bin/vigil.js)
//   vigil-dashboard-<os>-<cpu>       one prebuilt binary per platform
// The web UI must already be built (web/dist), since it is embedded in the binary.
//
// Usage: node scripts/npm-build.mjs <version> [--only <os>-<cpu>]
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = (process.argv[2] || "").replace(/^v/, "");
if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
  console.error("usage: node scripts/npm-build.mjs <version> [--only <os>-<cpu>]");
  process.exit(2);
}
const onlyIdx = process.argv.indexOf("--only");
const only = onlyIdx > 0 ? process.argv[onlyIdx + 1] : null;

if (!existsSync(join(root, "web/dist/index.html"))) {
  console.error("web/dist is missing: build the UI first (cd web && pnpm install --frozen-lockfile && pnpm build)");
  process.exit(1);
}

// npm os/cpu -> Go GOOS/GOARCH
const targets = [
  ["darwin", "arm64", "darwin", "arm64"],
  ["darwin", "x64", "darwin", "amd64"],
  ["linux", "x64", "linux", "amd64"],
  ["linux", "arm64", "linux", "arm64"],
  ["win32", "x64", "windows", "amd64"],
  ["win32", "arm64", "windows", "arm64"],
].filter(([os, cpu]) => !only || only === `${os}-${cpu}`);

const main = JSON.parse(readFileSync(join(root, "npm/vigil-dashboard/package.json"), "utf8"));
const out = join(root, "dist/npm");
rmSync(out, { recursive: true, force: true });

const readme = readFileSync(join(root, "npm/vigil-dashboard/README.md"), "utf8");
const optional = {};

for (const [os, cpu, goos, goarch] of targets) {
  const name = `${main.name}-${os}-${cpu}`;
  const dir = join(out, name);
  const exe = os === "win32" ? "vigil.exe" : "vigil";
  mkdirSync(join(dir, "bin"), { recursive: true });
  console.log(`building ${name}`);
  execFileSync(
    "go",
    ["build", "-trimpath", "-ldflags", `-s -w -X main.version=${version}`, "-o", join(dir, "bin", exe), "./cmd/vigil"],
    { cwd: root, stdio: "inherit", env: { ...process.env, GOOS: goos, GOARCH: goarch, CGO_ENABLED: "0" } },
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify(
      {
        name,
        version,
        description: `The ${os}-${cpu} binary for vigil-dashboard. Install vigil-dashboard instead of this package.`,
        repository: main.repository,
        homepage: main.homepage,
        license: main.license,
        os: [os],
        cpu: [cpu],
        files: [`bin/${exe}`],
        preferUnplugged: true,
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(join(dir, "README.md"), `# ${name}\n\nThe ${os}-${cpu} binary for [vigil-dashboard](https://www.npmjs.com/package/vigil-dashboard). Install that package instead.\n`);
  optional[name] = version;
}

const mainDir = join(out, main.name);
mkdirSync(mainDir, { recursive: true });
cpSync(join(root, "npm/vigil-dashboard/bin"), join(mainDir, "bin"), { recursive: true });
writeFileSync(join(mainDir, "README.md"), readme);
cpSync(join(root, "LICENSE"), join(mainDir, "LICENSE"));
writeFileSync(
  join(mainDir, "package.json"),
  JSON.stringify({ ...main, version, files: [...main.files, "LICENSE"], optionalDependencies: optional }, null, 2) + "\n",
);
console.log(`\nnpm packages for ${version} are in dist/npm`);
