import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import test from "node:test";
import { deferred, MockApp } from "./herdr-mock.js";
import { failure, ok, summary, terminal } from "./fixtures.js";
import { folderName } from "../mods/quick-terminal/session.js";

register("./herdr-mock.js", import.meta.url);
const { default: QuickTerminal } = await import("../mods/quick-terminal/main.js");
const mock = (...terms) => new MockApp(QuickTerminal, terms);
const settings = app => { app.click(app.get("header"), "settings"); return app.get("settings"); };
const picker = app => { app.click(app.get("header"), "path"); return app.get("picker"); };
const enableRemote = app => { app.remote(); app.settings["quick-terminal.remote"] = true; };
const confirm = (app, view, id) => {
  app.click(view, id);
  assert.match(app.render(view).find(id).text(), /Confirm/);
  app.click(view, id);
};

test("the palette and shortcut use the same launcher and a warm open is synchronous", () => {
  const manifest = JSON.parse(readFileSync(new URL("../mods/quick-terminal/mod.json", import.meta.url)));
  assert.ok(manifest.palette.some(item => item.command === "mod.open" && item.args.name === "quick-terminal"));
  const app = mock(terminal("t1"));
  const owner = app.mount();
  const header = app.get("header");
  assert.equal(header.p.terminal, "t1");
  assert.equal(app.opens.length, 1);
  assert.equal(app.opens[0].layout.children[1].content.terminal, "t1");
  assert.deepEqual(app.calls, []);
  assert.equal(app.tasks.length, 0);
  assert.equal(app.get("picker"), undefined);
  const panel = settings(app);
  app.close(owner);
  assert.ok(header.closed && panel.closed);
  assert.equal(app.views.size, 0);
});

test("checker starts no work even with overlay props", () => {
  const app = mock();
  app.checking = true;
  app.render(app.mount());
  assert.deepEqual([app.calls, app.tasks, app.opens], [[], [], []]);
});

test("picker searches launch and live folders, program and ID, then switches the live dialog", () => {
  const app = mock(terminal("t1"), terminal("t2", "/home/me/api", {
    foreground: { cwd: "/srv/live", name: "vim", pid: 432 }
  }), terminal("t3", "/obsolete", { state: "finished" }), terminal("t4", "/foreign", { labels: {} }),
  terminal("t5", "/impostor", { name: folderName("/elsewhere") }), terminal("qt-lab/t2", "/remote"));
  const owner = app.mount();
  const before = app.get("header");
  const view = picker(app);
  assert.ok(view.input.focused);
  const tree = app.render(view);
  assert.match(tree.text(), /Shared · ~/);
  assert.match(tree.text(), /~\/api.*\/srv\/live.*vim.*t2/);
  assert.doesNotMatch(tree.text(), /obsolete|foreign|impostor|remote/);
  for (const q of ["/HOME/me/api", "~/api", "live", "ViM", "t2"]) {
    assert.ok(app.input(view, q).find("select-t2"));
    assert.equal(view.selected, "t2");
  }
  assert.match(app.input(view, "no matches").text(), /No matching sessions/);
  app.key(view, "down");
  app.submit(view);
  assert.equal(app.get("header"), before);
  app.input(view, "");
  app.key(view, "up");
  assert.equal(view.selected, "t2");
  app.key(view, "down");
  assert.equal(view.selected, "t1");
  app.key(view, "down");
  app.submit(view);
  assert.ok(view.closed && before.closed && view.input.released && view.scroll.released);
  assert.equal(app.get(), owner);
  const after = app.get("header");
  assert.equal(after.p.terminal, "t2");
  assert.equal(after.p.spec.folder, "/home/me/api");
  assert.match(app.render(after).find("path").text(), /\/srv\/live/);
  assert.equal(app.views.size, 2);
  assert.deepEqual(app.calls, []);
  app.click(after, "hide");
  assert.equal(app.views.size, 0);
});

