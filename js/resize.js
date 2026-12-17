// Resizing walls and rooms to a typed or slid size. The side you tapped is the side that moves;
// the other side stays exactly where it is. Walls joined to the moving side come along.
import * as G from "./geom.js";

export const STEP = 0.25;                       // the slider / ± buttons / drawing step: ¼"
export const q = (v) => Math.round(v / STEP) * STEP;

// ------------------------------------------------------------ which side moves
/** The end of wall w nearest where it was tapped ("a" or "b"). */
export function wallEndAt(w, at) {
  if (!at) return "b";
  return G.dot(G.sub(at, w.a), G.wallDir(w)) < G.wallLen(w) / 2 ? "a" : "b";
}

/** "left" / "right" / "top" / "bottom" for an end of a wall, as it looks on the plan. */
export function endName(w, end) {
  const p = w[end], o = w[end === "a" ? "b" : "a"], d = G.sub(p, o);
  return Math.abs(d.x) >= Math.abs(d.y) ? (d.x < 0 ? "left" : "right") : (d.y < 0 ? "top" : "bottom");
}

/** A room's two directions (ax ≈ left→right, ay ≈ top→bottom, squared to its longest wall) and its inside size along them. */
export function roomFrame(r) {
  const E = G.innerEdges(r);
  const long = E.reduce((m, e) => (e.len > m.len ? e : m), E[0]);
  const d = G.unit(G.sub(long.b, long.a));
  let ax, ay;
  if (Math.abs(d.x) >= Math.abs(d.y)) { ax = d.x < 0 ? G.mul(d, -1) : d; ay = G.perp(ax); if (ay.y < 0) ay = G.mul(ay, -1); }
  else { ay = d.y < 0 ? G.mul(d, -1) : d; ax = G.perp(ay); if (ax.x < 0) ax = G.mul(ax, -1); }
  const span = (u) => { const t = r.inner.map((p) => G.dot(p, u)); return { min: Math.min(...t), max: Math.max(...t) }; };
  const sx = span(ax), sy = span(ay);
  return { ax, ay, sx, sy, w: sx.max - sx.min, l: sy.max - sy.min };
}

/** Which sides of a room move, from where it was tapped: sx = +1 right / −1 left, sy = +1 bottom / −1 top. */
export function roomSidesAt(r, at) {
  const f = roomFrame(r);
  if (!at) return { sx: 1, sy: 1 };
  return { sx: G.dot(at, f.ax) >= (f.sx.min + f.sx.max) / 2 ? 1 : -1, sy: G.dot(at, f.ay) >= (f.sy.min + f.sy.max) / 2 ? 1 : -1 };
}

/** The inside faces of a room on one side (axis "x" or "y", sign ±1), with the walls behind them. */
export function roomSide(r, axis, sign) {
  const f = roomFrame(r), u = axis === "x" ? f.ax : f.ay, s = axis === "x" ? f.sx : f.sy;
  const edge = sign > 0 ? s.max : s.min, out = [];
  for (let i = 0; i < r.inner.length; i++) {
    const a = r.inner[i], b = r.inner[(i + 1) % r.inner.length];
    if (Math.abs(G.dot(a, u) - edge) < 0.75 && Math.abs(G.dot(b, u) - edge) < 0.75 && G.dist(a, b) > 0.5) out.push({ a, b, wall: r.edges[i].wall });
  }
  return out;
}

// ------------------------------------------------------------ moving walls
const snapshot = (P) => new Map(P.walls.map((w) => [w.id, { a: { ...w.a }, b: { ...w.b } }]));

/** Doors and windows stay where they are in the room on walls that stretched (their place is measured from end a). */
function keepOpenings(P, before) {
  for (const o of P.openings) {
    const w = P.walls.find((x) => x.id === o.wall), b = w && before.get(w.id);
    if (!b) continue;
    const ma = G.sub(w.a, b.a), mb = G.sub(w.b, b.b);
    if (G.len(ma) < 1e-6 || G.dist(ma, mb) < 1e-6) continue;          // end a didn't move, or the whole wall slid: it goes along
    const spot = G.add(b.a, G.mul(G.unit(G.sub(b.b, b.a)), o.pos));
    o.pos = G.dot(G.sub(spot, w.a), G.wallDir(w));
  }
}

