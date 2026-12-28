import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Checkbox, Input, InputState, ScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, focused, hc, home, keys, machines, openOverlay, panes,
  pickFolder, props, readTextFile, run, setShared, shared, spaces, terminals, theme, writeTextFile } from "herdr";
import { canEnd, checkFolder, confirms, currentFolder, endShell, findShell, folderShell, inTab, ownedShells,
  ownsShell, session, sharedName, shellSet, shellSpec, target, validMachine } from "./session.js";
import { action, reserved, saveKey } from "./shortcut.js";

const mod = "quick-terminal";
const repo = "https://github.com/dendenlarin/herdr-quick-terminal";
const folderSetting = "quick-terminal.folder";
const followSetting = "quick-terminal.follow";
const remoteSetting = "quick-terminal.remote";
const folder = () => shared(folderSetting) || home();
const follows = () => shared(followSetting) === true;
const useSpace = () => shared(remoteSetting) === true;
const confirmMs = 5000;
const moveTimeoutMs = 5000;
const icon = name => "mods/quick-terminal/" + name + ".svg";
const message = error => error?.message ?? String(error);
const host = machine => machine ? "Remote · " + machine : "Local";

// The keymap is app-wide and bindings can't be removed. Shadow each chord once.
const recorder = "QuickTerminalRecorder";
const shadowed = new Set();
const shadow = key => "quick_terminal_key:" + key;

function displayPath(path, machine = null) {
  if (!path) return "Unknown folder";
  if (machine) return path;
  if (path === home()) return "~";
  return path.startsWith(home() + "/") ? "~" + path.slice(home().length) : path;
}

function currentSpace() {
  const id = focused()?.space;
  return spaces().find(space => id ? space.id === id : space.active);
}

function selectedMachine() {
  if (!useSpace()) return null;
  const space = currentSpace();
  if (!space?.id || space.active === false || (space.machine !== null && !validMachine(space.machine)) ||
      (space.id.includes("/") && space.id.split("/")[0] !== space.machine)) {
    throw new Error("Cannot identify the current space's machine.");
  }
  return space.machine;
}

function paneFor(terminal) {
  const pane = panes().find(item => item.terminal === terminal);
  if (pane && (typeof pane.pane !== "string" || !pane.pane)) throw new Error("Cannot identify the terminal's pane.");
  return pane;
}

// Check again at the point of action. The space or connection can change
// while an overlay is open, including during an hc request.
function checkMachine(machine) {
  if (selectedMachine() !== (machine ?? null)) throw new Error("Machine changed. Reopen Quick Terminal.");
  if (machine && !machines().some(m => m.name === machine && m.layout === "ready")) {
    throw new Error(machine + " is unavailable. Reconnect and try again.");
  }
}

// Each launcher owns one terminal dialog and at most one panel above it.
// Only the current header may close the launcher when it goes away.
const dialogs = new Map();
const moving = new Set();

function show(owner, terminal, spec) {
  const old = dialogs.get(owner);
  const dialog = openOverlay({
    kind: "dialog", modal: true, width: 0.7, height: 0.6,
    layout: { type: "column", resizable: false, children: [
      { type: "block", size: { px: 34 }, content: { mod,
        props: { role: "header", terminal, spec, owner } } },
      { type: "block", content: { terminal } }
    ] }
  });
  dialogs.set(owner, { dialog });
  if (old?.panel) closeOverlay(old.panel);
  if (old) closeOverlay(old.dialog);
}

function panel(p, role) {
  const current = dialogs.get(p.owner);
  if (current?.dialog !== p.overlay) return;
  if (current.panel) closeOverlay(current.panel);
  current.panel = openOverlay({ mod, kind: "dialog", width: role === "picker" ? 680 : 400,
    props: { role, terminal: p.terminal, spec: p.spec, owner: p.owner } });
}

// Buttons stop presses (window drag) and clicks (parent row actions).
function control(element, click, tip) {
  const t = theme();
  element = element.rounded(5).text_color(t.muted).cursor_pointer()
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => { cx.stop_propagation(); click(e, cx); });
  return tip ? element.tooltip(tip) : element;
}

const button = (id, label, click, tip) =>
  control(div().id(id).px(8).py(4).text_size(12).truncate().child(label), click, tip);

const iconButton = (id, name, click, tip) =>
  control(div().id(id).size(24).flex().flex_none().items_center().justify_center()
    .child(svg(icon(name)).size(14)), click, tip);

