// Plan Studio: the app shell (projects, tools, library, properties, undo, saving).
import { fromBuilding } from "./fromscan.js";
import * as G from "./geom.js";
import { CATALOG, BY_TYPE, CATEGORIES, makeItem, drawSymbol, FINISHES, TOPS, FABRICS, FLOORS, WALL_COLORS } from "./catalog.js";
import { PlanEditor, analyze, drawOpening } from "./plan2d.js";
import * as store from "./store.js";
import * as RZ from "./resize.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const APPLIANCE = [{ id: "steel", name: "Stainless", c: "#c9ccce" }, { id: "white", name: "White", c: "#f4f4f2" }, { id: "black", name: "Black", c: "#262626" }];
const THICK = [[3.5, '3½" (2×4 framing only)'], [4.5, '4½" interior (2×4 + drywall)'], [6.5, '6½" exterior (2×6 + drywall)'], [8, '8" block'], [12, '12" foundation']];

// ---------------------------------------------------------------- inside the JobScan Studio app (iOS)
// The app shows this page in a web view and talks to it through `window.webkit.messageHandlers.planstudio`:
// it opens a plan (or a scan to turn into one), and gets every save, picture/PDF to share, and "close".
const bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.planstudio;
export const EMBED = !!bridge;
function post(msg) { try { bridge.postMessage(msg); } catch (e) { console.error(e); } }
const persist = (p) => (EMBED ? Promise.resolve(post({ type: "save", json: JSON.stringify(p) })) : store.put(p));

export function newProject(name = "New plan") {
  return {
    id: G.uid("p"), name, v: 1, created: Date.now(), updated: Date.now(),
    settings: { wallHeight: 96, wallThickness: 4.5, wallColor: "white", floor: "oak", snap: 3, dims: true },
    walls: [], openings: [], items: [], rooms: [],
  };
}

// ---------------------------------------------------------------- app state
const app = {
  project: null, sel: null, editor: null, mode: "2d", viewer: null, sheet: null,
  past: [], future: [], cur: null, saveT: null, libCat: CATEGORIES[1],
  _A: null, _Akey: "",

  analysis() {
    const P = this.project;
    const key = JSON.stringify(P.walls) + "|" + P.items.length + "|" + P.items.map((i) => i.type[0] + Math.round(i.x) + Math.round(i.y)).join("");
    if (key !== this._Akey) { this._A = analyze(P); this._Akey = key; }
    return this._A;
  },
  wallsChanged() { this._Akey = ""; },

  /** After any finished change: remember it for undo and save. */
  commit() {
    this.tidy();
    this.project.updated = Date.now();
    const s = JSON.stringify(this.project);
    if (s !== this.cur) {
      if (this.cur) this.past.push(this.cur);
      if (this.past.length > 150) this.past.shift();
      this.cur = s; this.future = [];
    }
    this.wallsChanged();
    this.refresh();
    this.save();
  },
  undo() { if (!this.past.length) return; this.future.push(this.cur); this.cur = this.past.pop(); this.restore(); },
  redo() { if (!this.future.length) return; this.past.push(this.cur); this.cur = this.future.pop(); this.restore(); },
  restore() {
    this.project = JSON.parse(this.cur);
    if (this.sel && !this.find(this.sel)) this.sel = null;
    this.wallsChanged(); this.refresh(); this.save();
    this.editor.syncChain();
  },
  save() {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(async () => {
      try { await persist(EMBED ? this.project : { ...this.project, thumb: this.editor.thumbnail() }); }
      catch (e) { toast("Couldn't save on this device: " + e.message, 5000); }
    }, 500);
  },
  /** Keep everything consistent: openings on existing walls and inside them. */
  tidy() {
    const P = this.project;
    P.openings = P.openings.filter((o) => {
      const w = P.walls.find((x) => x.id === o.wall);
      if (!w) return false;
      const L = G.wallLen(w);
      if (L < o.width + 1) return false;
      o.pos = G.clamp(o.pos, o.width / 2 + 0.5, L - o.width / 2 - 0.5);
      return true;
    });
    P.walls = P.walls.filter((w) => G.wallLen(w) >= 1);
  },
  find(sel) {
    const P = this.project;
    if (!sel) return null;
    if (sel.kind === "wall") return P.walls.find((x) => x.id === sel.id);
    if (sel.kind === "item") return P.items.find((x) => x.id === sel.id);
    if (sel.kind === "opening") return P.openings.find((x) => x.id === sel.id);
    if (sel.kind === "room") return P.rooms.find((x) => x.id === sel.id);
    return null;
  },
  select(sel, quiet = false) {
    const prev = this.sel;
    this.sel = sel && this.find(sel) ? { ...sel } : null;
    const s = this.sel;
    if (s) {                                     // walls and rooms: the side that was tapped is the side that moves
      const same = prev && prev.kind === s.kind && prev.id === s.id;
      if (s.kind === "wall") s.end = s.at ? RZ.wallEndAt(this.find(s), s.at) : s.end || (same && prev.end) || "b";
      if (s.kind === "room") {
        const r = s.at && this.analysis().rooms.find((x) => x.meta.id === s.id), sd = r ? RZ.roomSidesAt(r, s.at) : null;
        s.sx = sd ? sd.sx : s.sx || (same && prev.sx) || 1;
        s.sy = sd ? sd.sy : s.sy || (same && prev.sy) || 1;
      }
      delete s.at;
    }
    if (!quiet) { renderProps(); requestAnimationFrame(() => this.editor.ensureVisible(this.selPoint())); }
    else if (sel) refreshPropsValues();
    this.editor.draw();
    if (this.mode === "3d" && this.viewer) this.viewer.showSel();
  },
  /** A plan point for the current selection. */
  selPoint() {
    const o = this.find(this.sel); if (!o) return null;
    if (this.sel.kind === "wall") return G.lerp(o.a, o.b, 0.5);
    if (this.sel.kind === "opening") { const w = this.project.walls.find((x) => x.id === o.wall); return w ? G.add(w.a, G.mul(G.wallDir(w), o.pos)) : null; }
    return { x: o.x, y: o.y };
  },
  refresh() { this.editor.draw(); renderProps(); updateUndo(); if (this.mode === "3d" && this.viewer) this.viewer.rebuild(); },
  toast: (m, ms) => toast(m, ms),

  // ------------------------------------------------------------ edits
  addWall(a, b) {
    const P = this.project, d = G.unit(G.sub(b, a)), L = G.dist(a, b);
    if (L < 2) return;
    const r8 = (p) => ({ x: Math.round(p.x * 8) / 8, y: Math.round(p.y * 8) / 8 });
    let segs = [[0, L]];
    for (const w of P.walls) {                         // don't double up on an existing wall along the same line
      if (Math.abs(G.cross(d, G.wallDir(w))) > 1e-3 || Math.abs(G.cross(d, G.sub(w.a, a))) > G.TOL) continue;
      const t0 = G.dot(G.sub(w.a, a), d), t1 = G.dot(G.sub(w.b, a), d), c0 = Math.min(t0, t1), c1 = Math.max(t0, t1);
      segs = segs.flatMap(([s0, s1]) => {
        if (c1 <= s0 + G.TOL || c0 >= s1 - G.TOL) return [[s0, s1]];
        const r = [];
        if (c0 > s0 + G.TOL) r.push([s0, c0]);
        if (c1 < s1 - G.TOL) r.push([c1, s1]);
        return r;
      });
    }
    for (const [s0, s1] of segs) if (s1 - s0 >= 2) P.walls.push({ id: G.uid("w"), a: r8(G.add(a, G.mul(d, s0))), b: r8(G.add(a, G.mul(d, s1))), thickness: P.settings.wallThickness });
    this.commit();
  },
  /** A rectangle of walls from centerline corner a to corner b. */
  addRoomRect(a, b, { select = false } = {}) {
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
    const c = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    const past = this.past.length;
    for (let i = 0; i < 4; i++) this.addWall(c[i], c[(i + 1) % 4]);
    // one undo step for the whole room
    this.past.splice(past + 1);
    if (select) {                                // show its size right away so it can be slid / typed exact
      setTool("select");
      const mid = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, r = this.analysis().rooms.find((x) => G.pointInPoly(mid, x.inner));
      if (r) this.select({ kind: "room", id: r.meta.id });
    }
  },
  /** Change a wall's length by moving the end that was tapped; the other end stays put. */
  setWallLength(w, L, end = "b") { if (RZ.resizeWall(this.project, w.id, L, end)) this.commit(); },
  /** Change a room's inside width (axis "x") or length ("y") by moving the side that was tapped (sign ±1). */
  setRoomSize(id, axis, sign, size) {
    const r = this.analysis().rooms.find((x) => x.meta.id === id);
    if (r && RZ.resizeRoom(this.project, r, axis, sign, size)) this.commit();
  },
  /** Fold the latest change into the last undo step (fine-tuning the wall being drawn). */
  amend() {
    this.tidy(); this.project.updated = Date.now();
    this.cur = JSON.stringify(this.project); this.future = [];
    this.wallsChanged(); this.refresh(); this.save();
  },
  deleteSel() {
    const P = this.project, s = this.sel;
    if (!s) return;
    if (s.kind === "wall") { P.walls = P.walls.filter((x) => x.id !== s.id); }
    if (s.kind === "item") P.items = P.items.filter((x) => x.id !== s.id);
    if (s.kind === "opening") P.openings = P.openings.filter((x) => x.id !== s.id);
    if (s.kind === "room") return;
    this.sel = null; this.commit();
  },
  duplicateSel() {
    const it = this.find(this.sel);
    if (!it || this.sel.kind !== "item") return;
    const c = { ...JSON.parse(JSON.stringify(it)), id: G.uid("i") };
    const across = G.rot({ x: 1, y: 0 }, it.rot);
    c.x += across.x * it.w; c.y += across.y * it.w;
    this.project.items.push(c);
    this.editor.snapItem(c);
    this.sel = { kind: "item", id: c.id }; this.commit();
  },
  splitWall(w) {
    const P = this.project, m = G.lerp(w.a, w.b, 0.5), L = G.wallLen(w);
    const w2 = { ...w, id: G.uid("w"), a: { ...m }, b: { ...w.b } };
    w.b = { ...m };
    for (const o of P.openings) if (o.wall === w.id && o.pos > L / 2) { o.wall = w2.id; o.pos -= L / 2; }
    P.walls.push(w2);
    this.commit();
  },
  /** Drop a library thing onto the plan (at plan point p, or the middle of the view). */
  /** The wall spot nearest plan point p that fits an opening this wide: { wall, pos } or null. */
  openingSpotNear(p, width) {
    const near = this.editor.openingSpot(p, width);
    if (near) return near;
    let best = null;
    for (const w of this.project.walls) {
      const L = G.wallLen(w);
      if (L < width + 2) continue;
      const n = G.nearestOnSeg(p, w.a, w.b);
      if (!best || n.d < best.d) best = { d: n.d, wall: w, pos: Math.round(G.clamp(n.t * L, width / 2 + 1, L - width / 2 - 1)) };
    }
    return best;
  },
  /** Move a selected item / door / window to a spot worked out by the 2D or 3D view. */
  moveTo(sel, g) {
    const o = this.find(sel);
    if (!o || !g) return false;
    if (sel.kind === "item" && g.item) { o.x = g.item.x; o.y = g.item.y; o.rot = g.item.rot; }
    else if (sel.kind === "opening" && g.opening && g.wall) { o.wall = g.wall.id; o.pos = g.opening.pos; }
    else return false;
    this.commit();
    return true;
  },
  openLibrary: (on) => showLibrary(on),
  libraryOpen: () => !$("#library").hidden,
  place(type, p) {
    const def = BY_TYPE[type], P = this.project;
    p = p || this.editor.centerPlan();
    if (def.opening) {
      const spot = this.openingSpotNear(p, def.w);
      if (!spot) { toast("Draw some walls first — doors and windows go in walls."); return; }
      const o = { id: G.uid("o"), type, kind: def.opening, wall: spot.wall.id, pos: Math.round(spot.pos), width: def.w, height: def.h, sill: def.sill || 0, hinge: 1, side: 1 };
      P.openings.push(o);
      this.sel = { kind: "opening", id: o.id };
    } else {
      const it = makeItem(type, Math.round(p.x), Math.round(p.y), G.uid("i"));
      this.editor.snapItem(it);
      P.items.push(it);
      this.sel = { kind: "item", id: it.id };
    }
    this.commit();
  },
};
window.planApp = app;      // handy for testing in the browser console

