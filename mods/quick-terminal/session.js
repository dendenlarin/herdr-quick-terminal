const mod = "quick-terminal";
const label = "mod=" + mod;
export const sharedName = "herdr-quick-terminal";

// A stable hc name per folder. Names are unique on each core, not across cores.
export function folderName(path) {
  let hash = 0x811c9dc5;
  for (const char of path) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return "quick-terminal-" + hash.toString(16).padStart(8, "0");
}

export function validMachine(machine) {
  return typeof machine === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(machine);
}

function onMachine(address, machine) {
  if (typeof address !== "string") return false;
  if (machine == null) return /^t[0-9a-z]+$/.test(address);
  return validMachine(machine) && address.startsWith(machine + "/") &&
    /^t[0-9a-z]+$/.test(address.slice(machine.length + 1));
}

export function folderShell(folder, machine = null) {
  return { name: folderName(folder), cwd: folder, folder, ...(machine === null ? {} : { machine }) };
}

export function currentFolder(term) {
  return term?.foreground?.cwd || term?.cwd || "";
}

export function target({ follow, focused, terminals, startFolder, machine = null }) {
  // A remote run without --cwd starts in that machine's own home.
  const shared = machine === null ? { name: sharedName, cwd: startFolder } : { name: sharedName, machine };
  if (!follow || !onMachine(focused?.terminal, machine)) return shared;
  const dir = focused.cwd || currentFolder(terminals.find(item => item.address === focused.terminal));
  return dir ? folderShell(dir, machine) : shared;
}

export function shellSpec(term, machine = null) {
  const folder = term.labels?.folder;
  return { name: term.name, cwd: folder || term.cwd, folder, machine };
}

export function ownsShell(term, spec) {
  if (!spec) return false;
  const { name, folder, machine } = spec;
  if (!onMachine(term?.address, machine) || term.state !== "live" || term.name !== name ||
      term.labels?.mod !== mod || term.labels.folder !== folder) return false;
  if (folder === undefined) return name === sharedName;
  return typeof folder === "string" && folder.length > 0 && name === folderName(folder);
}

export function ownedShells(terminals, machine) {
  return terminals.filter(term => ownsShell(term, shellSpec(term, machine)));
}

export function findShell(terminals, spec) {
  return terminals.find(term => ownsShell(term, spec));
}

// Recovery is an explicit choice of directory. A matching launch folder alone
// doesn't mean a running shell is still there.
export function checkFolder(term, spec) {
  if (spec.recover && currentFolder(term) !== spec.cwd) {
    throw new Error("The shell for " + spec.cwd + " is now in " + (currentFolder(term) || "an unknown folder") + ".");
  }
  return term.address;
}

export function inTab(term) {
  return Boolean(term.keep || term.labels?.["herdr.space"] != null || term.labels?.["herdr.tab"] != null);
}

// Only the original interactive shell is eligible. A program, a nested shell,
// a shell running a script, an agent or an incomplete observation is unsafe.
const shellProgram = /^-?(?:sh|bash|dash|ash|ksh|mksh|tcsh|csh|zsh|fish|nu|cmd|pwsh|powershell)$/i;

export function canEnd(term) {
  const fg = term.foreground;
  return !inTab(term) && term.status == null && !term.program?.agent &&
    Number.isSafeInteger(fg?.pid) && fg.pid > 0 && term.pid === fg.pid &&
    typeof fg.name === "string" && shellProgram.test(fg.name.replace(/\.exe$/i, "")) &&
    (fg.argv === undefined || (Array.isArray(fg.argv) &&
      fg.argv.slice(1).every(arg => /^(-[il]+|--login|--interactive)$/.test(arg))));
}

export function shellSet(shells) {
  return JSON.stringify(shells.map(term => [term.address, term.name, term.labels.folder,
    term.foreground?.name, term.foreground?.pid]).sort(([a], [b]) => a.localeCompare(b)));
}

export function confirms(confirmation, targets, now = Date.now()) {
  return confirmation?.targets === targets && now < confirmation.until;
}

function details(result) {
  const detail = result.stderr?.trim() || result.stdout?.trim();
  try { return JSON.parse(detail).error; }
  catch { return { message: detail }; }
}

function failure(result, action) {
  const detail = details(result)?.message;
  return new Error(action + " (exit " + result.code + ")" + (detail ? ": " + detail : "."));
}

async function getOwned(hc, address, spec) {
  if (!onMachine(address, spec.machine)) return;
  const result = await hc(["get", "--json", address]);
  if (result.code !== 0) throw failure(result, "Could not check shell " + address);
  const term = JSON.parse(result.stdout);
  if (term?.address === address && ownsShell(term, spec)) return term;
}

async function find(hc, spec) {
  const result = await hc(["ls", "--json", "--label", label]);
  if (result.code !== 0) throw failure(result, "Could not list shells");
  // hc ls omits labels, even when filtered by label. The name is unqualified.
  const candidate = JSON.parse(result.stdout).terminals.find(term =>
    term.name === spec.name && onMachine(term.address, spec.machine) && term.state === "live");
  if (candidate) return getOwned(hc, candidate.address, spec);
}

// Callers try terminals() first. Only a name collision can mean a concurrent open won.
export async function session(hc, spec) {
  const { name, cwd, folder, machine } = spec;
  if (machine != null && !validMachine(machine)) throw new Error("Invalid Quick Terminal host.");
  const result = await hc(["run", "--bg", "--json", "--no-parent", "--rm",
    ...(machine == null ? [] : ["--on", machine]), "--name", name, "--label", label,
    ...(folder ? ["--label", "folder=" + folder] : []), ...(cwd ? ["--cwd", cwd] : [])]);
  if (result.code === 0) {
    const started = JSON.parse(result.stdout);
    // run and get both qualify a remote address. Never guess a host for a bare ID.
    if (started?.name === name && started.state === "live") {
      const term = await getOwned(hc, started.address, spec);
      if (term) return checkFolder(term, spec);
    }
    throw new Error("The new terminal could not be verified as a Quick Terminal shell.");
  }
  const error = details(result);
  if (error?.kind === "name_taken" || (!error?.kind && error?.message === "name taken")) {
    const existing = await find(hc, spec);
    if (existing) return checkFolder(existing, spec);
  }
  throw failure(result, "Could not start the shell");
}

export async function endShell(hc, shown, machine, stillSelected) {
  const { address } = shown;
  const spec = shellSpec(shown, machine);
  if (!ownsShell(shown, spec) || !canEnd(shown)) throw new Error("Cannot safely end " + address + ".");
  const term = await getOwned(hc, address, spec);
  if (!term || !canEnd(term) || shellSet([term]) !== shellSet([shown]) || !stillSelected()) {
    throw new Error("Shell " + address + " changed. Nothing was sent to it.");
  }
  const result = await hc(["kill", address]);
  if (result.code !== 0) throw failure(result, "Could not end shell " + address);
}
