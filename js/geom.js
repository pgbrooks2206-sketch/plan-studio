// Geometry and units. Everything is in inches; plan x runs right, y runs down.

export const TOL = 1.0;               // two points closer than this are the same point (inches)

// ---------------------------------------------------------------- vectors
export const v = (x, y) => ({ x, y });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a, k) => ({ x: a.x * k, y: a.y * k });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const len = (a) => Math.hypot(a.x, a.y);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const unit = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
export const perp = (a) => ({ x: -a.y, y: a.x });
export const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const rot = (p, deg) => {
  const r = deg * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

/** Closest point on segment ab to p: { t (0..1), p, d }. */
export function nearestOnSeg(p, a, b) {
  const ab = sub(b, a), L2 = dot(ab, ab);
  const t = L2 < 1e-9 ? 0 : clamp(dot(sub(p, a), ab) / L2, 0, 1);
  const q = add(a, mul(ab, t));
  return { t, p: q, d: dist(p, q) };
}

/** Intersection of lines p + r·t and q + s·u: { t, u } or null when parallel. */
export function lineX(p, r, q, s) {
  const d = cross(r, s);
  if (Math.abs(d) < 1e-9) return null;
  const qp = sub(q, p);
  return { t: cross(qp, s) / d, u: cross(qp, r) / d };
}

export function polyArea(poly) {            // signed; y-down: positive = clockwise on screen
  let s = 0;
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length]; s += a.x * b.y - b.x * a.y; }
  return s / 2;
}

export function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function polyCentroid(poly) {
  let A = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], c = a.x * b.y - b.x * a.y;
    A += c; cx += (a.x + b.x) * c; cy += (a.y + b.y) * c;
  }
  if (Math.abs(A) < 1e-9) return poly.reduce((s, p) => ({ x: s.x + p.x / poly.length, y: s.y + p.y / poly.length }), { x: 0, y: 0 });
  return { x: cx / (3 * A), y: cy / (3 * A) };
}

/** A spot well inside the polygon for its label (centroid, or the middle of the widest inside span). */
export function labelPoint(poly) {
  const c = polyCentroid(poly);
  if (pointInPoly(c, poly)) return c;
  let best = c, bestW = -1;
  const ys = poly.map((p) => p.y), y0 = Math.min(...ys), y1 = Math.max(...ys);
  for (let k = 1; k < 20; k++) {
    const y = y0 + (y1 - y0) * k / 20, xs = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a.y > y) !== (b.y > y)) xs.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
    }
    xs.sort((m, n) => m - n);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > bestW) { bestW = xs[i + 1] - xs[i]; best = { x: (xs[i] + xs[i + 1]) / 2, y }; }
  }
  return best;
}

// ---------------------------------------------------------------- units
/** 150.5 → 12'-6 1/2"  (construction style). denom = smallest fraction shown. */
export function fmt(inches, denom = 8) {
  const neg = inches < 0;
  const total = Math.round(Math.abs(inches) * denom) / denom;
  let ft = Math.floor(total / 12 + 1e-9), rem = total - ft * 12;
  if (rem > 12 - 1e-9) { ft += 1; rem = 0; }
  const whole = Math.floor(rem + 1e-9), frac = rem - whole;
  let f = "";
  if (frac > 1e-6) {
    let n = Math.round(frac * denom), d = denom;
    while (n % 2 === 0 && d > 1) { n /= 2; d /= 2; }
    f = ` ${n}/${d}`;
  }
  const s = ft > 0 ? `${ft}'-${whole}${f}"` : `${whole}${f}"`;
  return (neg ? "-" : "") + s;
}
/** Short size for tags: 36 → 3'0", 30 → 2'6", 8 → 8". */
export function fmtShort(inches) {
  const r = Math.round(inches * 2) / 2, ft = Math.floor(r / 12), i = r - ft * 12;
  return ft ? `${ft}'${i % 1 ? i.toFixed(1) : i}"` : `${i % 1 ? i.toFixed(1) : i}"`;
}
/** Feet + inches fields → inches. Inches may be "6", "6.5", "6 1/2", "1/2". */
export function parseFtIn(ft, inch) {
  const f = parseFloat(String(ft ?? "").replace(/[^\d.\-]/g, "")) || 0;
  let i = 0;
  const s = String(inch ?? "").trim();
  const m = s.match(/^(\d+(?:\.\d+)?)?\s*(?:(\d+)\s*\/\s*(\d+))?$/);
  if (m) i = (m[1] ? parseFloat(m[1]) : 0) + (m[2] && +m[3] ? +m[2] / +m[3] : 0);
  else i = parseFloat(s) || 0;
  return f * 12 + i;
}
export const ftPart = (inches) => Math.floor(Math.round(inches * 8) / 8 / 12 + 1e-9);
export const inPart = (inches) => { const r = Math.round(inches * 8) / 8; return +(r - ftPart(inches) * 12).toFixed(3); };
export const sqft = (sqin) => sqin / 144;

