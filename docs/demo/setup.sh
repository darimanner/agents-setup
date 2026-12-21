# Sourced by demo.tape from the repository root, after `npm run build`.
# Builds the example repo from the README in a temp folder, with its own HOME.
cli="$PWD/dist/main.js"
demo=$(mktemp -d)
export HOME="$demo/home"
mkdir -p "$HOME" "$demo/shop"
cd "$demo/shop" || return

put() {
  mkdir -p "$(dirname "$1")"
  printf '%b' "$2" >"$1"
}
put AGENTS.md '# Shop\n'
put .agents/rules/testing.md '- Write a test for every fix.\n'
put .agents/mcp.yaml 'servers:\n  context7: { transport: http, url: https://mcp.context7.com/mcp }\n'
put frontend/AGENTS.md '# Web client\n'
put frontend/.agents/rules/react.md '---\npaths: ["src/**/*.tsx"]\n---\n- Function components only.\n'
put frontend/.agents/skills/ui-review/SKILL.md '---\nname: ui-review\ndescription: Review UI changes\n---\nCheck contrast and focus order.\n'
put backend/AGENTS.md '# API\n'
put backend/.agents/hooks.yaml 'hooks:\n  format-python:\n    event: after-edit\n    match: "**/*.py"\n    command: uv run ruff format {file}\n'

git init -q -b main
git add .
git -c user.name=demo -c user.email=demo@example.com commit -qm "Shared agent config"

# The tape types the published command; here it runs this checkout.
npx() {
  shift
  node "$cli" "$@"
}
PS1='\[\e[1;38;5;111m\]shop\[\e[0m\] $ '
clear
