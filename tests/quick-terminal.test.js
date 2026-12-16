import assert from "node:assert/strict";
import test from "node:test";
import { confirms, endShell, findLocal, folderName, otherShells, session, sharedName, shellSet, target } from "../mods/quick-terminal/session.js";
import { action, rebind, saveKey } from "../mods/quick-terminal/shortcut.js";

const ok = value => ({ code: 0, stdout: JSON.stringify(value) });

const shell = (cwd, folder) => ({ name: folder ? folderName(folder) : sharedName, cwd, folder });

const terminal = (address, folder, extra = {}) => ({
  address, name: folder === undefined ? sharedName : folderName(folder), state: "live",
  labels: { mod: "quick-terminal", ...(folder === undefined ? {} : { folder }) }, ...extra
});
const summary = ({ labels, ...fields }) => fields;

test("adopt the owned shell another open started, using get for labels", async () => {
  const winner = terminal("t4");
  const hc = async args => {
    if (args[0] === "run") return { code: 1, stderr: "name taken" };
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
    if (created) return { code: 1, stderr: "name taken" };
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
    assert.equal(findLocal([foreign], spec), undefined);
    const hc = async args => {
      if (args[0] === "run") return { code: 1, stderr: "name taken" };
      if (args[0] === "ls") return ok({ terminals: [summary(foreign)] });
      assert.deepEqual(args, ["get", "--json", "t5"]);
      return ok(foreign);
    };
    await assert.rejects(session(hc, spec), /name taken/);
    await assert.rejects(endShell(hc, foreign.address, spec), /no longer a matching/);
  }
});

test("find only live local shells with the expected name and labels", () => {
  const list = [terminal("rpi/t1"), terminal("t2", undefined, { state: "finished" }),
    terminal("t3", "/a"), terminal("t4", undefined, { state: undefined }),
    terminal("t5", "/a", { name: sharedName }), terminal("t6", undefined, { labels: {} }), terminal("t7")];
  assert.equal(findLocal(list, shell("/home")), "t7");
  assert.equal(findLocal(list, shell("/a", "/a")), "t3");
  assert.equal(findLocal(list, shell("/b", "/b")), undefined);
  assert.deepEqual(otherShells(list, "t7").map(term => term.address), ["t3"]);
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
  const spec = shell("/home");
  for (const changed of [{ ...current, state: "finished" }, terminal("t9"), terminal("t1", "/a")]) {
    await assert.rejects(endShell(async args => {
      assert.deepEqual(args, ["get", "--json", "t1"]);
      return ok(changed);
    }, "t1", spec), /no longer a matching/);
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
    if (error) await assert.rejects(endShell(hc, "t1", spec), error);
    else await endShell(hc, "t1", spec);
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
