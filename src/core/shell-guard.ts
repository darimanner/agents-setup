/**
 * Why a shell command may not run, or undefined to let it through. `isSecret` tells whether a
 * path, as written in the command, is a secret file. The hook runner embeds this function's
 * source, so it must not use anything outside its own body.
 *
 * shortcut: it matches known ways to print a file and is no shell parser, so a script that
 * reads the file, or a copy under another name, gets through; only a sandbox stops those.
 */
export function shellDenial(
  command: string,
  isSecret: (path: string) => boolean,
): string | undefined {
  // Their first plain argument is a pattern or a program, not a file.
  const patternFirst = /^(?:[ef]?grep|rg|ag|ack|sed|g?awk|jq)$/;
  const interpreter = /^(?:python[\d.]*|node|bun|deno|ruby|perl|php)$/;
  const shell = /^(?:(?:ba|z|da|k)?sh|eval)$/;
  const reader =
    /^(?:cat|tac|bat|head|tail|less|more|nl|cut|sort|uniq|paste|rev|strings|xxd|od|hexdump|base64|openssl|diff|cmp|dd|envsubst|source)$/;
  const quoted = /\\[\s\S]|'[^']*'|"(?:[^"\\]|\\[\s\S])*"/g;
  // `process.env` in inline code is an object, not a file.
  const envObject = /(?:^|\.)(?:process|meta|Bun|Deno)\.env$/;

  const secretIn = (text: string): string | undefined =>
    (text.match(/[^\s'"=<>|;&()`:]+/g) ?? []).find(
      (token) => !envObject.test(token) && isSecret(token),
    );

  const check = (text: string, nested = false): string | undefined => {
    // The body of `cat > file <<EOF` is text to write.
    const source = text.replace(
      /(\b(?:cat|tee)\b[^\n]*<<-?\s*(['"]?)(\w+)\2[^\n]*\n)[\s\S]*?\n[ \t]*\3(?=\n|$)/g,
      "$1",
    );
    for (const [, dollar, tick] of source.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) {
      const reason = check(dollar ?? tick ?? "");
      if (reason) return reason;
    }
    // Same length, so positions in the masked text hold in the source.
    const masked = source.replace(quoted, (part) => "_".repeat(part.length));
    for (const segment of masked.matchAll(/(?:[^;&|\n()`]|(?<=[<>])&)+/g)) {
      const words = [...segment[0].matchAll(/\S+/g)].map((word) => {
        const start = segment.index + word.index;
        return { bare: word[0], raw: source.slice(start, start + word[0].length) };
      });
      const names = words.map((word) => word.bare.slice(word.bare.lastIndexOf("/") + 1));
      const has = (name: string) => names.includes(name);

      if (names.some((name) => shell.test(name))) {
        for (const { raw } of words) {
          const reason = /^['"]/.test(raw) ? check(raw.slice(1, -1), true) : undefined;
          if (reason) return reason;
        }
      }
      if (
        has("rg") &&
        words.some(({ bare }) =>
          /^(?:-[a-zA-Z]*u[a-zA-Z]*|--no-ignore(?:-vcs)?|--unrestricted)$/.test(bare),
        ) &&
        !words.some(({ raw }) => /^(?:-g|--glob=?)?['"]?!/.test(raw))
      ) {
        return "rg without ignore rules also prints .env files; drop the flag or exclude them with --glob '!.env*'";
      }
      // Claude Code's own `grep` skips ignored files; a path or a nested shell reaches the real one.
      if (
        words.some(({ bare }) => (nested ? /(?:^|\/)[ef]?grep$/ : /\/[ef]?grep$/).test(bare)) &&
        words.some(({ bare }) =>
          /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--(?:dereference-)?recursive)$/.test(bare),
        ) &&
        !words.some(({ bare }) => bare.startsWith("--exclude"))
      ) {
        return "recursive grep also reads .env files; use git grep or rg";
      }
      if (
        (has("docker-compose") || (has("docker") && has("compose"))) &&
        has("config") &&
        !words.some(({ bare }) =>
          /^(?:-q|--quiet|--services|--volumes|--images|--profiles|--hash|--no-interpolate)(?:=|$)/.test(
            bare,
          ),
        )
      ) {
        return "docker compose config prints resolved secrets; add --quiet, --services or --no-interpolate";
      }

      const tool = names.findIndex(
        (name, i) =>
          reader.test(name) ||
          patternFirst.test(name) ||
          interpreter.test(name) ||
          (name === "." && i === 0),
      );
      if (tool === -1) continue;
      let skipPattern = patternFirst.test(names[tool] as string);
      let skipNext = false;
      for (const { bare, raw } of words) {
        if (skipNext) {
          skipNext = false;
          continue;
        }
        // A file this command writes, skips, or that the program loads itself.
        if (/^\d?>{1,2}$/.test(bare) || /^--env-file(?:-if-exists)?$/.test(bare)) {
          skipNext = true;
          continue;
        }
        if (/^\d?>|^--env-file|^--exclude/.test(bare)) continue;
        if (skipPattern && !bare.startsWith("-") && words.findIndex((w) => w.raw === raw) > tool) {
          skipPattern = false;
          continue;
        }
        // In inline code only string literals name files: `x.key` is an attribute.
        const code =
          interpreter.test(names[tool] as string) && /^(['"])[\s\S]*[\s(][\s\S]*\1$/.test(raw);
        const parts = code
          ? [...raw.slice(1, -1).matchAll(/\\?(['"`])(.*?)\\?\1/g)].map((m) => m[2] as string)
          : [raw];
        for (const part of parts) {
          const secret = secretIn(part);
          if (secret !== undefined) {
            return `${secret} is a secret file; ask the user to add an exception`;
          }
        }
      }
    }
    return undefined;
  };
  return check(command);
}
