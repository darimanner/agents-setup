import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";

if (process.platform === "win32") {
  // The CI temp folder is an 8.3 short name (RUNNER~1) that git expands: paths would differ.
  const long = realpathSync.native(tmpdir());
  process.env.TEMP = long;
  process.env.TMP = long;
  // Windows git checks text out with CRLF; the tests compare with what they wrote.
  process.env.GIT_CONFIG_COUNT = "1";
  process.env.GIT_CONFIG_KEY_0 = "core.autocrlf";
  process.env.GIT_CONFIG_VALUE_0 = "false";
}