// ---------------------------------------------------------------- walls
export const wallLen = (w) => dist(w.a, w.b);
export const wallDir = (w) => unit(sub(w.b, w.a));

/** For each wall end, how far to run it past its endpoint so it closes into the wall it meets (half that
 *  wall's thickness), or 0 when the end is free. */
export function wallExtensions(walls) {
  const ext = new Map();
  for (const w of walls) {
    let ea = 0, eb = 0;
    const d = wallDir(w);
    for (const o of walls) {
      if (o === w) continue;
      const od = wallDir(o);
      if (Math.abs(dot(d, od)) > 0.999 && Math.abs(cross(d, sub(o.a, w.a))) < TOL) continue;   // same line: no overlap needed
      if (nearestOnSeg(w.a, o.a, o.b).d < TOL) ea = Math.max(ea, o.thickness / 2);
      if (nearestOnSeg(w.b, o.a, o.b).d < TOL) eb = Math.max(eb, o.thickness / 2);
    }
    ext.set(w.id, { a: ea, b: eb });
  }
  return ext;
}

/** The openings of a wall as sorted [s0, s1] intervals along it (s = inches from a). */
export function wallCuts(w, openings) {
  const L = wallLen(w);
  return openings.filter((o) => o.wall === w.id)
    .map((o) => ({ o, s0: clamp(o.pos - o.width / 2, 0, L), s1: clamp(o.pos + o.width / 2, 0, L) }))
    .filter((c) => c.s1 - c.s0 > 0.5)
    .sort((a, b) => a.s0 - b.s0);
}

/** Solid stretches of a wall (between its openings), with the end extensions applied: [{s0, s1}]. */
export function wallSolids(w, openings, ext) {
  const L = wallLen(w), e = ext.get(w.id) || { a: 0, b: 0 };
  const out = [];
  let s = -e.a;
  for (const c of wallCuts(w, openings)) {
    if (c.s0 > s + 0.05) out.push({ s0: s, s1: c.s0 });
    s = Math.max(s, c.s1);
  }
  if (L + e.b > s + 0.05) out.push({ s0: s, s1: L + e.b });
  return out;
}

/** Rectangle (4 points) of a stretch of wall from s0 to s1. */
export function wallRect(w, s0, s1) {
  const d = wallDir(w), n = perp(d), h = w.thickness / 2;
  const p0 = add(w.a, mul(d, s0)), p1 = add(w.a, mul(d, s1));
  return [add(p0, mul(n, h)), add(p1, mul(n, h)), add(p1, mul(n, -h)), add(p0, mul(n, -h))];
}

// ---------------------------------------------------------------- rooms
/** Finds the enclosed spaces the walls make. Each room: { poly (wall centerlines), inner (inside faces),
 *  area (sq in, inside), edges: [{a, b, wall}] }. Also returns `outer`: the building outlines. */
