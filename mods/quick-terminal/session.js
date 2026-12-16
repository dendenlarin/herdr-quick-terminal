const mod = "quick-terminal";
const label = "mod=" + mod;
export const sharedName = "herdr-quick-terminal";

// A stable hc name per folder: hc names are 1-32 of a-z 0-9 - _.
export function folderName(path) {
  let hash = 0x811c9dc5;
  for (const char of path) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return "quick-terminal-" + hash.toString(16).padStart(8, "0");
}

// Which shell to open: the focused local terminal's folder when following, else the shared one.
export function target({ follow, focused, terminals, startFolder }) {
  const shared = { name: sharedName, cwd: startFolder };
  if (!follow || !focused?.terminal || focused.terminal.includes("/")) return shared;
  const term = terminals.find(item => item.address === focused.terminal);
  const dir = focused.cwd || term?.foreground?.cwd || term?.cwd;
  return dir ? { name: folderName(dir), cwd: dir, folder: dir } : shared;
}

const local = address => typeof address === "string" && /^t[0-9a-z]+$/.test(address);

export function ownsShell(term, { name, folder } = {}) {
  if (!local(term?.address) || term.state !== "live" || term.name !== name ||
      term.labels?.mod !== mod || term.labels.folder !== folder) return false;
  if (folder === undefined) return name === sharedName;
  return typeof folder === "string" && folder.length > 0 && name === folderName(folder);
}

export function findLocal(terminals, spec) {
  return terminals.find(term => ownsShell(term, spec))?.address;
}

export function otherShells(terminals, current) {
  return terminals.filter(term => term.address !== current && ownsShell(term, {
    name: term.name, folder: term.labels?.folder
  }));
}

export function shellSet(shells) {
  return JSON.stringify(shells.map(term => [term.address, term.name, term.labels.folder])
    .sort(([a], [b]) => a.localeCompare(b)));
}

export function confirms(confirmation, targets, now = Date.now()) {
  return confirmation?.targets === targets && now < confirmation.until;
}

function failure(result, action) {
  const detail = result.stderr?.trim() || result.stdout?.trim();
  return new Error(action + " (exit " + result.code + ")" + (detail ? ": " + detail : "."));
}

async function getOwned(hc, address, spec) {
  if (!local(address)) return false;
  const result = await hc(["get", "--json", address]);
  if (result.code !== 0) throw failure(result, "Could not check shell " + address);
  const term = JSON.parse(result.stdout);
  return term.address === address && ownsShell(term, spec);
}

async function find(hc, spec) {
  const result = await hc(["ls", "--json", "--label", label]);
  if (result.code !== 0) throw failure(result, "Could not list shells");
  // hc ls omits labels, even when filtered by label.
  const candidate = JSON.parse(result.stdout).terminals.find(term =>
    term.name === spec.name && local(term.address) && term.state === "live");
  if (candidate && await getOwned(hc, candidate.address, spec)) return candidate.address;
}

// Starts the named shell. Callers look in terminals() first; if another open won the race,
// core refuses the taken name and the lookup finds that shell instead.
export async function session(hc, spec) {
  const { name, cwd, folder } = spec;
  const labels = ["--label", label, ...(folder ? ["--label", "folder=" + folder] : [])];
  const result = await hc(["run", "--bg", "--json", "--no-parent", "--rm",
    "--name", name, ...labels, "--cwd", cwd]);
  if (result.code === 0) {
    const address = JSON.parse(result.stdout).address;
    if (await getOwned(hc, address, spec)) return address;
    throw new Error("The new terminal could not be verified as a Quick Terminal shell.");
  }
  const existing = await find(hc, spec);
  if (existing) return existing;
  throw failure(result, "Could not start the shell");
}

export async function endShell(hc, address, spec) {
  if (!await getOwned(hc, address, spec)) {
    throw new Error("Shell " + address + " is no longer a matching Quick Terminal shell.");
  }
  const result = await hc(["kill", address]);
  if (result.code !== 0) throw failure(result, "Could not end shell " + address);
}