test("search stays in place and the exact address wins over the current shell's prefix", () => {
  const app = mock(terminal("t70"), terminal("t7", "/api"), terminal("t8", "/other"));
  app.mount();
  const view = picker(app);
  const height = app.render(view).find("sessions").height;
  assert.equal(height, 96);
  assert.equal(app.input(view, "T7").find("sessions").height, height);
  assert.equal(view.selected, "t7");
  app.submit(view);
  assert.equal(app.get("header").p.terminal, "t7");
});

test("arrow navigation reveals offscreen sessions, Escape and choosing the current one only close the picker", () => {
  const app = mock(terminal("t1"), ...Array.from({ length: 20 }, (_, i) => terminal("t" + (i + 2), "/repo/" + i)));
  app.mount();
  const header = app.get("header");
  const view = picker(app);
  app.render(view);
  app.key(view, "up");
  assert.equal(view.scroll.index, 20);
  assert.equal(view.selected, "t21");
  app.key(view, "escape");
  assert.ok(view.closed);
  app.click(picker(app), "select-t1");
  assert.equal(app.get("header"), header);
  const newView = picker(app);
  app.click(newView, "select-t3");
  assert.equal(app.get("header").p.terminal, "t3");
  app.close(app.get("header"));
  assert.equal(app.views.size, 0);
});

test("default stays local in a remote space, then a checked option scopes open and list to the space", () => {
  const app = mock(terminal("t1"), terminal("qt-lab/t1"), terminal("qt-lab/t2", "/srv/web"), terminal("other/t1"));
  app.remote();
  app.settings["quick-terminal.follow"] = true;
  app.mount();
  const local = app.get("header");
  assert.equal(local.p.terminal, "t1");
  assert.match(app.render(local).text(), /Local/);
  app.event(settings(app), "remote", "change", true);
  app.close(local);
  app.mount();
  const header = app.get("header");
  assert.equal(header.p.terminal, "qt-lab/t2");
  assert.match(app.render(header).text(), /Remote · qt-lab.*\/srv\/web/);
  const view = picker(app);
  const tree = app.render(view);
  assert.ok(tree.find("select-qt-lab/t1"));
  assert.ok(!tree.find("select-other/t1") && !tree.find("select-t1"));
  assert.match(tree.text(), /\/home\/me/); // never abbreviate the local home on a remote
  app.click(view, "select-qt-lab/t1");
  assert.equal(app.get("header").p.terminal, "qt-lab/t1");
  assert.ok(!app.render(settings(app)).find("folder"));
  assert.deepEqual(app.calls, []);
});

test("an unknown, missing, loading or offline space never opens a cached or local session", () => {
  for (const breakHost of [
    app => { app.spaces = []; },
    app => { app.spaces[0].machine = ""; },
    app => { app.spaces[0].machine = undefined; },
    app => { app.spaces[0].machine = null; },
    app => { app.spaces[0].active = false; },
    app => { app.machines = []; },
    app => { app.machines[0].layout = "loading"; },
    app => { app.machines[0].layout = "unavailable"; }
  ]) {
    const app = mock(terminal("t1"), terminal("qt-lab/t1"));
    enableRemote(app);
    breakHost(app);
    const card = app.render(app.mount());
    assert.match(card.text(), /Could not open/);
    assert.ok(!card.find("home") && !card.find("choose"));
    assert.deepEqual([app.calls, app.opens], [[], []]);
  }
});

test("remote retry cannot leak a local path or fall back on a disconnected machine", async () => {
  const app = mock(terminal("t1"));
  enableRemote(app);
  app.settings["quick-terminal.folder"] = "/local/only";
  app.core = () => failure("unavailable", "connection lost");
  const owner = app.mount();
  await app.flush();
  assert.match(app.render(owner).text(), /qt-lab.*connection lost/);
  assert.ok(!app.render(owner).find("return"));
  assert.ok(app.calls[0].includes("--on") && !app.calls[0].includes("--cwd"));
  assert.equal(app.calls.length, 1);
  app.remote("qt-other");
  app.click(owner, "retry");
  assert.equal(app.calls.length, 1);
  assert.deepEqual(app.opens, []);
});

