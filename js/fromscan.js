// Turn a JobScan scan (StructureKit's "Building" JSON) into a Plan Studio plan you can edit.
// Scan plan coordinates are meters, rotated square by -alignAngle, y down — the same way up as Plan Studio,
// which works in inches.
import * as G from "./geom.js";
import { BY_TYPE } from "./catalog.js";

const M2IN = 1 / 0.0254;
const r8 = (v) => Math.round(v * 8) / 8;
const DEFAULT_T = 4.5;

/** Ceiling note for a room, the way JobScan labels it: 9'-0" CLG, TRAY 9'-0"/10'-4", CATHEDRAL 10/12. */
export function ceilingNote(room) {
  const c = room.ceiling, ft = (m) => G.fmt(m * M2IN, 2);
  const pitch = (p) => (Math.abs(p - Math.round(p)) < 0.05 ? `${Math.round(p)}/12` : `${p.toFixed(1)}/12`);
  if (!c) return `${ft(room.ceilingHeight)} CLG`;
  switch (c.kind) {
    case "flat": return Math.abs(c.high - c.low) > 0.08 ? `${ft(c.low)}/${ft(c.high)} CLG` : `${ft(c.low)} CLG`;
    case "tray": return `TRAY ${ft(c.low)}/${ft(c.high)}`;
    case "vault": return `VAULT ${(c.pitches || []).map(pitch).join(", ")}`;
    case "cathedral": return `CATHEDRAL ${[...new Set((c.pitches || []).map(pitch))].sort().join(", ")}`;
    default: return `VAULTS ${(c.pitches || []).map(pitch).join(", ")}`;
  }
}

/**
 * A room's ceiling in plan inches, for the walk-through and the plan: its low and high heights, a tray's raised
 * outline, and a sloped ceiling's planes (height = h + gx·x + gy·y; the lowest one counts, cut off by flatTop).
 */
function ceilingShape(room, P, R) {
  const c = room.ceiling, base = (room.ceilingHeight || 2.4384) * M2IN;
  const out = { kind: c ? c.kind : "flat", low: r8(c ? c.low * M2IN : base), high: r8(c ? c.high * M2IN : base) };
  if (c && c.kind === "tray" && Array.isArray(c.trayOutline) && c.trayOutline.length >= 3) {
    out.tray = c.trayOutline.map((q) => { const p = P(q); return { x: r8(p.x), y: r8(p.y) }; });
  }
  if (c && Array.isArray(c.planes) && c.planes.length) {
    out.planes = c.planes.map((pl) => { const g = R(pl.gradient); return { gx: +g.x.toFixed(5), gy: +g.y.toFixed(5), h: +(pl.height * M2IN).toFixed(2) }; });
    if (c.flatTop != null) out.flatTop = r8(c.flatTop * M2IN);
  }
  return out;
}

/**
 * A room outline with its thin out-and-back slivers cut off: where a short wall stands in the room, the scanner's
 * outline runs up one side of it and back down the other. That wall is added on its own (step 2 below).
 */
export function despike(poly) {
  let p = poly.slice(), again = true, cut = false;
  while (again && p.length > 4) {
    again = false;
    const n = p.length;
    search: for (let i = 0; i < n; i++) {
      for (let k = Math.floor(n / 2); k >= 2; k--) {
        const j = (i + k) % n;
        if (G.dist(p[i], p[j]) > 10) continue;                       // a neck under 10"
        const loop = [];
        for (let m = 0; m <= k; m++) loop.push(p[(i + m) % n]);
        let per = 0, reach = 0;
        for (let m = 0; m < loop.length; m++) { per += G.dist(loop[m], loop[(m + 1) % loop.length]); reach = Math.max(reach, G.dist(p[i], loop[m])); }
        if (reach < 18 || (2 * Math.abs(G.polyArea(loop))) / per > 6) continue;   // long, and under 6" wide on average
        const rest = p.filter((_, m) => (m - i + n) % n === 0 || (m - i + n) % n >= k);
        if (rest.length < 3 || Math.abs(G.polyArea(rest)) < Math.abs(G.polyArea(loop))) continue;   // the room is the rest
        p = rest;
        again = cut = true;
        break search;
      }
    }
  }
  // where a sliver was cut, its neck leaves a corner in a straight wall: straighten it
  for (let i = 0; cut && p.length > 3 && i < p.length; ) {
    const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length], ac = G.dist(a, c);
    if (ac > 0 && Math.abs(G.cross(G.sub(c, a), G.sub(b, a))) / ac < 1.5 && G.dot(G.sub(b, a), G.sub(c, b)) >= 0) p.splice(i, 1);
    else i++;
  }
  return p;
}

