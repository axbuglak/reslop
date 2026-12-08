---
description: Open reslop to review the changes of this project, optionally for a path or a commit
disable-model-invocation: true
allowed-tools: Bash(reslop open:*)
---

Open reslop for the user. reslop is an interactive terminal program, so it
cannot run inside this session: `reslop open` starts it in another terminal
pane or window.

Run this command in the project folder with the Bash tool:

```
reslop open $ARGUMENTS
```

Show its output to the user verbatim.

If the output starts with `! `, reslop could not open a terminal by itself.
Tell the user to type that line themselves at the prompt of this session,
including the leading `!`, so that it runs in their terminal. Do not run it
yourself.