export function findRooms(walls) {
  const segs = walls.filter((w) => wallLen(w) > TOL);
  // where each wall gets split: its ends, where other walls end on it, and crossings
  const cuts = segs.map(() => [0, 1]);
  for (let i = 0; i < segs.length; i++) {
    const a = segs[i];
    for (let j = 0; j < segs.length; j++) {
      if (i === j) continue;
      const b = segs[j];
      for (const p of [b.a, b.b]) {
        const n = nearestOnSeg(p, a.a, a.b);
        if (n.d < TOL && n.t > 1e-4 && n.t < 1 - 1e-4) cuts[i].push(n.t);
      }
      if (j > i) {
        const r = sub(a.b, a.a), s = sub(b.b, b.a), x = lineX(a.a, r, b.a, s);
        if (x && x.t > 1e-4 && x.t < 1 - 1e-4 && x.u > 1e-4 && x.u < 1 - 1e-4) { cuts[i].push(x.t); cuts[j].push(x.u); }
      }
    }
  }
  // nodes (merged within TOL) and edges
  const nodes = [];
  const nodeAt = (p) => {
    for (let k = 0; k < nodes.length; k++) if (dist(nodes[k], p) < TOL) return k;
    nodes.push({ x: p.x, y: p.y }); return nodes.length - 1;
  };
  const edges = new Map();               // "u-v" → wall
  segs.forEach((w, i) => {
    const ts = [...new Set(cuts[i].map((t) => Math.round(t * 1e6) / 1e6))].sort((m, n) => m - n);
    for (let k = 0; k + 1 < ts.length; k++) {
      const u = nodeAt(lerp(w.a, w.b, ts[k])), vv = nodeAt(lerp(w.a, w.b, ts[k + 1]));
      if (u === vv) continue;
      const key = u < vv ? `${u}-${vv}` : `${vv}-${u}`;
      if (!edges.has(key)) edges.set(key, w);
    }
  });
  const adj = nodes.map(() => []);
  for (const [key, w] of edges) {
    const [u, vv] = key.split("-").map(Number);
    adj[u].push({ to: vv, w, ang: Math.atan2(nodes[vv].y - nodes[u].y, nodes[vv].x - nodes[u].x) });
    adj[vv].push({ to: u, w, ang: Math.atan2(nodes[u].y - nodes[vv].y, nodes[u].x - nodes[vv].x) });
  }
  adj.forEach((l) => l.sort((m, n) => m.ang - n.ang));
  // walk every face: arriving at v from u, leave by the next edge counter-clockwise in angle order.
  // With y down, enclosed faces come out with negative signed area; the outside of each cluster positive.
  const seen = new Set(), rooms = [], outer = [];
  for (let u = 0; u < nodes.length; u++) {
    for (const e0 of adj[u]) {
      if (seen.has(`${u}>${e0.to}`)) continue;
      const path = [];
      let a = u, e = e0, guard = 0;
      while (!seen.has(`${a}>${e.to}`) && guard++ < 10000) {
        seen.add(`${a}>${e.to}`);
        path.push({ n: a, w: e.w });
        const b = e.to, list = adj[b];
        const back = list.findIndex((x) => x.to === a);
        e = list[(back + 1) % list.length];
        a = b;
      }
      // drop spurs (a wall poking into the room and back)
      let changed = true;
      while (changed && path.length > 2) {
        changed = false;
        for (let k = 0; k < path.length; k++) {
          const prev = path[(k - 1 + path.length) % path.length], next = path[(k + 1) % path.length];
          if (prev.n === next.n) {
            prev.w = next.w;                         // prev now runs straight on along next's wall
            path.splice(k, 1); path.splice(path.indexOf(next), 1); changed = true; break;
          }
        }
      }
      if (path.length < 3) continue;
      const poly = path.map((p) => nodes[p.n]);
      const A = polyArea(poly);
      const pe = path.map((p, k) => ({ a: nodes[p.n], b: nodes[path[(k + 1) % path.length].n], wall: p.w }));
      if (A < -144 * 4) rooms.push({ poly, edges: pe });                 // enclosed, at least 4 sq ft
      else if (A > 0) outer.push({ poly, edges: pe });
    }
  }
  for (const r of rooms) {
    r.inner = offsetPoly(r.edges, r.poly, true);
    r.area = Math.abs(polyArea(r.inner));
    r.label = labelPoint(r.inner);
  }
  for (const o of outer) o.outline = offsetPoly(o.edges, o.poly, false);
  return { rooms, outer };
}