// ---------------------------------------------------------------- UI helpers
let toastT;
function toast(msg, ms = 2400) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), ms);
}
function modal(html, bind) {
  const m = $("#modal");
  m.innerHTML = `<div class="card">${html}</div>`; m.hidden = false;
  $$("[data-close]", m).forEach((b) => (b.onclick = closeModal));
  m.onclick = (e) => { if (e.target === m) closeModal(); };
  bind && bind(m);
}
function closeModal() { $("#modal").hidden = true; $("#modal").innerHTML = ""; }

/** Feet + inches inputs. */
function ftin(name, inches, label) {
  return `<label class="ftin"><span>${esc(label)}</span><span class="pair"><input data-ft="${name}" inputmode="numeric" value="${G.ftPart(inches)}" aria-label="${esc(label)} feet"><i>ft</i><input data-in="${name}" inputmode="decimal" value="${G.inPart(inches)}" aria-label="${esc(label)} inches"><i>in</i></span></label>`;
}
const SIDE = { left: ["◀ Left", ""], right: ["Right", " ▶"], top: ["▲ Top", ""], bottom: ["Bottom", " ▼"] };
/** A size: feet/inches + "which side moves" switch on one line, then −¼″ / slide / +¼″. */
function sizeRows(name, inches, label, key, opts, cur, what) {
  return `<div class="row szrow">${ftin(name, inches, label)}<div class="seg mv" data-mv="${key}" aria-label="Which ${what} moves">${opts.map(([v, n]) => `<button type="button" data-v="${v}" class="${v === cur ? "on" : ""}">${SIDE[n][0]}${what === "end" ? " end" : ""}${SIDE[n][1]}</button>`).join("")}</div></div>
    <div class="row adjrow"><div class="adj" data-adj="${name}"><button type="button" data-step="-1" aria-label="Shorter by a quarter inch">−¼″</button><div class="scrub" data-scrub="${name}" role="slider" aria-label="Slide to change by quarter inches">◀ slide ▶</div><button type="button" data-step="1" aria-label="Longer by a quarter inch">+¼″</button></div></div>`;
}
/** −¼″ / +¼″ buttons and the slide strip: `current()` reads the size, `apply(v)` changes the plan (no undo step),
 *  `done()` keeps the change (default: one undo step). While sliding, every 8 px is ¼″. */
function bindAdjust(root, name, current, apply, done = () => app.commit()) {
  const el = $(`[data-adj="${name}"]`, root);
  if (!el) return;
  const show = () => { const v = current(), f = $(`[data-ft="${name}"]`, root), i = $(`[data-in="${name}"]`, root); if (f && i) { f.value = G.ftPart(v); i.value = G.inPart(v); } };
  $$("[data-step]", el).forEach((b) => b.onclick = () => { if (apply(RZ.q(current()) + +b.dataset.step * RZ.STEP)) done(); });
  const sc = $(".scrub", el);
  sc.onpointerdown = (e) => {
    e.preventDefault(); e.stopPropagation();
    sc.setPointerCapture(e.pointerId); sc.classList.add("on");
    const base = JSON.stringify(app.project), v0 = RZ.q(current()), x0 = e.clientX;
    let n = 0;
    sc.onpointermove = (ev) => {
      const k = Math.round((ev.clientX - x0) / 8);
      if (k === n) return;
      n = k;
      app.project = JSON.parse(base);
      apply(v0 + n * RZ.STEP);
      app.wallsChanged(); app.editor.draw(); show();
      sc.textContent = (n > 0 ? "+" : n < 0 ? "−" : "") + G.fmt(Math.abs(n * RZ.STEP), 4);
      if (app.mode === "3d" && app.viewer) app.viewer.rebuild();
    };
    sc.onpointerup = sc.onpointercancel = () => {
      sc.onpointermove = sc.onpointerup = sc.onpointercancel = null;
      sc.classList.remove("on"); sc.textContent = "◀ slide ▶";
      if (n) done();
    };
  };
}
const readFtIn = (root, name) => G.parseFtIn($(`[data-ft="${name}"]`, root).value, $(`[data-in="${name}"]`, root).value);
function swatches(name, list, cur) {
  return `<div class="sw" data-sw="${name}">${list.map((f) => `<button type="button" class="${f.id === cur ? "on" : ""}" data-v="${f.id}" title="${esc(f.name)}" style="background:${f.c}"></button>`).join("")}</div>`;
}

