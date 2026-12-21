# The README recording. From the repository root: npm run build && vhs docs/demo/demo.tape
Output docs/demo/demo.gif

Require git
Require node

Set Shell "bash"
Set Theme "Catppuccin Mocha"
Set FontSize 22
Set LineHeight 1.25
Set Width 1200
Set Height 720
Set Padding 28
Set Margin 24
Set MarginFill "#B4BEFE"
Set BorderRadius 12
Set WindowBar Colorful
Set TypingSpeed 45ms
Set Framerate 30

Hide
Type "source docs/demo/setup.sh"
Enter
Wait /shop \$/
Show
Sleep 800ms

Type "# I work on the frontend: set up only what applies to me"
Enter
Sleep 500ms
Type "npx agents-setup install --agent claude-code --scope frontend"
Sleep 500ms
Enter
Wait /\[y\/N\]/
Sleep 2500ms
# Enter keeps the default, no: the server is left waiting.
Enter
Wait /shop \$/
Sleep 3500ms

Ctrl+L
Type "# nothing connects until I say so. I have read it, so:"
Enter
Sleep 400ms
Type "npx agents-setup approve"
Sleep 400ms
Enter
Wait /\[y\/N\]/
Sleep 1800ms
Type "y"
Sleep 500ms
Enter
Wait /shop \$/
Sleep 2500ms

Ctrl+L
Type "# and the repo stays clean"
Enter
Sleep 500ms
Type "git status"
Sleep 400ms
Enter
Wait /shop \$/
Sleep 4s