/** Moves each edge of a centerline polygon onto its wall's inside (or outside) face. */
export function offsetPoly(edges, poly, inward) {
  const lines = edges.map((e) => {
    const d = unit(sub(e.b, e.a));
    let n = { x: d.y, y: -d.x };
    const mid = lerp(e.a, e.b, 0.5);
    const inside = pointInPoly(add(mid, mul(n, 0.5)), poly);
    if (inside !== inward) n = mul(n, -1);
    return { p: add(e.a, mul(n, e.wall.thickness / 2)), d, n, h: e.wall.thickness / 2 };
  });
  return lines.map((L, i) => {
    const P = lines[(i - 1 + lines.length) % lines.length];
    const x = lineX(P.p, P.d, L.p, L.d);
    if (!x || Math.abs(cross(P.d, L.d)) < 0.02) return L.p;
    const q = add(P.p, mul(P.d, x.t));
    return dist(q, edges[i].a) > 4 * Math.max(P.h, L.h) + 12 ? L.p : q;     // guard against spikes at sharp angles
  });
}

/** Inside length of each wall face of a room (for its dimensions). */
export function innerEdges(room) {
  const P = room.inner, raw = [];
  for (let i = 0; i < P.length; i++) raw.push({ a: P[i], b: P[(i + 1) % P.length], wall: room.edges[i].wall });
  // one dimension per straight run of face, even where it's split by a wall meeting it from the other side
  const straight = (e, f) => Math.abs(cross(unit(sub(e.b, e.a)), unit(sub(f.b, f.a)))) < 1e-3 && dot(sub(e.b, e.a), sub(f.b, f.a)) > 0;
  let start = raw.findIndex((e, i) => !straight(raw[(i - 1 + raw.length) % raw.length], e));
  if (start < 0) start = 0;
  const out = [];
  for (let k = 0; k < raw.length; k++) {
    const e = raw[(start + k) % raw.length];
    const last = out[out.length - 1];
    if (last && straight(last, e)) last.b = e.b; else out.push({ a: e.a, b: e.b, wall: e.wall });
  }
  for (const e of out) e.len = dist(e.a, e.b);
  return out;
}