/** Share a file (iPhone: share sheet with Save to Files; computer: download). */
export async function shareFile(blob, name) {
  if (EMBED) {                                   // the app shows the iPad share sheet (Files, AirDrop, Print…)
    const data = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = rej; r.readAsDataURL(blob); });
    post({ type: "share", name, mime: blob.type || "application/octet-stream", data });
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
}
app.shareFile = shareFile;

// ---------------------------------------------------------------- properties panel
function renderProps() {
  const box = $("#props"), P = app.project, s = app.sel, obj = app.find(s);
  if (!obj) { box.hidden = true; box.innerHTML = ""; return; }
  let h = "";
  if (s.kind === "wall") {
    const L = G.wallLen(obj);
    h = `<div class="ph"><b>Wall</b><span class="muted">${G.fmt(L)} long</span></div>
      ${sizeRows("len", L, "Length (wall center)", "end", [["a", RZ.endName(obj, "a")], ["b", RZ.endName(obj, "b")]], s.end || "b", "end")}
      <div class="row"><label>Thickness<select data-k="thickness">${THICK.map(([t, n]) => `<option value="${t}" ${Math.abs(t - obj.thickness) < 0.01 ? "selected" : ""}>${n}</option>`).join("")}${THICK.some(([t]) => Math.abs(t - obj.thickness) < 0.01) ? "" : `<option selected value="${obj.thickness}">${G.fmt(obj.thickness)}</option>`}</select></label></div>
      <div class="row">${ftin("height", obj.height || P.settings.wallHeight, "Height")}</div>
      <div class="acts"><button data-a="split">Split in two</button><button data-a="del" class="danger">Delete wall</button></div>`;
  } else if (s.kind === "opening") {
    const def = BY_TYPE[obj.type] || {}, w = P.walls.find((x) => x.id === obj.wall);
    const fromStart = obj.pos - obj.width / 2, fromEnd = G.wallLen(w) - obj.pos - obj.width / 2;
    const isDoor = ["door", "double", "pocket", "barn", "bifold"].includes(obj.kind);
    h = `<div class="ph"><b>${esc(def.name || "Opening")}</b><span class="muted">${G.fmtShort(obj.width)} × ${G.fmtShort(obj.height)}</span></div>
      <div class="row two">${ftin("width", obj.width, "Width")}${ftin("height", obj.height, "Height")}</div>
      <div class="row two">${obj.kind === "window" ? ftin("sill", obj.sill, "Sill height") : ""}${ftin("from", fromStart, `From wall end (other end ${G.fmt(fromEnd, 2)})`)}</div>
      <div class="acts">${isDoor ? `<button data-a="hinge">⇆ Flip hinge</button><button data-a="swing">⇅ Flip swing</button>` : ""}<button data-a="center">Center on wall</button><button data-a="del" class="danger">Delete</button></div>`;
  } else if (s.kind === "item") {
    const def = BY_TYPE[obj.type];
    const rs = def.resize;
    const fields = [];
    if (rs.includes("w")) fields.push(ftin("w", obj.w, "Width"));
    if (rs.includes("d")) fields.push(ftin("d", obj.d, "Depth"));
    if (rs.includes("h")) fields.push(ftin("h", obj.h, def.type === "stairs" ? "Rise (floor to floor)" : "Height"));
    if (def.mount === "wall") fields.push(ftin("elev", obj.elev, "Height off floor"));
    if (def.mount === "ceiling" && ["pendant", "chandelier"].includes(def.type)) { /* hangs from the ceiling: its height is the drop */ }
    h = `<div class="ph"><b>${esc(def.name)}</b><span class="muted">${G.fmtShort(obj.w)} × ${G.fmtShort(obj.d)}${obj.h ? " × " + G.fmtShort(obj.h) : ""}</span></div>
      ${fields.length ? `<div class="row two">${fields.join("")}</div>` : ""}
      <div class="row rot"><label>Turn<span class="pair"><input data-k="rot" inputmode="decimal" value="${Math.round(((obj.rot % 360) + 360) % 360)}"><i>°</i></span></label>
        <button data-a="rl" aria-label="Turn left">⟲ 90°</button><button data-a="rr" aria-label="Turn right">⟳ 90°</button></div>
      ${def.finish ? `<div class="row"><span class="lbl">${["fridge", "range", "dishwasher", "micro_hood", "range_hood"].includes(def.type) ? "Finish" : "Color"}</span>${swatches("finish", ["fridge", "range", "dishwasher", "micro_hood", "range_hood"].includes(def.type) ? APPLIANCE : FINISHES, obj.finish)}</div>` : ""}
      ${def.top ? `<div class="row"><span class="lbl">Countertop</span>${swatches("top", TOPS, obj.top)}</div>` : ""}
      ${def.fabric ? `<div class="row"><span class="lbl">Fabric</span>${swatches("fabric", FABRICS, obj.fabric)}</div>` : ""}
      <div class="acts"><button data-a="dup">Duplicate</button><button data-a="del" class="danger">Delete</button></div>`;
  } else if (s.kind === "room") {
    const r = app.analysis().rooms.find((x) => x.meta.id === obj.id), f = r && RZ.roomFrame(r);
    h = `<div class="ph"><b>Room</b><span class="muted">${r ? Math.round(G.sqft(r.area)) + " sq ft" : ""}</span></div>`;
    if (f) h += `${sizeRows("rw", f.w, "Width (inside)", "sx", [["-1", "left"], ["1", "right"]], String(s.sx || 1), "side")}
      ${sizeRows("rl", f.l, "Length (inside)", "sy", [["-1", "top"], ["1", "bottom"]], String(s.sy || 1), "side")}`;
    h += `<div class="row"><label>Name<input data-k="name" value="${esc(obj.name)}" placeholder="${esc(r ? r.name : "Room")}"></label>
      <label>Floor<select data-k="floor">${FLOORS.map((f) => `<option value="${f.id}" ${f.id === obj.floor ? "selected" : ""}>${f.name}</option>`).join("")}</select></label></div>`;
  }
  box.innerHTML = `<button class="x" data-a="close" aria-label="Close">✕</button>${h}`;
  box.hidden = false;
  bindProps(box, s, obj);
}
function refreshPropsValues() {
  // while dragging, keep the header text current without rebuilding inputs
  const s = app.sel, obj = app.find(s), box = $("#props");
  if (!obj || box.hidden) return;
  const m = $(".ph .muted", box);
  if (m && s.kind === "item") m.textContent = `${G.fmtShort(obj.w)} × ${G.fmtShort(obj.d)}`;
  const rot = $('[data-k="rot"]', box);
  if (rot && document.activeElement !== rot) rot.value = Math.round(((obj.rot % 360) + 360) % 360);
}
function bindProps(box, s, obj) {
  const P = app.project;
  $$("[data-a]", box).forEach((b) => b.onclick = () => {
    const a = b.dataset.a;
    if (a === "close") return app.select(null);
    if (a === "del") return app.deleteSel();
    if (a === "dup") return app.duplicateSel();
    if (a === "split") return app.splitWall(obj);
    if (a === "rl" || a === "rr") { obj.rot = (Math.round(obj.rot) + (a === "rr" ? 90 : -90) + 360) % 360; return app.commit(); }
    if (a === "hinge") { obj.hinge = -(obj.hinge || 1); return app.commit(); }
    if (a === "swing") { obj.side = -(obj.side || 1); return app.commit(); }
    if (a === "center") { const w = P.walls.find((x) => x.id === obj.wall); obj.pos = G.wallLen(w) / 2; return app.commit(); }
  });
  $$("[data-sw]", box).forEach((sw) => $$("button", sw).forEach((b) => b.onclick = () => { obj[sw.dataset.sw] = b.dataset.v; app.commit(); }));
  $$("[data-mv]", box).forEach((sg) => $$("button", sg).forEach((b) => b.onclick = () => {
    s[sg.dataset.mv] = sg.dataset.mv === "end" ? b.dataset.v : +b.dataset.v;
    $$("button", sg).forEach((x) => x.classList.toggle("on", x === b));
    app.editor.draw();
  }));
  if (s.kind === "wall") {
    bindAdjust(box, "len", () => G.wallLen(app.find(s)), (v) => RZ.resizeWall(app.project, s.id, v, s.end || "b"));
  }
  if (s.kind === "room") {
    const room = () => app.analysis().rooms.find((x) => x.meta.id === s.id);
    for (const [name, axis, key, dim] of [["rw", "x", "sx", "w"], ["rl", "y", "sy", "l"]]) {
      bindAdjust(box, name, () => { const r = room(); return r ? RZ.roomFrame(r)[dim] : 0; },
        (v) => { const r = room(); return !!r && RZ.resizeRoom(app.project, r, axis, s[key] || 1, v); });
    }
  }
  const onChange = (el, fn) => { el.addEventListener("change", fn); el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } }); };
  // feet + inches are one value: apply it when you leave the pair, not when you hop from feet to inches
  // (that used the old inches and rebuilt the panel, which closes the phone keyboard mid-typing)
  const onPair = (el, fn) => {
    const name = el.dataset.ft || el.dataset.in;
    el.addEventListener("change", () => { el.dataset.dirty = "1"; });
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
    el.addEventListener("focusout", () => setTimeout(() => {
      const ae = document.activeElement;
      if (ae && ae !== el && box.contains(ae) && (ae.dataset.ft === name || ae.dataset.in === name)) return;
      const pair = $$(`[data-ft="${name}"],[data-in="${name}"]`, box);
      if (!pair.some((x) => x.dataset.dirty)) return;
      pair.forEach((x) => delete x.dataset.dirty);
      fn();
    }, 0));
  };
  $$("[data-ft],[data-in]", box).forEach((el) => onPair(el, () => {
    const name = el.dataset.ft || el.dataset.in, val = readFtIn(box, name);
    if (!(val >= 0)) return;
    if (s.kind === "wall") {
      if (name === "len") return app.setWallLength(obj, val, s.end || "b");
      if (name === "height") { obj.height = Math.abs(val - P.settings.wallHeight) < 0.01 ? null : val; return app.commit(); }
    }
    if (s.kind === "room") {
      if (name === "rw") return app.setRoomSize(obj.id, "x", s.sx || 1, val);
      if (name === "rl") return app.setRoomSize(obj.id, "y", s.sy || 1, val);
    }
    if (s.kind === "opening") {
      if (name === "width" && val >= 12) obj.width = val;
      if (name === "height" && val >= 12) obj.height = val;
      if (name === "sill") obj.sill = val;
      if (name === "from") obj.pos = val + obj.width / 2;
      return app.commit();
    }
    if (s.kind === "item") {
      if (["w", "d", "h"].includes(name) && val > 0) obj[name] = val;
      if (name === "elev") obj.elev = val;
      if (name === "w" || name === "d") app.editor.snapItem(obj);
      return app.commit();
    }
  }));
  $$("[data-k]", box).forEach((el) => onChange(el, () => {
    const k = el.dataset.k;
    if (k === "thickness") obj.thickness = parseFloat(el.value);
    else if (k === "rot") obj.rot = ((parseFloat(el.value) || 0) % 360 + 360) % 360;
    else if (k === "name") obj.name = el.value.trim().slice(0, 40);
    else if (k === "floor") obj.floor = el.value;
    app.commit();
  }));
}

