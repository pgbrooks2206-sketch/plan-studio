// The 2D plan: drawing (shared by the editor and the printed sheet) and the touch/mouse editor.
import * as G from "./geom.js";
import * as RZ from "./resize.js";
import { BY_TYPE, drawSymbol } from "./catalog.js";

export const FLOOR_TINT = { oak: "#f1e6d3", walnut: "#e8dccb", lvp: "#ebebe8", tile: "#eef2f5", tile_dark: "#e1e5ea", carpet: "#ede8f1", concrete: "#e9e9e6" };

// ---------------------------------------------------------------- analysis (rooms etc., cached per wall change)
export function analyze(P) {
  const { rooms, outer } = G.findRooms(P.walls);
  const ext = G.wallExtensions(P.walls);
  const used = new Set();
  for (const r of rooms) {
    let m = P.rooms.find((x) => !used.has(x.id) && G.pointInPoly(x, r.inner));
    if (!m) { m = { id: G.uid("r"), x: r.label.x, y: r.label.y, name: "", floor: P.settings.floor || "oak" }; P.rooms.push(m); }
    used.add(m.id);
    r.meta = m;
    if (!G.pointInPoly(m, r.inner)) { m.x = r.label.x; m.y = r.label.y; }
  }
  P.rooms = P.rooms.filter((m) => used.has(m.id));
  rooms.forEach((r) => { r.name = r.meta.name || guessName(P, r); });
  return { rooms, outer, ext };
}

/** A sensible room name from what's in it (used until the user names it). */
export function guessName(P, r) {
  const has = (...t) => P.items.some((it) => t.includes(it.type) && G.pointInPoly(it, r.inner));
  if (has("toilet", "tub", "shower", "tub_free")) return r.area < 144 * 45 ? "Bath" : "Primary Bath";
  if (has("range", "fridge", "sink_base", "dishwasher")) return "Kitchen";
  if (has("bed_queen", "bed_king", "bed_twin")) return "Bedroom";
  if (has("washer", "dryer")) return "Laundry";
  if (has("sofa", "loveseat", "tv_stand")) return "Living";
  if (has("dining_table", "round_table")) return "Dining";
  if (has("shelf") && r.area < 144 * 40) return "Closet";
  if (has("water_heater")) return "Utility";
  return "Room";
}

// ---------------------------------------------------------------- drawing
const STYLE = {
  edit: { wall: "#454b54", wallSel: "#1d6fd8", ink: "#1d232b", fill: "#ffffff", dim: "#2f6db0", text: "#1d232b", door: "#1d232b" },
  print: { wall: "#262626", wallSel: "#262626", ink: "#111111", fill: "#ffffff", dim: "#111111", text: "#111111", door: "#111111" },
};

function poly(ctx, pts) { ctx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y); ctx.closePath(); }

/** Text that stays a constant size on screen, upright, with a white backing. */
function label(ctx, k, s, p, { px = 12, ang = 0, color = "#222", weight = 600, bg = "rgba(255,255,255,0.86)", align = "center" } = {}) {
  ctx.save();
  ctx.translate(p.x, p.y);
  let a = ang;
  if (a > Math.PI / 2 + 1e-3 || a < -Math.PI / 2 + 1e-3) a += Math.PI;
  ctx.rotate(a);
  ctx.font = `${weight} ${px * k}px -apple-system, system-ui, sans-serif`;
  ctx.textAlign = align; ctx.textBaseline = "middle";
  const lines = String(s).split("\n");
  if (bg) {
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 6 * k, h = lines.length * px * 1.2 * k + 2 * k;
    ctx.fillStyle = bg;
    const x0 = align === "center" ? -w / 2 : align === "left" ? -3 * k : -w + 3 * k;
    ctx.fillRect(x0, -h / 2, w, h);
  }
  ctx.fillStyle = color;
  lines.forEach((l, i) => ctx.fillText(l, 0, (i - (lines.length - 1) / 2) * px * 1.2 * k));
  ctx.restore();
}

/** A dimension line from a to b, offset by `off` (plan inches) along n, with ticks and the length. */
export function dimLine(ctx, k, a, b, n, off, color, { text, px = 11, ext = true } = {}) {
  const A = G.add(a, G.mul(n, off)), B = G.add(b, G.mul(n, off));
  const L = G.dist(a, b);
  if (L / k < 28) return;
  ctx.strokeStyle = color; ctx.lineWidth = 0.9 * k;
  ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y);
  if (ext) {
    const e = G.mul(n, Math.sign(off) * 4 * k);
    ctx.moveTo(a.x + n.x * off * 0.25, a.y + n.y * off * 0.25); ctx.lineTo(A.x + e.x, A.y + e.y);
    ctx.moveTo(b.x + n.x * off * 0.25, b.y + n.y * off * 0.25); ctx.lineTo(B.x + e.x, B.y + e.y);
  }
  // architectural ticks
  const d = G.unit(G.sub(b, a)), t = G.mul(G.unit(G.add(d, n)), 4 * k);
  for (const p of [A, B]) { ctx.moveTo(p.x - t.x, p.y - t.y); ctx.lineTo(p.x + t.x, p.y + t.y); }
  ctx.stroke();
  label(ctx, k, text ?? G.fmt(L), G.lerp(A, B, 0.5), { px, ang: Math.atan2(d.y, d.x), color, weight: 600 });
}

function mergedEdges(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (G.dist(a, b) < 0.5) continue;
    const last = out[out.length - 1];
    if (last && Math.abs(G.cross(G.unit(G.sub(last.b, last.a)), G.unit(G.sub(b, a)))) < 1e-3 && G.dot(G.sub(last.b, last.a), G.sub(b, a)) > 0) last.b = b;
    else out.push({ a, b });
  }
  if (out.length > 1) {
    const f = out[0], l = out[out.length - 1];
    if (Math.abs(G.cross(G.unit(G.sub(l.b, l.a)), G.unit(G.sub(f.b, f.a)))) < 1e-3 && G.dot(G.sub(l.b, l.a), G.sub(f.b, f.a)) > 0) { f.a = l.a; out.pop(); }
  }
  return out;
}