function option(id, setting, checked, title, detail, t) {
  return Checkbox.new(id).checked(checked)
    .flex().items_start().gap(10).px(8).py(7).mx(-8).rounded(6).cursor_pointer()
    .hover(s => s.bg(t.hover))
    .on_change((value, cx) => { setShared(setting, value); cx.notify(); })
    .child(div().size(16).mt(1).flex_none().flex().items_center().justify_center().rounded(4)
      .border(1).border_color(checked ? t.accent : t.muted).bg(checked ? t.accent : t.background)
      .when(checked, el => el.child(svg(icon("check")).size(12).text_color(t.background))))
    .child(v_flex().flex_1().min_w(0).gap(2).child(div().whitespace_normal().child(title))
      .child(div().text_size(12).whitespace_normal().text_color(t.dim).child(detail)));
}

export default class QuickTerminal extends View {
  init(_props, cx) {
    this.p = props() ?? {};
    if (checking() || !this.p.overlay) return;
    if (!this.p.role) {
      try {
        this.machine = selectedMachine();
        this.start(cx, target({ follow: follows(), focused: focused(), terminals: terminals(),
          startFolder: this.machine ? undefined : folder(), machine: this.machine }));
      } catch (error) { this.error = message(error); }
    } else {
      this.handle = cx.focus_handle();
      if (this.p.role === "picker") this.initPicker();
    }
  }

  close() {
    this.closed = true;
    this.stopMove();
    this.recording = null;
    this.input?.release();
    this.scroll?.release();
    const p = this.p;
    const owner = p.owner ?? p.overlay;
    const current = dialogs.get(owner);
    if (!current) return;
    if (current.panel === p.overlay) current.panel = null;
    if (p.overlay !== owner && p.overlay !== current.dialog) return;
    dialogs.delete(owner);
    if (current.panel) closeOverlay(current.panel);
    closeOverlay(p.overlay === owner ? current.dialog : owner);
  }

  // Opening a known shell is synchronous. Only a miss starts a task.
  start(cx, spec) {
    if (this.busy || this.closed) return;
    this.spec = spec;
    this.error = "";
    try {
      checkMachine(spec.machine);
      const live = findShell(terminals(), spec);
      if (live) {
        show(this.p.overlay, checkFolder(live, spec), spec);
        if (spec.recover) cx.notify();
        return;
      }
    } catch (error) {
      this.error = message(error);
      cx.notify();
      return;
    }
    this.busy = true;
    cx.spawn(async cx => {
      try {
        const terminal = await session(args => {
          if (this.closed) throw new Error("Launcher closed.");
          checkMachine(spec.machine);
          return hc(args);
        }, spec);
        if (this.closed) return;
        checkMachine(spec.machine);
        show(this.p.overlay, terminal, spec);
      } catch (error) { this.error = message(error); }
      this.busy = false;
      if (!this.closed) cx.notify();
    });
  }

  recover(cx, path) {
    // Keep a first shared launch shared. An existing shared program must
    // never intercept a deliberate request to open a different directory.
    const shared = this.spec.name === sharedName && !findShell(terminals(), { name: sharedName });
    const spec = shared ? { name: sharedName, cwd: path } : folderShell(path);
    this.start(cx, { ...spec, recover: true });
  }

  chooseFolder(cx, retry = false) {
    cx.spawn(async cx => {
      try {
        const path = await pickFolder({ prompt: "Use starting folder" });
        if (this.closed || !path) return;
        setShared(folderSetting, path);
        if (retry) this.recover(cx, path);
      } catch (error) { this.error = message(error); }
      if (!this.closed) cx.notify();
    });
  }

