import assert from "node:assert/strict";
import test from "node:test";
import { canEnd, confirms, endShell, findShell, folderName, folderShell, ownedShells, session, sharedName, shellSet, target } from "../mods/quick-terminal/session.js";
import { action, rebind, saveKey } from "../mods/quick-terminal/shortcut.js";

import { failure, ok, summary, taken, terminal } from "./fixtures.js";

const shell = (cwd, folder) => ({ name: folder ? folderName(folder) : sharedName, cwd, folder });

test("adopt the owned shell another open started, using get for labels", async () => {
  const winner = terminal("t4");
  const hc = async args => {
    if (args[0] === "run") return taken;
    if (args[0] === "ls") {
      assert.deepEqual(args, ["ls", "--json", "--label", "mod=quick-terminal"]);
      return ok({ terminals: [terminal("rpi/t1"), terminal("t2", undefined, { state: "finished" }),
        terminal("t3", "/a"), winner].map(summary) });
    }
    assert.deepEqual(args, ["get", "--json", "t4"]);
    return ok(winner);
  };
  assert.equal(await session(hc, shell("/elsewhere")), "t4");
});

test("verify the new folder shell before using its address", async () => {
  const created = terminal("t9", "/repo/web");
  const hc = async args => {
    if (args[0] === "run") {
      assert.deepEqual(args, ["run", "--bg", "--json", "--no-parent", "--rm", "--name", created.name,
        "--label", "mod=quick-terminal", "--label", "folder=/repo/web", "--cwd", "/repo/web"]);
      return ok(summary(created));
    }
    assert.deepEqual(args, ["get", "--json", "t9"]);
    return ok(created);
  };
  assert.equal(await session(hc, shell("/repo/web", "/repo/web")), "t9");
  await assert.rejects(session(async args => args[0] === "run" ? ok(summary(created))
    : ok({ ...created, labels: {} }), shell("/repo/web", "/repo/web")), /could not be verified/);
});

test("two concurrent opens converge on one owned shell", async () => {
  let created;
  const hc = async args => {
    if (args[0] === "ls") return ok({ terminals: [summary(created)] });
    if (args[0] === "get") return ok(created);
    assert.deepEqual(args.slice(-2), ["--cwd", "/path with spaces"]);
    if (created) return taken;
    created = terminal("t42");
    return ok(summary(created));
  };
  const spec = shell("/path with spaces");
  assert.deepEqual(await Promise.all([session(hc, spec), session(hc, spec)]), ["t42", "t42"]);
});

test("report an unavailable folder without adopting another terminal", async () => {
  const hc = async args => args[0] === "ls"
    ? ok({ terminals: [summary(terminal("t5", "/other"))] })
    : { code: 1, stderr: "missing folder" };
  await assert.rejects(session(hc, shell("/gone", "/gone")), /missing folder/);
});

const collisionA = "/repo/1pmgcph", collisionB = "/repo/iztgum";

test("reject a hash collision and a same-name terminal without the mod label", async () => {
  const spec = shell(collisionA, collisionA);
  const collision = terminal("t5", collisionB);
  assert.equal(spec.name, collision.name);
  for (const foreign of [collision, { ...collision, labels: { folder: collisionA } }]) {
    assert.equal(findShell([foreign], spec), undefined);
    const hc = async args => {
      if (args[0] === "run") return taken;
      if (args[0] === "ls") return ok({ terminals: [summary(foreign)] });
      assert.deepEqual(args, ["get", "--json", "t5"]);
      return ok(foreign);
    };
    await assert.rejects(session(hc, spec), /already named/);
    await assert.rejects(endShell(hc, terminal("t5", collisionA), null, () => true), /changed/);
  }
});

test("find only live local shells with the expected name and labels", () => {
  const list = [terminal("rpi/t1"), terminal("t2", undefined, { state: "finished" }),
    terminal("t3", "/a"), terminal("t4", undefined, { state: undefined }),
    terminal("t5", "/a", { name: sharedName }), terminal("t6", undefined, { labels: {} }), terminal("t7")];
  assert.equal(findShell(list, shell("/home"))?.address, "t7");
  assert.equal(findShell(list, shell("/a", "/a"))?.address, "t3");
  assert.equal(findShell(list, shell("/b", "/b")), undefined);
  assert.deepEqual(ownedShells(list).map(term => term.address), ["t3", "t7"]);
});