// ---------------------------------------------------------------- library
function thumbFor(def, size = 64) {
  const c = document.createElement("canvas");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  c.width = c.height = size * dpr; c.style.width = c.style.height = size + "px";
  const x = c.getContext("2d");
  x.scale(dpr, dpr);
  if (def.opening) {
    const w = { a: { x: 0, y: 0 }, b: { x: def.w * 1.6, y: 0 }, thickness: 5 };
    const o = { kind: def.opening, pos: def.w * 0.8, width: def.w, height: def.h, hinge: 1, side: 1 };
    const span = def.w * 1.6, s = (size - 8) / span;
    x.translate(size / 2, size / 2 - (def.opening === "window" ? 0 : def.w * s * 0.35)); x.scale(s, s); x.translate(-span / 2, 0);
    x.fillStyle = "#454b54";
    x.fillRect(0, -2.5, o.pos - o.width / 2, 5); x.fillRect(o.pos + o.width / 2, -2.5, span - o.pos - o.width / 2, 5);
    drawOpening(x, 1 / s, w, o, { ink: "#1d232b", fill: "#fff", door: "#1d232b" });
  } else {
    const it = { type: def.type, w: def.w, d: def.d, h: def.h, rot: 0 };
    const ext = def.type === "dining_table" ? 1.6 : def.type === "round_table" ? 1.7 : 1;
    const s = (size - 10) / (Math.max(def.w, def.d) * ext);
    x.translate(size / 2, size / 2); x.scale(s, s);
    drawSymbol(x, it, 1 / s);
  }
  return c;
}
function renderLibrary() {
  const lib = $("#library");
  lib.innerHTML = `<div class="libhead"><div class="cats">${CATEGORIES.map((c) => `<button data-cat="${esc(c)}" class="${c === app.libCat ? "on" : ""}">${esc(c)}</button>`).join("")}</div><button class="x" data-close-lib aria-label="Close">✕</button></div>
    <p class="hint">${app.mode === "3d" ? "Tap to add it where you're looking, or press and hold to drag it into place." : "Tap to add, or press and hold to drag it onto the plan."}</p><div class="grid"></div>`;
  const grid = $(".grid", lib);
  for (const def of CATALOG.filter((d) => d.cat === app.libCat)) {
    const t = document.createElement("div");
    t.className = "tile"; t.dataset.type = def.type;
    t.appendChild(thumbFor(def));
    const n = document.createElement("span"); n.textContent = def.name; t.appendChild(n);
    grid.appendChild(t);
    bindTileDrag(t, def);
  }
  $$("[data-cat]", lib).forEach((b) => b.onclick = () => { app.libCat = b.dataset.cat; renderLibrary(); });
  const on = $(".cats .on", lib); if (on) on.scrollIntoView({ inline: "center", block: "nearest" });
  $("[data-close-lib]", lib).onclick = () => showLibrary(false);
}
function payloadFor(def) {
  if (def.opening) return { type: def.type, opening: { kind: def.opening, width: def.w, height: def.h, sill: def.sill || 0, hinge: 1, side: 1 } };
  return { item: makeItem(def.type, 0, 0, "ghost") };
}
/** The view things are dropped into: the 3D view when it's showing, else the plan. */
const dropView = () => (app.mode === "3d" && app.viewer ? app.viewer : app.editor);
function dropFromLibrary(def, g) {
  if (!g) return false;
  if (g.opening) {
    if (!g.wall) { toast("Doors and windows go in a wall. Draw some walls first."); return false; }
    const o = { id: G.uid("o"), type: def.type, ...g.opening, wall: g.wall.id };
    app.project.openings.push(o); app.sel = { kind: "opening", id: o.id };
  } else {
    const it = { ...g.item, id: G.uid("i") };
    app.project.items.push(it); app.sel = { kind: "item", id: it.id };
  }
  app.commit();
  return true;
}
function addNow(def) {
  if (app.mode === "3d" && app.viewer) { if (dropFromLibrary(def, app.viewer.spotAt(null, payloadFor(def)))) showLibrary(false); return; }
  app.place(def.type); showLibrary(false);
}
/** Library tile: a swipe scrolls the list, a tap adds the item, press-and-hold (or a mouse drag) drags it into place. */
function bindTileDrag(tile, def) {
  let st = null;
  const reset = () => {
    if (!st) return;
    clearTimeout(st.pressT); clearTimeout(st.holdT);
    tile.classList.remove("press", "lift"); $("#library").classList.remove("dragging");
    st = null;
  };
  const lift = () => {
    if (!st || st.drag) return;
    st.drag = true;
    tile.classList.add("press", "lift");
    try { tile.setPointerCapture(st.id); } catch (e) { /* already released */ }
    if (navigator.vibrate) navigator.vibrate(10);
    $("#library").classList.add("dragging");
  };
  tile.addEventListener("contextmenu", (e) => e.preventDefault());
  // once dragging, keep the browser from scrolling the list instead
  tile.addEventListener("touchmove", (e) => { if (st && st.drag && e.cancelable) e.preventDefault(); }, { passive: false });
  tile.addEventListener("pointerdown", (e) => {
    if (st || (e.pointerType === "mouse" && e.button !== 0)) return;
    st = { id: e.pointerId, x: e.clientX, y: e.clientY, drag: false, far: false, payload: payloadFor(def), touch: e.pointerType !== "mouse" };
    if (st.touch) {
      st.pressT = setTimeout(() => st && tile.classList.add("press"), 90);
      st.holdT = setTimeout(lift, 380);
    } else { e.preventDefault(); tile.classList.add("press"); }
  });
  tile.addEventListener("pointermove", (e) => {
    if (!st || e.pointerId !== st.id) return;
    const far = Math.hypot(e.clientX - st.x, e.clientY - st.y) > 10;
    if (!st.drag) {
      if (!far) return;
      if (st.touch) { reset(); return; }          // a swipe: let the list scroll
      lift();
    }
    if (far) st.far = true;
    if (st.far) dropView().ghostAt({ x: e.clientX, y: e.clientY }, st.payload);
  });
  tile.addEventListener("pointerup", (e) => {
    if (!st || e.pointerId !== st.id) return;
    const was = st; reset();
    if (!was.far) { addNow(def); return; }       // a tap, or a hold without moving
    const v = dropView(), g = v.ghostAt({ x: e.clientX, y: e.clientY }, was.payload);
    v.clearGhost();
    if (dropFromLibrary(def, g)) showLibrary(false);
  });
  tile.addEventListener("pointercancel", (e) => {
    if (!st || e.pointerId !== st.id) return;
    const was = st; reset();
    if (was.drag) dropView().clearGhost();
  });
}
function showLibrary(on) {
  const lib = $("#library");
  if (on) { renderLibrary(); app.select(null); }
  lib.hidden = !on;
  $("#tAdd").classList.toggle("on", on);
  const b3 = document.querySelector("#view3d .v3add"); if (b3) b3.classList.toggle("on", on);
}

