# Quick Terminal

Quick Terminal opens a live herdr-core shell over the current Herdr window. The same shortcut hides it. Click its path to find another running session or move the current program into a tab.

![Quick Terminal](preview.png)

## Install or upgrade

1. Read the installed `AGENTS.md` in the Herdr app home. Use `$HERDR_APP_HOME` when set, otherwise `~/.config/herdr-app`. Back up any existing Quick Terminal files before replacing them.
2. Copy the contents of `mods/quick-terminal/` to `mods/quick-terminal/` there. Write `mod.json` first. Its `"place": "none"` keeps Herdr from docking the new mod. Copy the JavaScript and SVG files. Herdr generates the type declarations and editor configuration.
3. Preserve existing shortcuts. The command palette already includes **Quick Terminal** through `mod.open` with `{ "name": "quick-terminal" }`. The repository's `keys.json` is an optional sample. If a shortcut is wanted and none exists for this mod, check every section for conflicts, including the first chord of a sequence. Merge the free entry into `global` and preserve the rest of the file. The sample uses `` Ctrl+` ``. Editing `keys.json` ends automatic additions of new default shortcuts.
4. Run the checker and inspect the app status when installing into a running window.

```sh
herdr-app check "${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/quick-terminal"
herdr-app status
```

Herdr 0.1.21 and herdr-core 0.1.23 on macOS were used for the checker and CLI contract checks.

## Interaction

The shortcut or palette command toggles the frameless launcher. It looks up the shell synchronously in `terminals()`. Only a miss needs an `hc` call. The launcher shows a centered modal terminal dialog at 70% of the window width and 60% of the height. The terminal takes the keyboard. Escape reaches its program. The shortcut or × hides the overlay and leaves the shell running.

The 34 px header shows the machine, current folder, **Move to tab** or **Go to tab**, settings and ×. The path follows `foreground.cwd` with the launch directory as fallback. Only local home paths use `~`. Long paths keep their ends visible.

### Find a running session

Click the path to open a 680 px dialog with a focused search field. The checked row is the shell under the picker. Each row shows the starting and current directories, foreground program, full terminal address and an end action or protection status. Hover for unabridged values. The shared shell is marked **Shared**. The first nine rows fit before scrolling.

Search is case-insensitive across original and current paths, their displayed forms, program and ID. Arrow keys move the highlight and reveal offscreen rows. Enter or a click opens that exact terminal, including a busy one, without restarting its program. Escape and selecting the current session close just the picker. Closing a shell from its row never selects it.

### Choose a machine and folder

Both options start off. The gear opens settings. New launches use the selected preferences.

| Preference | Behavior |
| --- | --- |
| Both off | One shared local shell across all spaces. It starts in the chosen local folder, initially the user's home. |
| **Open in the focused terminal's folder** | One shell per launch folder on the selected machine. Use the focused terminal's current path, then its foreground path, then its launch path. With no suitable focused terminal or path, use the shared shell. |
| **Use the current space's machine** | A local space uses this computer. A remote space uses its own core. Every machine has a separate shared shell and separate folder shells. The folder option still applies. |

The header identifies **Local** or **Remote · host**. Without explicit opt-in, a remote space still gets a local shell and its remote folder is ignored. With opt-in, resolve `focused().space` against `spaces()` or use the active space if there is no focused ID. A remote machine must have a matching ready entry in `machines()`. A missing space, ambiguous host or unavailable machine stops the operation. Retry stays on the same host. Reopening after a space change uses the new space.

### Move a session into a tab

When a pane already exists, focus it by its explicit pane ID. Otherwise choose a space on the terminal's machine and request `terminal.keep` with the full address and `place: "tab"`. The existing program, working directory and terminal ID stay intact.

The command returns `null` before Herdr finishes the move. Keep the dialog open and protect the pending address. Check `panes()` every 125 ms for up to five seconds. A match requires the full address. Only a new single-pane tab in the destination space that still has the generated terminal name can be renamed to the current folder's basename. Leave existing tabs and custom names alone. Focus the verified pane and close the overlay. On timeout or host loss clear the pending state and show the error with the shell still accessible. Closing the header cancels the timer.

### Finish work safely

**End** on a row, **End shell** and **End N others** in settings all require a second click within five seconds. The bulk action works only on eligible sessions from the displayed machine, excluding the current address. Hover to inspect the proposed list. Only an identifiable shell at the foreground qualifies. Busy programs, missing process details, nested shells, agent reports and known dependent children are protected. Sessions in tabs, marked for keep, carrying Herdr's space or tab labels, or being transferred stay out of end actions.