  moveToTab(cx) {
    const { terminal, spec, overlay } = this.p;
    if (this.closed || moving.has(terminal)) return;
    try {
      checkMachine(spec.machine);
      const term = terminals().find(item => item.address === terminal);
      if (!ownsShell(term, spec)) throw new Error("Shell is no longer available.");
      const pane = paneFor(terminal);
      if (pane) {
        run("pane.focus", { pane: pane.pane });
        closeOverlay(overlay);
        return;
      }
      const machine = spec.machine ?? null;
      let destination = currentSpace();
      if (destination?.machine !== machine) {
        destination = spaces().find(s => s.machine === machine);
        if (!destination?.id) throw new Error("Open a space on this machine first.");
        run("space.select", { id: destination.id });
      }

      // run returns null. Only a pane on the exact address confirms the transfer.
      const before = destination.tabs && new Set(destination.tabs.map(tab => tab.id));
      const deadline = Date.now() + moveTimeoutMs;
      run("terminal.keep", { terminal, place: "tab" });
      this.error = "";
      const transfer = cx.timer.every(125, cx => {
        if (this.closed || this.transfer !== transfer) return;
        try {
          checkMachine(machine);
          const pane = paneFor(terminal);
          if (!pane && Date.now() < deadline) return;
          if (!pane) throw new Error("No tab appeared for " + terminal + ". Try again.");
          const live = terminals().find(item => item.address === terminal);
          if (!ownsShell(live, spec)) throw new Error("Shell is no longer available.");
          this.stopMove();
          const space = spaces().find(s => s.id === destination.id && s.machine === machine);
          const tab = space?.tabs?.find(item => item.id === pane.tab);
          const name = currentFolder(live).split(/[\\/]/).filter(Boolean).pop();
          if (before && tab?.id && !before.has(tab.id) && tab.panes === 1 && tab.name === live.name && name) {
            run("tab.rename", { id: tab.id, name });
          }
          run("pane.focus", { pane: pane.pane });
          closeOverlay(overlay);
        } catch (error) {
          this.stopMove();
          this.error = message(error);
          cx.notify();
        }
      });
      this.transfer = transfer;
      moving.add(terminal);
      cx.notify();
    } catch (error) {
      this.error = message(error);
      cx.notify();
    }
  }

  stopMove() {
    if (!this.transfer) return;
    this.transfer.cancel();
    this.transfer = null;
    moving.delete(this.p.terminal);
  }

  header(p, t) {
    const term = terminals().find(item => item.address === p.terminal);
    const path = currentFolder(term) || p.spec.cwd;
    const machine = p.spec.machine;
    const kept = panes().some(item => item.terminal === p.terminal);
    return h_flex().size_full().items_center().gap(6).pl(10).pr(5).bg(t.chrome)
      .border_b(1).border_color(t.border).text_size(12)
      .child(svg(icon("terminal")).size(15).flex_none().text_color(t.accent))
      .child(div().flex_none().text_color(machine ? t.accent : t.muted).child(host(machine)))
      .child(control(h_flex().id("path").flex_1().min_w(0).items_center().gap(5).px(5).py(3)
        .child(div().min_w(0).truncate().text_ellipsis_start().text_color(t.foreground).child(displayPath(path, machine)))
        .child("⌄"), () => panel(p, "picker"), "Find a session · " + (path || p.terminal)))
      .when(Boolean(this.error), el => el.child(div().truncate().text_color(t.blocked).child(this.error)))
      .child(button("keep", this.transfer ? "Moving…" : kept ? "Go to tab" : "Move to tab", (_e, cx) => this.moveToTab(cx),
        "Use this running terminal in a regular tab"))
      .child(iconButton("settings", "settings", () => panel(p, "settings"), "Quick Terminal settings"))
      .child(iconButton("hide", "close", () => closeOverlay(p.overlay), "Hide terminal"));
  }

  sessions() {
    const { spec, terminal } = this.p;
    try { checkMachine(spec.machine); }
    catch (error) {
      this.confirmation = undefined;
      return { list: [], tabs: new Set(), targets: () => [], unavailable: message(error) };
    }
    const all = terminals();
    const tabs = new Set([...moving, ...panes().map(item => item.terminal)]);
    const list = ownedShells(all, spec.machine);
    for (const term of list) if (inTab(term)) tabs.add(term.address);
    const parents = new Set(all.filter(term => term.state === "live" && term.die_with_parent).map(term => term.parent));
    const eligible = new Map(list.filter(term => !tabs.has(term.address) && !parents.has(term.address) && canEnd(term))
      .map(term => [term.address, term]));
    const targets = address => address
      ? (eligible.has(address) ? [eligible.get(address)] : [])
      : [...eligible.values()].filter(term => term.address !== terminal);
    if (this.confirmation && shellSet(targets(this.confirmation.address)) !== this.confirmation.targets) {
      this.confirmation = undefined;
    }
    return { list, tabs, targets, unavailable: "" };
  }

  endButton(id, label, address, shown, tip) {
    if (!shown.length) {
      return div().id("protected-" + address).text_size(12).child("Protected")
        .tooltip("This shell is busy, has dependent terminals or cannot be verified. Check it in the terminal.");
    }
    const targets = shellSet(shown);
    const pending = this.confirmation?.address === address && confirms(this.confirmation, targets);
    return button(id, pending ? "Confirm" : label,
      (_e, cx) => this.requestEnd(cx, address, targets), tip);
  }

