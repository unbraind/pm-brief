import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { activateExtensionForTest, createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import type { ExtensionActivationResult, ExtensionCapability } from "@unbrained/pm-cli/sdk/authoring";
import extension from "../../index.ts";
import type { TestContext } from "node:test";

/** Use the exact capabilities declared by the real extension manifest. */
const capabilities = (JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8")) as {
  capabilities: ExtensionCapability[];
}).capabilities;

/** Latest project-local pm CLI used by real-workspace integration tests. */
export const INSTALLED_PM_BIN = fileURLToPath(
  new URL(process.platform === "win32" ? "../../node_modules/.bin/pm.cmd" : "../../node_modules/.bin/pm", import.meta.url),
);

let cachedActivation: Promise<ExtensionActivationResult> | undefined;

/** Activate pm-brief through the real extension loader once per test process. */
export function activateBrief(): Promise<ExtensionActivationResult> {
  cachedActivation ??= (async () => {
    const activation = await activateExtensionForTest(extension, { name: "pm-brief", capabilities });
    assert.deepEqual(activation.failed, [], "extension activation must not fail");
    return activation;
  })();
  return cachedActivation;
}

/** Activate a disposable command harness and register teardown with the current test. */
export async function briefHarness(t: TestContext) {
  const harness = await createExtensionTestHarness(extension, { name: "pm-brief", capabilities: ["commands", "services", "schema"] });
  t.after(() => harness.deactivate());
  return harness;
}