test("a host change while run is pending stops before get or attach", async () => {
  const app = mock();
  enableRemote(app);
  const started = deferred();
  app.core = () => started.promise;
  const owner = app.mount();
  await Promise.resolve();
  app.remote("qt-other");
  started.resolve(ok(summary(terminal("qt-lab/t1"))));
  await app.flush();
  assert.equal(app.calls.length, 1);
  assert.match(app.render(owner).text(), /Machine changed/);
  assert.deepEqual(app.opens, []);
});

test("keeping a live program preserves its address, protects pending transfers and focuses an existing pane", () => {
  const running = terminal("t41", "/repo", { foreground: { name: "vite", pid: 340, cwd: "/repo/build" } });
  const app = mock(running, terminal("t42"));
  app.settings["quick-terminal.follow"] = true;
  app.mount();
  const header = app.get("header");
  app.click(header, "keep");
  app.click(header, "keep");
  assert.deepEqual(app.commands, [["terminal.keep", { terminal: "t41", place: "tab" }]]);
  assert.equal(app.views.size, 2);
  assert.match(app.render(header).text(), /Moving/);
  assert.deepEqual(app.calls, []);

  const timer = app.timers[0];
  app.panes.push({ terminal: "qt-lab/t41", pane: "wrong" });
  timer.run();
  assert.equal(app.get("header"), header);
  app.panes.push({ terminal: "t41", pane: "p20", tab: "tab20" });
  app.spaces[0].tabs.push({ id: "tab20", name: running.name, panes: 1 });
  timer.run();
  assert.ok(timer.cancelled);
  assert.equal(app.views.size, 0);
  assert.deepEqual(app.commands.slice(1), [
    ["tab.rename", { id: "tab20", name: "build" }], ["pane.focus", { pane: "p20" }]
  ]);
  app.terms[0] = terminal("t41", "/repo"); // Back at the prompt in the tab.
  app.settings["quick-terminal.follow"] = false;
  app.mount();
  const panel = settings(app);
  assert.ok(!app.render(panel).find("others"));
  app.close(panel);
  const view = picker(app);
  assert.ok(!app.render(view).find("end-t41"));
  app.click(view, "select-t41");
  const kept = app.get("header");
  assert.equal(app.render(kept).find("keep").text(), "Go to tab");
  app.click(kept, "keep");
  assert.deepEqual(app.commands.slice(3), [["pane.focus", { pane: "p20" }]]);
  assert.equal(app.views.size, 0);
  assert.deepEqual(app.calls, []);
});

test("keeping needs a matching live owner and a space on that machine", () => {
  const app = mock(terminal("t1"));
  app.remote();
  app.spaces.pop();
  app.mount();
  const header = app.get("header");
  app.click(header, "keep");
  assert.deepEqual(app.commands, []);
  assert.match(app.render(header).text(), /Open a space/);
  app.spaces.push({ id: "local", machine: null });
  app.terms[0].labels.mod = "other";
  app.click(header, "keep");
  assert.deepEqual(app.commands, []);
  assert.equal(app.get("header"), header);
});

test("a confirmed picker action ends only its own row and leaves the active dialog alone", async () => {
  const app = mock(terminal("t1"), terminal("t2", "/api"), terminal("t3", "/web"));
  app.mount();
  const view = picker(app);
  app.click(view, "end-t2");
  assert.equal(app.timers[0].ms, 5000);
  assert.deepEqual(app.calls, []);
  app.click(view, "end-t3");
  assert.deepEqual(app.calls, []);
  app.timers[0].run(); // an older timer cannot clear the new confirmation
  assert.match(app.render(view).find("end-t3").text(), /Confirm/);
  app.timers[1].run();
  assert.equal(app.render(view).find("end-t3").text(), "End");
  confirm(app, view, "end-t2");
  await app.flush();
  assert.deepEqual(app.calls, [["get", "--json", "t2"], ["kill", "t2"]]);
  assert.equal(app.get("header").p.terminal, "t1");
  assert.equal(app.get("picker"), view);
});