test("confirm only the same set of shells before the deadline", () => {
  const first = terminal("t1", collisionA), second = terminal("t2");
  const pending = { targets: shellSet([first, second]), until: 5000 };
  assert.equal(confirms(undefined, pending.targets, 1000), false);
  assert.equal(confirms(pending, shellSet([second, first]), 4999), true);
  assert.equal(confirms(pending, pending.targets, 5000), false);
  assert.equal(confirms(pending, shellSet([first]), 1000), false);
  assert.equal(confirms(pending, shellSet([first, terminal("t3")]), 1000), false);
  assert.equal(confirms(pending, shellSet([terminal("t1", collisionB), second]), 1000), false);
});

test("recheck ownership before kill and report nonzero and rejected kills", async () => {
  const current = terminal("t1");
  for (const changed of [{ ...current, state: "finished" }, terminal("t9"), terminal("t1", "/a")]) {
    await assert.rejects(endShell(async args => {
      assert.deepEqual(args, ["get", "--json", "t1"]);
      return ok(changed);
    }, current, null, () => true), /changed/);
  }
  const attempts = [
    [() => ok({})],
    [() => ({ code: 1, stderr: "permission denied" }), /exit 1.*permission denied/],
    [() => ({ code: 2, stdout: "" }), /exit 2/],
    [() => { throw new Error("core unavailable"); }, /core unavailable/]
  ];
  for (const [kill, error] of attempts) {
    const hc = async args => {
      if (args[0] === "get") return ok(current);
      assert.deepEqual(args, ["kill", "t1"]);
      return kill();
    };
    if (error) await assert.rejects(endShell(hc, current, null, () => true), error);
    else await endShell(hc, current, null, () => true);
  }
});

test("name folder shells stably within hc's limits", () => {
  for (const path of ["/", "/Users/me/code/acme-web", "/naïve café/with spaces", "/x".repeat(500)]) {
    const name = folderName(path);
    assert.match(name, /^[a-z0-9_-]{1,32}$/);
    assert.equal(folderName(path), name);
  }
  assert.notEqual(folderName("/repo/web"), folderName("/repo/api"));
});

test("pick the focused local terminal's folder only when following", () => {
  const terminals = [{ address: "t7", cwd: "/start", foreground: { cwd: "/repo/web/src" } }];
  const base = { focused: { terminal: "t7", cwd: null }, terminals, startFolder: "/home" };
  assert.deepEqual(target({ ...base, follow: false }), { name: sharedName, cwd: "/home" });
  assert.deepEqual(target({ ...base, follow: true }),
    { name: folderName("/repo/web/src"), cwd: "/repo/web/src", folder: "/repo/web/src" });
  assert.equal(target({ ...base, follow: true, focused: { terminal: "t7", cwd: "/repo/api" } }).cwd, "/repo/api");
  for (const focused of [null, { terminal: null, cwd: "/x" }, { terminal: "rpi/t2", cwd: "/home/pi" }]) {
    assert.deepEqual(target({ ...base, follow: true, focused }), { name: sharedName, cwd: "/home" });
  }
  assert.deepEqual(target({ follow: true, focused: { terminal: "t8" }, terminals: [{ address: "t8" }], startFolder: "/home" }),
    { name: sharedName, cwd: "/home" });
});

test("preserve unrelated keys and reject context and sequence conflicts", () => {
  const keys = { global: { "ctrl-q": action, "cmd-p": "app.palette" },
    terminal: { "cmd-k cmd-s": "terminal.copy", "cmd-c": "terminal.copy" } };
  const updated = rebind(keys, "f6");
  assert.deepEqual(updated.global, { "cmd-p": "app.palette", f6: action });
  assert.deepEqual(updated.terminal, keys.terminal);
  for (const chord of ["cmd-k", "cmd-c", "cmd-p", "ctrl-alt-shift-escape"]) {
    assert.throws(() => rebind(keys, chord));
  }
});