  requestEnd(cx, address, shown) {
    if (this.ending || this.closed) return;
    this.error = "";
    const pending = this.confirmation;
    this.confirmation = undefined;
    const shells = this.sessions().targets(address);
    try {
      checkMachine(this.p.spec.machine);
      if (!shells.length || shellSet(shells) !== shown) {
        throw new Error("The shell changed, is busy or could not be verified. Check it in the terminal.");
      }
    } catch (error) {
      this.error = message(error);
      cx.notify();
      return;
    }
    if (pending?.address === address && confirms(pending, shown)) {
      this.endShells(cx, shells);
      return;
    }
    const next = { address, targets: shown, until: Date.now() + confirmMs };
    this.confirmation = next;
    cx.timer.after(confirmMs, cx => {
      if (this.closed || this.confirmation !== next) return;
      this.confirmation = undefined;
      cx.notify();
    });
    cx.notify();
  }

  endShells(cx, shells) {
    this.ending = true;
    // Keep the approved identities immutable even if a later live update
    // changes a terminal while an earlier one is being checked.
    const approved = shells.map(term => ({ term, identity: shellSet([term]) }));
    cx.notify();
    cx.spawn(async cx => {
      const errors = [];
      const machine = this.p.spec.machine;
      for (const { term, identity } of approved) {
        if (this.closed) return;
        try {
          checkMachine(machine);
          await endShell(hc, term, machine, () => {
            if (this.closed) return false;
            checkMachine(machine);
            return shellSet(this.sessions().targets(term.address)) === identity;
          });
        } catch (error) { errors.push(message(error)); }
      }
      this.ending = false;
      this.error = errors.join("\n");
      if (!this.closed) cx.notify();
    });
  }