/** Door/window symbol in a wall gap. */
export function drawOpening(ctx, k, w, o, st, { sel = false, tag = null } = {}) {
  const d = G.wallDir(w), n = G.perp(d), h = w.thickness / 2;
  const s0 = o.pos - o.width / 2, s1 = o.pos + o.width / 2;
  const P = (s, off) => G.add(G.add(w.a, G.mul(d, s)), G.mul(n, off));
  const ink = sel ? "#1d6fd8" : st.door;
  ctx.strokeStyle = ink; ctx.fillStyle = st.fill;
  ctx.lineWidth = 1 * k;
  // jambs
  ctx.beginPath();
  for (const s of [s0, s1]) { const a = P(s, h), b = P(s, -h); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
  ctx.stroke();
  const side = o.side || 1;                         // which face the door swings to
  const hingeAtStart = (o.hinge || 1) > 0;
  const kind = o.kind;
  ctx.lineWidth = 1.1 * k;
  if (kind === "window") {
    ctx.beginPath();
    for (const off of [h, -h]) { const a = P(s0, off), b = P(s1, off); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    for (const off of [1, -1]) { const a = P(s0, off), b = P(s1, off); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.stroke();
  } else if (kind === "door" || kind === "double") {
    const leaves = kind === "double" ? [[s0, 1, o.width / 2], [s1, -1, o.width / 2]] : [[hingeAtStart ? s0 : s1, hingeAtStart ? 1 : -1, o.width]];
    for (const [s, dir, r] of leaves) {
      const hinge = P(s, side * h);
      const tip = G.add(hinge, G.mul(n, side * r));
      ctx.beginPath(); ctx.moveTo(hinge.x, hinge.y); ctx.lineTo(tip.x, tip.y); ctx.lineWidth = 1.6 * k; ctx.stroke();
      const a0 = Math.atan2(n.y * side, n.x * side), a1 = Math.atan2(d.y * dir, d.x * dir);
      let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
      ctx.beginPath(); ctx.arc(hinge.x, hinge.y, r, a0, a1, da < 0); ctx.lineWidth = 0.8 * k; ctx.stroke();
    }
  } else if (kind === "pocket") {
    ctx.save(); ctx.setLineDash([5 * k, 3 * k]);
    const a = P(hingeAtStart ? s0 - o.width : s1 + o.width, 0), b = P(hingeAtStart ? s0 : s1, 0);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore();
    const c = P(hingeAtStart ? s0 + 2 : s1 - 2, 0), e = P(hingeAtStart ? s0 : s1, 0);
    ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(e.x, e.y); ctx.lineWidth = 2 * k; ctx.stroke();
  } else if (kind === "barn") {
    const off = side * (h + 2);
    ctx.beginPath(); poly(ctx, [P(s0 - 2, off), P(s1 + 2, off), P(s1 + 2, off + side * 1.5), P(s0 - 2, off + side * 1.5)]); ctx.fill(); ctx.stroke();
    ctx.save(); ctx.setLineDash([5 * k, 3 * k]);
    const a = P(s1 + 2, off + side * 0.75), b = P(s1 + 2 + o.width, off + side * 0.75);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); ctx.restore();
  } else if (kind === "slider") {
    const m = (s0 + s1) / 2;
    for (const [a, b, off] of [[s0, m + 2, 1.2], [m - 2, s1, -1.2]]) {
      ctx.beginPath(); poly(ctx, [P(a, off + 0.8), P(b, off + 0.8), P(b, off - 0.8), P(a, off - 0.8)]); ctx.fill(); ctx.stroke();
    }
    ctx.beginPath();
    for (const off of [h, -h]) { const a = P(s0, off), b = P(s1, off); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); }
    ctx.lineWidth = 0.6 * k; ctx.stroke();
  } else if (kind === "bifold") {
    const m = (s0 + s1) / 2, q = o.width / 4, z = side * Math.min(q * 0.75, 7);
    ctx.beginPath();
    for (const [a, sg] of [[s0, 1], [s1, -1]]) {
      const p0 = P(a, side * h), p1 = G.add(P(a + sg * q, side * h), G.mul(n, z)), p2 = P(a + sg * 2 * q, side * h);
      ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
    }
    void m; ctx.stroke();
  } else if (kind === "garage") {
    ctx.save(); ctx.setLineDash([8 * k, 4 * k]);
    ctx.beginPath(); poly(ctx, [P(s0, side * h), P(s1, side * h), P(s1, side * (h + 14)), P(s0, side * (h + 14))]); ctx.stroke(); ctx.restore();
    const a = P(s0, 0), b = P(s1, 0); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineWidth = 2 * k; ctx.stroke();
  }
  if (tag) {
    const c = P(o.pos, -side * (h + 14 * k + 6));
    ctx.save();
    ctx.beginPath(); ctx.arc(c.x, c.y, 8 * k, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill(); ctx.lineWidth = 0.9 * k; ctx.strokeStyle = st.ink; ctx.stroke();
    ctx.restore();
    label(ctx, k, tag, c, { px: 8.5, color: st.ink, bg: null, weight: 700 });
  }
}

/** Draws the whole plan. ctx must already map plan inches to the screen. k = inches per screen pixel. */
export function drawPlan(ctx, P, A, k, opts = {}) {
  const st = STYLE[opts.style || "edit"];
  const sel = opts.sel || null;
  const print = opts.style === "print";
  // floors
  for (const r of A.rooms) {
    ctx.beginPath(); poly(ctx, r.inner);
    ctx.fillStyle = print ? "#ffffff" : (FLOOR_TINT[r.meta.floor] || "#f3f3f1");
    ctx.fill();
    if (!print && sel && sel.kind === "room" && sel.id === r.meta.id) { ctx.lineWidth = 3 * k; ctx.strokeStyle = "#1d6fd8"; ctx.stroke(); }
  }
  // items: rugs, floor, wall-hung, then ceiling on top (dashed-ish)
  const order = { floor: 1, wall: 2, ceiling: 3 };
  const items = [...P.items].sort((a, b) => (a.type === "rug" ? 0 : order[BY_TYPE[a.type]?.mount] || 1) - (b.type === "rug" ? 0 : order[BY_TYPE[b.type]?.mount] || 1));
  for (const it of items) {
    if (!BY_TYPE[it.type]) continue;
    if (opts.hideItem && opts.hideItem === it.id) continue;
    ctx.save();
    ctx.translate(it.x, it.y); ctx.rotate(it.rot * Math.PI / 180);
    const ceiling = BY_TYPE[it.type].mount === "ceiling";
    if (ceiling && !print) ctx.globalAlpha = 0.9;
    const isSel = sel && sel.kind === "item" && sel.id === it.id;
    drawSymbol(ctx, it, k, { ink: isSel ? "#1d6fd8" : st.ink, fill: st.fill });
    if (isSel) { ctx.lineWidth = 2 * k; ctx.strokeStyle = "#1d6fd8"; ctx.setLineDash([5 * k, 3 * k]); ctx.strokeRect(-it.w / 2 - 2, -it.d / 2 - 2, it.w + 4, it.d + 4); }
    ctx.restore();
  }
  // walls (all solid stretches filled together so corners merge)
  ctx.beginPath();
  for (const w of P.walls) for (const s of G.wallSolids(w, P.openings, A.ext)) poly(ctx, G.wallRect(w, s.s0, s.s1));
  ctx.fillStyle = st.wall; ctx.fill("nonzero");
  if (!print && sel && sel.kind === "wall") {
    const w = P.walls.find((x) => x.id === sel.id);
    if (w) {
      ctx.beginPath();
      for (const s of G.wallSolids(w, P.openings, A.ext)) poly(ctx, G.wallRect(w, s.s0, s.s1));
      ctx.fillStyle = st.wallSel; ctx.fill();
    }
  }
  // doors and windows
  for (const o of P.openings) {
    const w = P.walls.find((x) => x.id === o.wall);
    if (!w) continue;
    drawOpening(ctx, k, w, o, st, { sel: !print && sel && sel.kind === "opening" && sel.id === o.id, tag: opts.tags ? opts.tags.get(o.id) : null });
  }
  // dimensions
  if (opts.dims !== false) drawDims(ctx, P, A, k, st, opts);
  // ceilings from a scan, dashed (as on a reflected ceiling plan): a tray's raised part with its height, and the
  // lines where sloped parts meet (a ridge) with the height there
  for (const r of A.rooms) {
    const c = G.roomCeiling(r.meta.ceiling, r.inner);
    if (!c) continue;
    const creases = G.ceilingCreases(c, r.inner);
    if (!c.tray && !creases.length) continue;
    ctx.save();
    ctx.beginPath();
    if (c.tray) poly(ctx, c.tray);
    for (const e of creases) { ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); }
    ctx.setLineDash([9 * k, 6 * k]); ctx.lineWidth = 1.3 * k; ctx.strokeStyle = st.dim; ctx.stroke();
    ctx.restore();
    const tag = { px: print ? 8 : 10, color: st.dim, bg: print ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.75)", weight: 600 };
    if (c.tray) {
      const ys = c.tray.map((q) => q.y), xs = c.tray.map((q) => q.x), top = Math.min(...ys);
      label(ctx, k, `${G.fmt(c.high, 2)} CLG`, { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: top + 12 * k }, tag);
    }
    const longest = creases.reduce((m, e) => (!m || G.dist(e.a, e.b) > G.dist(m.a, m.b) ? e : m), null);
    if (longest) {
      const m = G.lerp(longest.a, longest.b, 0.35), d = G.sub(longest.b, longest.a);
      label(ctx, k, `${G.fmt(G.ceilingAt(c, m, 0), 2)}`, m, { ...tag, ang: Math.atan2(d.y, d.x) });
    }
  }
  // room names
  for (const r of A.rooms) {
    const lines = [r.name.toUpperCase(), `${Math.round(G.sqft(r.area))} sq ft`];
    const e = G.innerEdges(r);
    if (e.length === 4) lines.push(`${G.fmt(Math.max(e[0].len, e[1].len), 2)} × ${G.fmt(Math.min(e[0].len, e[1].len), 2)}`);
    if (r.meta.note) lines.push(r.meta.note);
    label(ctx, k, lines.join("\n"), r.meta, { px: print ? 10 : 12, color: st.text, bg: print ? "rgba(255,255,255,0.9)" : "rgba(255,255,255,0.75)", weight: 700 });
  }
  // the selected wall's ends
  if (!print && sel && sel.kind === "wall") {
    const w = P.walls.find((x) => x.id === sel.id);
    if (w) for (const e of ["a", "b"]) {
      const p = w[e], moving = (sel.end || "b") === e;
      ctx.beginPath(); ctx.arc(p.x, p.y, 9 * k, 0, Math.PI * 2);
      ctx.fillStyle = moving ? "#1d6fd8" : "#fff"; ctx.fill(); ctx.lineWidth = 2.5 * k; ctx.strokeStyle = moving ? "#fff" : "#1d6fd8"; ctx.stroke();
      if (moving) { const d = G.unit(G.sub(p, w[e === "a" ? "b" : "a"])); arrow(ctx, k, G.add(p, G.mul(d, 13 * k)), d); }
    }
  }
  // the selected room's sides that move when its size changes
  if (!print && sel && sel.kind === "room") {
    const r = A.rooms.find((x) => x.meta.id === sel.id);
    if (r) {
      const f = RZ.roomFrame(r);
      for (const [axis, sign, u] of [["x", sel.sx || 1, f.ax], ["y", sel.sy || 1, f.ay]]) {
        const side = RZ.roomSide(r, axis, sign), d = G.mul(u, sign);
        ctx.beginPath();
        for (const e of side) { ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); }
        ctx.lineWidth = 5 * k; ctx.strokeStyle = "#1d6fd8"; ctx.lineCap = "round"; ctx.stroke(); ctx.lineCap = "butt";
        const longest = side.reduce((m, e) => (!m || G.dist(e.a, e.b) > G.dist(m.a, m.b) ? e : m), null);
        if (longest) arrow(ctx, k, G.add(G.lerp(longest.a, longest.b, 0.5), G.mul(d, -14 * k)), d);
      }
    }
  }
}