test("settings require two clicks for an idle shell and cannot end a busy or unknown one", async () => {
  for (const fg of [{ name: "vim", pid: 923 }, null, { name: "zsh" }]) {
    const app = mock(terminal("t1", undefined, { foreground: fg }));
    app.mount();
    const panel = settings(app);
    assert.ok(!app.render(panel).find("end"));
    assert.equal(app.render(panel).find("protected-t1").text(), "Protected");
    app.close(panel);
    const item = app.render(picker(app));
    assert.ok(!item.find("end-t1"));
    assert.match(item.find("protected-t1").tip, /busy/);
    assert.deepEqual(app.calls, []);
  }
  const app = mock(terminal("t1"));
  app.mount();
  const panel = settings(app);
  app.click(panel, "end");
  assert.deepEqual(app.calls, []);
  assert.equal(app.tasks.length, 0);
  app.click(panel, "end");
  await app.flush();
  assert.deepEqual(app.calls, [["get", "--json", "t1"], ["kill", "t1"]]);
});

test("bulk end excludes current, busy, unknown, kept, labelled, pane and other-host sessions", async () => {
  const app = mock(terminal("t1"), terminal("t2", "/idle"), terminal("t3", "/running", {
    foreground: { pid: 343, name: "make" }
  }), terminal("t4", "/unknown", { foreground: null }), terminal("t5", "/kept", { keep: true }),
  terminal("t6", "/space"), terminal("t7", "/tab"), terminal("t8", "/pane"), terminal("qt-lab/t2", "/idle"));
  app.terms[5].labels["herdr.space"] = "s1";
  app.terms[6].labels["herdr.tab"] = "tab1";
  app.panes = [{ terminal: "t8", pane: "p8" }];
  app.mount();
  const panel = settings(app);
  assert.equal(app.render(panel).find("others").text(), "End 1 other");
  confirm(app, panel, "others");
  await app.flush();
  assert.deepEqual(app.calls, [["get", "--json", "t2"], ["kill", "t2"]]);
});

test("a changed foreground cancels an already-rendered single or bulk confirmation", async () => {
  for (const id of ["end", "others"]) {
    for (const change of [{ name: "make", pid: 402 }, { name: "bash", pid: 125 }, { name: "zsh", pid: 126 }]) {
      const app = mock(terminal("t1"), terminal("t2", "/repo"));
      app.mount();
      const panel = settings(app);
      app.click(panel, id);
      const oldClick = app.render(panel).find(id).handlers.click;
      const term = app.terms[id === "end" ? 0 : 1];
      term.foreground = change;
      term.pid = change.pid;
      app.call(panel, oldClick, {});
      await app.flush();
      assert.deepEqual(app.calls, []);
      assert.ok(!panel.confirmation);
    }
  }
});

test("a fresh get or a simultaneous tab transfer can still veto kill after confirmation", async () => {
  for (const change of ["busy", "pane", "closed", "labels", "host"]) {
    const app = mock(terminal("qt-lab/t1"), terminal("qt-lab/t2", "/repo"));
    enableRemote(app);
    const check = deferred();
    app.core = () => check.promise;
    app.mount();
    const panel = settings(app);
    confirm(app, panel, "others");
    await Promise.resolve();
    const snapshot = structuredClone(app.terms[1]);
    if (change === "busy") snapshot.foreground = { name: "make", pid: 900 };
    if (change === "pane") app.panes.push({ terminal: snapshot.address, pane: "p1" });
    if (change === "closed") app.close(panel);
    if (change === "labels") snapshot.labels["herdr.space"] = "s1";
    if (change === "host") app.machines[0].layout = "unavailable";
    check.resolve(ok(snapshot));
    await app.flush();
    assert.deepEqual(app.calls, [["get", "--json", "qt-lab/t2"]], change);
  }
});

