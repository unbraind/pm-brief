import assert from "node:assert/strict";
import { HandoffError } from "../../index.ts";

/** Match stable handoff refusal codes without relying on exception prose. */
export function handoffRefusal(code: string, minimumRemedyLength: number) {
  return (error: unknown): boolean => {
    assert.ok(error instanceof HandoffError);
    assert.equal(error.code, code);
    assert.ok(error.remedy.length > minimumRemedyLength);
    return true;
  };
}