/** Opening types the plan uses for each kind of opening the scanner finds. */
function openingType(o, widthIn) {
  if (o.kind === "window") return widthIn >= 60 ? "window_wide" : "window";
  if (o.kind === "pair") return o.exterior && widthIn >= 60 ? "slider" : "double_door";
  if (o.kind === "garage") return "garage_door";
  if (o.kind === "cased") return "cased";
  return o.exterior ? "ext_door" : "door";
}

function lineHit(p, d, q, e) {             // where line p + s·d meets line q + u·e (null if parallel)
  const den = G.cross(d, e);
  if (Math.abs(den) < 0.05) return null;
  const s = G.cross(G.sub(q, p), e) / den;
  return G.add(p, G.mul(d, s));
}

/**
 * One level of a scan → { walls, openings, rooms, items, settings, source }.
 * Walls come from each room's outline (inside faces) set back by the measured wall thickness, so rooms always
 * close; walls the scanner found outside any room are added too. Doors and windows land in the wall they were
 * found in, at their standard size when the scanner matched one, swinging into the room.
 */
export function fromBuilding(b, levelIndex = 0) {
  const L = b.levels[levelIndex];
  if (!L) throw new Error("That scan has no floor plan yet.");
  const ang = -(b.alignAngle || 0), c = Math.cos(ang), s = Math.sin(ang);
  const P = (q) => ({ x: (c * q[0] - s * q[1]) * M2IN, y: (s * q[0] + c * q[1]) * M2IN });
  const R = (q) => ({ x: c * q[0] - s * q[1], y: s * q[0] + c * q[1] });            // directions (no scale)
  const scanWalls = (L.walls || []).map((w) => ({ a: P(w.a), b: P(w.b), t: w.thickness * M2IN, h: w.height * M2IN }));
  const rooms = (L.rooms || []).filter((r) => r.polygon && r.polygon.length >= 3)
    .map((r) => ({ src: r, poly: despike(r.polygon.map(P)), low: (r.ceilingHeight || 2.4384) * M2IN }));

  const lows = rooms.map((r) => r.low).sort((x, y) => x - y);
  const H = lows.length ? r8(lows[Math.floor(lows.length / 2)]) : r8(Math.min(...scanWalls.map((w) => w.h).concat([96])));

  const walls = [];
  const add = (a, b2, t, h) => {             // add a wall, minus any part already covered by a parallel wall
    const Lw = G.dist(a, b2);
    if (Lw < 2) return;
    const d = G.unit(G.sub(b2, a));
    let segs = [[0, Lw]];
    for (const w of walls) {
      const wd = G.wallDir(w);
      if (Math.abs(G.cross(d, wd)) > 0.06) continue;
      if (Math.abs(G.cross(d, G.sub(w.a, a))) > (t + w.thickness) / 2 + 1) continue;
      const t0 = G.dot(G.sub(w.a, a), d), t1 = G.dot(G.sub(w.b, a), d), c0 = Math.min(t0, t1) - 1, c1 = Math.max(t0, t1) + 1;
      segs = segs.flatMap(([s0, s1]) => {
        if (c1 <= s0 || c0 >= s1) return [[s0, s1]];
        const out = [];
        if (c0 > s0) out.push([s0, c0 + 1]);          // stop right at the wall that's there: a gap would leave the room open
        if (c1 < s1) out.push([c1 - 1, s1]);
        return out;
      });
    }
    for (const [s0, s1] of segs) {
      if (s1 - s0 < 6) continue;
      walls.push({ a: G.add(a, G.mul(d, s0)), b: G.add(a, G.mul(d, s1)), thickness: r8(t), height: h && Math.abs(h - H) > 6 ? r8(h) : null });
    }
  };

  // How much of a room's outline runs along a scanned wall's inside face. An outline that doesn't (a room the
  // walls don't close in, traced from the bits of floor the scanner saw) would make dozens of stray walls, so
  // its walls come from the scanned walls alone.
  const along = (r) => {
    let on = 0, all = 0;
    const n = r.poly.length;
    for (let i = 0; i < n; i++) {
      const p = r.poly[i], q = r.poly[(i + 1) % n], len = G.dist(p, q);
      all += len;
      if (len < 0.5) continue;
      const d = G.unit(G.sub(q, p)), m = G.lerp(p, q, 0.5);
      const hit = scanWalls.some((w) => {
        const wd = G.unit(G.sub(w.b, w.a));
        if (Math.abs(G.cross(d, wd)) > 0.06) return false;
        const off = Math.abs(G.cross(wd, G.sub(m, w.a))), t = G.dot(G.sub(m, w.a), wd);
        return Math.abs(off - w.t / 2) < 3 && t > -6 && t < G.dist(w.a, w.b) + 6;
      });
      if (hit) on += len;
    }
    return all > 0 ? on / all : 0;
  };
  const traced = rooms.filter((r) => along(r) >= 0.8);
  const loose = rooms.length - traced.length;

  // 1) every room's outline, set back to the wall centers
  for (const r of traced) {
    const n = r.poly.length, lines = [];
    for (let i = 0; i < n; i++) {
      const p = r.poly[i], q = r.poly[(i + 1) % n], d = G.unit(G.sub(q, p)), m = G.lerp(p, q, 0.5);
      let nn = G.perp(d);
      if (G.pointInPoly(G.add(m, nn), r.poly)) nn = G.mul(nn, -1);                    // outward
      let t = DEFAULT_T, h = null;                                                       // the scanned wall behind this side
      let best = 1e9;
      for (const w of scanWalls) {
        const wd = G.unit(G.sub(w.b, w.a));
        if (Math.abs(G.cross(d, wd)) > 0.06) continue;
        const off = Math.abs(G.cross(wd, G.sub(m, w.a))), along = G.dot(G.sub(m, w.a), wd);
        if (along < -6 || along > G.dist(w.a, w.b) + 6) continue;
        const miss = Math.abs(off - w.t / 2);
        if (miss < 3 && miss < best) { best = miss; t = w.t; h = w.h; }
      }
      lines.push({ p: G.add(p, G.mul(nn, t / 2)), d, t, h: h && h > H + 6 ? h : null });     // gable walls keep their height
    }
    const corners = [];
    for (let i = 0; i < n; i++) {
      const A = lines[(i + n - 1) % n], B = lines[i];
      const x = lineHit(A.p, A.d, B.p, B.d);
      corners.push(x && G.dist(x, B.p) < 48 ? x : B.p);
    }
    for (let i = 0; i < n; i++) add(corners[i], corners[(i + 1) % n], lines[i].t, lines[i].h);
  }
  const roomWalls = walls.length;

  // 2) walls the scanner found that no room outline accounts for (outside walls, stubs, half walls)
  for (const w of scanWalls) add(w.a, w.b, w.t, w.h);

  // 3) tie the ends of those extra walls into the wall they run into
  for (let i = roomWalls; i < walls.length; i++) {
    const w = walls[i], d = G.wallDir(w);
    for (const end of ["a", "b"]) {
      const e = w[end];
      if (walls.some((o) => o !== w && (G.dist(o.a, e) < 1 || G.dist(o.b, e) < 1))) continue;
      let bestHit = null, bestMove = 8;
      for (const o of walls) {
        if (o === w) continue;
        const od = G.wallDir(o);
        if (Math.abs(G.cross(d, od)) < 0.34) continue;                                  // needs a real angle (>20°)
        const x = lineHit(e, d, o.a, od);
        if (!x) continue;
        const along = G.dot(G.sub(x, o.a), od);
        if (along < -1 || along > G.wallLen(o) + 1) continue;
        const move = G.dist(x, e);
        if (move < bestMove) { bestMove = move; bestHit = x; }
      }
      if (bestHit) w[end] = bestHit;
    }
  }

  const out = walls.filter((w) => G.wallLen(w) >= 2).map((w) => ({
    id: G.uid("w"), a: { x: r8(w.a.x), y: r8(w.a.y) }, b: { x: r8(w.b.x), y: r8(w.b.y) }, thickness: w.thickness, height: w.height,
  }));

  // 4) doors and windows
  const inRoom = (p) => rooms.some((r) => G.pointInPoly(p, r.poly));
  const faces = L.faces || [];
  const openings = [];
  let skipped = 0;
  for (const o of L.openings || []) {
    const a = P(o.a), b2 = P(o.b), m = G.lerp(a, b2, 0.5), od = G.unit(G.sub(b2, a));
    let best = null;
    for (const w of out) {
      const wd = G.wallDir(w), Lw = G.wallLen(w), rel = G.sub(m, w.a);
      if (Math.abs(G.cross(od, wd)) > 0.2) continue;
      const along = G.dot(rel, wd), off = Math.abs(G.cross(wd, rel));
      if (off > w.thickness / 2 + 8 || along < -2 || along > Lw + 2) continue;
      if (!best || off < best.off) best = { w, along, off };
    }
    if (!best) { skipped++; continue; }
    const sz = o.size;
    let width = sz ? sz.width : Math.round(o.width * M2IN * 2) / 2;
    const height = sz ? sz.height : Math.round((o.head - o.sill) * M2IN * 2) / 2;
    const type = openingType(o, width), def = BY_TYPE[type];
    const w = best.w, Lw = G.wallLen(w), wd = G.wallDir(w), n = G.perp(wd);
    width = Math.min(width, Math.max(6, Lw - 2));
    // swing into the room (between two rooms: toward the side the scanner saw it from)
    const look = w.thickness / 2 + 14, plus = inRoom(G.add(m, G.mul(n, look))), minus = inRoom(G.sub(m, G.mul(n, look)));
    let side = plus && !minus ? 1 : minus && !plus ? -1 : 0;
    if (!side) {
      const f = faces.find((x) => x.id === (o.faces || [])[0]);
      side = f && G.dot(R(f.normal), n) < 0 ? -1 : 1;
    }
    openings.push({
      id: G.uid("o"), type, kind: def.opening, wall: w.id,
      pos: r8(G.clamp(best.along, width / 2 + 1, Lw - width / 2 - 1)),
      width, height: Math.max(12, height), sill: o.kind === "window" ? Math.round(o.sill * M2IN * 2) / 2 : 0, hinge: 1, side,
    });
  }

  // 5) room names and ceiling notes
  const roomMeta = rooms.map((r) => {
    const lp = G.labelPoint(r.poly);
    return { id: G.uid("r"), x: r8(lp.x), y: r8(lp.y), name: (r.src.name || "").slice(0, 40), floor: "oak", note: ceilingNote(r.src),
      ceiling: ceilingShape(r.src, P, R) };
  });

  const notes = [...(b.notes || [])];
  if (loose) notes.push(`${loose === 1 ? "A room isn't" : `${loose} rooms aren't`} closed in by the walls the scanner found — its walls were drawn from the scan; check for gaps.`);
  if (skipped) notes.push(`${skipped} door${skipped > 1 ? "s/windows" : "/window"} couldn't be placed in a wall.`);
  // a roof the scan saw from outside sits on the top level: its parts in plan inches, heights above this floor
  const roof = levelIndex === b.levels.length - 1 ? (b.roof || []).filter((q) => q.outline && q.outline.length >= 3).map((q) => {
    const g = R(q.gradient);
    return { outline: q.outline.map((v) => { const p = P(v); return { x: r8(p.x), y: r8(p.y) }; }), gx: +g.x.toFixed(5), gy: +g.y.toFixed(5),
      h: +((q.height - L.elevation) * M2IN).toFixed(2) };
  }) : [];
  return {
    ...(roof.length ? { roof } : {}),
    walls: out, openings, items: [], rooms: roomMeta,
    settings: { wallHeight: H, wallThickness: DEFAULT_T, wallColor: "white", floor: "oak", snap: 3, dims: true },
    source: { kind: "scan", engine: b.engineVersion || "", level: levelIndex + 1, levels: b.levels.length, stage: b.stage || "", notes },
  };
}