The confirmation records the action and each terminal's address, name, folder label, foreground program and PID. A different target set or foreground cancels it. Recheck ownership, foreground and tab state with a fresh `hc get --json <address>` and the live app model before each `hc kill <address>`. If verification fails, skip that target and report the error. These are separate core requests. A shell at a prompt can still hold background jobs. There is no automatic cleanup by age.

### Recover from an error

When a local folder is unavailable, the launcher shows the failed path and reason. **Return to …** explicitly reopens an existing shared shell at its actual current path. **Choose folder** uses the local picker and saves the local starting folder. **Open in home** uses the local home. These actions open a separate folder session when a shared shell already exists. An initial shared launch can recover as the shared shell. If a matching folder shell has moved elsewhere, surface its real path instead of silently opening it. Never send `cd` or any other input to a running program.

Remote errors show the host and a same-host retry. Local folder controls stay hidden. A remote shared launch omits `--cwd` so the target core chooses its own home.

### Record a key

Click the shortcut button and press a chord with Ctrl, Alt or Command, or a function key. Escape cancels. The recorder shadows app bindings only in its own key context. Register each chord once per app run. Preserve Herdr's `ctrl-alt-shift-escape` escape hatch.

Read the current app home's `keys.json` for every recording. A free chord replaces this mod's bindings in all sections with the new global binding. The same shortcut makes no edit. Use the original text as the expected version on write and retry a concurrent edit once. Before each write check that the same recording is still active, including after a delayed read, dialog closure or another recording.

## Implementation notes

- `main.js` uses four views of the same mod. The launcher owns the terminal layout. Its header opens one picker or settings panel. Replacing the terminal updates the launcher's dialog ID before closing the old one, so a stale header cannot close the replacement. Closing either the current header or the launcher also dismisses nested panels. The picker releases its input and scroll state on close. Event, task and timer callbacks use their own contexts.
- `session.js` scopes sessions by machine, live state, exact name and labels. The shared shell is `herdr-quick-terminal` with `mod=quick-terminal` and no folder label. Folder sessions are `quick-terminal-<eight hex digits>` using the existing FNV-1a path hash. They require both the mod label and the exact `folder=<path>` label so a hash collision cannot claim another shell.
- Launch with `hc run --bg --json --no-parent --rm`, an optional `--on <machine>`, the name and labels, and `--cwd <path>` when applicable. Pass separate arguments. The core chooses the shell. A name conflict permits a lookup with `hc ls --json --label mod=quick-terminal`. The CLI's run and list summaries omit labels. Verify every new or race-winning address with `hc get --json`.
- On a remote machine such as `qt-lab`, both run and get return a qualified address such as `qt-lab/t1`. The name and folder label remain unqualified. Reject bare, mismatched and malformed addresses. Never use a local ID to recover from a remote error. Recheck the machine scope before subsequent requests, attachment, transfer and end actions.
- `shortcut.js` handles key conflicts and conditional writes. The shared settings are `quick-terminal.folder`, `quick-terminal.follow` and `quick-terminal.remote`. Opening or searching does not edit the keymap.

## Verification

Run `npm test` with Node.js 20.6 or newer. Tests use Node's test runner without third-party dependencies. The view tests load the real mod with mocked Herdr and GPUI modules, including independent callback contexts, nested overlays, transfer timers and delayed reads. All terminal commands in the tests are simulated.

For an isolated checker run, copy the mod into a temporary app home first. The checker generates editor files beside that copy.

```sh
scratch=$(mktemp -d)
mkdir -p "$scratch/mods/quick-terminal"
cp mods/quick-terminal/*.js mods/quick-terminal/*.svg mods/quick-terminal/mod.json "$scratch/mods/quick-terminal/"
HERDR_APP_HOME="$scratch" herdr-app check "$scratch/mods/quick-terminal"
```

For a live review, use disposable test sessions and a separate app home.

- Toggle the overlay with the existing key and the palette. Verify program input, output and focus survive hiding. Esc reaches the terminal program when the picker is closed.
- Open from two folders. Change directories in one shell, search either path, then use arrows and Enter to return to its existing process. Check a long shared prefix, an empty result and a list longer than nine rows.
- Move the running session into a tab. Check its address and output, then reopen the overlay and use **Go to tab**. Verify an existing tab name stays intact.
- Check **Protected** and **In tab** on ineligible rows. Exercise foreground swaps, failed checks, timeouts, machine isolation and keymap cancellation in the mocks.
- Verify that local recovery offers a return to the shared shell and opens the requested directory separately. No action should type into the old shell.
