import { type ParseArgsConfig, parseArgs } from "node:util";
import { addCommand, addOptions } from "./commands/add.js";
import { approveCommand, approveOptions } from "./commands/approve.js";
import { initCommand, initOptions } from "./commands/init.js";
import { installCommand, installOptions } from "./commands/install.js";
import { CommandError } from "./commands/pipeline.js";
import { skillCommand, skillOptions } from "./commands/skill.js";
import { statusCommand } from "./commands/status.js";
import { syncCommand, syncOptions } from "./commands/sync.js";
import { templateCommand, templateOptions } from "./commands/template.js";
import { uninstallCommand, uninstallOptions } from "./commands/uninstall.js";
import { validateCommand } from "./commands/validate.js";
import { UnsafePathError } from "./core/apply.js";
import { NotAGitRepoError } from "./core/repo.js";
import { type Io, processIo } from "./io.js";
import { VERSION } from "./version.js";

export type { Io } from "./io.js";
export { VERSION };

const USAGE = `Usage: agents-setup <command> [options]

One agent-neutral config for every coding agent.

Commands:
  init [dir]     Start using agents-setup in a project, from a template
                 --template <path|gh:owner/repo[/dir][@ref]|git url>  --dry-run
  add <source>   Bring a template's items into one layer of this project
                 --into <layer>  --dry-run
  install        Set up an agent from this repo's layers
                 --agent <id>  --scope <path|all>  --add  --yes  --dry-run  --force  --no-auto-sync  --allow-global
  sync           Apply changes from the repo to installed agents
                 --check  --quiet  --yes  --dry-run  --force  --agent <id>
  approve        Approve hooks, MCP servers and plugins waiting for approval
                 --list  --json  --yes  --agent <id>
  uninstall      Remove everything agents-setup wrote
                 --dry-run  --force  --agent <id>
  status         Show the layers of this repo and the installed agents
  validate       Check every layer for errors
  skill install  Install the agents-setup skill in your home folder, so your agent can
                 run the setup for you
                 --agent <id>
  template create <out-dir>
                 Turn a layer and the layers under it into a template folder
                 --layer <path>  --dry-run
  template update [name...]
                 Bring newer versions of the project's templates in, keeping your edits
                 --ref <ref>  --dry-run  --force

Options:
  -h, --help     Show this help
  -v, --version  Show the version
`;

type Options = NonNullable<ParseArgsConfig["options"]>;

interface Command {
  options: Options;
  /** Whether the command takes words after its name, such as `skill install`. */
  positionals?: true;
  // Each command reads the flags its own options declare.
  handler: (values: never, cwd: string, io: Io, positionals: string[]) => Promise<number>;
}

const COMMANDS: Record<string, Command> = {
  install: { options: installOptions, handler: installCommand },
  sync: { options: syncOptions, handler: syncCommand },
  approve: { options: approveOptions, handler: approveCommand },
  uninstall: { options: uninstallOptions, handler: uninstallCommand },
  status: { options: {}, handler: (_v, cwd, io) => statusCommand(cwd, io) },
  validate: { options: {}, handler: (_v, cwd, io) => validateCommand(cwd, io) },
  skill: { options: skillOptions, positionals: true, handler: skillCommand },
  init: { options: initOptions, positionals: true, handler: initCommand },
  add: { options: addOptions, positionals: true, handler: addCommand },
  template: { options: templateOptions, positionals: true, handler: templateCommand },
};

const GLOBAL: Options = {
  help: { type: "boolean", short: "h" },
  version: { type: "boolean", short: "v" },
};

export async function run(
  argv: string[],
  io: Io = processIo(),
  cwd: string = process.cwd(),
): Promise<number> {
  const [first, ...rest] = argv;
  const command = first !== undefined && !first.startsWith("-") ? COMMANDS[first] : undefined;

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: command ? rest : argv,
      allowPositionals: !command || command.positionals === true,
      strict: true,
      options: { ...GLOBAL, ...command?.options },
    });
  } catch (error) {
    io.stderr(`${(error as Error).message}\n\n${USAGE}`);
    return 1;
  }

  const { values, positionals } = parsed;
  if (values.version) {
    io.stdout(`${VERSION}\n`);
    return 0;
  }
  if (values.help || (!command && positionals.length === 0)) {
    io.stdout(USAGE);
    return 0;
  }
  if (!command) {
    io.stderr(`Unknown command: ${positionals[0]}\n\n${USAGE}`);
    return 1;
  }
  try {
    return await command.handler(values as never, cwd, io, positionals);
  } catch (error) {
    if (
      error instanceof NotAGitRepoError ||
      error instanceof CommandError ||
      error instanceof UnsafePathError
    ) {
      io.stderr(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
}
