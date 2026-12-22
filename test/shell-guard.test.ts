import { describe, expect, it } from "vitest";
import { shellDenial } from "../src/core/shell-guard.js";

const isSecret = (path: string) =>
  /(^|\/)(\.env(\.(?!example)[\w*]+|\*)?|[\w-]+\.(env|pem|key)|\.key)$/.test(path);

describe("shellDenial", () => {
  it.each([
    "cat .env",
    "cat api/.env.local | head -1",
    'cat "$ROOT/.env"',
    "sed -n 1p .env",
    "grep -n KEY .env",
    "grep -e KEY .env",
    "cat < .env",
    'bash -c "cat .env"',
    "sh -c 'cd api && cat .env'",
    'eval "cat .env"',
    'echo "$(cat .env)"',
    "echo `cat .env`",
    "source .env && echo $KEY",
    "set -a; . ./.env; set +a",
    `python3 -c "print(open('.env').read())"`,
    `python3 -c 'print(open(".env").read())'`,
    `node -e "require('fs').readFileSync('.env', 'utf8')"`,
    `node -e "require(\\"fs\\").readFileSync(\\".env\\")"`,
    "python3 <<EOF\nprint(open('.env').read())\ncat .env\nEOF",
    "find . -name .env -exec cat {} \\;",
    "openssl rsa -in certs/server.key",
    "/bin/cat .env",
    "rg --no-ignore KEY",
    "rg -uu KEY",
    "/usr/bin/grep -rn KEY .",
    'bash -c "grep -r KEY ."',
    "docker compose config",
    "docker compose -f infra/compose.yml config 2>&1 | head",
  ])("blocks %s", (command) => {
    expect(shellDenial(command, isSecret)).toBeTypeOf("string");
  });

  it.each([
    "ls -la .env",
    "test -f .env && echo yes",
    "cp .env.example .env",
    "cat .env.example",
    "cat .env.example > .env",
    "cat defaults >> .env",
    "git ls-files | grep .env",
    "git status --short | grep -v .env",
    'git commit -m "Stop cat .env from printing keys"',
    "cat > notes.md <<'EOF'\nnever run cat .env\nEOF",
    "node --env-file=.env server.js",
    "node --env-file .env server.js",
    "docker compose --env-file .env up -d",
    'node -e "console.log(Object.keys(process.env).length)"',
    'python3 -c "print(max(d, key=lambda x: x.key))"',
    "jq .key data.json",
    "rg KEY src",
    "grep -rn KEY src",
    "/usr/bin/grep -rn KEY . --exclude='.env*'",
    "rg -uu KEY --glob '!.env*'",
    "docker compose config --quiet",
    "docker compose config --services",
    "npm test -- config",
  ])("allows %s", (command) => {
    expect(shellDenial(command, isSecret)).toBeUndefined();
  });
});