// ---------------------------------------------------------------- tools
function setTool(t) {
  app.editor.setTool(t);
  $$("#toolbar [data-tool]").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  $("#wallbar").hidden = t !== "wall";
  $("#roombar").hidden = t !== "room";
  if (t !== "select") { app.select(null); showLibrary(false); }
  updateWallbar();
}
/** The wall that ends at the tip of the wall run being drawn, and which of its ends is the tip. */
function lastDrawnWall() {
  const ch = app.editor && app.editor.chain;
  if (!ch || ch.pts.length < 2) return null;
  const tip = ch.pts[ch.pts.length - 1], prev = ch.pts[ch.pts.length - 2];
  for (const w of app.project.walls) {
    if (G.dist(w.b, tip) < 0.2 && G.dist(w.a, prev) < 0.2) return { w, end: "b" };
    if (G.dist(w.a, tip) < 0.2 && G.dist(w.b, prev) < 0.2) return { w, end: "a" };
  }
  return null;
}
function bindWallbarAdjust() {
  const bar = $("#wallbar");
  bindAdjust(bar, "lw",
    () => { const l = lastDrawnWall(); return l ? G.wallLen(l.w) : 0; },
    (v) => {
      const ch = app.editor.chain, l = lastDrawnWall();
      if (!l) return false;
      const id = l.w.id, end = l.end;
      const ok = RZ.resizeWall(app.project, id, v, end, { alone: true });
      const w = app.project.walls.find((x) => x.id === id);
      if (ok && w) ch.pts[ch.pts.length - 1] = { ...w[end] };
      return ok;
    },
    () => {                                       // part of drawing that wall: one undo step takes it all back
      app.amend();
      const ch = app.editor.chain;
      if (ch && ch.marks) ch.marks[ch.marks.length - 1] = app.cur;
      updateWallbar();
    });
}
function updateWallbar() {
  const chain = app.editor && app.editor.chain;
  const l = lastDrawnWall();
  $("#wbLast").hidden = !l;
  if (l) { const L = G.wallLen(l.w); $('[data-ft="lw"]').value = G.ftPart(L); $('[data-in="lw"]').value = G.inPart(L); }
  $("#wbHint").textContent = chain ? "Drag or tap to the next corner, or type a length and pick a direction." : "Tap where the wall starts, then drag or tap to its end. Or type a length and pick a direction.";
  $("#wbDone").hidden = !chain;
}

function updateUndo() {
  $("#bUndo").disabled = !app.past.length;
  $("#bRedo").disabled = !app.future.length;
}

async function setMode(m) {
  app.mode = m;
  $$("#modes button").forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
  $("#plan").hidden = m !== "2d";
  $("#view3d").hidden = m !== "3d";
  $("#sheet").hidden = m !== "sheet";
  $("#toolbar").hidden = m !== "2d";
  document.body.classList.toggle("mode-3d", m === "3d");
  $("#wallbar").hidden = m !== "2d" || app.editor.tool !== "wall";
  $("#roombar").hidden = m !== "2d" || app.editor.tool !== "room";
  if (m !== "2d") { app.sel = null; $("#props").hidden = true; showLibrary(false); } else renderProps();
  if (m === "3d") {
    try {
      if (!app.viewer) { const mod = await import("./view3d.js"); app.viewer = new mod.Viewer($("#view3d"), app); }
      app.viewer.show();
    } catch (e) { console.error(e); toast("3D couldn't start on this device: " + e.message, 6000); }
  } else if (app.viewer) app.viewer.hide();
  if (m === "sheet") {
    try {
      if (!app.sheet) { const mod = await import("./sheet.js"); app.sheet = new mod.Sheet($("#sheet"), app); }
      app.sheet.show();
    } catch (e) { console.error(e); toast("Couldn't draw the sheet: " + e.message, 6000); }
  }
  if (m === "2d") setTimeout(() => app.editor.resize(), 0);
}

// ---------------------------------------------------------------- projects
async function openProject(p) {
  delete p.thumb;
  p.settings = { ...newProject().settings, ...(p.settings || {}) };
  for (const k of ["walls", "openings", "items", "rooms"]) if (!Array.isArray(p[k])) p[k] = [];
  app.project = p; app.sel = null; app.past = []; app.future = []; app.cur = JSON.stringify(p); app.wallsChanged();
  $("#home").hidden = true; $("#editor").hidden = false;
  $("#pname").textContent = p.name;
  await setMode("2d");
  setTool("select");
  app.editor.resize(); app.editor.fit();
  renderProps(); updateUndo();
  if (!EMBED) localStorage.setItem("ps-last", p.id);
}

