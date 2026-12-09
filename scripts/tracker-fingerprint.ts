import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

/** Hash every source byte in an explicitly supplied tracker copy, without logging paths. */
export async function fingerprint(directory: string): Promise<string> {
  const hash = createHash("sha256");
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
    hash.update(entry.name);
    const path = join(directory, entry.name);
    hash.update(entry.isDirectory() ? await fingerprint(path) : await readFile(path));
  }
  return hash.digest("hex");
}