// ---------------------------------------------------------------- misc
let idn = Date.now() % 100000;
export const uid = (p) => `${p}${(idn++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

// ---------------------------------------------------------------- ceilings (from a scan: see fromscan.js)
// A room's ceiling: { kind, low, high, tray?: [pts], planes?: [{ gx, gy, h }], flatTop? } in inches. A sloped
// ceiling's height at plan point p is the lowest of its planes (h + gx·x + gy·y), cut off by flatTop.

/** Ceiling height (inches) at plan point p; H when the room has no ceiling description. */
export function ceilingAt(c, p, H) {
  if (!c) return H;
  if (c.planes && c.planes.length) {
    let v = Infinity;
    for (const q of c.planes) v = Math.min(v, q.h + q.gx * p.x + q.gy * p.y);
    if (c.flatTop != null) v = Math.min(v, c.flatTop);
    return Math.max(c.low, Math.min(v, c.high));
  }
  if (c.tray && pointInPoly(p, c.tray)) return c.high;
  return c.low;
}

/** Is a tray's raised outline usable in this room (all inside it)? */
export function trayFits(c, poly) {
  return !!(c && c.tray && c.tray.length >= 3 && c.tray.every((p) => pointInPoly(p, poly)));
}

/** Lines inside `poly` where sloped ceiling parts meet (ridges, valleys, the edge of a flat top). */
export function ceilingCreases(c, poly) {
  if (!c || !c.planes || !c.planes.length || poly.length < 3) return [];
  const S = c.planes.map((q) => ({ gx: q.gx, gy: q.gy, h: q.h }));
  if (c.flatTop != null) S.push({ gx: 0, gy: 0, h: c.flatTop });
  const val = (q, p) => q.h + q.gx * p.x + q.gy * p.y;
  const out = [];
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    const a = S[i], b = S[j], nx = a.gx - b.gx, ny = a.gy - b.gy, nn = Math.hypot(nx, ny);
    if (nn < 1e-4) continue;
    const n = { x: nx / nn, y: ny / nn }, k = (b.h - a.h) / nn, p0 = mul(n, k), d = perp(n);
    const ts = poly.map((q) => dot(sub(q, p0), d)), t0 = Math.min(...ts), t1 = Math.max(...ts);
    const N = Math.max(20, Math.ceil((t1 - t0) / 2));
    let run = null;
    for (let s = 0; s <= N; s++) {
      const p = add(p0, mul(d, t0 + ((t1 - t0) * s) / N)), v = val(a, p);
      const ok = pointInPoly(p, poly) && v > c.low + 0.5 && v < c.high + 0.5 && S.every((q, m) => m === i || m === j || val(q, p) >= v - 0.25);
      if (ok) { if (run) run.b = p; else run = { a: p, b: p }; } else if (run) { out.push(run); run = null; }
    }
    if (run) out.push(run);
  }
  return out.filter((r) => dist(r.a, r.b) > 6);
}

/** The ceiling to use for a room: a tray outline that no longer fits the room (walls moved) is dropped. */
export function roomCeiling(c, poly) {
  if (!c) return null;
  if (c.tray && !trayFits(c, poly)) { const { tray, ...rest } = c; return rest; }
  return c;
}

/** Keep the part of a polygon where a·x + b·y + c ≤ 0. */
function clipHalf(poly, a, b, c) {
  const out = [], n = poly.length;
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n], fp = a * p.x + b * p.y + c, fq = a * q.x + b * q.y + c;
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) out.push(lerp(p, q, fp / (fp - fq)));
  }
  return out;
}

/**
 * A room's ceiling as flat pieces: [{ poly, holes, plane: { gx, gy, h } }] (height = h + gx·x + gy·y), covering
 * the room. Plus `steps`: the upright faces of a tray's step, [{ a, b, low, high }]. No ceiling → flat at H.
 */
export function ceilingPieces(c, poly, H) {
  const flat = (h) => ({ gx: 0, gy: 0, h });
  if (!c) return { pieces: [{ poly, holes: [], plane: flat(H) }], steps: [] };
  if (c.tray) {
    const steps = c.tray.map((a, i) => ({ a, b: c.tray[(i + 1) % c.tray.length], low: c.low, high: c.high }));
    return { pieces: [{ poly, holes: [c.tray], plane: flat(c.low) }, { poly: c.tray, holes: [], plane: flat(c.high) }], steps };
  }
  if (!c.planes || !c.planes.length) return { pieces: [{ poly, holes: [], plane: flat(c.low) }], steps: [] };
  const S = c.planes.map((q) => ({ gx: q.gx, gy: q.gy, h: q.h }));
  if (c.flatTop != null) S.push(flat(c.flatTop));
  S.push(flat(c.high));
  const pieces = [], big = (p) => p.length >= 3 && Math.abs(polyArea(p)) > 1;
  S.forEach((s, i) => {
    let reg = poly;
    for (let j = 0; j < S.length && reg.length >= 3; j++) {
      if (j === i) continue;
      const t = S[j], da = s.gx - t.gx, db = s.gy - t.gy, dc = s.h - t.h;
      if (Math.abs(da) + Math.abs(db) < 1e-9) { if (dc > 0 || (dc === 0 && j < i)) reg = []; continue; }
      reg = clipHalf(reg, da, db, dc);
    }
    if (!big(reg)) return;
    const up = clipHalf(reg, -s.gx, -s.gy, c.low - s.h), down = clipHalf(reg, s.gx, s.gy, s.h - c.low);
    if (big(up)) pieces.push({ poly: up, holes: [], plane: s });
    if (big(down)) pieces.push({ poly: down, holes: [], plane: flat(c.low) });
  });
  return { pieces, steps: [] };
}
