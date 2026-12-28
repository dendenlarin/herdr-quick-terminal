import assert from "node:assert/strict";
import { ok } from "./fixtures.js";

// Node's module hook only substitutes the three native modules. Tests import
// the actual main.js and exercise the callbacks registered on its elements.
export function resolve(specifier, context, next) {
  if (["gpui-kit", "gpui-base", "herdr"].includes(specifier)) return { url: import.meta.url, shortCircuit: true };
  return next(specifier, context);
}

let app;
let sequence = 0;
export class View {}

class Element {
  items = [];
  handlers = {};
  id(id) { this.key = id; return this; }
  h(px) { this.height = px; return this; }
  child(value) { this.items.push(value); return this; }
  children(values) { this.items.push(...values); return this; }
  when(condition, fn) { return condition ? fn(this) : this; }
  on_click(fn) { this.handlers.click = fn; return this; }
  on_key_down(fn) { this.handlers.key = fn; return this; }
  on_change(fn) { this.handlers.change = fn; return this; }
  on_action(action, fn) { this.handlers[action] = fn; return this; }
  on_mouse_down(button, fn) { this.handlers[button] = fn; return this; }
  tooltip(value) { this.tip = value; return this; }
  truncate() { this.ellipsis = "end"; return this; }
  text_ellipsis_start() { this.ellipsis = "start"; return this; }
  text_ellipsis_middle() { this.ellipsis = "middle"; return this; }
  find(key) {
    if (this.key === key) return this;
    for (const child of this.items) {
      const match = child instanceof Element && child.find(key);
      if (match) return match;
    }
  }
  text() { return this.items.map(child => child instanceof Element ? child.text() : child).join(" "); }
}

for (const style of `rounded text_color cursor_pointer hover px py p pl pr pt mt mx text_size size flex flex_none
  items_center justify_center items_start border border_b border_color bg flex_1 size_full gap min_w
  w min_h whitespace_normal w_full h_full font_semibold track_focus track_scroll overflow_y_scrollbar mode justify_between
  key_context checked`.split(/\s+/)) {
  Element.prototype[style] = function () { return this; };
}

export const div = () => new Element();
export const h_flex = div, v_flex = div, svg = div;
export const Checkbox = { new: id => div().id(id) };
export const Input = { new: () => div() };
export const InputState = { new: () => ({
  text: "", handlers: {},
  value() { assert.ok(!this.released); return this.text; },
  focus() { this.focused = true; },
  on(event, fn) { this.handlers[event] = fn; },
  release() { this.released = true; }
}) };
export const ScrollHandle = { new: () => ({
  scroll_to_item(index) { assert.ok(!this.released); this.index = index; },
  release() { this.released = true; }
}) };

export const props = () => app.props;
export const theme = () => ({});
export const shared = key => app.settings[key];
export const setShared = (key, value) => { app.settings[key] = value; };
export const checking = () => app.checking;
export const focused = () => app.focus;
export const spaces = () => app.spaces;
export const machines = () => app.machines;
export const panes = () => app.panes;
export const terminals = () => app.terms;
export const keys = () => app.keys;
export const home = () => "/home/me";
export const appHome = () => "/test/app";
export const pickFolder = () => { app.picks++; return app.choice; };
export const readTextFile = path => app.read(path);
export const writeTextFile = (...args) => { app.writes.push(args); };
export const run = (name, args) => { app.commands.push([name, args]); return null; };
export const hc = args => { app.calls.push(args); return app.core(args); };

export function openOverlay(spec) {
  app.opens.push(spec);
  const fields = spec.layout ? spec.layout.children[0].content.props : spec.props;
  if (spec.layout) assert.equal(fields.terminal, spec.layout.children[1].content.terminal);
  return app.mount(fields).p.overlay;
}

export function closeOverlay(id) {
  const view = app.views.get(id);
  assert.ok(view, "Overlay closed twice or wrong id: " + id);
  app.views.delete(id);
  app.call(view, view.close.bind(view));
}

export function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

export class MockApp {
  views = new Map();
  opens = [];
  settings = {};
  focus = { space: "s1", terminal: "t9", cwd: "/repo" };
  spaces = [{ id: "s1", machine: null, active: true, tabs: [] }];
  machines = [{ name: null, layout: "ready" }];
  keys = [{ keys: "cmd-j", section: "global", action: "mod.open:quick-terminal" }];
  panes = [];
  calls = [];
  commands = [];
  tasks = [];
  timers = [];
  writes = [];
  picks = 0;
  read = () => '{"global":{}}';

  constructor(Mod, terms) {
    app = this;
    this.Mod = Mod;
    this.terms = terms;
  }

  core(args) {
    if (args[0] === "get") return ok(this.terms.find(term => term.address === args[2]));
    if (args[0] === "kill") return ok({});
    assert.fail("Unexpected hc command " + args[0]);
  }

  remote(machine = "qt-lab") {
    this.focus = { space: machine + "/s1", terminal: machine + "/t9", cwd: "/srv/web" };
    this.spaces = [{ id: this.focus.space, machine, active: true, tabs: [] },
      { id: "s1", machine: null, active: false, tabs: [] }];
    this.machines = [{ name: machine, layout: "ready" }, { name: null, layout: "ready" }];
  }

  mount(fields = {}) {
    const view = new this.Mod();
    const overlay = "qt-" + ++sequence;
    const previous = this.props;
    this.props = { ...fields, overlay };
    this.views.set(overlay, view);
    this.call(view, view.init.bind(view), this.props);
    this.props = previous;
    return view;
  }

  get(role) { return [...this.views.values()].find(view => view.p.role === role); }

  // A click's context is invalid immediately after dispatch. Only the task's
  // own context survives an await. Nested overlays always have separate owners.
  call(view, fn, ...args) {
    let active = true;
    const check = () => assert.ok(active && !view.closed, "Stale callback context");
    const timer = (ms, task) => {
      check();
      const handle = {
        ms, cancelled: false,
        fire: () => this.call(view, task),
        run: () => { if (!handle.cancelled) handle.fire(); },
        cancel() { this.cancelled = true; }
      };
      this.timers.push(handle);
      return handle;
    };
    const cx = {
      notify: check, stop_propagation: check, bind_keys: check, open_url: check,
      focus_handle: () => ({ focus() {} }),
      timer: { after: timer, every: timer },
      spawn: task => { check(); this.tasks.push(Promise.resolve().then(() => this.call(view, task))); }
    };
    const value = fn(...args, cx);
    if (value instanceof Promise) return value.finally(() => { active = false; });
    active = false;
    return value;
  }

  async flush() {
    while (this.tasks.length) await Promise.all(this.tasks.splice(0));
  }

  render(view) { return this.call(view, view.render.bind(view)); }
  event(view, id, type, value = {}) {
    const target = this.render(view).find(id);
    assert.ok(target?.handlers[type], "Missing " + type + " on " + id);
    this.call(view, target.handlers[type], value);
  }
  click(view, id) { this.event(view, id, "click"); }
  key(view, key) { this.event(view, view.p.role, "key", { key, keystroke: key }); }
  input(view, text) {
    view.input.text = text;
    this.call(view, view.input.handlers.change, {});
    return this.render(view);
  }
  submit(view) { this.call(view, view.input.handlers.submit, {}); }
  close(view) { closeOverlay(view.p.overlay); }
}