test("remote bulk ending and keeping act only on the space's qualified addresses", async () => {
  const app = mock(terminal("qt-lab/t1"), terminal("qt-lab/t2", "/repo"),
    terminal("t2", "/repo"), terminal("other/t2", "/repo"));
  enableRemote(app);
  app.mount();
  const panel = settings(app);
  confirm(app, panel, "others");
  await app.flush();
  assert.deepEqual(app.calls, [["get", "--json", "qt-lab/t2"], ["kill", "qt-lab/t2"]]);
  app.close(panel);
  app.click(app.get("header"), "keep");
  assert.deepEqual(app.commands, [["terminal.keep", { terminal: "qt-lab/t1", place: "tab" }]]);
  app.close(app.get("header"));
  assert.ok(app.timers.at(-1).cancelled);
});

test("recording Escape, Done, closure and a second recording cancel an outstanding keymap read", async () => {
  for (const cancel of ["escape", "action", "done", "close", "restart"]) {
    const app = mock(terminal("t1"));
    const read = deferred();
    let started = false;
    app.read = () => { started = true; return read.promise; };
    app.mount();
    const panel = settings(app);
    app.click(panel, "key");
    app.key(panel, "f6");
    await Promise.resolve();
    assert.equal(started, true);
    if (cancel === "escape") app.key(panel, "escape");
    if (cancel === "action") app.event(panel, "settings", "quick_terminal_cancel");
    if (cancel === "done") app.click(panel, "done");
    if (cancel === "close") app.close(app.get("header"));
    if (cancel === "restart") { app.key(panel, "escape"); app.click(panel, "key"); }
    read.resolve('{"global":{}}');
    await app.flush();
    assert.deepEqual(app.writes, [], cancel);
    if (cancel === "restart") {
      app.key(panel, "f7");
      await app.flush();
      assert.equal(app.writes.length, 1);
      assert.equal(JSON.parse(app.writes[0][1]).global.f7, "mod.open:quick-terminal");
    }
  }
});

async function failedOpen() {
  const app = mock(terminal("t1", undefined, {
    cwd: "/old", foreground: { cwd: "/running", name: "vim", pid: 997 }
  }));
  app.settings["quick-terminal.follow"] = true;
  app.focus.cwd = "/missing";
  app.core = () => failure("spawn_failed", "folder not found");
  const owner = app.mount();
  await app.flush();
  assert.match(app.render(owner).text(), /missing.*folder not found.*Return to \/running/);
  return app;
}

test("recovery can explicitly return to the shared session at its actual live path", async () => {
  const app = await failedOpen();
  app.click(app.get(), "return");
  assert.equal(app.get("header").p.terminal, "t1");
  assert.deepEqual(app.calls.map(args => args[0]), ["run"]);
});

test("both recovery actions open the selected location without touching the old shared program", async () => {
  for (const id of ["choose", "home"]) {
    const app = await failedOpen();
    app.choice = "/chosen folder";
    const path = id === "choose" ? app.choice : "/home/me";
    const created = terminal("t2", path);
    app.core = args => args[0] === "run" ? ok(summary(created)) : ok(created);
    app.click(app.get(), id);
    await app.flush();
    assert.equal(app.get("header").p.terminal, "t2");
    assert.equal(app.get("header").p.spec.folder, path);
    assert.deepEqual(app.calls.map(args => args[0]), ["run", "run", "get"]);
    assert.deepEqual(app.calls[1].slice(-4), ["--label", "folder=" + path, "--cwd", path]);
    assert.deepEqual(app.commands, []);
  }
});