/** A new plan from a JobScan scan (StructureKit Building JSON). */
export function projectFromScan(b, level = 0, name, info) {
  const conv = fromBuilding(b, level);
  const lv = conv.source.levels > 1 ? ` – Level ${level + 1}` : "";
  const p = newProject(((name || "Scanned plan") + lv).slice(0, 60));
  p.walls = conv.walls; p.openings = conv.openings; p.rooms = conv.rooms; p.items = [];
  p.settings = { ...p.settings, ...conv.settings };
  p.source = conv.source;
  if (conv.roof) p.roof = conv.roof;
  if (info) p.info = cleanInfo(info);
  return p;
}
const isScan = (raw) => raw && Array.isArray(raw.levels) && "alignAngle" in raw;
function cleanInfo(i) {
  const s = (x, n) => (typeof x === "string" ? x : "").slice(0, n);
  return { client: s(i.client, 120), address: s(i.address, 160), job: s(i.job, 120), brand: s(i.brand, 40) };
}
window.PlanStudioEmbed = {
  /** Save right now (the app calls this when it goes to the background). */
  flush() { clearTimeout(app.saveT); if (app.project) persist(app.project); return true; },
  /** Open a saved plan (JSON text or object); `info` = { job, client, address } for the title block. */
  open(json, info) {
    const raw = typeof json === "string" ? JSON.parse(json) : json;
    const p = cleanProject(raw);
    if (raw.id && typeof raw.id === "string") p.id = raw.id.slice(0, 40);
    if (info) p.info = cleanInfo(info);
    return openProject(p);
  },
  /** Turn a scan into a plan, open it and save it. */
  openScan(json, level = 0, name, info) {
    const b = typeof json === "string" ? JSON.parse(json) : json;
    const p = projectFromScan(b, level, name, info);
    persist(p);
    return openProject(p);
  },
};
async function goHome() {
  if (EMBED) {
    clearTimeout(app.saveT);
    if (app.project) await persist(app.project);
    if (app.viewer) app.viewer.hide();
    post({ type: "close" });
    return;
  }
  if (app.project) { clearTimeout(app.saveT); await store.put({ ...app.project, thumb: app.editor.thumbnail() }); }
  if (app.viewer) app.viewer.hide();
  app.project = null;
  localStorage.removeItem("ps-last");
  $("#editor").hidden = true; $("#home").hidden = false;
  renderHome();
}
async function renderHome() {
  const list = (await store.all()).sort((a, b) => b.updated - a.updated);
  const h = $("#plist");
  h.innerHTML = list.length ? list.map((p) => `<div class="pcard" data-id="${esc(p.id)}">
      ${typeof p.thumb === "string" && p.thumb.startsWith("data:image/png;base64,") ? `<img src="${esc(p.thumb)}" alt="">` : `<div class="noimg"></div>`}
      <div class="pmeta"><b>${esc(p.name)}</b><small>${esc(new Date(p.updated).toLocaleDateString())} · ${(p.walls || []).length} walls · ${(p.items || []).length} items</small></div>
      <button class="more" data-more="${esc(p.id)}" aria-label="More">⋯</button></div>`).join("")
    : `<div class="empty">No plans yet. Tap <b>New plan</b> to start one.</div>`;
  $$(".pcard", h).forEach((c) => c.onclick = async (e) => {
    if (e.target.closest("[data-more]")) return;
    openProject(await store.get(c.dataset.id));
  });
  $$("[data-more]", h).forEach((b) => b.onclick = () => projectMenu(list.find((p) => p.id === b.dataset.more)));
}
function projectMenu(p) {
  modal(`<h3>${esc(p.name)}</h3>
    <button class="wide" data-a="rename">Rename</button><button class="wide" data-a="dup">Duplicate</button>
    <button class="wide" data-a="export">Save a backup file</button><button class="wide danger" data-a="del">Delete plan</button>
    <button class="wide ghost" data-close>Cancel</button>`, (m) => {
    $$("[data-a]", m).forEach((b) => b.onclick = async () => {
      const a = b.dataset.a;
      if (a === "rename") { const n = prompt("Plan name", p.name); if (n && n.trim()) { p.name = n.trim().slice(0, 60); await store.put(p); } }
      if (a === "dup") { const c = { ...JSON.parse(JSON.stringify(p)), id: G.uid("p"), name: p.name + " copy", updated: Date.now() }; await store.put(c); }
      if (a === "export") { const { thumb, ...rest } = p; void thumb; await shareFile(new Blob([JSON.stringify(rest, null, 1)], { type: "application/json" }), `${p.name.replace(/[^\w\- ]+/g, "").trim() || "plan"}.planstudio.json`); }
      if (a === "del") { if (!confirm(`Delete "${p.name}"? This can't be undone.`)) return; await store.del(p.id); }
      closeModal(); renderHome();
    });
  });
}
function newPlanDialog() {
  modal(`<h3>New plan</h3><label>Name<input id="npName" value="My plan" maxlength="60"></label>
    <p class="muted">Start from:</p>
    <div class="tpl">${TEMPLATES.map((t, i) => `<button data-t="${i}"><b>${esc(t.name)}</b><small>${esc(t.desc)}</small></button>`).join("")}</div>
    <button class="wide ghost" data-close>Cancel</button>`, (m) => {
    $$("[data-t]", m).forEach((b) => b.onclick = async () => {
      const t = TEMPLATES[+b.dataset.t];
      const p = newProject($("#npName", m).value.trim().slice(0, 60) || t.name);
      closeModal();
      await openProject(p);
      t.build && t.build(app);
      app.past = []; app.cur = JSON.stringify(app.project); updateUndo();
      app.editor.fit();
      await store.put({ ...app.project, thumb: app.editor.thumbnail() });
    });
  });
}
/** Rebuild a plan from a backup file keeping only known fields with sane values (files can come from anywhere). */
function cleanProject(p) {
  const num = (x, d = 0) => (Number.isFinite(+x) && x !== null && x !== "" ? +x : d);
  const lim = (x, a, b, d) => G.clamp(num(x, d), a, b);
  const str = (x, n) => (typeof x === "string" ? x : "").slice(0, n);
  const pick = (list, id, d) => (list.some((x) => x.id === id) ? id : d);
  const id = (x, pre) => (typeof x === "string" && x ? x.slice(0, 40) : G.uid(pre));
  const pt = (q) => (q && Number.isFinite(q.x) && Number.isFinite(q.y) ? { x: q.x, y: q.y } : null);
  const out = newProject(str(p.name, 60).trim() || "Imported plan");
  const s = p.settings || {};
  out.settings = { wallHeight: lim(s.wallHeight, 60, 240, 96), wallThickness: lim(s.wallThickness, 2, 24, 4.5), wallColor: pick(WALL_COLORS, s.wallColor, "white"),
    floor: pick(FLOORS, s.floor, "oak"), snap: [1, 3, 6, 12].includes(+s.snap) ? +s.snap : 3, dims: s.dims !== false };
  out.walls = (Array.isArray(p.walls) ? p.walls : []).map((w) => w && ({ id: id(w.id, "w"), a: pt(w.a), b: pt(w.b), thickness: lim(w.thickness, 1, 24, 4.5), height: w.height ? lim(w.height, 24, 480, 96) : null }))
    .filter((w) => w && w.a && w.b);
  const walls = new Set(out.walls.map((w) => w.id));
  out.openings = (Array.isArray(p.openings) ? p.openings : []).filter((o) => o && BY_TYPE[o.type] && BY_TYPE[o.type].opening && walls.has(o.wall)).map((o) => ({
    id: id(o.id, "o"), type: o.type, kind: BY_TYPE[o.type].opening, wall: o.wall, pos: num(o.pos), width: lim(o.width, 6, 480, 32), height: lim(o.height, 6, 240, 80),
    sill: lim(o.sill, 0, 200, 0), hinge: o.hinge === -1 ? -1 : 1, side: o.side === -1 ? -1 : 1 }));
  out.items = (Array.isArray(p.items) ? p.items : []).filter((i) => i && BY_TYPE[i.type] && !BY_TYPE[i.type].opening && Number.isFinite(i.x) && Number.isFinite(i.y)).map((i) => {
    const d = BY_TYPE[i.type], it = makeItem(i.type, i.x, i.y, id(i.id, "i"));
    it.rot = ((num(i.rot) % 360) + 360) % 360; it.w = lim(i.w, 1, 1200, d.w); it.d = lim(i.d, 0.5, 1200, d.d); it.h = lim(i.h, 0, 600, d.h); it.elev = lim(i.elev, 0, 600, d.elev || 0);
    if (d.finish) it.finish = str(i.finish, 20) || d.finish;
    if (d.top) it.top = str(i.top, 20) || d.top;
    if (d.fabric) it.fabric = str(i.fabric, 20) || d.fabric;
    return it;
  });
  out.rooms = (Array.isArray(p.rooms) ? p.rooms : []).filter((r) => r && Number.isFinite(r.x) && Number.isFinite(r.y))
    .map((r) => ({ id: id(r.id, "r"), x: r.x, y: r.y, name: str(r.name, 40), floor: pick(FLOORS, r.floor, out.settings.floor), ...(r.note ? { note: str(r.note, 60) } : {}),
      ...(cleanCeiling(r.ceiling) ? { ceiling: cleanCeiling(r.ceiling) } : {}) }));
  if (p.info && typeof p.info === "object") out.info = cleanInfo(p.info);
  if (p.source && typeof p.source === "object" && p.source.kind === "scan") {
    const s = p.source;
    out.source = { kind: "scan", engine: str(s.engine, 20), level: num(s.level, 1), levels: num(s.levels, 1), stage: str(s.stage, 20),
      notes: (Array.isArray(s.notes) ? s.notes : []).slice(0, 12).map((n) => str(n, 240)) };
  }
  const roof = (Array.isArray(p.roof) ? p.roof : []).slice(0, 40).map((q) => {
    if (!q || ![q.gx, q.gy, q.h].every(Number.isFinite) || Math.abs(q.gx) > 10 || Math.abs(q.gy) > 10) return null;
    const outline = (Array.isArray(q.outline) ? q.outline : []).slice(0, 200).map(pt).filter(Boolean);
    return outline.length >= 3 ? { outline, gx: q.gx, gy: q.gy, h: q.h } : null;
  }).filter(Boolean);
  if (roof.length) out.roof = roof;
  return out;
}
/** A room's ceiling from a scan (see fromscan.js), checked: finite numbers in sane ranges, or nothing. */
function cleanCeiling(c) {
  if (!c || typeof c !== "object") return null;
  const n = (v, lo, hi) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
  const low = n(c.low, 48, 600), high = n(c.high, 48, 600);
  if (low == null || high == null || high < low) return null;
  const out = { kind: ["flat", "tray", "vault", "cathedral", "mixed"].includes(c.kind) ? c.kind : "flat", low, high };
  if (Array.isArray(c.tray)) {
    const t = c.tray.slice(0, 64).filter((p) => p && n(p.x, -1e5, 1e5) != null && n(p.y, -1e5, 1e5) != null).map((p) => ({ x: p.x, y: p.y }));
    if (t.length >= 3) out.tray = t;
  }
  if (Array.isArray(c.planes)) {
    const pl = c.planes.slice(0, 8).filter((q) => q && n(q.gx, -10, 10) != null && n(q.gy, -10, 10) != null && n(q.h, -1e5, 1e5) != null)
      .map((q) => ({ gx: q.gx, gy: q.gy, h: q.h }));
    if (pl.length) { out.planes = pl; if (n(c.flatTop, 48, 600) != null) out.flatTop = c.flatTop; }
  }
  return out;
}
async function importPlan(file) {
  try {
    if (file.size > 20e6) throw new Error("That file is too big to be a plan backup.");
    let raw;
    try { raw = JSON.parse(await file.text()); } catch (e) { throw new Error("This isn't a Plan Studio backup file."); }
    if (isScan(raw)) {
      const n = raw.levels.length;
      for (let i = 0; i < n; i++) await store.put(projectFromScan(raw, i, file.name.replace(/\.json$/i, "").replace(/[^\w\- ]+/g, " ").trim() || "Scanned plan"));
      toast(n > 1 ? `Made ${n} plans from the scan (one per level)` : "Made a plan from the scan"); renderHome();
      return;
    }
    if (!raw || !Array.isArray(raw.walls)) throw new Error("This isn't a Plan Studio backup file.");
    const p = cleanProject(raw);
    await store.put(p);
    toast(`Imported "${p.name}"`); renderHome();
  } catch (e) { toast(e.message, 5000); }
}
function settingsDialog() {
  const P = app.project, s = P.settings;
  modal(`<h3>Plan settings</h3>
    <label>Name<input id="sName" value="${esc(P.name)}" maxlength="60"></label>
    <div class="row">${ftin("wh", s.wallHeight, "Ceiling height (wall height)")}</div>
    <label>New walls<select id="sThick">${THICK.map(([t, n]) => `<option value="${t}" ${t === s.wallThickness ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <label>Wall paint<select id="sColor">${WALL_COLORS.map((c) => `<option value="${c.id}" ${c.id === s.wallColor ? "selected" : ""}>${c.name}</option>`).join("")}</select></label>
    <label>Snap walls to<select id="sSnap">${[1, 3, 6, 12].map((n) => `<option value="${n}" ${n === s.snap ? "selected" : ""}>${n}"</option>`).join("")}</select></label>
    <label class="check"><input type="checkbox" id="sDims" ${s.dims !== false ? "checked" : ""}> Show dimensions</label>
    <div class="acts"><button class="ghost" data-close>Cancel</button><button class="primary" id="sSave">Save</button></div>
    <hr><button class="wide" id="sExport">Save a backup file</button>`, (m) => {
    $("#sSave", m).onclick = () => {
      P.name = $("#sName", m).value.trim().slice(0, 60) || P.name; $("#pname").textContent = P.name;
      const wh = readFtIn(m, "wh"); if (wh >= 60) s.wallHeight = wh;
      s.wallThickness = parseFloat($("#sThick", m).value); s.wallColor = $("#sColor", m).value;
      s.snap = parseFloat($("#sSnap", m).value); s.dims = $("#sDims", m).checked;
      closeModal(); app.commit();
    };
    $("#sExport", m).onclick = () => shareFile(new Blob([JSON.stringify(P, null, 1)], { type: "application/json" }), `${P.name.replace(/[^\w\- ]+/g, "").trim() || "plan"}.planstudio.json`);
  });
}

// ---------------------------------------------------------------- templates
function putItem(a, type, x, y, rot = 0, extra = {}) {
  const it = { ...makeItem(type, x, y, G.uid("i")), rot, ...extra };
  a.project.items.push(it);
  return it;
}
function putOpening(a, type, wallIndex, pos, extra = {}) {
  const def = BY_TYPE[type], w = a.project.walls[wallIndex];
  a.project.openings.push({ id: G.uid("o"), type, kind: def.opening, wall: w.id, pos, width: def.w, height: def.h, sill: def.sill || 0, hinge: 1, side: 1, ...extra });
}
/** A rectangle of walls by INSIDE size; the inside top-left corner is (0,0). Walls are added top, right, bottom, left. */
function insideRoom(a, W, L, t = a.project.settings.wallThickness) {
  const h = t / 2;
  a.addRoomRect({ x: -h, y: -h }, { x: W + h, y: L + h });
  const room = { W, L, h };
  // put a library item with its back against one inside wall face; `at` = its center along that wall
  room.on = (type, side, at, extra = {}) => {
    const d = extra.d ?? BY_TYPE[type].d;
    const [x, y, rot] = { top: [at, d / 2, 0], bottom: [at, L - d / 2, 180], left: [d / 2, at, 270], right: [W - d / 2, at, 90] }[side];
    return putItem(a, type, x, y, rot, extra);
  };
  return room;
}
function setFloors(a, floor) { a.project.rooms = []; a.wallsChanged(); a.analysis(); a.project.rooms.forEach((r) => (r.floor = floor)); }
const TEMPLATES = [
  { name: "Blank", desc: "Draw your own walls", build: null },
  { name: "Bathroom 5' × 8'", desc: "Tub, toilet, vanity, door", build: (a) => {
    const R = insideRoom(a, 60, 96);
    R.on("tub", "top", 30);
    R.on("toilet", "left", 47);
    R.on("vanity", "left", 77, { w: 30 }); R.on("mirror", "left", 77, { w: 24 }); R.on("vanity_light", "left", 77);
    R.on("gfci", "left", 59); R.on("towel_bar", "right", 56); R.on("switch", "bottom", 12);
    putItem(a, "bath_fan", 46, 36); putItem(a, "recessed", 38, 76);
    putOpening(a, "door", 2, 20.25, { width: 28 });
    setFloors(a, "tile");
  } },
  { name: "Kitchen 14' × 12'", desc: "L-shaped cabinets, island, appliances", build: (a) => {
    const R = insideRoom(a, 168, 144);
    let x = 0;
    for (const [type, w] of [["pantry", 24], ["fridge", 36], ["base_cab", 15], ["range", 30], ["base_cab", 27]]) { R.on(type, "top", x + w / 2, { w }); x += w; }
    putItem(a, "corner_base", 150, 18, 0);
    let y = 36;
    for (const [type, w] of [["base_cab", 24], ["dishwasher", 24], ["sink_base", 36], ["base_cab", 24]]) { R.on(type, "right", y + w / 2, { w }); y += w; }
    R.on("wall_cab", "top", 67.5, { w: 15 }); R.on("micro_hood", "top", 90); R.on("wall_cab", "top", 118.5, { w: 27 }); R.on("wall_cab", "top", 150, { w: 36 });
    R.on("wall_cab", "right", 48, { w: 24 }); R.on("wall_cab", "right", 132, { w: 24 });
    R.on("gfci", "top", 118); R.on("gfci", "right", 72);
    putItem(a, "island", 74, 84, 0, { w: 60, d: 36 });
    for (const sx of [56, 74, 92]) putItem(a, "bar_stool", sx, 112);
    for (const [px, py] of [[34, 50], [118, 50], [34, 124], [118, 124]]) putItem(a, "recessed", px, py);
    putItem(a, "pendant", 62, 84); putItem(a, "pendant", 86, 84);
    putOpening(a, "cased", 2, 132.25); putOpening(a, "window", 1, 104.25, { width: 36, sill: 42, height: 36 });
    setFloors(a, "lvp");
  } },
  { name: "Bedroom 12' × 13'", desc: "Queen bed, closet, windows", build: (a) => {
    const R = insideRoom(a, 144, 156), h = R.h;
    a.addWall({ x: -h, y: 24 + h }, { x: 72 + h, y: 24 + h }); a.addWall({ x: 72 + h, y: 24 + h }, { x: 72 + h, y: -h });
    R.on("bed_queen", "bottom", 72); R.on("nightstand", "bottom", 27); R.on("nightstand", "bottom", 117);
    R.on("dresser", "right", 60); R.on("shelf", "top", 36, { w: 68 });
    putItem(a, "rug", 72, 108, 0, { w: 96, d: 72 });
    putItem(a, "fan", 72, 86); putItem(a, "recessed", 36, 12);
    R.on("switch", "top", 132); R.on("outlet", "bottom", 8); R.on("outlet", "left", 70);
    putOpening(a, "door", 0, 112.25, { width: 32 });
    putOpening(a, "bifold", 4, 38.25);
    putOpening(a, "window", 3, 58.25); putOpening(a, "window", 1, 122.25);
    setFloors(a, "carpet");
  } },
];

function segHitsRect(a, b, r) {
  const inside = (p) => p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
  if (inside(a) || inside(b)) return true;
  const c = [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];
  for (let i = 0; i < 4; i++) {
    const x = G.lineX(a, G.sub(b, a), c[i], G.sub(c[(i + 1) % 4], c[i]));
    if (x && x.t >= 0 && x.t <= 1 && x.u >= 0 && x.u <= 1) return true;
  }
  return false;
}

// ---------------------------------------------------------------- start up
function init() {
  app.editor = new PlanEditor($("#plan"), app);
  new ResizeObserver(() => document.documentElement.style.setProperty("--tbh", $("#toolbar").offsetHeight + "px")).observe($("#toolbar"));
  app.editor.app.onChainChange = updateWallbar;
  bindWallbarAdjust();
  $$('#wbLast [data-ft="lw"], #wbLast [data-in="lw"]').forEach((el) => el.addEventListener("change", () => {
    const v = readFtIn($("#wbLast"), "lw"), l = lastDrawnWall();
    if (!(v >= 2) || !l) return;
    const ch = app.editor.chain, id = l.w.id, end = l.end;
    if (RZ.resizeWall(app.project, id, v, end, { alone: true })) {
      const w = app.project.walls.find((x) => x.id === id);
      if (w) ch.pts[ch.pts.length - 1] = { ...w[end] };
      app.amend(); if (ch.marks) ch.marks[ch.marks.length - 1] = app.cur;
    }
    updateWallbar();
  }));
  $("#bHome").onclick = goHome;
  $("#bUndo").onclick = () => app.undo();
  $("#bRedo").onclick = () => app.redo();
  $("#bMenu").onclick = settingsDialog;
  $$("#modes button").forEach((b) => b.onclick = () => setMode(b.dataset.mode));
  $$("#toolbar [data-tool]").forEach((b) => b.onclick = () => setTool(b.dataset.tool));
  $("#tAdd").onclick = () => { setTool("select"); showLibrary($("#library").hidden); };
  $("#tFit").onclick = () => app.editor.fit();
  $("#wbDone").onclick = () => { app.editor.endChain(); updateWallbar(); };
  $$("#wallbar [data-dir]").forEach((b) => b.onclick = () => {
    const L = readFtIn($("#wallbar"), "wl");
    if (!(L >= 2)) return toast("Type the wall length first");
    app.editor.typedWall(L, +b.dataset.dir); updateWallbar();
  });
  $("#rbAdd").onclick = () => {
    const W = readFtIn($("#roombar"), "rw"), L = readFtIn($("#roombar"), "rl");
    if (!(W >= 24 && L >= 24)) return toast("Type the room's inside width and length");
    const P = app.project, t = P.settings.wallThickness, c = app.editor.centerPlan();
    const ow = W + t, ol = L + t;                                  // centerline size
    let x0 = Math.round(c.x - ow / 2), y0 = Math.round(c.y - ol / 2);
    const clear = (x, y) => !P.walls.some((w) => segHitsRect(w.a, w.b, { x0: x - 1, y0: y - 1, x1: x + ow + 1, y1: y + ol + 1 }));
    let note = "";
    if (!clear(x0, y0)) {                                          // no room there: attach it to the right side of the plan
      const xs = P.walls.flatMap((w) => [w.a.x, w.b.x]), ys = P.walls.flatMap((w) => [w.a.y, w.b.y]);
      x0 = Math.max(...xs); y0 = Math.min(...ys); note = "Added on the right side, sharing the wall.";
    }
    setTool("select");
    app.addRoomRect({ x: x0, y: y0 }, { x: x0 + ow, y: y0 + ol }, { select: true });
    app.editor.fit();
    if (note) toast(note);
  };
  $("#bNew").onclick = newPlanDialog;
  $("#bImport").onclick = () => $("#fImport").click();
  $("#fImport").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importPlan(f); };
  document.addEventListener("keydown", (e) => {
    if (!app.project || app.mode !== "2d" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? app.redo() : app.undo(); }
    else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      const ch = app.editor.chain;
      if (ch && ch.pts.length >= 2) app.undo();                           // drawing walls: take back the last one
      else if (ch) { app.editor.endChain(); }
      else app.deleteSel();
    }
    else if (e.key === "Escape") { if (app.editor.chain) { app.editor.endChain(); updateWallbar(); } else app.select(null); }
    else if (e.key.toLowerCase() === "r" && app.sel && app.sel.kind === "item") { const it = app.find(app.sel); it.rot = (it.rot + 90) % 360; app.commit(); }
  });
  if (EMBED) {
    document.body.classList.add("embed");
    $("#home").hidden = true;
    window.addEventListener("pagehide", () => { if (app.project) persist(app.project); });
    post({ type: "ready" });
    return;
  }
  window.addEventListener("pagehide", () => { if (app.project) store.put({ ...app.project, thumb: app.editor.thumbnail() }); });
  store.persist();
  const last = localStorage.getItem("ps-last");
  (last ? store.get(last) : Promise.resolve(null)).then((p) => (p ? openProject(p) : renderHome())).catch(() => renderHome());
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").then((reg) => {
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        nw && nw.addEventListener("statechange", () => { if (nw.state === "installed" && navigator.serviceWorker.controller) toast("Update ready — close and reopen the app to use it.", 6000); });
      });
    }).catch(() => {});
  }
}
init();
