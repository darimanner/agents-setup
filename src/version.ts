import { createRequire } from "node:module";

// Resolves from both src/ (tests) and dist/ (built bin): package.json is one level up.
export const VERSION: string = createRequire(import.meta.url)("../package.json").version;