/** A small filled arrow at p pointing along d (screen-sized). */
function arrow(ctx, k, p, d) {
  const n = G.perp(d), s = 7 * k;
  ctx.beginPath();
  ctx.moveTo(p.x + d.x * s, p.y + d.y * s);
  ctx.lineTo(p.x - d.x * s * 0.6 + n.x * s * 0.8, p.y - d.y * s * 0.6 + n.y * s * 0.8);
  ctx.lineTo(p.x - d.x * s * 0.6 - n.x * s * 0.8, p.y - d.y * s * 0.6 - n.y * s * 0.8);
  ctx.closePath(); ctx.fillStyle = "#1d6fd8"; ctx.fill();
}

function drawDims(ctx, P, A, k, st, opts) {
  const print = opts.style === "print";
  // inside each room: one dimension per wall face
  for (const r of A.rooms) {
    for (const e of G.innerEdges(r)) {
      if (e.len < 18) continue;
      const d = G.unit(G.sub(e.b, e.a));
      let n = G.perp(d);
      if (!G.pointInPoly(G.add(G.lerp(e.a, e.b, 0.5), G.mul(n, 2)), r.inner)) n = G.mul(n, -1);
      dimLine(ctx, k, e.a, e.b, n, (print ? 12 : 16) * k, st.dim, { px: print ? 8.5 : 11, ext: false });
    }
  }
  // outside: the overall face lengths of the building
  for (const o of A.outer) {
    const pts = o.outline;
    for (const e of mergedEdges(pts)) {
      const d = G.unit(G.sub(e.b, e.a));
      let n = G.perp(d);
      if (G.pointInPoly(G.add(G.lerp(e.a, e.b, 0.5), G.mul(n, 2)), pts)) n = G.mul(n, -1);
      dimLine(ctx, k, e.a, e.b, n, (print ? 22 : 30) * k, st.dim, { px: print ? 9 : 11.5 });
    }
  }
  // free-standing walls that aren't part of any room
  const inRoom = new Set(A.rooms.flatMap((r) => r.edges.map((e) => e.wall.id)));
  for (const w of P.walls) if (!inRoom.has(w.id)) dimLine(ctx, k, w.a, w.b, G.perp(G.wallDir(w)), (w.thickness / 2) + 14 * k, st.dim, { px: print ? 8.5 : 11 });
}

