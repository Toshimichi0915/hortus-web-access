import { homedir } from "node:os";
import { join } from "node:path";

/** `@hortus/core`'s `hortusDir()` (`$HORTUS_HOME`, else `~/.hortus`), without importing it: the MCP bin runs without hortus. */
export const hortusDir = (): string => process.env.HORTUS_HOME || join(homedir(), ".hortus");
