<div align="center">

<img src=".github/logo.svg" alt="" width="80">

# Quick Terminal for Herdr

**Your shell, one shortcut away.**

[![Herdr mod](https://img.shields.io/badge/Herdr-mod-5b7cfa)](https://herdr.dev/mods)
[![MIT](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

<img src="preview.gif" alt="Finding a running API monitor and moving it to a tab with its output intact" width="840">

[Static preview](preview.png)

</div>

Press your shortcut in [Herdr](https://herdr.dev) to bring up a shell. Start a build, hide it, and switch projects. Click the path in the header to find that build again. Quick Terminal reopens the running program with its output, working directory and unfinished input intact.

## Use it

- **Show or hide** with your existing shortcut or **Quick Terminal** in the command palette. The demo uses a custom ⌘J binding. The sample below uses `` Ctrl+` ``. The × button hides the window. Esc inside the terminal goes to the program, including Vim and fzf.
- **Find a session** by clicking the header path. Search the starting folder, current folder, program or terminal ID. Use ↑ and ↓, then Enter, or click a row. Esc closes just the picker. A check mark identifies the current session.
- **Move to tab** gives the same live terminal a regular tab. **Go to tab** focuses its existing pane. A session in a tab still appears in the picker and is protected from Quick Terminal's end actions.
- **Change the starting folder or shortcut** behind the gear. A new starting folder applies to the next shared shell. It never changes the directory of a running program.

## Choose where shells run

By default, every space shares one shell on this computer. The header says **Local**, even in a remote space. The starting folder defaults to your home directory.

Turn on **Open in the focused terminal's folder** to keep a shell for each project. For example, open in `~/api`, change to `~/api/services` and start a server. Opening from `~/api` again returns to the server. Both paths work in search. If the focused terminal has no usable folder on the selected machine, the shared shell opens.

Turn on **Use the current space's machine** to work on a configured remote machine. Reopen Quick Terminal to apply the change. The header shows **Remote ·** followed by the host. Each machine has its own shared shell, folder sessions and search results. A remote shared shell starts in the remote home directory. If Herdr cannot verify the machine or reach it, Quick Terminal shows an error and stays on that machine.

## End a shell

Use `exit` at a prompt, or choose **End** in the picker or **End shell** in settings and confirm within five seconds. **End N others** in settings covers only eligible shells on the same machine and always skips the one on screen. Hover to check the list.

**Protected** means the foreground is busy or unknown, or a dependent terminal is still running. Return to that session to finish the work. **In tab** sessions are managed in their regular tabs. The mod checks ownership, program and PID again before ending each shell. A shell at a prompt can still have background jobs, so check those first. No session expires with age.

## Install

Checked with Herdr 0.1.21 and herdr-core 0.1.23 on macOS.

Ask your agent in Herdr to install the mod.

```text
Read ~/.config/herdr-app/AGENTS.md and install
https://github.com/dendenlarin/herdr-quick-terminal using its RECIPE.md.
Preserve my existing shortcuts.
```

<details>
<summary>Install by hand</summary>

Copy `mods/quick-terminal/` into the `mods/` directory in `$HERDR_APP_HOME` (default `~/.config/herdr-app`). Back up an existing copy when upgrading. On a running app, write `mod.json` first so Herdr leaves the layout alone.

```sh
herdr-app check "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/quick-terminal"
herdr-app status
```

Open **Quick Terminal** from the palette. You can also use `herdr-app do mod.open --name quick-terminal`. To add the sample shortcut, ensure the chord is free in every section of your app's `keys.json`, then merge this entry into the existing `global` object.

```json
"ctrl-`": "mod.open:quick-terminal"
```

</details>

## What it touches

- The mod runs the selected machine's default shell through herdr-core. Live sessions carry `mod=quick-terminal` and the name `herdr-quick-terminal` or `quick-terminal-<hash>`. Folder sessions also carry `folder=<path>`. Hiding the overlay keeps the terminal alive.
- Herdr stores the local starting folder, folder mode and machine preference in `quick-terminal.folder`, `quick-terminal.follow` and `quick-terminal.remote`. Both switches default to off.
- Recording a shortcut checks every section of `keys.json`, including sequence prefixes. Esc cancels a pending recording. Saving rewrites the file, after which Herdr stops merging in new default shortcuts. On non-Latin keyboards, record the shortcut with your usual layout.
- **Move to tab** asks Herdr to keep that terminal. A new tab with the generated terminal name can take the current folder's name. Existing tabs retain their names.
- The GitHub button opens this repository in your browser. The mod needs no separate service or layout changes.

To uninstall, finish any sessions you want to end, remove the `mod.open:quick-terminal` binding if present, and delete the mod directory. Removing the files leaves live programs and saved preferences in place.

## Development

Run `npm test` with Node.js 20.6 or newer. The dependency-free tests use simulated terminals and Herdr callbacks. See [RECIPE.md](RECIPE.md) for the UI, host checks, recovery behavior and verification steps.

[MIT License](LICENSE). See [third-party notices](THIRD-PARTY-NOTICES) for icon credits.