// ---------------------------------------------------------------- the editor
export class PlanEditor {
  constructor(canvas, app) {
    this.cv = canvas; this.ctx = canvas.getContext("2d"); this.app = app;
    this.view = { cx: 120, cy: 100, s: 2 };          // plan point at the screen center, pixels per inch
    this.tool = "select";
    this.ptrs = new Map();
    this.chain = null;                                  // wall drawing: { pts: [...], marks: [undo state each corner was made in] }
    this.cursor = null;
    this.rect = null;                                   // room drawing preview
    this.ghost = null;                                  // dragging from the library
    this.guides = [];
    this.dpr = 1;
    const on = (t, f) => canvas.addEventListener(t, f, { passive: false });
    on("pointerdown", (e) => this.down(e)); on("pointermove", (e) => this.move(e));
    on("pointerup", (e) => this.up(e)); on("pointercancel", (e) => this.up(e, true));
    on("wheel", (e) => { e.preventDefault(); const f = Math.exp(-e.deltaY * 0.0015); this.zoomAt(this.sp(e), f); });
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  get P() { return this.app.project; }
  get A() { return this.app.analysis(); }
  get k() { return 1 / this.view.s; }

  resize() {
    const r = this.cv.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (this.H && r.height && Math.abs(r.height - this.H) > 1) this.view.cy += (r.height - this.H) / (2 * this.view.s);   // keep the top edge still
    this.W = r.width; this.H = r.height;
    this.cv.width = Math.max(1, Math.round(r.width * this.dpr)); this.cv.height = Math.max(1, Math.round(r.height * this.dpr));
    this.draw();
  }

  // coordinates
  sp(e) { const r = this.cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  toPlan(s) { return { x: (s.x - this.W / 2) / this.view.s + this.view.cx, y: (s.y - this.H / 2) / this.view.s + this.view.cy }; }
  toScreen(p) { return { x: (p.x - this.view.cx) * this.view.s + this.W / 2, y: (p.y - this.view.cy) * this.view.s + this.H / 2 }; }
  zoomAt(s, f) {
    const before = this.toPlan(s);
    this.view.s = G.clamp(this.view.s * f, 0.08, 40);
    const after = this.toPlan(s);
    this.view.cx += before.x - after.x; this.view.cy += before.y - after.y;
    this.draw();
  }
  centerPlan() { return { x: this.view.cx, y: this.view.cy }; }
  /** Pan so plan point p is on screen (e.g. the selection after the properties panel opens). */
  ensureVisible(p) {
    if (!p || !this.W) return;
    const s = this.toScreen(p), m = 40;
    if (s.x < m || s.x > this.W - m || s.y < m || s.y > this.H - m) { this.view.cx = p.x; this.view.cy = p.y; this.draw(); }
  }

  fit() {
    const pts = [...this.P.walls.flatMap((w) => [w.a, w.b]), ...this.P.items.map((i) => ({ x: i.x, y: i.y }))];
    if (!pts.length) { this.view = { cx: 120, cy: 100, s: Math.min(this.W, this.H) / 360 }; this.draw(); return; }
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const pad = 58;
    this.view.cx = (x0 + x1) / 2; this.view.cy = (y0 + y1) / 2;
    this.view.s = G.clamp(Math.min((this.W - pad * 2) / Math.max(48, x1 - x0), (this.H - pad * 2) / Math.max(48, y1 - y0)), 0.08, 12);
    this.draw();
  }

  setTool(t) {
    if (this.tool === "wall" && t !== "wall") this.endChain();
    this.tool = t; this.chain = null; this.cursor = null; this.rect = null;
    this.draw();
  }

  // ------------------------------------------------------------ drawing
  draw() {
    if (!this.W) return;
    const c = this.ctx, s = this.view.s, dpr = this.dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = "#fbfbfa"; c.fillRect(0, 0, this.W, this.H);
    c.setTransform(dpr * s, 0, 0, dpr * s, dpr * (this.W / 2 - this.view.cx * s), dpr * (this.H / 2 - this.view.cy * s));
    this.drawGrid();
    const k = this.k;
    drawPlan(c, this.P, this.A, k, { style: "edit", sel: this.app.sel, dims: this.app.project.settings.dims !== false });
    // overlays
    if (this.guides.length) {
      c.save(); c.setLineDash([4 * k, 4 * k]); c.strokeStyle = "#e0457b"; c.lineWidth = 1 * k;
      for (const g of this.guides) { c.beginPath(); c.moveTo(g.a.x, g.a.y); c.lineTo(g.b.x, g.b.y); c.stroke(); }
      c.restore();
    }
    if (this.tool === "wall" && this.chain) {
      const pts = this.chain.pts;
      const last = pts[pts.length - 1];
      for (const p of pts) { c.beginPath(); c.arc(p.x, p.y, 5 * k, 0, Math.PI * 2); c.fillStyle = "#1d6fd8"; c.fill(); }
      if (this.cursor && G.dist(this.cursor, last) > 0.5) {
        const t = this.P.settings.wallThickness;
        const w = { a: last, b: this.cursor, thickness: t };
        c.beginPath(); poly(c, G.wallRect(w, 0, G.wallLen(w))); c.fillStyle = "rgba(29,111,216,0.45)"; c.fill();
        dimLine(c, k, last, this.cursor, G.perp(G.wallDir(w)), t / 2 + 16 * k, "#1d6fd8", { px: 13 });
      }
    }
    if (this.tool === "wall" && this.cursor && !this.chain) {
      c.beginPath(); c.arc(this.cursor.x, this.cursor.y, 6 * k, 0, Math.PI * 2); c.strokeStyle = "#1d6fd8"; c.lineWidth = 2 * k; c.stroke();
    }
    if (this.rect) {
      const { a, b } = this.rect;
      c.save(); c.setLineDash([6 * k, 4 * k]); c.strokeStyle = "#1d6fd8"; c.lineWidth = 2 * k;
      c.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); c.restore();
      label(c, k, `${G.fmt(Math.abs(b.x - a.x), 2)} × ${G.fmt(Math.abs(b.y - a.y), 2)}`, G.lerp(a, b, 0.5), { px: 14, color: "#1d6fd8" });
    }
    if (this.ghost) {
      const g = this.ghost;
      c.save(); c.globalAlpha = 0.75;
      if (g.opening) {
        if (g.wall) drawOpening(c, k, g.wall, g.opening, STYLE.edit, { sel: true });
        else { c.translate(g.p.x, g.p.y); c.strokeStyle = "#1d6fd8"; c.lineWidth = 2 * k; c.strokeRect(-g.opening.width / 2, -3, g.opening.width, 6); }
      } else {
        c.translate(g.item.x, g.item.y); c.rotate(g.item.rot * Math.PI / 180);
        drawSymbol(c, g.item, k, { ink: "#1d6fd8", fill: "#ffffff" });
      }
      c.restore();
    }
  }

  drawGrid() {
    const c = this.ctx, k = this.k;
    const tl = this.toPlan({ x: 0, y: 0 }), br = this.toPlan({ x: this.W, y: this.H });
    const step = this.view.s * 12 >= 7 ? 12 : this.view.s * 60 >= 7 ? 60 : 240;
    c.lineWidth = 1 * k;
    for (const [st, col] of [[step, "#eceeef"], [step * 5, "#dadee2"]]) {
      c.beginPath();
      for (let x = Math.floor(tl.x / st) * st; x <= br.x; x += st) { c.moveTo(x, tl.y); c.lineTo(x, br.y); }
      for (let y = Math.floor(tl.y / st) * st; y <= br.y; y += st) { c.moveTo(tl.x, y); c.lineTo(br.x, y); }
      c.strokeStyle = col; c.stroke();
    }
  }

  // ------------------------------------------------------------ snapping
  /** Snap a plan point for wall drawing: wall ends, onto walls, square to `from`, alignment, grid. */
  snapPoint(p, from) {
    const k = this.k, P = this.P, snap = P.settings.snap || 3;
    this.guides = [];
    const ends = P.walls.flatMap((w) => [w.a, w.b]);
    if (this.chain) ends.push(...this.chain.pts);
    let best = null, bd = 16 * k;
    for (const q of ends) { const d = G.dist(p, q); if (d < bd) { bd = d; best = q; } }
    if (best) return { x: best.x, y: best.y, hard: true };
    let q = { ...p };
    if (from) {
      const v = G.sub(p, from), L = G.len(v);
      if (L > 1e-6) {
        let ang = Math.atan2(v.y, v.x) * 180 / Math.PI;
        const s45 = Math.round(ang / 45) * 45;
        if (Math.abs(ang - s45) < 7) ang = s45;
        const dir = { x: Math.cos(ang * Math.PI / 180), y: Math.sin(ang * Math.PI / 180) };
        // meet an existing wall along this direction
        for (const w of P.walls) {
          const x = G.lineX(from, dir, w.a, G.sub(w.b, w.a));
          if (x && x.u >= -1e-3 && x.u <= 1 + 1e-3 && x.t > 1) {
            const hit = G.add(from, G.mul(dir, x.t));
            if (G.dist(hit, p) < 12 * k) return { ...hit, hard: true };
          }
        }
        const Ls = Math.max(RZ.STEP, RZ.q(L));                    // lengths go in ¼" steps
        q = G.add(from, G.mul(dir, Ls));
        // running level or plumb: line the end up with other wall ends (squares rooms up)
        const level = Math.abs(dir.y) < 1e-6, plumb = Math.abs(dir.x) < 1e-6;
        if (level || plumb) {
          for (const e of ends) {
            if (G.dist(e, from) < 1) continue;
            if (level && Math.abs(q.x - e.x) < 10 * k) { q = { x: e.x, y: q.y }; this.guides.push({ a: e, b: q }); break; }
            if (plumb && Math.abs(q.y - e.y) < 10 * k) { q = { x: q.x, y: e.y }; this.guides.push({ a: e, b: q }); break; }
          }
        }
        return q;
      }
    }
    // onto a wall
    for (const w of P.walls) { const n = G.nearestOnSeg(p, w.a, w.b); if (n.d < 12 * k) return { ...n.p, hard: true }; }
    return { x: Math.round(q.x / snap) * snap, y: Math.round(q.y / snap) * snap };
  }

  /** The far corner of a room being dragged out: onto walls/corners if close, else ¼" steps from the first corner. */
  roomCorner(p) {
    const q = this.snapPoint(p, null), a = this.rect.a;
    return q.hard ? q : { x: a.x + RZ.q(p.x - a.x), y: a.y + RZ.q(p.y - a.y) };
  }

  /** Put an item flush against the nearest wall face (back to the wall), if one is close. */
  snapItem(it) {
    const def = BY_TYPE[it.type];
    if (!def || def.snap !== "wall") return null;
    const reach = def.mount === "wall" ? 30 : 16;
    let best = null;
    for (const w of this.P.walls) {
      const d = G.wallDir(w), n = G.perp(d), L = G.wallLen(w);
      for (const sgn of [1, -1]) {
        const nn = G.mul(n, sgn);
        const face = G.add(w.a, G.mul(nn, w.thickness / 2));
        const rel = G.sub(it, face);
        const s = G.dot(rel, d), off = G.dot(rel, nn);
        if (s < -it.w / 2 + 3 || s > L + it.w / 2 - 3 || off < -3) continue;
        const depth = def.mount === "wall" ? it.d / 2 : it.d / 2;
        const gap = Math.abs(off - depth);
        if (gap < reach && (!best || gap < best.gap)) best = { w, nn, d, s, L, gap, face };
      }
    }
    if (!best) return null;
    const { nn, d, L, face } = best;
    let s = best.s;
    if (L >= it.w) s = G.clamp(s, it.w / 2, L - it.w / 2);
    it.rot = Math.round(Math.atan2(-nn.x, nn.y) * 180 / Math.PI * 100) / 100;
    const c = G.add(G.add(face, G.mul(d, s)), G.mul(nn, it.d / 2));
    it.x = c.x; it.y = c.y;
    // butt up against a neighbor on the same wall (cabinet runs)
    for (const o of this.P.items) {
      if (o.id === it.id || Math.abs(((o.rot - it.rot) % 360 + 540) % 360 - 180) > 1) continue;     // same facing only
      const od = BY_TYPE[o.type];
      if (!od || od.mount !== def.mount) continue;
      const rel = G.sub(o, it), along = G.dot(rel, d), across = G.dot(rel, nn);
      if (Math.abs(across - (o.d - it.d) / 2) > 1.5) continue;
      const need = (o.w + it.w) / 2;
      if (Math.abs(Math.abs(along) - need) < 4) {
        const shift = (Math.abs(along) - need) * Math.sign(along);
        it.x += d.x * shift; it.y += d.y * shift;
        break;
      }
    }
    return best.w;
  }

  /** Where an opening would go if dropped near plan point p: { wall, pos } or null. */
  openingSpot(p, width, ignoreId) {
    let best = null;
    for (const w of this.P.walls) {
      const n = G.nearestOnSeg(p, w.a, w.b), L = G.wallLen(w);
      if (L < width + 2) continue;
      if (n.d < Math.max(30, 40 * this.k) && (!best || n.d < best.d)) {
        let pos = Math.round(n.t * L);
        pos = G.clamp(pos, width / 2 + 1, L - width / 2 - 1);
        best = { wall: w, pos, d: n.d };
      }
    }
    void ignoreId;
    return best;
  }

  // ------------------------------------------------------------ hit testing
  hit(s) {
    const p = this.toPlan(s), k = this.k, P = this.P, sel = this.app.sel;
    if (sel && sel.kind === "wall") {
      const w = P.walls.find((x) => x.id === sel.id);
      if (w) for (const end of ["a", "b"]) if (G.dist(p, w[end]) < 18 * k) return { kind: "wallEnd", id: w.id, end };
    }
    for (const o of P.openings) {
      const w = P.walls.find((x) => x.id === o.wall);
      if (!w) continue;
      const rel = G.sub(p, w.a), d = G.wallDir(w), along = G.dot(rel, d), across = Math.abs(G.dot(rel, G.perp(d)));
      if (Math.abs(along - o.pos) < o.width / 2 + 2 && across < w.thickness / 2 + 10 * k) return { kind: "opening", id: o.id };
    }
    let bestItem = null;
    for (const it of P.items) {
      const def = BY_TYPE[it.type]; if (!def) continue;
      const l = G.rot(G.sub(p, it), -it.rot);
      const pad = Math.max(0, 10 * k - Math.min(it.w, it.d) / 2);
      if (Math.abs(l.x) <= it.w / 2 + pad && Math.abs(l.y) <= it.d / 2 + pad) {
        const area = it.w * it.d + (it.type === "rug" ? 1e7 : 0) - (def.mount === "ceiling" ? 1e6 : 0);
        if (!bestItem || area < bestItem.area) bestItem = { area, id: it.id };
      }
    }
    if (bestItem) return { kind: "item", id: bestItem.id };
    let bw = null;
    for (const w of P.walls) {
      const n = G.nearestOnSeg(p, w.a, w.b);
      if (n.d < w.thickness / 2 + 8 * k && (!bw || n.d < bw.d)) bw = { d: n.d, id: w.id };
    }
    if (bw) return { kind: "wall", id: bw.id };
    for (const r of this.A.rooms) if (G.pointInPoly(p, r.inner)) return { kind: "room", id: r.meta.id };
    return null;
  }

  // ------------------------------------------------------------ pointer handling
  down(e) {
    e.preventDefault();
    this.cv.setPointerCapture(e.pointerId);
    const s = this.sp(e);
    this.ptrs.set(e.pointerId, s);
    if (this.ptrs.size === 2) {                       // pinch: cancel whatever one finger was doing
      const [a, b] = [...this.ptrs.values()];
      this.pinch = { d: G.dist(a, b), m: G.lerp(a, b, 0.5), view: { ...this.view } };
      this.drag = null; this.rect = null; this.guides = [];
      return;
    }
    if (this.ptrs.size > 2) return;
    const p = this.toPlan(s);
    this.downAt = { s, p, t: performance.now() };
    if (this.tool === "wall") {
      const q = this.snapPoint(p, this.chain ? this.chain.pts[this.chain.pts.length - 1] : null);
      if (!this.chain) { this.chain = { pts: [q], marks: [this.app.cur] }; this.chainFresh = true; } else this.chainFresh = false;
      this.cursor = q; this.draw(); return;
    }
    if (this.tool === "room") { const q = this.snapPoint(p, null); this.rect = { a: q, b: q }; this.draw(); return; }
    const h = this.hit(s);
    this.drag = { h, start: p, moved: false };
    if (h && h.kind === "item") { const it = this.P.items.find((x) => x.id === h.id); this.drag.orig = { x: it.x, y: it.y, rot: it.rot }; }
    if (h && h.kind === "opening") { const o = this.P.openings.find((x) => x.id === h.id); this.drag.orig = { wall: o.wall, pos: o.pos }; }
    if (h && h.kind === "wall") {
      const w = this.P.walls.find((x) => x.id === h.id);
      this.drag.orig = { a: { ...w.a }, b: { ...w.b } };
      this.drag.links = this.linkedEnds(w);
    }
    if (h && h.kind === "wallEnd") {
      const w = this.P.walls.find((x) => x.id === h.id);
      this.drag.orig = { p: { ...w[h.end] } };
      this.drag.links = this.P.walls.flatMap((o) => o === w ? [] : ["a", "b"].filter((e2) => G.dist(o[e2], w[h.end]) < G.TOL).map((e2) => ({ w: o, end: e2 })));
    }
    if (h && h.kind === "room") { const m = this.P.rooms.find((x) => x.id === h.id); this.drag.orig = { x: m.x, y: m.y }; }
    if (!h) this.drag.pan = { ...this.view };
  }

  /** Ends of other walls attached to w's ends (they follow when w moves). */
  linkedEnds(w) {
    const out = [];
    for (const o of this.P.walls) {
      if (o === w) continue;
      for (const e of ["a", "b"]) for (const we of ["a", "b"]) if (G.dist(o[e], w[we]) < G.TOL) out.push({ w: o, end: e, orig: { ...o[e] } });
    }
    return out;
  }

  move(e) {
    if (!this.ptrs.has(e.pointerId)) {
      if (this.tool === "wall" && e.pointerType === "mouse") {     // hover preview with a mouse
        const p = this.toPlan(this.sp(e));
        this.cursor = this.snapPoint(p, this.chain ? this.chain.pts[this.chain.pts.length - 1] : null);
        this.draw();
      }
      return;
    }
    e.preventDefault();
    const s = this.sp(e);
    this.ptrs.set(e.pointerId, s);
    if (this.pinch && this.ptrs.size >= 2) {
      const [a, b] = [...this.ptrs.values()];
      const d = G.dist(a, b), m = G.lerp(a, b, 0.5);
      const v0 = this.pinch.view;
      const sNew = G.clamp(v0.s * d / Math.max(1, this.pinch.d), 0.08, 40);
      const anchor = { x: (this.pinch.m.x - this.W / 2) / v0.s + v0.cx, y: (this.pinch.m.y - this.H / 2) / v0.s + v0.cy };
      this.view = { s: sNew, cx: anchor.x - (m.x - this.W / 2) / sNew, cy: anchor.y - (m.y - this.H / 2) / sNew };
      this.draw(); return;
    }
    const p = this.toPlan(s);
    if (this.tool === "wall") {
      const from = this.chain ? (this.chainFresh ? this.chain.pts[0] : this.chain.pts[this.chain.pts.length - 1]) : null;
      this.cursor = this.snapPoint(p, from); this.draw(); return;
    }
    if (this.tool === "room" && this.rect) { this.rect.b = this.roomCorner(p); this.draw(); return; }
    const dr = this.drag;
    if (!dr) return;
    if (!dr.moved && G.dist(s, this.downAt.s) < 5) return;
    dr.moved = true;
    const dx = p.x - dr.start.x, dy = p.y - dr.start.y;
    const P = this.P;
    if (dr.pan) {
      this.view.cx = dr.pan.cx - (s.x - this.downAt.s.x) / this.view.s;
      this.view.cy = dr.pan.cy - (s.y - this.downAt.s.y) / this.view.s;
      this.draw(); return;
    }
    const h = dr.h;
    if (h.kind === "item") {
      const it = P.items.find((x) => x.id === h.id);
      const g = 1;
      it.x = Math.round((dr.orig.x + dx) / g) * g; it.y = Math.round((dr.orig.y + dy) / g) * g; it.rot = dr.orig.rot;
      this.snapItem(it);
      this.app.select({ kind: "item", id: it.id }, true);
    } else if (h.kind === "opening") {
      const o = P.openings.find((x) => x.id === h.id);
      const spot = this.openingSpot(p, o.width, o.id);
      if (spot) { o.wall = spot.wall.id; o.pos = spot.pos; }
      this.app.select({ kind: "opening", id: o.id }, true);
    } else if (h.kind === "wall") {
      const w = P.walls.find((x) => x.id === h.id);
      const n = G.perp(G.unit(G.sub(dr.orig.b, dr.orig.a)));
      const off = RZ.q(G.dot({ x: dx, y: dy }, n));
      const mv = G.mul(n, off);
      w.a = G.add(dr.orig.a, mv); w.b = G.add(dr.orig.b, mv);
      for (const l of dr.links) l.w[l.end] = G.add(l.orig, mv);
      this.app.wallsChanged();
      this.app.select({ kind: "wall", id: w.id }, true);
    } else if (h.kind === "wallEnd") {
      const w = P.walls.find((x) => x.id === h.id);
      const other = w[h.end === "a" ? "b" : "a"];
      const q = this.snapPoint(p, other);
      w[h.end] = { x: q.x, y: q.y };
      for (const l of dr.links) l.w[l.end] = { x: q.x, y: q.y };
      this.app.wallsChanged();
    } else if (h.kind === "room") {
      const m = P.rooms.find((x) => x.id === h.id);
      m.x = dr.orig.x + dx; m.y = dr.orig.y + dy;
    }
    this.draw();
  }

  up(e, cancel = false) {
    if (!this.ptrs.has(e.pointerId)) return;
    this.ptrs.delete(e.pointerId);
    if (this.pinch) { if (this.ptrs.size < 2) { this.pinch = null; this.ptrsLocked = true; } return; }
    if (this.ptrsLocked) { if (this.ptrs.size === 0) this.ptrsLocked = false; return; }
    if (cancel) { this.drag = null; this.rect = null; this.draw(); return; }
    const s = this.sp(e), p = this.toPlan(s);
    const tap = G.dist(s, this.downAt.s) < 6;
    if (this.tool === "wall") {
      const pts = this.chain.pts;
      const from = this.chainFresh ? pts[0] : pts[pts.length - 1];
      const q = this.snapPoint(p, from);
      if (this.chainFresh && tap) { this.cursor = null; this.guides = []; this.draw(); return; }        // first tap: start point set
      if (G.dist(q, from) >= 6) {
        this.app.addWall(from, q);
        if (G.dist(q, pts[0]) < 0.5 && pts.length >= 2) { this.endChain(); this.app.toast("Room closed"); return; }
        pts.push({ x: q.x, y: q.y }); this.chain.marks?.push(this.app.cur);
      } else if (!this.chainFresh && tap && pts.length >= 2 && performance.now() - (this.lastTapT || 0) < 450) {
        this.endChain(); return;                                                               // double tap the last point: done
      }
      this.lastTapT = performance.now();
      this.chainFresh = false; this.cursor = null; this.guides = []; this.draw();
      this.app.onChainChange?.();
      return;
    }
    if (this.tool === "room") {
      const r = this.rect; this.rect = null;
      if (r && Math.abs(r.b.x - r.a.x) >= 24 && Math.abs(r.b.y - r.a.y) >= 24) this.app.addRoomRect(r.a, r.b, { select: true });
      this.draw(); return;
    }
    const dr = this.drag; this.drag = null; this.guides = [];
    if (!dr) return;
    if (dr.pan) { if (!dr.moved) this.app.select(null); this.draw(); return; }
    if (!dr.moved) {
      const h = dr.h.kind === "wallEnd" ? { kind: "wall", id: dr.h.id } : dr.h;
      this.app.select({ ...h, at: p });                         // where it was tapped = the side that moves
    } else {
      this.app.commit();
    }
    this.draw();
  }

  endChain() {
    this.chain = null; this.cursor = null; this.guides = [];
    this.draw();
    this.app.onChainChange?.();
  }

  /** After undo/redo: step the wall being drawn back (or forward) to match the walls that exist now. */
  syncChain() {
    const ch = this.chain;
    if (!ch || !ch.marks || ch.marks.length !== ch.pts.length) return;
    const live = (m) => m === this.app.cur || this.app.past.includes(m);
    ch.undone = ch.undone || [];
    while (ch.undone.length && live(ch.undone[ch.undone.length - 1].m)) { const u = ch.undone.pop(); ch.pts.push(u.p); ch.marks.push(u.m); }
    while (ch.pts.length && !live(ch.marks[ch.marks.length - 1])) ch.undone.push({ p: ch.pts.pop(), m: ch.marks.pop() });
    if (ch.pts.length < 2) { this.endChain(); return; }       // every wall of this run is undone: start fresh
    this.chainFresh = false; this.cursor = null; this.guides = [];
    this.draw();
    this.app.onChainChange?.();
  }

  /** Typed wall: add a segment of length L (inches) in direction deg from the last chain point. */
  typedWall(L, deg) {
    if (!this.chain) this.chain = { pts: [this.snapPoint(this.centerPlan(), null)], marks: [this.app.cur] };
    const pts = this.chain.pts, from = pts[pts.length - 1];
    const to = G.add(from, { x: Math.cos(deg * Math.PI / 180) * L, y: Math.sin(deg * Math.PI / 180) * L });
    const q = { x: Math.round(to.x * 8) / 8, y: Math.round(to.y * 8) / 8 };
    this.app.addWall(from, q);
    if (G.dist(q, pts[0]) < 0.5 && pts.length >= 2) { this.endChain(); this.app.toast("Room closed"); return; }
    pts.push(q); this.chain.marks?.push(this.app.cur);
    this.chainFresh = false;
    this.draw();
  }

  // ------------------------------------------------------------ library drag and drop
  ghostAt(clientPt, payload) {
    const r = this.cv.getBoundingClientRect();
    const s = { x: clientPt.x - r.left, y: clientPt.y - r.top };
    const inside = s.x >= 0 && s.y >= 0 && s.x <= r.width && s.y <= r.height;
    if (!inside) { this.ghost = null; this.draw(); return null; }
    const p = this.toPlan(s);
    if (payload.opening) {
      const spot = this.openingSpot(p, payload.opening.width);
      this.ghost = { opening: { ...payload.opening, pos: spot ? spot.pos : 0 }, wall: spot ? spot.wall : null, p };
    } else {
      const it = { ...payload.item, x: Math.round(p.x), y: Math.round(p.y) };
      this.snapItem(it);
      this.ghost = { item: it };
    }
    this.draw();
    return this.ghost;
  }
  clearGhost() { this.ghost = null; this.draw(); }

  /** A picture of the plan for the project list. */
  thumbnail(w = 360, h = 240) {
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d");
    x.fillStyle = "#fbfbfa"; x.fillRect(0, 0, w, h);
    const pts = this.P.walls.flatMap((q) => [q.a, q.b]);
    if (pts.length) {
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const x0 = Math.min(...xs) - 24, x1 = Math.max(...xs) + 24, y0 = Math.min(...ys) - 24, y1 = Math.max(...ys) + 24;
      const s = Math.min(w / (x1 - x0), h / (y1 - y0));
      x.setTransform(s, 0, 0, s, w / 2 - (x0 + x1) / 2 * s, h / 2 - (y0 + y1) / 2 * s);
      drawPlan(x, this.P, this.A, 1 / s, { style: "edit", dims: false });
    }
    return c.toDataURL("image/png");
  }
}
