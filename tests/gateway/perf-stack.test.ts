import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vite-plus/test";

const root = join(import.meta.dirname, "..", "..");
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/fake-subscription";
// Port 0 picks a free port; the runtime files are named after the requested one.
const cleanUp = () => {
  for (const name of ["provider-0.json", "push-0.json"])
    rmSync(join(root, ".perf", "runtime", name), { force: true });
};

it("records a push to a subscribed page without connecting outside", async () => {
  cleanUp();
  const guard = pathToFileURL(join(import.meta.dirname, "refuse-outside.mts")).href;
  const script = join(root, "scripts", "dev", "perf-stack.mts");
  const child = spawn(process.execPath, ["--import", guard, script, "--port", "0"], { cwd: root });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  let output = "";
  let errors = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (errors += chunk));
  try {
    const deadline = Date.now() + 15_000;
    while (!output.includes("\n") && child.exitCode === null && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(output, errors).toContain("\n");
    const urls = JSON.parse(output) as { gateway: string; pushes: string };
    const post = async (path: string, body: object) => {
      const response = await fetch(new URL(path, urls.gateway), {
        method: "POST",
        headers: { "content-type": "application/json", origin: new URL(urls.gateway).origin },
        body: JSON.stringify(body),
      });
      return (await response.json()) as unknown;
    };
    expect(await post("api/push/subscribe", { endpoint: ENDPOINT })).toEqual({ ok: true });
    const result = await post("api/push/test", {});
    expect(errors).not.toContain("outside connection");
    expect(result).toEqual({ ok: true, sent: 1 });
    expect(await (await fetch(urls.pushes)).json()).toEqual({ pushes: [ENDPOINT] });
  } finally {
    child.kill();
    await exited;
    cleanUp();
  }
}, 20_000);