test("move the mod's binding out of other sections", () => {
  const keys = { global: { "cmd-p": "app.palette" },
    terminal: { "ctrl-`": { command: "mod.open", args: { name: "quick-terminal" } }, "cmd-c": "terminal.copy" } };
  const updated = rebind(keys, "ctrl-`");
  assert.deepEqual(updated.global, { "cmd-p": "app.palette", "ctrl-`": action });
  assert.deepEqual(updated.terminal, { "cmd-c": "terminal.copy" });
});

test("leave keys.json untouched when the shortcut is already set", async () => {
  const write = async () => assert.fail("must not write");
  assert.equal(await saveKey("keys.json", "f6", () => JSON.stringify({ global: { f6: action } }), write), false);
});

test("reload after a concurrent keys.json change before saving", async () => {
  let content = '{"global":{}}';
  const write = async (_path, text, previous) => {
    if (!content.includes("cmd-q")) {
      content = '{"global":{"cmd-q":"app.quit"}}';
      throw new Error("The file changed while saving.");
    }
    assert.equal(previous, content);
    content = text;
  };
  assert.equal(await saveKey("keys.json", "f6", () => content, write), true);
  assert.deepEqual(JSON.parse(content).global, { "cmd-q": "app.quit", f6: action });
});

test("remote targets take folders only from a terminal on that exact machine", () => {
  const machine = "qt-lab";
  const terms = [terminal("t1", "/local"), terminal("other/t1", "/other"), terminal("qt-lab/t1", "/srv/api")];
  const base = { follow: true, machine, terminals: terms, startFolder: "/local" };
  const shared = { name: sharedName, machine };
  for (const focused of [null, { terminal: "t1", cwd: "/local" }, { terminal: "other/t1", cwd: "/other" },
    { terminal: null, cwd: "/local" }, { terminal: "qt-lab/extra/t1", cwd: "/other" }]) {
    assert.deepEqual(target({ ...base, focused }), shared);
  }
  const focused = { terminal: "qt-lab/t1" };
  assert.deepEqual(target({ ...base, focused }), folderShell("/srv/api", machine));
  assert.deepEqual(target({ ...base, focused, follow: false }), shared);
  assert.deepEqual(ownedShells(terms, machine), [terms[2]]);
});

test("remote run keeps the core-local name and exact labels, then gets the qualified address", async () => {
  const machine = "qt-lab";
  for (const folder of [undefined, "/srv/api=dev docs"]) {
    const created = terminal("qt-lab/t1", folder, { cwd: folder || "/remote/home" });
    const spec = folder ? folderShell(folder, machine) : { name: sharedName, machine };
    const hc = async args => {
      if (args[0] === "run") {
        assert.deepEqual(args, ["run", "--bg", "--json", "--no-parent", "--rm", "--on", machine,
          "--name", created.name, "--label", "mod=quick-terminal",
          ...(folder ? ["--label", "folder=" + folder, "--cwd", folder] : [])]);
        return ok(summary(created));
      }
      assert.deepEqual(args, ["get", "--json", "qt-lab/t1"]);
      return ok(created);
    };
    assert.equal(await session(hc, spec), "qt-lab/t1");
  }
});

test("a name race never adopts the same name on another core", async () => {
  const spec = folderShell("/repo", "qt-lab");
  const winner = terminal("qt-lab/t1", "/repo");
  const list = ["t1", "other/t1", "qt-lab2/t1", "qt-lab/t1/t2"].map(address => terminal(address, "/repo"));
  const hc = async args => {
    if (args[0] === "run") return taken;
    if (args[0] === "ls") return ok({ terminals: list.map(summary) });
    assert.deepEqual(args, ["get", "--json", winner.address]);
    return ok(winner);
  };
  await assert.rejects(session(hc, spec), /already named/);
  list.push(winner);
  assert.equal(await session(hc, spec), winner.address);
});

