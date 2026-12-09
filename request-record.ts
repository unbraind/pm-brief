import { types as utilTypes } from "node:util";

/** Admit objects with plain or null prototypes without examining accessors or proxy traps. */
export function isPlainRequestRecord(value: unknown): value is object {
  return Boolean(value && typeof value === "object" && !utilTypes.isProxy(value) && !Array.isArray(value)
    && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
}