  initPicker() {
    this.selected = this.p.terminal;
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search folders, programs or IDs…" });
    this.input.on("change", (_e, cx) => {
      this.confirmation = undefined;
      this.selected = null;
      this.scroll.scroll_to_item(0);
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.selectSession(this.selected, cx));
    this.input.focus();
  }

  selectSession(address, cx) {
    if (this.closed || this.ending || !address) return;
    const { owner, spec, overlay, terminal } = this.p;
    if (dialogs.get(owner)?.panel !== overlay) return;
    try {
      checkMachine(spec.machine);
      const term = this.sessions().list.find(item => item.address === address);
      if (!term) throw new Error("This session is no longer available.");
      if (address === terminal) closeOverlay(overlay);
      else show(owner, address, shellSpec(term, spec.machine));
    } catch (error) {
      this.error = message(error);
      cx.notify();
    }
  }

  picker(p, t) {
    const { list, tabs, targets, unavailable } = this.sessions();
    const machine = p.spec.machine;
    const query = this.input.value().trim().toLowerCase();
    const rows = list.map(term => {
      const original = term.labels.folder || term.cwd;
      const path = currentFolder(term);
      const start = (term.name === sharedName ? "Shared · " : "") + displayPath(original, machine);
      const now = displayPath(path, machine);
      const program = term.foreground?.name || term.program?.name || "Unknown";
      return { address: term.address, original, path, start, now, program };
    }).filter(row => Object.values(row).join(" ").toLowerCase().includes(query))
      .sort((a, b) => Number(b.address === query) - Number(a.address === query)
        || Number(b.address === p.terminal) - Number(a.address === p.terminal));
    if (!rows.some(row => row.address === this.selected)) this.selected = rows[0]?.address;

    const fields = (mark, start, now, program, address) => h_flex().flex_1().min_w(0).gap(8).items_center()
      .child(div().w(12).flex_none().text_color(t.accent).child(mark))
      .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().child(start))
      .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().child(now))
      .child(div().w(80).truncate().child(program))
      .child(div().w(machine ? 126 : 58).flex_none().truncate().text_ellipsis_middle().child(address));
    return v_flex().id("picker").track_focus(this.handle).w_full().min_h(0)
      .bg(t.popover).p(14).gap(8).text_size(12).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") {
          cx.stop_propagation();
          closeOverlay(p.overlay);
          return;
        }
        if (e.key !== "down" && e.key !== "up") return;
        cx.stop_propagation();
        if (!rows.length) return;
        const index = rows.findIndex(row => row.address === this.selected);
        const next = (index + (e.key === "down" ? 1 : -1) + rows.length) % rows.length;
        this.selected = rows[next].address;
        this.confirmation = undefined;
        this.scroll.scroll_to_item(next);
        cx.notify();
      })
      .child(h_flex().items_center().gap(8)
        .child(div().font_semibold().child("Sessions"))
        .child(div().flex_1().text_color(t.muted).child(host(machine)))
        .child(div().text_color(t.dim).child("↑ ↓  Select     Enter  Open"))
        .child(button("cancel", "Esc", () => closeOverlay(p.overlay))))
      .child(h_flex().h(32).flex_none().items_center().px(9).rounded(6).bg(t.background)
        .border(1).border_color(t.accent)
        .child(Input.new(this.input).flex_1().h_full().text_size(13).text_color(t.foreground)))
      .child(h_flex().px(8).pr(82).text_color(t.dim).child(fields("", "Started in", "Now in", "Program", "ID")))
      .child(v_flex().id("sessions").min_h(0).h(32 * Math.min(9, Math.max(1, list.length)))
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .when(!rows.length, el => el.child(div().p(8).text_color(t.muted).child(unavailable || "No matching sessions")))
        .children(rows.map(({ address, original, path, start, now, program }) => {
          const tab = tabs.has(address);
          const tip = [original, path, program, address].filter(Boolean).join(" · ");
          return h_flex().id("row-" + address).h(32).flex_none().items_center().rounded(5)
            .when(this.selected === address, el => el.bg(t.selected))
            .child(h_flex().id("select-" + address).flex_1().min_w(0).h_full().px(8).items_center()
              .cursor_pointer().rounded(5).hover(s => s.bg(t.hover)).tooltip(tip)
              .on_click((_e, cx) => this.selectSession(address, cx))
              .child(fields(address === p.terminal ? "✓" : "", start, now, program, address)))
            .child(h_flex().w(74).flex_none().justify_center().text_color(t.dim)
              .child(tab ? "In tab" : this.endButton("end-" + address, "End", address, targets(address),
                "End " + address + " · " + program + ". Background jobs may stop.")));
        })))
      .when(Boolean(this.error), el => el.child(div().text_color(t.blocked).child(this.error)));
  }

  startRecording(cx) {
    const fresh = [...new Set(keys().map(binding => binding.keys.split(" ")[0]))]
      .filter(key => key !== "escape" && key !== reserved && !shadowed.has(key));
    const bindings = fresh.map(key => ({ keystroke: key, action: shadow(key), context: recorder }));
    if (!shadowed.has("escape")) bindings.push({ keystroke: "escape", action: "quick_terminal_cancel", context: recorder });
    if (bindings.length) cx.bind_keys(bindings);
    fresh.forEach(key => shadowed.add(key));
    shadowed.add("escape");
    this.error = "";
    this.confirmation = undefined;
    this.recording = { saving: false };
    this.handle.focus();
    cx.notify();
  }

  cancelRecording(cx) {
    this.recording = null;
    this.error = "";
    cx.stop_propagation();
    cx.notify();
  }

  record(key, cx) {
    const recording = this.recording;
    if (!recording || recording.saving) return;
    if (!/(^|-)(ctrl|alt|cmd)-/.test(key) && !/^f\d+$/.test(key)) {
      this.error = "Choose a shortcut with Ctrl, Alt, Command, or a function key.";
      cx.notify();
      return;
    }
    recording.saving = true;
    const active = () => this.recording === recording && !this.closed;
    cx.spawn(async cx => {
      try {
        await saveKey(appHome() + "/keys.json", key, readTextFile, writeTextFile, active);
        if (!active()) return;
        this.recording = null;
        this.error = "";
      } catch (error) {
        if (!active()) return;
        recording.saving = false;
        this.error = message(error) + " Press another shortcut.";
      }
      cx.notify();
    });
  }

  settings(p, t) {
    const mine = keys().filter(k => k.action === action);
    const binding = mine.find(k => k.section === "global") ?? mine[0];
    const { list, tabs, targets, unavailable } = this.sessions();
    const current = list.find(item => item.address === p.terminal && ownsShell(item, p.spec));
    const others = targets(null);
    const follow = follows();
    const row = (label, value) => h_flex().items_center().justify_between().gap(8)
      .child(div().flex_none().child(label)).child(value);
    let root = v_flex().id("settings").track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (!this.recording) return;
        if (e.key === "escape") return this.cancelRecording(cx);
        cx.stop_propagation();
        if (!e.is_held) this.record(e.keystroke, cx);
      });
    if (this.recording) {
      root = root.key_context(recorder).on_action("quick_terminal_cancel", (_e, cx) => this.cancelRecording(cx));
      for (const key of shadowed) {
        if (key !== "escape") root = root.on_action(shadow(key), (_e, cx) => {
          cx.stop_propagation();
          this.record(key, cx);
        });
      }
    }
    return root.bg(t.popover).p(16).gap(10).text_size(13).text_color(t.foreground)
      .child(h_flex().items_center().gap(4)
        .child(div().flex_1().font_semibold().child("Quick Terminal"))
        .child(iconButton("repo", "github", (_e, cx) => cx.open_url(repo), "Quick Terminal on GitHub"))
        .child(button("done", "Done", () => { this.recording = null; closeOverlay(p.overlay); })))
      .child(option("follow", followSetting, follow, "Open in the focused terminal's folder",
        "Each folder keeps its own shell.", t))
      .child(option("remote", remoteSetting, useSpace(), "Use the current space's machine",
        "Reopen to apply. Remote shells start at home or in the focused folder.", t))
      .when(!p.spec.machine, el => el.child(row(follow ? "Local fallback folder" : "Local starting folder",
        button("folder", displayPath(folder()), (_e, cx) => this.chooseFolder(cx), folder()))))
      .child(row("Shortcut", button("key", this.recording ? "Press shortcut…" : binding?.keys || "Set shortcut",
        (_e, cx) => this.startRecording(cx))))
      .when(Boolean(this.recording), el => el.child(div().text_size(12).text_color(t.dim)
        .child("Esc cancels. Saving rewrites keys.json and stops automatic updates to default shortcuts.")))
      .child(row(host(p.spec.machine), h_flex().gap(2).text_color(t.dim)
        .when(others.length > 0, el => el.child(this.endButton("others",
          "End " + others.length + (others.length === 1 ? " other" : " others"), null, others,
          "End idle shells only · " + others.map(term => term.address + " " + currentFolder(term)).join(", "))))
        .when(current && !tabs.has(p.terminal), el => el.child(this.endButton("end", "End shell",
          p.terminal, targets(p.terminal), "End " + p.terminal + " · " + currentFolder(current))))
        .when(tabs.has(p.terminal), el => el.child(div().text_color(t.muted).child("In tab")))))
      .child(div().text_size(12).text_color(t.dim).child(unavailable ||
        "Only idle shells outside tabs can end here. Background jobs may stop."))
      .when(Boolean(this.error), el => el.child(div().text_size(12).text_color(t.blocked).child(this.error)));
  }

  render() {
    const p = this.p, t = theme();
    if (p.role === "header") return this.header(p, t);
    if (p.role === "picker") return this.picker(p, t);
    if (p.role === "settings") return this.settings(p, t);
    return this.error ? this.failure(p, t) : div();
  }

  failure(p, t) {
    const machine = this.machine;
    const shared = this.spec && findShell(terminals(), { name: sharedName, machine });
    const path = this.spec?.cwd;
    return v_flex().bg(t.popover).rounded(10).p(14).gap(8).text_size(13).text_color(t.foreground)
      .child(div().font_semibold().child("Could not open Quick Terminal"))
      .when(machine !== undefined, el => el.child(div().text_color(t.muted)
        .child(host(machine) + (path ? " · " + displayPath(path, machine) : ""))))
      .child(div().text_size(12).child(this.error))
      .when(Boolean(shared), el => el.child(button("return",
        "Return to " + displayPath(currentFolder(shared), machine), (_e, cx) => {
          try {
            checkMachine(machine);
            const spec = shellSpec(shared, machine);
            const term = terminals().find(item => item.address === shared.address);
            if (!ownsShell(term, spec)) throw new Error("The shared shell is no longer available.");
            show(p.overlay, term.address, spec);
            this.error = "";
            cx.notify();
          } catch (error) { this.error = message(error); cx.notify(); }
        }, currentFolder(shared))))
      .child(h_flex().gap(6)
        .when(machine === null, el => el
          .child(button("choose", "Choose folder", (_e, cx) => this.chooseFolder(cx, true)))
          .child(button("home", "Open in home", (_e, cx) => this.recover(cx, home()))))
        .when(Boolean(machine), el => el.child(button("retry", "Try again", (_e, cx) => this.start(cx, this.spec))))
        .child(button("dismiss", "Close", () => closeOverlay(p.overlay))));
  }
}