test("cancelled folder pick or an already-moved folder shell cannot silently open the wrong directory", async () => {
  const app = await failedOpen();
  const owner = app.get();
  app.choice = null;
  app.click(owner, "choose");
  await app.flush();
  assert.equal(app.settings["quick-terminal.folder"], undefined);
  app.terms.push(terminal("t3", "/home/me", { foreground: { cwd: "/moved", name: "vim", pid: 913 } }));
  app.click(owner, "home");
  assert.match(app.render(owner).text(), /now in \/moved/);
  assert.deepEqual(app.opens, []);
  assert.equal(app.calls.length, 1);
});

test("long paths preserve the differing tail and long addresses preserve both host and ID", () => {
  const machine = "qt-lab-with-a-long-machine-name";
  const prefix = "/srv/projects/long-project-name/shared/worktree/";
  const terms = ["t135a", "t135b"].map((id, i) => terminal(machine + "/" + id, prefix + "origin-" + i, {
    foreground: { cwd: prefix + "current-" + i, name: "zsh", pid: 125 }
  }));
  const app = mock(...terms);
  app.remote(machine);
  app.settings["quick-terminal.remote"] = true;
  app.settings["quick-terminal.follow"] = true;
  app.focus.cwd = terms[0].cwd;
  app.mount();
  const path = app.render(app.get("header")).find("path").items[0];
  assert.equal(path.text(), terms[0].foreground.cwd);
  assert.equal(path.ellipsis, "start");
  const tree = app.render(picker(app));
  for (const term of terms) {
    const row = tree.find("select-" + term.address);
    const [, start, now, , address] = row.items[0].items;
    assert.deepEqual([start.text(), now.text(), address.text()], [term.cwd, term.foreground.cwd, term.address]);
    assert.deepEqual([start.ellipsis, now.ellipsis, address.ellipsis], ["start", "start", "middle"]);
    for (const value of [term.cwd, term.foreground.cwd, term.address]) assert.ok(row.tip.includes(value));
  }
});

test("a keep timeout leaves the terminal usable, clears protection and allows a retry", t => {
  let now = 100;
  t.mock.method(Date, "now", () => now);
  const app = mock(terminal("t51"));
  app.mount();
  const header = app.get("header");
  app.click(header, "keep");
  const pending = settings(app);
  assert.ok(!app.render(pending).find("end"));
  app.close(pending);
  const timer = app.timers[0];
  now += 5001;
  timer.run();
  assert.ok(timer.cancelled);
  assert.equal(app.get("header"), header);
  assert.match(app.render(header).text(), /No tab appeared.*Try again/);
  const ready = settings(app);
  assert.ok(app.render(ready).find("end"));
  app.close(ready);
  app.click(header, "keep");
  assert.equal(app.commands.length, 2);
  timer.fire(); // an already queued tick from the timed-out request
  assert.ok(!app.timers[1].cancelled);
  assert.doesNotMatch(app.render(header).text(), /No tab appeared/);
  app.close(app.get());
  assert.ok(app.timers[1].cancelled);
  app.panes.push({ pane: "p5", terminal: "t51" });
  app.timers[1].run();
  assert.equal(app.commands.length, 2);
});

