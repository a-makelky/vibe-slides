import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";

const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const children = [];
const requestedDeckPath = process.argv[2] ?? process.env.VIBE_SLIDES_DECK_PATH ?? "examples/basic-deck/slides.md";
const deckPort = process.argv[3] ?? process.env.VIBE_SLIDES_DECK_PORT ?? "3030";
const deckPath = resolve(process.cwd(), requestedDeckPath);
const sharedEnv = {
  ...process.env,
  VIBE_SLIDES_DECK_PATH: deckPath,
};
let shuttingDown = false;

function launch(label, command, args, env = sharedEnv) {
  const child = spawn(command, args, {
    stdio: "inherit",
    env,
  });

  child.on("exit", (code) => {
    if (code && code !== 0) {
      console.error(`[${label}] exited with code ${code}`);
      shutdown(code);
    }
  });

  children.push(child);
}

async function shutdown(exitCode = 0) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  for (const child of children) {
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGINT");
    }
  }

  const pendingChildren = children.filter((child) => child.exitCode === null);
  const gracefulExit = Promise.allSettled(
    pendingChildren.map((child) => once(child, "exit")),
  );
  const timeout = new Promise((resolveTimeout) => {
    setTimeout(resolveTimeout, 600);
  });

  await Promise.race([gracefulExit, timeout]);

  for (const child of pendingChildren) {
    if (child.exitCode === null && !child.killed) {
      child.kill("SIGTERM");
    }
  }

  process.exit(exitCode);
}

process.on("SIGINT", () => {
  void shutdown(0);
});
process.on("SIGTERM", () => {
  void shutdown(0);
});

launch("server", process.execPath, ["packages/realtime-server/src/server.ts"]);
launch("studio", npmCommand, ["run", "dev:studio"]);
launch("deck", npmCommand, ["exec", "--", "slidev", deckPath, "--port", String(deckPort)]);
