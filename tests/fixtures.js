import { folderName, sharedName } from "../mods/quick-terminal/session.js";

export const ok = value => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
export const failure = (kind, message) => ({ code: 1, stdout: "", stderr: JSON.stringify({ error: { kind, message } }) });
export const taken = failure("name_taken", "a live terminal is already named");

export function terminal(address, folder, extra = {}) {
  const cwd = folder ?? "/home/me";
  return {
    address, cwd, name: folder === undefined ? sharedName : folderName(folder), state: "live",
    labels: { mod: "quick-terminal", ...(folder === undefined ? {} : { folder }) },
    pid: 125, foreground: { name: "zsh", pid: 125, argv: ["-zsh"], cwd },
    status: null, keep: false, ...extra
  };
}

// The CLI's run and ls summaries omit labels and process details.
export const summary = ({ address, name, cwd, state }) => ({ address, name, cwd, state, agent: "zsh", turn: 0 });