test("keep only renames a new single-pane tab still bearing the generated name", () => {
  for (const situation of ["preexisting", "renamed", "split", "other-space", "new"]) {
    const term = terminal("qt-lab/t50", "/srv/project");
    const app = mock(term);
    enableRemote(app);
    app.settings["quick-terminal.follow"] = true;
    app.focus.cwd = term.cwd;
    const tab = { id: "qt-lab/tab20", panes: situation === "split" ? 2 : 1,
      name: situation === "renamed" ? "My build" : term.name };
    if (situation === "preexisting") app.spaces[0].tabs.push(tab);
    app.mount();
    app.click(app.get("header"), "keep");
    app.panes = [{ terminal: term.address, pane: "qt-lab/p1", tab: tab.id }];
    if (situation !== "preexisting") app.spaces[situation === "other-space" ? 1 : 0].tabs.push(tab);
    app.timers[0].run();
    const rename = app.commands.filter(([name]) => name === "tab.rename");
    assert.deepEqual(rename, situation === "new" ? [["tab.rename", { id: tab.id, name: "project" }]] : []);
    assert.deepEqual(app.commands.at(-1), ["pane.focus", { pane: "qt-lab/p1" }]);
    assert.ok(app.timers[0].cancelled);
    assert.equal(app.views.size, 0);
  }
});

test("host loss cancels a pending keep and a stale picker cannot act on another machine", () => {
  const app = mock(terminal("qt-lab/t9"), terminal("qt-lab/t8", "/other"));
  enableRemote(app);
  app.mount();
  const header = app.get("header");
  app.click(header, "keep");
  const view = picker(app);
  const old = app.render(view).find("select-qt-lab/t8").handlers.click;
  app.remote("qt-other");
  assert.ok(!app.render(view).find("select-qt-lab/t8"));
  app.call(view, old, {});
  assert.equal(app.get("header"), header);
  app.close(view);
  app.timers[0].run();
  assert.ok(app.timers[0].cancelled);
  assert.match(app.render(header).text(), /Machine changed/);
  assert.deepEqual(app.commands, [["terminal.keep", { terminal: "qt-lab/t9", place: "tab" }]]);
  assert.deepEqual(app.calls, []);
});

test("a missing initial shared folder can recover in home and stay shared on the next open", async () => {
  const app = mock();
  app.settings["quick-terminal.folder"] = "/missing";
  app.core = () => failure("spawn_failed", "folder not found");
  const owner = app.mount();
  await app.flush();
  const created = terminal("t8");
  app.core = args => args[0] === "run" ? ok(summary(created)) : ok(created);
  app.click(owner, "home");
  await app.flush();
  assert.equal(app.get("header").p.terminal, created.address);
  assert.deepEqual(app.calls[1].slice(-6), ["--name", created.name, "--label", "mod=quick-terminal", "--cwd", "/home/me"]);
  app.close(owner);
  app.terms.push(created);
  app.mount();
  assert.equal(app.get("header").p.terminal, created.address);
  assert.equal(app.calls.length, 3);
});

test("dependent children protect a shell and a live mutation mid-get cannot change the approved PID", async () => {
  const app = mock(terminal("t1"), terminal("t2", "/api"), { address: "t3", state: "live", parent: "t2", die_with_parent: true });
  app.mount();
  const panel = settings(app);
  assert.ok(!app.render(panel).find("others"));
  app.terms.pop();
  const get = deferred();
  app.core = () => get.promise;
  confirm(app, panel, "others");
  await Promise.resolve();
  app.terms[1].foreground.pid = 950;
  app.terms[1].pid = 950;
  get.resolve(ok(app.terms[1]));
  await app.flush();
  assert.deepEqual(app.calls, [["get", "--json", "t2"]]);
});

test("an incomplete pane cannot trigger implicit focus, rename or a duplicate keep", () => {
  for (const alreadyShown of [false, true]) {
    const app = mock(terminal("t61"));
    app.mount();
    const header = app.get("header");
    if (!alreadyShown) app.click(header, "keep");
    app.panes.push({ terminal: "t61", tab: "tab1" });
    if (alreadyShown) app.click(header, "keep");
    else app.timers[0].run();
    assert.equal(app.get("header"), header);
    assert.match(app.render(header).text(), /Cannot identify.*pane/);
    assert.deepEqual(app.commands.map(item => item[0]), alreadyShown ? [] : ["terminal.keep"]);
    if (!alreadyShown) assert.ok(app.timers[0].cancelled);
  }
});