test("invalid machine, unexpected run/get hosts, names and labels fail closed", async () => {
  const spec = folderShell("/repo", "qt-lab");
  const created = terminal("qt-lab/t1", "/repo");
  for (const machine of ["", " ", "bad/alias", "UPPER", "--cwd", " x", ".", "x".repeat(33), 1]) {
    await assert.rejects(session(() => assert.fail("must not run"), { ...spec, machine }), /Invalid/);
  }
  for (const bad of [{ address: "t1" }, { address: "other/t1" }, { address: "qt-lab/t1/t1" },
    { address: "qt-lab/not-a-terminal" }, { state: "finished" }, { name: "qt-lab/" + created.name }]) {
    await assert.rejects(session(async args => {
      assert.equal(args[0], "run");
      return ok({ ...summary(created), ...bad });
    }, spec), /could not be verified/);
  }
  for (const bad of [{ address: "t1" }, { address: "qt-lab/t2" }, { address: "other/t1" },
    { state: "finished" }, { name: "qt-lab/" + created.name }, { labels: {} },
    { labels: { mod: "quick-terminal", folder: "/other" } }, { labels: { mod: "other", folder: "/repo" } }]) {
    await assert.rejects(session(async args => {
      if (args[0] === "run") return ok(summary(created));
      assert.deepEqual(args, ["get", "--json", created.address]);
      return ok({ ...created, ...bad });
    }, spec), /could not be verified/);
  }
});

test("unavailable remote, malformed response and failed verification never retry locally", async () => {
  const spec = { name: sharedName, machine: "qt-lab" };
  for (const result of [failure("unavailable", "offline"), { code: 0, stdout: "bad JSON" }, ok(null)]) {
    const calls = [];
    await assert.rejects(session(async args => { calls.push(args); return result; }, spec));
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes("--on"));
  }
  await assert.rejects(session(async args => {
    if (args[0] === "run") return ok(summary(terminal("qt-lab/t1")));
    assert.deepEqual(args, ["get", "--json", "qt-lab/t1"]);
    return failure("unavailable", "offline");
  }, spec), /offline/);
});

test("only identifiable idle foreground shells outside tabs are eligible", () => {
  const term = terminal("t1");
  for (const name of ["zsh", "-bash", "sh", "fish", "nu", "pwsh.exe"]) {
    assert.ok(canEnd({ ...term, foreground: { name, pid: term.pid } }));
  }
  for (const foreground of [null, {}, { name: "zsh" }, { name: "vim", pid: 125 },
    { name: "zsh", pid: 126 }, { name: "sh", pid: 0 }, { name: "zsh", pid: "125" },
    { name: "sh", pid: 125, argv: ["sh", "-c", "make"] }, { name: "bash", pid: 125, argv: ["bash", "build.sh"] }]) {
    assert.equal(canEnd({ ...term, foreground }), false);
  }
  for (const extra of [{ pid: undefined }, { pid: null }, { keep: true },
    { labels: { "herdr.space": "s1" } }, { labels: { "herdr.tab": "tab1" } },
    { status: "working" }, { status: { state: "blocked" } }, { program: { agent: true } }]) {
    assert.equal(canEnd({ ...term, ...extra }), false);
  }
});

test("both the shown PID and the foreground name must still match at the last get", async () => {
  const shown = terminal("qt-lab/t1");
  const machine = "qt-lab";
  for (const delta of [{ foreground: { name: "bash", pid: 125 } },
    { foreground: { name: "zsh", pid: 90 }, pid: 90 }, { foreground: { name: "vim", pid: 91 } },
    { foreground: null }, { address: "t1" }, { address: "other/t1" }, { keep: true },
    { labels: { ...shown.labels, "herdr.space": "s1" } }, { labels: { mod: "other" } }]) {
    const calls = [];
    await assert.rejects(endShell(async args => {
      calls.push(args);
      return ok({ ...shown, ...delta });
    }, shown, machine, () => true), /changed/);
    assert.deepEqual(calls, [["get", "--json", shown.address]]);
  }
  const calls = [];
  const hc = async args => { calls.push(args); return ok(shown); };
  await assert.rejects(endShell(hc, shown, machine, () => false), /changed/);
  await endShell(hc, shown, machine, () => true);
  assert.deepEqual(calls, [["get", "--json", shown.address], ["get", "--json", shown.address], ["kill", shown.address]]);
});

test("cancel during a second keymap read prevents the retry from writing", async () => {
  let active = true, reads = 0, writes = 0;
  const read = async () => {
    if (++reads === 2) active = false;
    return '{"global":{}}';
  };
  const write = async () => { writes++; throw new Error("file changed"); };
  assert.equal(await saveKey("keys.json", "f7", read, write, () => active), false);
  assert.equal(reads, 2);
  assert.equal(writes, 1);
});