/** Slide walls `ids` by mv. A straight run they're part of slides too (no kinked walls), and the ends of
 *  other walls that touch them — at their ends or along them — follow, so corners and tees stay joined. */
function slideWalls(P, ids, mv, before, skip = new Set()) {
  const set = new Set(ids);
  for (let grew = true; grew;) {
    grew = false;
    for (const o of P.walls) {
      if (set.has(o.id) || skip.has(o.id)) continue;
      const ob = before.get(o.id), od = G.unit(G.sub(ob.b, ob.a));
      for (const id of set) {
        const w = before.get(id), d = G.unit(G.sub(w.b, w.a));
        const inLine = Math.abs(G.cross(d, od)) < 1e-3 && Math.abs(G.cross(d, G.sub(ob.a, w.a))) < G.TOL;
        if (inLine && [ob.a, ob.b].some((p) => G.dist(p, w.a) < G.TOL || G.dist(p, w.b) < G.TOL)) { set.add(o.id); grew = true; break; }
      }
    }
  }
  for (const w of P.walls) if (set.has(w.id)) { const b = before.get(w.id); w.a = G.add(b.a, mv); w.b = G.add(b.b, mv); }
  for (const o of P.walls) {
    if (set.has(o.id) || skip.has(o.id)) continue;
    const ob = before.get(o.id);
    for (const e of ["a", "b"]) {
      const touching = [...set].some((id) => { const w = before.get(id); return G.nearestOnSeg(ob[e], w.a, w.b).d < G.TOL; });
      if (touching) o[e] = G.add(ob[e], mv);
    }
  }
}

/**
 * Make wall `id` L long (center line) by moving its `end`; the other end doesn't move.
 * Walls joined at the moving end come along: ones square to it slide with it (the room grows and stays square),
 * others stretch. With { alone: true } only this wall's end moves (fine-tuning the wall you're drawing).
 */
export function resizeWall(P, id, L, end, { alone = false } = {}) {
  const w = P.walls.find((x) => x.id === id);
  if (!w || !(L >= 2)) return false;
  const fixed = end === "a" ? "b" : "a", delta = L - G.wallLen(w);
  if (Math.abs(delta) < 1e-4) return false;
  const before = snapshot(P), joint = { ...w[end] };
  const mv = G.mul(G.unit(G.sub(w[end], w[fixed])), delta);
  w[end] = G.add(joint, mv);
  if (!alone) {
    const d = G.unit(mv);
    const at = P.walls.filter((o) => o !== w && ["a", "b"].some((e) => G.dist(o[e], joint) < G.TOL));
    const square = at.filter((o) => Math.abs(G.dot(G.wallDir(o), d)) < 0.3);
    const rest = at.filter((o) => !square.includes(o));
    for (const o of rest) for (const e of ["a", "b"]) if (G.dist(before.get(o.id)[e], joint) < G.TOL) o[e] = G.add(before.get(o.id)[e], mv);
    if (square.length) slideWalls(P, square.map((o) => o.id), mv, before, new Set([w.id, ...rest.map((o) => o.id)]));
  }
  keepOpenings(P, before);
  return true;
}

/**
 * Make room r `size` inches across (inside faces) along axis "x" (width) or "y" (length) by moving its
 * `sign` side (+1 right/bottom, −1 left/top). The walls on that side slide; walls joined to them stretch.
 */
export function resizeRoom(P, r, axis, sign, size) {
  const f = roomFrame(r), cur = axis === "x" ? f.w : f.l;
  if (!(size >= 12)) return false;
  const delta = size - cur;
  if (Math.abs(delta) < 1e-4) return false;
  const ids = [...new Set(roomSide(r, axis, sign).map((e) => e.wall.id))];
  if (!ids.length) return false;
  const u = axis === "x" ? f.ax : f.ay, mv = G.mul(u, sign * delta);
  const before = snapshot(P);
  slideWalls(P, ids, mv, before);
  keepOpenings(P, before);
  const m = P.rooms.find((x) => x.id === r.meta.id);           // keep the room's label (and its name) inside it
  if (m) { m.x += mv.x / 2; m.y += mv.y / 2; }
  return true;
}
