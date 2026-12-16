#!/usr/bin/env node
// Launcher for the npm package: finds the prebuilt Vigil binary for this
// computer (installed as an optional dependency) and runs it. When it starts
// the dashboard in a terminal, it also opens the dashboard in the browser.
"use strict";

const { spawn, execFile } = require("node:child_process");
const http = require("node:http");
const path = require("node:path");

const PLATFORMS = {
  "darwin arm64": "vigil-dashboard-darwin-arm64",
  "darwin x64": "vigil-dashboard-darwin-x64",
  "linux x64": "vigil-dashboard-linux-x64",
  "linux arm64": "vigil-dashboard-linux-arm64",
  "win32 x64": "vigil-dashboard-win32-x64",
  "win32 arm64": "vigil-dashboard-win32-arm64",
};

function binaryPath() {
  const key = `${process.platform} ${process.arch}`;
  const pkg = PLATFORMS[key];
  if (!pkg) {
    fail(`Vigil has no prebuilt binary for ${key}. Build it from source: https://github.com/suryathakur15/vigil#install-step-by-step`);
  }
  const exe = process.platform === "win32" ? "vigil.exe" : "vigil";
  try {
    return require.resolve(`${pkg}/bin/${exe}`);
  } catch {
    fail(
      `The Vigil binary for ${key} is missing (package ${pkg}).\n` +
        `It is installed as an optional dependency; reinstall without --no-optional / --omit=optional:\n` +
        `  npm install -g vigil-dashboard`,
    );
  }
}

function fail(msg) {
  process.stderr.write(`vigil: ${msg}\n`);
  process.exit(1);
}

const args = process.argv.slice(2);
const bin = binaryPath();
const cmd = args.find((a) => !a.startsWith("-")) || "serve";

// `vigil install` registers this binary's path as a login service. A path inside
// the npx cache can disappear, so ask for a global install instead.
if (cmd === "install" && /[\\/]_npx[\\/]/.test(bin)) {
  fail(
    "`vigil install` needs a permanent copy of Vigil, but this one is running from the npx cache.\n" +
      "Install it globally first, then run the command again:\n" +
      "  npm install -g vigil-dashboard\n" +
      "  vigil install",
  );
}

function listenAddr() {
  const i = args.indexOf("--addr");
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const eq = args.find((a) => a.startsWith("--addr="));
  if (eq) return eq.slice("--addr=".length);
  return process.env.VIGIL_ADDR || "127.0.0.1:7878";
}

const addr = listenAddr();
const url = `http://${addr.startsWith(":") ? "127.0.0.1" + addr : addr}`;
const shouldOpen =
  cmd === "serve" &&
  !args.includes("--background") &&
  process.stdout.isTTY &&
  !process.env.CI &&
  !/^(1|true|yes)$/i.test(process.env.VIGIL_NO_OPEN || "");

function isUp() {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/v1/bootstrap`, { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function openBrowser() {
  const [prog, argv] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  execFile(prog, argv, { windowsHide: true }, () => {});
  process.stderr.write(`\n  Vigil is open at ${url}  (set VIGIL_NO_OPEN=1 to skip opening the browser)\n\n`);
}

async function main() {
  if (shouldOpen && (await isUp())) {
    process.stderr.write(`vigil: already running at ${url}\n`);
    openBrowser();
    return;
  }

  const child = spawn(bin, args, { stdio: "inherit", windowsHide: false });
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, () => child.kill(sig));
  }
  child.on("error", (err) => fail(`could not start ${bin}: ${err.message}`));
  child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exit(code ?? 1);
  });

  if (shouldOpen) {
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (child.exitCode !== null) return;
      if (await isUp()) return openBrowser();
    }
  }
}

main();
