// 3D models of everything in the library, plus materials and procedural textures.
// Models are built in INCHES: x across the width, z through the depth (the back is at z = −d/2, against the wall),
// y up. Floor items stand on y = 0; wall items' bottom is y = 0 (placed at their height off the floor);
// ceiling items hang DOWN from y = 0 (placed at the ceiling). The caller scales by 0.0254 to meters.
import * as THREE from "../vendor/three.module.js";
import { RoundedBoxGeometry } from "../vendor/RoundedBoxGeometry.js";
import { FINISHES, TOPS, FABRICS, WALL_COLORS } from "./catalog.js";

const cache = new Map();
const once = (key, make) => { let v = cache.get(key); if (v === undefined) { v = make(); cache.set(key, v); } return v; };

function rng(seed) {                    // small deterministic random (same plan → same books, planks…)
  let s = 0;
  for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) | 0;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ---------------------------------------------------------------- textures
function canvasTex(key, size, paint, srgb = true) {
  return once("tex:" + key, () => {
    const c = document.createElement("canvas"); c.width = c.height = size;
    paint(c.getContext("2d"), size);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}
function noise(ctx, size, base, amp, r) {
  const img = ctx.getImageData(0, 0, size, size), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amp;
    d[i] = Math.max(0, Math.min(255, (base ? base[0] : d[i]) + n));
    d[i + 1] = Math.max(0, Math.min(255, (base ? base[1] : d[i + 1]) + n));
    d[i + 2] = Math.max(0, Math.min(255, (base ? base[2] : d[i + 2]) + n));
  }
  ctx.putImageData(img, 0, 0);
}
const grainTex = () => canvasTex("grain", 256, (x, S) => {
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, S, S);
  const r = rng("grain");
  for (let i = 0; i < 70; i++) {
    x.strokeStyle = `rgba(80,50,25,${0.04 + r() * 0.12})`; x.lineWidth = 0.6 + r() * 2.2;
    const y0 = r() * S, a = 1 + r() * 4, f = 1 + Math.floor(r() * 3);
    x.beginPath();
    for (let px = -2; px <= S + 2; px += 4) { const y = y0 + Math.sin(px / S * Math.PI * 2 * f + i) * a; px < 0 ? x.moveTo(px, y) : x.lineTo(px, y); }
    x.stroke();
    if (y0 > S - 8 || y0 < 8) { x.save(); x.translate(0, y0 > S / 2 ? -S : S); x.stroke(); x.restore(); }
  }
});
const weaveTex = () => canvasTex("weave", 128, (x, S) => { x.fillStyle = "#f2f2f2"; x.fillRect(0, 0, S, S); noise(x, S, [238, 238, 238], 26, rng("weave")); });
const marbleTex = () => canvasTex("marble", 512, (x, S) => {
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, S, S);
  const r = rng("marble");
  for (let i = 0; i < 14; i++) {
    x.strokeStyle = `rgba(120,120,128,${0.12 + r() * 0.25})`; x.lineWidth = 0.6 + r() * 2;
    let px = r() * S, py = 0; x.beginPath(); x.moveTo(px, py);
    while (py < S) { px += (r() - 0.45) * 30; py += 8 + r() * 20; x.lineTo(px, py); }
    x.stroke();
  }
});
const speckleTex = () => canvasTex("speckle", 256, (x, S) => {
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, S, S); const r = rng("speck");
  for (let i = 0; i < 2600; i++) { const g = 120 + r() * 135; x.fillStyle = `rgb(${g},${g},${g})`; x.fillRect(r() * S, r() * S, 1 + r() * 2.5, 1 + r() * 2.5); }
});

/** Floor finishes. Each texture covers `span` inches; UVs are in meters, so repeat = 1 / span(m). */
const FLOOR_TEX = {
  oak: { span: 60, rough: 0.5, paint: (x, S) => planks(x, S, 60, 5, [24, 60], [32, 40, 54, 64], "oak") },
  walnut: { span: 60, rough: 0.45, paint: (x, S) => planks(x, S, 60, 5, [24, 60], [24, 34, 24, 34], "walnut") },
  lvp: { span: 56, rough: 0.55, paint: (x, S) => planks(x, S, 56, 7, [36, 56], [30, 6, 60, 70], "lvp") },
  tile: { span: 48, rough: 0.18, paint: (x, S) => tiles(x, S, 48, 12, 12, [0, 0, 95, 97], "#c9c9c4", 0) },
  tile_dark: { span: 48, rough: 0.35, paint: (x, S) => tiles(x, S, 48, 24, 12, [210, 6, 30, 38], "#7d7d78", 12) },
  carpet: { span: 24, rough: 1, paint: (x, S) => { x.fillStyle = "#cdc3b4"; x.fillRect(0, 0, S, S); noise(x, S, null, 34, rng("carpet")); } },
  concrete: { span: 72, rough: 0.8, paint: (x, S) => {
    x.fillStyle = "#b3b2ac"; x.fillRect(0, 0, S, S); const r = rng("conc");
    for (let i = 0; i < 260; i++) { x.fillStyle = `rgba(${r() < 0.5 ? "90,90,86" : "220,220,214"},${0.03 + r() * 0.05})`; x.beginPath(); x.arc(r() * S, r() * S, 10 + r() * 60, 0, 7); x.fill(); }
    noise(x, S, null, 14, r);
  } },
};
function planks(x, S, span, width, [lmin, lmax], [h, s, l0, l1], seed) {
  const r = rng(seed), px = S / span;
  const rows = Math.round(span / width);
  for (let row = 0; row < rows; row++) {
    let at = -r() * lmax;
    while (at < span) {
      const L = lmin + r() * (lmax - lmin), l = l0 + r() * (l1 - l0);
      const col = `hsl(${h + (r() - 0.5) * 4},${s}%,${l}%)`;
      const y = row * width * px, X = at * px, W = L * px, H = width * px;
      const seeds = Array.from({ length: 7 }, () => [r(), r(), r(), r(), r()]);
      for (const off of [0, span * px, -span * px]) {
        x.fillStyle = col;
        x.fillRect(X + off, y, W, H);
        x.strokeStyle = `hsla(${h},${s}%,${l - 12}%,0.35)`;
        for (const [a, b2, c, d, e] of seeds) { x.lineWidth = 0.5 + a; const gy = y + b2 * H; x.beginPath(); x.moveTo(X + off, gy); x.bezierCurveTo(X + off + W / 3, gy + (c - 0.5) * 6, X + off + 2 * W / 3, gy + (d - 0.5) * 6, X + off + W, gy + (e - 0.5) * 3); x.stroke(); }
        x.fillStyle = "rgba(40,28,18,0.55)"; x.fillRect(X + off, y, 1.2, H);
      }
      at += L;
    }
    x.fillStyle = "rgba(40,28,18,0.5)"; x.fillRect(0, row * width * px, S, 1.4);
  }
}
function tiles(x, S, span, tw, th, [h, s, l0, l1], grout, stagger) {
  const r = rng("tile" + tw), px = S / span;
  x.fillStyle = grout; x.fillRect(0, 0, S, S);
  for (let row = 0; row * th < span; row++) {
    const off = row % 2 ? stagger : 0;
    for (let c = -1; c * tw < span + tw; c++) {
      const X = (c * tw + off) * px, Y = row * th * px;
      x.fillStyle = `hsl(${h},${s}%,${l0 + r() * (l1 - l0)}%)`;
      x.fillRect(X + 1.2, Y + 1.2, tw * px - 2.4, th * px - 2.4);
    }
  }
  noise(x, S, null, 10, r);
}
export function floorMaterial(id) {
  const f = Object.hasOwn(FLOOR_TEX, id) ? FLOOR_TEX[id] : FLOOR_TEX.oak;
  return once("floor:" + id, () => {
    const t = canvasTex("floor:" + id, 1024, f.paint);
    t.repeat.set(1 / (f.span * 0.0254), 1 / (f.span * 0.0254));
    return new THREE.MeshStandardMaterial({ map: t, roughness: f.rough, metalness: 0 });
  });
}

// ---------------------------------------------------------------- materials
const S = (key, o) => once("m:" + key, () => new THREE.MeshStandardMaterial(o));
export const M = {
  porcelain: () => S("porcelain", { color: "#fbfbf9", roughness: 0.08 }),
  chrome: () => S("chrome", { color: "#e2e2e2", roughness: 0.1, metalness: 1 }),
  nickel: () => S("nickel", { color: "#bdb8ae", roughness: 0.3, metalness: 1 }),
  steel: () => S("steel", { color: "#c3c6c8", roughness: 0.32, metalness: 0.85 }),
  darkSteel: () => S("darkSteel", { color: "#8d9093", roughness: 0.35, metalness: 0.9 }),
  brass: () => S("brass", { color: "#c9a25a", roughness: 0.3, metalness: 1 }),
  blackMetal: () => S("blackMetal", { color: "#232323", roughness: 0.45, metalness: 0.5 }),
  bronze: () => S("bronze", { color: "#3d3630", roughness: 0.45, metalness: 0.4 }),
  blackGlass: () => S("blackGlass", { color: "#0b0b0c", roughness: 0.06, metalness: 0.3 }),
  screen: () => S("screen", { color: "#07090c", roughness: 0.08, metalness: 0.2, emissive: "#0c1420", emissiveIntensity: 1 }),
  glass: () => once("m:glass", () => new THREE.MeshStandardMaterial({ color: "#d7e9ef", roughness: 0.03, metalness: 0.1, transparent: true, opacity: 0.2, depthWrite: false })),
  mirror: () => S("mirror", { color: "#f2f2f2", roughness: 0.02, metalness: 1 }),
  trim: () => S("trim", { color: "#f7f6f1", roughness: 0.38 }),
  door: () => S("door", { color: "#f6f5f0", roughness: 0.35 }),
  extDoor: () => S("extDoor", { color: "#2f3d4f", roughness: 0.35 }),
  plastic: () => S("plastic", { color: "#f4f3ef", roughness: 0.4 }),
  appliance: () => S("appliance", { color: "#f4f4f2", roughness: 0.22 }),
  dark: () => S("dark", { color: "#2b2b2b", roughness: 0.8 }),
  gap: () => S("gap", { color: "#2a2724", roughness: 1 }),
  toe: () => S("toe", { color: "#3a3734", roughness: 0.9 }),
  rubber: () => S("rubber", { color: "#1c1c1c", roughness: 0.9 }),
  copper: () => S("copper", { color: "#b87333", roughness: 0.35, metalness: 1 }),
  bulb: () => S("bulb", { color: "#ffffff", emissive: "#fff0d2", emissiveIntensity: 2.4, roughness: 0.5 }),
  frosted: () => S("frosted", { color: "#ffffff", emissive: "#fff2dc", emissiveIntensity: 1.25, roughness: 0.6 }),
  shadeGlow: () => S("shadeGlow", { color: "#f3ede2", emissive: "#ffe3b8", emissiveIntensity: 0.55, roughness: 0.9, side: THREE.DoubleSide }),
  ceiling: () => S("ceiling", { color: "#fbfbf8", roughness: 0.95 }),
  roof: () => S("roof", { color: "#6b6560", roughness: 0.9 }),
  wallCap: () => S("wallCap", { color: "#5d636b", roughness: 0.9 }),
  ground: () => S("ground", { color: "#e7e4dc", roughness: 1 }),
  led: () => S("led", { color: "#ff3b30", emissive: "#ff2b20", emissiveIntensity: 2 }),
};
const colorFor = (list, id) => (list.find((x) => x.id === id) || list[0]).c;
export function finishMat(id) {
  if (id === "steel") return M.steel();
  const c = colorFor(FINISHES, id), wood = ["oak", "walnut", "espresso"].includes(id);
  return S("fin:" + id, wood ? { color: c, roughness: 0.55, map: grainTex() } : { color: c, roughness: id === "white" ? 0.33 : 0.42 });
}
export function topMat(id) {
  const c = colorFor(TOPS, id);
  const o = { quartz: { roughness: 0.16, map: speckleTex() }, marble: { roughness: 0.12, map: marbleTex() }, granite: { roughness: 0.12, map: speckleTex() }, butcher: { roughness: 0.55, map: grainTex() }, concrete: { roughness: 0.8, map: weaveTex() } }[id] || { roughness: 0.2 };
  return S("top:" + id, { color: id === "quartz" ? "#f1efea" : c, ...o });
}
export function fabricMat(id, shade = 1) {
  const c = new THREE.Color(colorFor(FABRICS, id)).multiplyScalar(shade);
  return S(`fab:${id}:${shade}`, { color: c, roughness: id === "leather" ? 0.5 : 0.96, map: weaveTex() });
}
export function wallMat(id) {
  return S("wall:" + id, { color: colorFor(WALL_COLORS, id), roughness: 0.92 });
}

// ---------------------------------------------------------------- modelling kit
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const unitCyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 28);
const unitSph = new THREE.SphereGeometry(0.5, 24, 16);
export { unitBox };

function kit(g, lights = []) {
  const put = (mesh, x, y, z, shadow = true) => { mesh.position.set(x, y, z); mesh.castShadow = shadow; mesh.receiveShadow = true; g.add(mesh); return mesh; };
  const K = {
    g, lights,
    /** Box w × h × d with its BOTTOM at y. */
    box: (w, h, d, m, x = 0, y = 0, z = 0, shadow = true) => { const o = new THREE.Mesh(unitBox, m); o.scale.set(Math.max(w, 0.01), Math.max(h, 0.01), Math.max(d, 0.01)); return put(o, x, y + h / 2, z, shadow); },
    rbox: (w, h, d, r, m, x = 0, y = 0, z = 0) => {
      const rr = Math.max(0.05, Math.min(r, w / 2 - 0.01, h / 2 - 0.01, d / 2 - 0.01));
      const geo = once(`rb:${w.toFixed(2)}|${h.toFixed(2)}|${d.toFixed(2)}|${rr.toFixed(2)}`, () => new RoundedBoxGeometry(w, h, d, 3, rr));
      return put(new THREE.Mesh(geo, m), x, y + h / 2, z);
    },
    /** Upright cylinder (ellipse dx × dz) with its bottom at y. */
    cyl: (dx, h, dz, m, x = 0, y = 0, z = 0, shadow = true) => { const o = new THREE.Mesh(unitCyl, m); o.scale.set(dx, h, dz); return put(o, x, y + h / 2, z, shadow); },
    cone: (rt, rb, h, m, x = 0, y = 0, z = 0, open = false, seg = 28) => {
      const geo = once(`cone:${rt}|${rb}|${h}|${open}|${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open));
      return put(new THREE.Mesh(geo, m), x, y + h / 2, z);
    },
    /** Ellipsoid centered at (x, y, z). */
    sph: (dx, dy, dz, m, x = 0, y = 0, z = 0, shadow = true) => { const o = new THREE.Mesh(unitSph, m); o.scale.set(dx, dy, dz); return put(o, x, y, z, shadow); },
    /** Horizontal rod of length len centered at (x, y, z) along axis "x" or "z". */
    rod: (len, dia, m, x, y, z, axis = "x") => { const o = new THREE.Mesh(unitCyl, m); o.scale.set(dia, len, dia); if (axis === "x") o.rotation.z = Math.PI / 2; else o.rotation.x = Math.PI / 2; return put(o, x, y, z); },
    torus: (R, r, m, x, y, z, flat = true) => {
      const geo = once(`tor:${R}|${r}`, () => new THREE.TorusGeometry(R, r, 10, 40));
      const o = new THREE.Mesh(geo, m); if (flat) o.rotation.x = Math.PI / 2; return put(o, x, y, z);
    },
    lathe: (key, pts, m, sx, sz, x = 0, y = 0, z = 0) => {
      const geo = once("lathe:" + key, () => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 40));
      const ds = once("ds:" + m.uuid, () => { const c = m.clone(); c.side = THREE.DoubleSide; return c; });
      const o = new THREE.Mesh(geo, ds); o.scale.set(sx, 1, sz); return put(o, x, y, z);
    },
    /** A sub-group (for parts that rotate), added to g. */
    sub: (x = 0, y = 0, z = 0, ry = 0) => { const s = new THREE.Group(); s.position.set(x, y, z); s.rotation.y = ry; g.add(s); return kit(s, lights); },
    light: (x, y, z, i) => lights.push({ x, y, z, i }),
  };
  return K;
}

// ---------------------------------------------------------------- shared parts
/** Cabinet fronts: rows from the bottom up, each { h, n, drawer }. Fronts face +z at z = zf. */
function fronts(K, w, y0, rows, zf, m, handle, { vertHandles = "top" } = {}) {
  const gapT = 0.12;
  K.box(w - 0.2, rows.reduce((s, r) => s + r.h, 0), 0.05, M.gap(), 0, y0, zf - 0.7, false);
  let y = y0;
  for (const r of rows) {
    const dw = (w - gapT * (r.n + 1)) / r.n;
    for (let i = 0; i < r.n; i++) {
      const x = -w / 2 + gapT + dw / 2 + i * (dw + gapT);
      const fh = r.h - gapT;
      K.box(dw, fh, 0.75, m, x, y + gapT / 2, zf - 0.375);
      if (dw > 9 && fh > 9) {                    // shaker frame: stiles and rails stand proud of the panel
        const st = Math.min(2.5, dw / 5), yb = y + gapT / 2;
        for (const sx of [-1, 1]) K.box(st, fh, 0.2, m, x + sx * (dw / 2 - st / 2), yb, zf + 0.1, false);
        for (const yy of [yb, yb + fh - st]) K.box(dw - st * 2, st, 0.2, m, x, yy, zf + 0.1, false);
      }
      if (r.drawer) K.box(Math.min(6, dw * 0.5), 0.45, 0.6, handle, x, y + fh / 2 - 0.2, zf + 0.35);
      else {
        // door handle near the edge that opens (pairs open in the middle)
        const ex = r.n === 1 ? (i === 0 ? 1 : -1) : (i === 0 ? 1 : -1);
        const hx = x + ex * (dw / 2 - 1.6);
        const hy = vertHandles === "top" ? y + fh - 5 : y + 5;
        K.box(0.45, 5, 0.6, handle, hx, hy - 2.5, zf + 0.35);
      }
    }
    y += r.h;
  }
}
/** Base cabinet carcass with toe kick and fronts; returns the top-of-box height. */
function baseCab(K, w, d, h, fin, rows) {
  const m = finishMat(fin), handle = M.nickel();
  K.box(w - 0.5, 4, d - 3.5, M.toe(), 0, 0, -1.5);
  K.box(w, h - 4, d - 0.75, m, 0, 4, -0.375);
  fronts(K, w, 4, rows, d / 2, m, handle);
}
function counter(K, w, d, top, y, { overhang = 1 } = {}) {
  K.box(w, 1.5, d + overhang, topMat(top), 0, y, overhang / 2);
}
function faucet(K, x, y, z, m = M.chrome(), tall = 7) {
  K.cyl(2, 1, 2, m, x, y, z);
  K.cyl(0.9, tall, 0.9, m, x, y + 1, z);
  K.rod(5, 0.8, m, x, y + tall + 0.6, z + 2.4, "z");
  K.cyl(0.8, 1.6, 0.8, m, x, y + tall - 1, z + 4.6);
  K.box(0.5, 0.5, 3, m, x + 1.6, y + tall - 1.5, z - 0.5);
}
function lamp(K, x, y, z, light = 0.45) {
  K.cyl(4, 1, 4, M.brass(), x, y, z);
  K.cyl(0.7, 10, 0.7, M.brass(), x, y + 1, z);
  K.cone(4.5, 6.5, 8, M.shadeGlow(), x, y + 9, z, true);
  K.sph(2.2, 2.6, 2.2, M.bulb(), x, y + 11, z, false);
  K.light(x, y + 12, z, light);
}
function chair(K, w, d, h, m, seatM = m) {
  const legs = [[-w / 2 + 1.2, -d / 2 + 1.2], [w / 2 - 1.2, -d / 2 + 1.2], [-w / 2 + 1.5, d / 2 - 1.5], [w / 2 - 1.5, d / 2 - 1.5]];
  for (const [x, z] of legs) K.cone(0.65, 0.5, 17, m, x, 0, z, false, 10);
  K.rbox(w, 1.8, d - 0.5, 0.5, seatM, 0, 17, 0.25);
  for (const s of [-1, 1]) K.box(1.3, h - 18.8, 1.3, m, s * (w / 2 - 1.2), 18.8, -d / 2 + 1);
  const back = K.rbox(w - 1, 8, 1.1, 0.4, m, 0, h - 9, -d / 2 + 1);
  back.rotation.x = -0.08;
}
function shakerSlab(K, w, h, t, m, x, y, z) {
  K.box(w, h, t, m, x, y, z);
  for (const f of [-1, 1]) {
    const pw = w - 9, ph1 = h * 0.36 - 6, ph2 = h * 0.64 - 9;
    if (pw > 4) {
      K.box(pw, ph1, 0.12, m, x, y + 6, z + f * (t / 2)).castShadow = false;
      K.box(pw, ph2, 0.12, m, x, y + 6 + ph1 + 6, z + f * (t / 2)).castShadow = false;
    }
  }
}

// ---------------------------------------------------------------- the models
const B = Object.create(null);
// ---- bath
B.toilet = (K) => {
  const p = M.porcelain();
  K.rbox(17, 14, 7.5, 1, p, 0, 15.5, -10.2);
  K.rbox(18.2, 1.3, 8.4, 0.5, p, 0, 29.4, -10.2);
  K.box(1.6, 0.5, 1, M.chrome(), -6, 26.5, -6.3);
  K.cone(7.2, 5.2, 14.5, p, 0, 0, 3).scale.z = 1.3;
  K.cyl(10, 1.6, 12, p, 0, 0, 1.5);
  K.cyl(14.6, 1.2, 18.4, p, 0, 14.5, 3.6);
  K.cyl(13.6, 0.8, 16.6, p, 0, 15.7, 3.6);
};
B.vanity = (K, it) => {
  const h = it.h;
  baseCab(K, it.w, it.d, h, it.finish, [{ h: h - 4, n: it.w >= 30 ? 2 : 1 }]);
  counter(K, it.w, it.d, it.top, h, { overhang: 0.75 });
  const n = it.w >= 60 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? 0 : (i ? 1 : -1) * it.w / 4;
    K.lathe("vessel", [[0, 0.6], [2.6, 0.6], [3, 0], [6.6, 1.2], [8, 5], [7.5, 5], [6.2, 1.9], [0, 1.4]], M.porcelain(), 1, 0.78, x, h + 1.5, 1.2);
    faucet(K, x, h + 1.5, -it.d / 2 + 2.5, M.chrome(), 8.5);
  }
};
B.pedestal_sink = (K, it) => {
  const p = M.porcelain();
  K.cone(3.2, 4.6, 28.5, p, 0, 0, -2);
  K.lathe("pedestal", [[0, 0], [4, 0], [9.5, 3.5], [11, 6], [10.4, 6], [8.6, 3.4], [0, 2.4]], p, it.w / 22, (it.d / 18) * 0.82, 0, it.h - 6, 0.5);
  faucet(K, 0, it.h, -it.d / 2 + 2.2, M.chrome(), 5.5);
};
B.tub = (K, it) => {
  const p = M.porcelain(), w = it.w, d = it.d, h = it.h;
  K.box(w, 2, d, p, 0, 0, 0);
  K.box(w, h, 3, p, 0, 0, d / 2 - 1.5);
  K.box(w, h, 2.5, p, 0, 0, -d / 2 + 1.25);
  K.box(4, h, d - 5.5, p, -w / 2 + 2, 0, -0.25);
  K.box(3, h, d - 5.5, p, w / 2 - 1.5, 0, -0.25);
  K.cyl(1.8, 0.1, 1.8, M.chrome(), -w / 2 + 9, 2, 0);
  K.rod(4, 1.1, M.chrome(), -w / 2 + 2, h + 4, 0, "x");
  K.cyl(2.2, 0.6, 2.2, M.chrome(), -w / 2 + 0.3, h + 10, 0).rotation.z = Math.PI / 2;
};
B.tub_free = (K, it) => {
  const r = 1;
  K.lathe("freetub" + it.h, [[0, 0], [0.72 * r, 0], [0.8, 1.5], [0.95, it.h * 0.7], [1, it.h], [0.94, it.h], [0.88, it.h * 0.7], [0.75, 3], [0, 3]], M.porcelain(), it.w / 2, it.d / 2, 0, 0, 0);
  K.cyl(1.4, 38, 1.4, M.chrome(), it.w / 2 - 3, 0, it.d / 2 + 4);
  K.rod(7, 1.1, M.chrome(), it.w / 2 - 3, 37, it.d / 2 + 0.6, "z");
};
B.shower = (K, it) => {
  const w = it.w, d = it.d;
  K.box(w, 3.5, d, M.porcelain(), 0, 0, 0);
  K.cyl(3.2, 0.1, 3.2, M.chrome(), 0, 3.5, 0, false);
  K.box(w - 1, 72, 0.4, M.glass(), 0, 3.5, d / 2 - 1.2, false);
  K.box(w, 1, 1.2, M.chrome(), 0, 75.5, d / 2 - 1.2);
  for (const s of [-1, 1]) K.box(0.8, 72, 1.2, M.chrome(), s * (w / 2 - 0.4), 3.5, d / 2 - 1.2);
  K.box(0.6, 12, 1.2, M.chrome(), 0, 38, d / 2 - 0.2);
  K.rod(8, 0.9, M.chrome(), 0, 78, -d / 2 + 4, "z");
  K.cyl(6, 1, 6, M.chrome(), 0, 76.5, -d / 2 + 8);
  K.cyl(3.4, 0.6, 3.4, M.chrome(), 0, 46, -d / 2 + 0.3).rotation.x = Math.PI / 2;
};
B.mirror = (K, it) => {
  K.box(it.w, it.h, 0.8, M.blackMetal(), 0, 0, -it.d / 2 + 0.4);
  K.box(it.w - 1.6, it.h - 1.6, 0.1, M.mirror(), 0, 0.8, -it.d / 2 + 0.85, false);
};
B.towel_bar = (K, it) => {
  for (const s of [-1, 1]) K.rod(2.6, 0.9, M.chrome(), s * (it.w / 2 - 1), 1, -it.d / 2 + 1.3, "z");
  K.rod(it.w - 1, 0.7, M.chrome(), 0, 1, -it.d / 2 + 2.5, "x");
  K.box(it.w * 0.62, 16, 0.8, fabricMat("cream", 1.05), 0, -14.6, -it.d / 2 + 2.5);
};
B.bath_fan = (K) => {
  K.box(10.5, 0.5, 10.5, M.plastic(), 0, -0.5, 0);
  for (let i = -2; i <= 2; i++) K.box(8, 0.06, 0.5, M.gap(), 0, -0.56, i * 1.6, false);
};
// ---- kitchen
B.fridge = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w, h, d - 2, m, 0, 0, -1);
  K.box(w - 0.2, h - 0.5, 0.05, M.gap(), 0, 0.3, d / 2 - 1.9, false);
  const split = h * 0.36;
  K.box(w - 0.3, split - 1, 2, m, 0, 0.5, d / 2 - 1);
  for (const s of [-1, 1]) K.box(w / 2 - 0.3, h - split - 0.6, 2, m, s * w / 4, split + 0.2, d / 2 - 1);
  for (const s of [-1, 1]) {
    K.box(0.8, 26, 0.8, M.steel(), s * 1.6, split + 12, d / 2 + 1.2);
    for (const y of [split + 13, split + 37]) K.box(0.8, 0.8, 1.2, M.steel(), s * 1.6, y, d / 2 + 0.4);
  }
  K.box(w * 0.7, 0.8, 0.8, M.steel(), 0, split - 4, d / 2 + 1.2);
  K.box(1, 1, 1.2, M.blackGlass(), w / 4, split + 46, d / 2 + 0.1);
};
B.range = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d;
  K.box(w, 35, d - 1, m, 0, 0, -0.5);
  K.box(w, 1, d - 2, M.blackGlass(), 0, 35, 0);
  for (const [x, z, r] of [[-7, -5, 4], [7, -5, 3.2], [-7, 6, 3.2], [7, 6, 4]]) {
    K.cyl(r * 2, 0.15, r * 2, M.darkSteel(), x * w / 30, 36, z, false);
    K.cyl(r * 1.2, 0.18, r * 1.2, M.blackMetal(), x * w / 30, 36.05, z, false);
  }
  K.box(w, 4.5, 1.5, m, 0, 36, -d / 2 + 0.75);
  for (let i = 0; i < 5; i++) K.cyl(1.4, 0.9, 1.4, M.blackMetal(), -w / 2 + 3 + i * (w - 6) / 4, 31.5, d / 2 - 0.2).rotation.x = Math.PI / 2;
  K.box(w - 2, 0.3, 0.05, M.gap(), 0, 27.6, d / 2 - 0.45, false);
  K.box(w - 9, 11, 0.1, M.blackGlass(), 0, 12, d / 2 - 0.45, false);
  K.rod(w - 6, 0.9, M.steel(), 0, 26.2, d / 2 + 1.1, "x");
  for (const s of [-1, 1]) K.box(0.6, 0.6, 1.4, M.steel(), s * (w / 2 - 4), 25.9, d / 2 + 0.3);
  K.box(w - 2, 0.3, 0.05, M.gap(), 0, 5.5, d / 2 - 0.45, false);
};
B.dishwasher = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w - 0.5, 4, d - 3.5, M.toe(), 0, 0, -1.5);
  K.box(w, h - 4, d - 0.75, M.gap(), 0, 4, -0.375);
  K.box(w - 0.2, h - 4.2, 0.75, m, 0, 4.1, d / 2 - 0.375);
  K.rod(w - 5, 0.8, M.steel(), 0, h - 4.5, d / 2 + 1, "x");
  counter(K, w, d, it.top || "quartz", h);
};
B.micro_hood = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w, h, d, m, 0, 0, 0);
  K.box(w * 0.66, h - 4, 0.1, M.blackGlass(), -w * 0.12, 2, d / 2 + 0.02, false);
  K.box(w * 0.2, h - 4, 0.1, M.blackGlass(), w * 0.37, 2, d / 2 + 0.02, false);
  K.box(0.7, h - 6, 0.8, M.steel(), w * 0.23, 3, d / 2 + 0.5);
  K.box(4, 0.1, 2, M.frosted(), -w / 4, -0.05, 0, false);
  K.box(4, 0.1, 2, M.frosted(), w / 4, -0.05, 0, false);
};
B.range_hood = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d;
  K.box(w, 2.5, d, m, 0, 0, 0);
  const geo = once("hoodfrustum", () => { const c = new THREE.CylinderGeometry(Math.SQRT1_2 * 0.42, Math.SQRT1_2, 1, 4, 1); c.rotateY(Math.PI / 4); return c; });
  const f = new THREE.Mesh(geo, m);
  f.scale.set(w, 8, d); f.position.set(0, 6.5, 0); f.castShadow = f.receiveShadow = true;
  K.g.add(f);
  K.box(w * 0.4, it.h - 10.5, d * 0.45, m, 0, 10.5, -d / 2 + d * 0.225);
  K.box(w - 4, 0.1, d - 4, M.darkSteel(), 0, -0.05, 0, false);
};
B.island = (K, it) => {
  const w = it.w, d = it.d;
  const body = K.sub(0, 0, -6 + 0, Math.PI);
  baseCab(body, w - 2, d - 12, 34.5, it.finish, [{ h: 5.5, n: Math.max(1, Math.round((w - 2) / 30)), drawer: true }, { h: 25, n: Math.max(2, Math.round((w - 2) / 18)) }]);
  K.box(w, 1.5, d, topMat(it.top), 0, 34.5, 0);
};
// ---- cabinets
B.base_cab = (K, it) => {
  const n = it.w > 21 ? 2 : 1;
  baseCab(K, it.w, it.d, it.h, it.finish, [{ h: it.h - 4 - 6, n }, { h: 6, n, drawer: true }]);
  counter(K, it.w, it.d, it.top, it.h);
};
B.drawer_base = (K, it) => {
  const r = it.h - 4;
  baseCab(K, it.w, it.d, it.h, it.finish, [{ h: r * 0.34, n: 1, drawer: true }, { h: r * 0.27, n: 1, drawer: true }, { h: r * 0.22, n: 1, drawer: true }, { h: r * 0.17, n: 1, drawer: true }]);
  counter(K, it.w, it.d, it.top, it.h);
};
B.sink_base = (K, it) => {
  baseCab(K, it.w, it.d, it.h, it.finish, [{ h: it.h - 4 - 6, n: it.w > 21 ? 2 : 1 }, { h: 6, n: 1, drawer: true }]);
  counter(K, it.w, it.d, it.top, it.h);
  const sw = Math.min(30, it.w - 6);
  K.box(sw, 0.06, 16, M.darkSteel(), 0, it.h + 1.5, -it.d / 2 + 12, false);
  K.box(sw - 1.5, 0.07, 14.5, S("sinkIn", { color: "#5e6266", roughness: 0.35, metalness: 0.8 }), 0, it.h + 1.5, -it.d / 2 + 12, false);
  K.cyl(1.8, 1, 1.8, M.chrome(), 0, it.h + 1.5, -it.d / 2 + 2.2);
  K.cyl(1.1, 14, 1.1, M.chrome(), 0, it.h + 2.5, -it.d / 2 + 2.2);
  K.torus(3.2, 0.55, M.chrome(), 0, it.h + 16.5, -it.d / 2 + 5.4, false).rotation.y = Math.PI / 2;
  K.cyl(1, 3, 1, M.chrome(), 0, it.h + 13.2, -it.d / 2 + 8.6);
};
B.corner_base = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w - 0.5, 4, d - 3.5, M.toe(), 0, 0, -1.5);
  K.box(w, h - 4, d - 0.75, m, 0, 4, -0.375);
  const dw = Math.max(9, w - 24);
  const door = K.sub(-w / 2 + dw / 2, 0, 0);
  fronts(door, dw, 4, [{ h: h - 4, n: 1 }], d / 2, m, M.nickel());
  counter(K, w, d, it.top, h);
};
B.wall_cab = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w, h, d - 0.75, m, 0, 0, -0.375);
  fronts(K, w, 0, [{ h, n: w > 24 ? 2 : 1 }], d / 2, m, M.nickel(), { vertHandles: "bottom" });
  K.box(w, 0.1, d - 2, M.frosted(), 0, -0.05, -1, false);
};
const tall = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h, n = w > 24 ? 2 : 1;
  K.box(w - 0.5, 4, d - 3.5, M.toe(), 0, 0, -1.5);
  K.box(w, h - 4, d - 0.75, m, 0, 4, -0.375);
  fronts(K, w, 4, [{ h: 46, n }, { h: h - 50, n }], d / 2, m, M.nickel());
};
B.pantry = tall; B.linen_cab = tall;
B.shelf = (K, it) => {
  const w = it.w, d = it.d, r = rng(it.id || "shelf");
  K.box(w, 0.75, d, M.trim(), 0, 0, 0);
  for (const x of [-w / 2 + 2, w / 2 - 2, ...(w > 60 ? [0] : [])]) K.box(1, 6, d - 2, M.trim(), x, -6, -1);
  K.rod(w - 2, 1.1, M.chrome(), 0, -3, -d / 2 + 10, "x");
  const cols = ["#33475b", "#d9d4c7", "#8e3b2f", "#f2f1ec", "#2f2f2f", "#6b7f5e", "#b9a27f", "#4b6a8a"];
  for (let x = -w / 2 + 4; x < w / 2 - 4; x += 2.4 + r() * 2) {
    const L = 26 + r() * 14;
    K.box(1.2, L, d * 0.95 + 4, S("cloth" + Math.floor(r() * cols.length), { color: cols[Math.floor(r() * cols.length)], roughness: 0.95 }), x, -3.5 - L, -d / 2 + 10);
  }
};
// ---- lighting
B.recessed = (K) => {
  K.cyl(6.4, 0.25, 6.4, M.trim(), 0, -0.25, 0, false);
  K.cyl(4.6, 0.05, 4.6, M.bulb(), 0, -0.3, 0, false);
  K.light(0, -2, 0, 1);
};
B.pendant = (K, it) => {
  const sh = Math.min(10, it.w * 0.8), drop = Math.max(2, it.h - sh);
  K.cyl(4.6, 1, 4.6, M.blackMetal(), 0, -1, 0);
  K.cyl(0.25, drop, 0.25, M.rubber(), 0, -drop, 0, false);
  const shade = K.cone(1.8, it.w / 2, sh, S("shade", { color: "#1f1f1f", roughness: 0.5, metalness: 0.4, side: THREE.DoubleSide }), 0, -it.h, 0, true);
  shade.castShadow = true;
  K.sph(3.2, 3.6, 3.2, M.bulb(), 0, -it.h + 2.5, 0, false);
  K.light(0, -it.h + 1.5, 0, 1.2);
};
B.chandelier = (K, it) => {
  const R = it.w / 2 - 2, h = it.h;
  K.cyl(5, 1, 5, M.brass(), 0, -1, 0);
  K.cyl(0.5, h - 10, 0.5, M.brass(), 0, -h + 9, 0);
  K.sph(4, 5, 4, M.brass(), 0, -h + 8, 0);
  K.torus(R, 0.45, M.brass(), 0, -h + 6, 0);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3, x = Math.cos(a) * R, z = Math.sin(a) * R;
    K.cyl(1.4, 4, 1.4, M.plastic(), x, -h + 6.3, z);
    K.sph(1.2, 2.2, 1.2, M.bulb(), x, -h + 11.4, z, false);
    const arm = K.rod(R, 0.4, M.brass(), x / 2, -h + 8, z / 2, "x"); arm.rotation.y = -a;
  }
  K.light(0, -h + 10, 0, 1.6);
};
B.fan = (K, it) => {
  const L = it.w / 2 - 4;
  K.cyl(5, 1.5, 5, M.bronze(), 0, -1.5, 0);
  K.cyl(1, 5, 1, M.bronze(), 0, -6, 0);
  K.cyl(8.5, 4, 8.5, M.bronze(), 0, -10, 0);
  for (let i = 0; i < 5; i++) {
    const p = K.sub(0, -8.4, 0, i * Math.PI * 2 / 5);
    const blade = p.box(L, 0.3, 5.2, finishMat("walnut"), 4 + L / 2, 0, 0);
    blade.rotation.x = 0.14;
    p.box(4.5, 0.4, 1.4, M.bronze(), 3, -0.1, 0);
  }
  K.lathe("fanbowl", [[0, -2.6], [2.5, -2.4], [4.2, -1], [4.4, 0]], M.frosted(), 1, 1, 0, -10, 0);
  K.light(0, -13, 0, 1.2);
};
B.flush = (K, it) => {
  K.cyl(it.w, 1.2, it.w, M.nickel(), 0, -1.2, 0);
  const geo = once("hemi", () => new THREE.SphereGeometry(0.5, 28, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2));
  const dome = new THREE.Mesh(geo, M.frosted()); dome.scale.set(it.w - 1.5, (it.h - 1.2) * 2, it.w - 1.5); dome.position.set(0, -1.2, 0); K.g.add(dome);
  K.light(0, -it.h - 1, 0, 1);
};
B.vanity_light = (K, it) => {
  const w = it.w, n = Math.max(2, Math.round(w / 9)), zb = -it.d / 2;
  K.box(w, 1.2, 1.2, M.chrome(), 0, it.h / 2 - 0.6, zb + 0.6);
  for (const s of [-1, 1]) K.cyl(4.5, 4.5, 0.6, M.chrome(), s * w / 4, it.h / 2 - 2.25, zb + 0.3).rotation.x = Math.PI / 2;
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + w * (i + 0.5) / n;
    K.rod(2.6, 0.6, M.chrome(), x, it.h / 2, zb + 2, "z");
    K.sph(4.6, 4.6, 4.6, M.frosted(), x, it.h / 2, zb + 4.4, false);
  }
  K.light(0, it.h / 2 - 1, zb + 7, 0.8);
};
B.sconce = (K, it) => {
  const zb = -it.d / 2;
  K.box(4.5, 8, 0.6, M.brass(), 0, 0, zb + 0.3);
  K.rod(3, 0.6, M.brass(), 0, 5, zb + 1.8, "z");
  K.cone(3.3, 2, 5, M.shadeGlow(), 0, 4.5, zb + 3.6, true);
  K.sph(1.8, 2.2, 1.8, M.bulb(), 0, 6.5, zb + 3.6, false);
  K.light(0, 8, zb + 4, 0.6);
};
// ---- electrical
const plate = (K, it) => K.box(2.9, 4.6, 0.25, M.plastic(), 0, 0, -it.d / 2 + 0.13);
B.outlet = (K, it) => {
  plate(K, it);
  for (const y of [1.1, 2.9]) { K.box(1.5, 1.3, 0.1, M.plastic(), 0, y - 0.65, -it.d / 2 + 0.3); for (const x of [-0.3, 0.3]) K.box(0.12, 0.5, 0.05, M.gap(), x, y - 0.25, -it.d / 2 + 0.37, false); }
};
B.gfci = (K, it) => {
  plate(K, it);
  K.box(1.6, 3.4, 0.12, M.plastic(), 0, 0.6, -it.d / 2 + 0.32);
  K.box(0.6, 0.3, 0.08, M.dark(), -0.4, 2.15, -it.d / 2 + 0.42, false);
  K.box(0.6, 0.3, 0.08, M.led(), 0.4, 2.15, -it.d / 2 + 0.42, false);
};
B.outlet_240 = (K, it) => { plate(K, it); K.cyl(2.6, 0.2, 2.6, M.dark(), 0, 2.3, -it.d / 2 + 0.36, false).rotation.x = Math.PI / 2; };
B.switch = (K, it) => { plate(K, it); K.box(0.8, 1.6, 0.6, M.plastic(), 0, 1.5, -it.d / 2 + 0.5); };
B.smoke = (K) => { K.cyl(5.2, 1.6, 5.2, M.plastic(), 0, -1.6, 0); K.cyl(0.3, 0.05, 0.3, M.led(), 1.2, -1.65, 0, false); };
// ---- living
function sofa(K, it) {
  const w = it.w, d = it.d, h = it.h, f = fabricMat(it.fabric), leg = finishMat("espresso");
  for (const [x, z] of [[-w / 2 + 3, -d / 2 + 3], [w / 2 - 3, -d / 2 + 3], [-w / 2 + 3, d / 2 - 3], [w / 2 - 3, d / 2 - 3]]) K.cone(0.9, 0.6, 4, leg, x, 0, z, false, 10);
  K.rbox(w, 9, d, 1.5, f, 0, 4, 0);
  const arm = 6.5;
  for (const s of [-1, 1]) K.rbox(arm, 13.5, d, 2.5, f, s * (w / 2 - arm / 2), 11, 0);
  K.rbox(w - 0.2, h - 11, 8, 2.5, f, 0, 11, -d / 2 + 4);
  const n = w > 70 ? 3 : w > 45 ? 2 : 1, cw = (w - arm * 2) / n;
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + arm + cw * (i + 0.5);
    K.rbox(cw - 0.4, 5.5, d - 9, 2.2, f, x, 12.5, 4.3);
    const b = K.rbox(cw - 1, 15, 5.5, 2.6, f, x, 17.5, -d / 2 + 10.3); b.rotation.x = -0.12;
  }
  if (w > 45) for (const s of [-1, 1]) { const p = K.rbox(13, 13, 4.5, 3, fabricMat("cream", 1.02), s * (w / 2 - arm - 8), 18.5, -d / 2 + 15); p.rotation.set(-0.25, s * 0.35, s * 0.1); }
}
B.sofa = sofa; B.loveseat = sofa; B.armchair = sofa;
B.coffee_table = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.rbox(w, 1.6, d, 0.6, m, 0, h - 1.6, 0);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(1.8, h - 1.6, 1.8, m, x * (w / 2 - 2.5), 0, z * (d / 2 - 2.5));
  K.box(w - 5, 0.8, d - 5, m, 0, 4, 0);
  K.rbox(10, 1.5, 7, 0.4, fabricMat("navy"), w / 5, h, 0).rotation.y = 0.3;
};
B.end_table = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w, 1.4, d, m, 0, h - 1.4, 0);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(1.6, h - 1.4, 1.6, m, x * (w / 2 - 1.5), 0, z * (d / 2 - 1.5));
  K.box(w - 3, 0.8, d - 3, m, 0, 5, 0);
  lamp(K, 0, h, 0);
};
B.tv_stand = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(1.5, 3, 1.5, M.blackMetal(), x * (w / 2 - 2), 0, z * (d / 2 - 2));
  K.box(w, h - 3, d - 0.75, m, 0, 3, -0.375);
  fronts(K, w, 3, [{ h: h - 3, n: Math.max(2, Math.round(w / 20)) }], d / 2, m, M.blackMetal(), { vertHandles: "top" });
  const tw = Math.min(w * 0.92, 64), th = tw * 0.5625;
  K.box(14, 0.6, 8, M.blackMetal(), 0, h, -1);
  K.box(3, 4, 1, M.blackMetal(), 0, h + 0.6, -2.5);
  K.box(tw, th, 1.1, M.blackMetal(), 0, h + 3, -2.6);
  K.box(tw - 0.6, th - 0.6, 0.1, M.screen(), 0, h + 3.3, -2, false);
};
B.bookshelf = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h, r = rng(it.id || "books");
  for (const s of [-1, 1]) K.box(0.75, h, d, m, s * (w / 2 - 0.375), 0, 0);
  K.box(w, 0.75, d, m, 0, h - 0.75, 0);
  K.box(w, 2.5, d, m, 0, 0, 0);
  K.box(w - 1.5, h - 3.25, 0.25, m, 0, 2.5, -d / 2 + 0.125);
  const n = Math.max(2, Math.round((h - 3) / 13)), sp = (h - 3.25) / n;
  const books = [], cols = ["#7a2e2a", "#2e4a6b", "#d8cfb8", "#3c5a3a", "#b88a3b", "#262626", "#8c8c86", "#5b3a5e", "#c25b3a", "#e9e6dc"];
  for (let i = 0; i < n; i++) {
    const y = 2.5 + sp * i;
    if (i > 0) K.box(w - 1.5, 0.75, d - 0.5, m, 0, y, 0.25);
    let x = -w / 2 + 1.2;
    while (x < w / 2 - 2) {
      if (r() < 0.08) { x += 3 + r() * 6; continue; }
      const bw = 0.8 + r() * 1.2, bh = Math.min(sp - 1.6, 7 + r() * 4);
      if (x + bw > w / 2 - 1) break;
      books.push({ x: x + bw / 2, y: y + 0.75 + bh / 2, z: -d / 2 + 0.5 + (d * 0.72) / 2, w: bw, h: bh, d: d * 0.72, c: cols[Math.floor(r() * cols.length)] });
      x += bw + 0.05;
    }
  }
  if (books.length) {
    const im = new THREE.InstancedMesh(unitBox, S("book", { color: "#ffffff", roughness: 0.7 }), books.length);
    const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
    books.forEach((b, i) => { mx.compose(new THREE.Vector3(b.x, b.y, b.z), q, new THREE.Vector3(b.w, b.h, b.d)); im.setMatrixAt(i, mx); im.setColorAt(i, col.set(b.c)); });
    im.castShadow = true; im.receiveShadow = true; im.userData.own = true;
    K.g.add(im);
  }
};
B.rug = (K, it) => {
  const a = K.box(it.w, 0.3, it.d, fabricMat(it.fabric, 0.8), 0, 0, 0, false);
  const b = K.box(it.w - 7, 0.34, it.d - 7, fabricMat(it.fabric), 0, 0, 0, false);
  a.receiveShadow = b.receiveShadow = true;
};
// ---- bedroom
function bed(K, it) {
  const w = it.w, d = it.d, top = it.h, f = fabricMat(it.fabric), wood = finishMat("walnut"), white = fabricMat("cream", 1.06);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(2, 4, 2, wood, x * (w / 2 - 1), 0, z * (d / 2 - 1.5));
  K.box(w + 1, 8, d - 2.5, wood, 0, 4, 1.25);
  K.rbox(w - 0.5, top - 12, d - 4, 2, white, 0, 12, 1.5);
  K.rbox(w + 1.2, 2.6, d * 0.68, 1.2, f, 0, top - 1.6, d / 2 - d * 0.34 + 0.4);
  for (const s of [-1, 1]) K.box(0.8, top - 14, d * 0.68, f, s * (w / 2 + 0.2), 13, d / 2 - d * 0.34 + 0.4);
  K.box(w + 1.6, 0.8, d * 0.68 + 0.4, f, 0, 13, d / 2 - d * 0.34 + 0.4);
  K.rbox(w + 1.3, 3.2, 9, 1.4, white, 0, top - 1.8, d / 2 - d * 0.68 + 1);
  const pw = Math.min(26, (w - 6) / 2);
  for (const s of [-1, 1]) { const p = K.rbox(pw, 5, 14, 2.4, white, s * (w / 4 + 0.5), top - 0.6, -d / 2 + 11); p.rotation.x = -0.35; }
  K.rbox(w + 3, 46, 3, 1, f, 0, 4, -d / 2 + 1.5);
}
B.bed_queen = bed; B.bed_king = bed; B.bed_twin = bed;
B.nightstand = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(1.4, 3, 1.4, m, x * (w / 2 - 1.5), 0, z * (d / 2 - 1.5));
  K.box(w, h - 3, d - 0.75, m, 0, 3, -0.375);
  fronts(K, w, 3, [{ h: (h - 3) / 2, n: 1, drawer: true }, { h: (h - 3) / 2, n: 1, drawer: true }], d / 2, m, M.brass());
  lamp(K, w * 0.15, h, -1);
};
B.dresser = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h, n = w >= 40 ? 2 : 1;
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(1.5, 3, 1.5, m, x * (w / 2 - 1.5), 0, z * (d / 2 - 1.5));
  K.box(w, h - 3, d - 0.75, m, 0, 3, -0.375);
  const r = (h - 3) / 3;
  fronts(K, w, 3, [{ h: r, n, drawer: true }, { h: r, n, drawer: true }, { h: r, n, drawer: true }], d / 2, m, M.brass());
};
B.desk = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w, 1.3, d, m, 0, h - 1.3, 0);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(1.5, h - 1.3, 1.5, M.blackMetal(), x * (w / 2 - 1.5), 0, z * (d / 2 - 1.5));
  K.box(14, 0.6, 9.5, M.darkSteel(), 0, h, -1);
  const scr = K.box(13.5, 9, 0.35, M.darkSteel(), 0, h + 0.4, -5.6); scr.rotation.x = -0.3;
};
B.chair = (K, it) => chair(K, it.w, it.d, it.h, finishMat(it.finish));
// ---- dining
B.dining_table = (K, it) => {
  const m = finishMat(it.finish), w = it.w, d = it.d, h = it.h;
  K.box(w, 1.5, d, m, 0, h - 1.5, 0);
  K.box(w - 6, 3, d - 6, m, 0, h - 4.5, 0);
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.box(2.6, h - 1.5, 2.6, m, x * (w / 2 - 3), 0, z * (d / 2 - 3));
  const per = Math.max(1, Math.floor((w - 12) / 26));
  for (let i = 0; i < per; i++) {
    const x = -w / 2 + w * (i + 0.5) / per;
    for (const s of [-1, 1]) chair(K.sub(x, 0, s * (d / 2 + 2 + 6), s > 0 ? Math.PI : 0), 18, 17, 34, m);
  }
  if (w >= 60) for (const s of [-1, 1]) chair(K.sub(s * (w / 2 + 2 + 6), 0, 0, s > 0 ? -Math.PI / 2 : Math.PI / 2), 18, 17, 34, m);
};
B.round_table = (K, it) => {
  const m = finishMat(it.finish), w = it.w, h = it.h;
  K.cyl(w, 1.5, it.d, m, 0, h - 1.5, 0);
  K.cyl(5, h - 3, 5, m, 0, 1.5, 0);
  K.cyl(20, 1.5, 20, m, 0, 0, 0);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4, rr = it.d / 2 + 2 + 6;
    chair(K.sub(-Math.sin(a) * rr, 0, Math.cos(a) * rr, Math.PI - a), 18, 17, 34, m);
  }
};
B.bar_stool = (K, it) => {
  const m = finishMat(it.finish), h = it.h;
  K.cyl(it.w * 0.8, 1, it.w * 0.8, m, 0, 0, 0);
  K.cyl(1.8, h - 3, 1.8, m, 0, 1, 0);
  K.torus(6.2, 0.35, m, 0, 10, 0);
  K.rbox(it.w * 0.9, 2.5, it.w * 0.9, 1, fabricMat("leather"), 0, h - 2.5, 0);
};
// ---- utility
function laundry(K, it, dryer) {
  const w = it.w, d = it.d, h = it.h, white = M.appliance();
  K.rbox(w, h, d - 1, 0.8, white, 0, 0, -0.5);
  K.box(w - 1, 5.5, 0.3, S("panel", { color: "#e0e0dd", roughness: 0.3 }), 0, h - 6.5, d / 2 - 0.9);
  K.cyl(2.6, 0.8, 2.6, M.chrome(), w / 4, h - 4, d / 2 - 0.4).rotation.x = Math.PI / 2;
  K.box(6, 2, 0.1, M.blackGlass(), -w / 6, h - 4.7, d / 2 - 0.7, false);
  K.torus(7.6, 1.1, M.chrome(), 0, 17, d / 2 - 0.2, false);
  K.cyl(14, 0.4, 14, dryer ? S("dryerDoor", { color: "#dcdcda", roughness: 0.3 }) : M.blackGlass(), 0, 17, d / 2 - 0.5).rotation.x = Math.PI / 2;
}
B.washer = (K, it) => laundry(K, it, false);
B.dryer = (K, it) => laundry(K, it, true);
B.water_heater = (K, it) => {
  const w = it.w, h = it.h, white = S("heater", { color: "#ecece8", roughness: 0.4 });
  K.cyl(w, h - 3, w, white, 0, 0, 0);
  K.sph(w, 6, w, white, 0, h - 3, 0);
  for (const s of [-1, 1]) K.cyl(1, 10, 1, M.copper(), s * w / 4, h - 1, 0);
  K.cyl(3, 8, 3, M.steel(), 0, h, 0);
  K.box(5, 4, 1, M.dark(), 0, 8, w / 2 - 0.2);
};
B.laundry_sink = (K, it) => {
  const w = it.w, d = it.d, h = it.h, p = S("utilsink", { color: "#f2f2ee", roughness: 0.3 });
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) K.cyl(1.3, h - 13, 1.3, M.steel(), x * (w / 2 - 2), 0, z * (d / 2 - 2));
  K.box(w, 13, d, p, 0, h - 13, 0);
  K.box(w - 3.5, 0.05, d - 5, S("utilIn", { color: "#d7d7d2", roughness: 0.3 }), 0, h, 1, false);
  faucet(K, 0, h, -d / 2 + 1.6, M.chrome(), 9);
};
// ---- structure
B.stairs = (K, it) => {
  const w = it.w, d = it.d, n = Math.max(3, Math.round(it.h / 7.5)), rise = it.h / n, run = d / n;
  const tread = finishMat("oak"), riser = M.trim();
  for (let k = 0; k < n; k++) {
    const z1 = d / 2 - k * run, z0 = z1 - run;
    K.box(w, (k + 1) * rise - 1, run, riser, 0, 0, (z0 + z1) / 2);
    K.box(w, 1, run + 1, tread, 0, (k + 1) * rise - 1, (z0 + z1) / 2 - 0.5);
  }
  // handrail on the open (+x) side
  const ang = Math.atan2(it.h, d), len = Math.hypot(it.h, d);
  for (let k = 0; k <= n; k += Math.max(1, Math.round(n / 4))) K.box(1.5, 34, 1.5, finishMat("espresso"), w / 2 - 1.5, Math.min(k + 1, n) * rise, d / 2 - k * run - run / 2);
  const rail = K.box(2, 2, len, finishMat("espresso"), w / 2 - 1.5, 0, 0);
  rail.position.set(w / 2 - 1.5, it.h / 2 + 34 + rise / 2, 0); rail.rotation.x = ang;
};
B.column = (K, it, ctx) => {
  const h = it.h > 0 ? it.h : ctx.H;
  K.box(it.w, h, it.d, S("column", { color: "#efeee9", roughness: 0.6 }), 0, 0, 0);
};

/** Bake a model's many small meshes into one mesh per material (glass and instanced parts stay as they are). */
export function mergeGroup(g) {
  g.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(g.matrixWorld).invert();
  const buckets = new Map(), keep = [];
  g.traverse((o) => {
    if (!o.isMesh) return;
    if (o.isInstancedMesh || Array.isArray(o.material) || o.material.transparent) { keep.push(o); return; }
    const key = o.material.uuid + (o.castShadow ? "+" : "-");
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(o);
  });
  const out = new THREE.Group(), rel = new THREE.Matrix4();
  for (const list of buckets.values()) {
    const parts = [];
    let n = 0;
    for (const o of list) {
      const geo = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      geo.applyMatrix4(rel.multiplyMatrices(inv, o.matrixWorld));
      parts.push(geo); n += geo.attributes.position.count;
    }
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    let k = 0;
    for (const geo of parts) {
      const c = geo.attributes.position.count;
      pos.set(geo.attributes.position.array, k * 3);
      nor.set(geo.attributes.normal.array, k * 3);
      if (geo.attributes.uv) uv.set(geo.attributes.uv.array, k * 2);
      k += c; geo.dispose();
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    merged.computeBoundingSphere();
    const m = new THREE.Mesh(merged, list[0].material);
    m.castShadow = list[0].castShadow; m.receiveShadow = true; m.userData.own = true;
    out.add(m);
  }
  for (const o of keep) {
    const mw = rel.multiplyMatrices(inv, o.matrixWorld).clone();
    o.removeFromParent();
    mw.decompose(o.position, o.quaternion, o.scale);
    out.add(o);
  }
  return out;
}

/** Build an item's model. Returns { group, lights:[{x,y,z,i}] } (all in inches, item-local). */
export function buildItem(it, ctx) {
  const g = new THREE.Group();
  const K = kit(g);
  const f = B[it.type];
  if (f) f(K, it, ctx);
  else K.box(it.w, it.h || 12, it.d, M.plastic(), 0, 0, 0);
  return { group: mergeGroup(g), lights: K.lights };
}

// ---------------------------------------------------------------- doors and windows
/** A door or window in a wall: built in inches at the opening's center, x along the wall, z across it (z+ = the wall's +n side). */
export function buildOpening(o, t, H, ext) {
  const g = new THREE.Group(), K = kit(g);
  const W = o.width, win = o.kind === "window", bot = win ? o.sill : 0;
  const top = Math.min(H - 0.5, bot + o.height);
  const trim = M.trim(), cas = 3.5, ct = 0.75;
  const side = o.side || 1, hingeStart = (o.hinge || 1) > 0;
  if (o.kind !== "garage") {
    K.box(W, 0.75, t + 0.2, trim, 0, top - 0.75, 0);
    for (const s of [-1, 1]) K.box(0.75, top - bot, t + 0.2, trim, s * (W / 2 - 0.375), bot, 0);
    if (win) K.box(W, 0.75, t + 0.2, trim, 0, bot, 0);
    for (const f of [-1, 1]) {
      const z = f * (t / 2 + ct / 2 + 0.1);
      K.box(W + cas * 2, cas, ct, trim, 0, top, z);
      const y0 = win ? bot - cas : 0;
      for (const s of [-1, 1]) K.box(cas, top - y0, ct, trim, s * (W / 2 + cas / 2), y0, z);
      if (win) { K.box(W + cas * 2, cas, ct, trim, 0, bot - cas, z); K.box(W + cas * 2 + 1.5, 1, 2.2, trim, 0, bot, f * (t / 2 + 1.1)); }
    }
  }
  const lh = top - 0.75 - 0.6, lt = ext ? 1.75 : 1.375, dm = ext ? M.extDoor() : M.door();
  const leaf = (wl, hingeX, dir, ang, m = dm) => {
    const p = K.sub(hingeX, 0.5, side * (t / 2 - lt / 2 - 0.4), -side * dir * ang);
    shakerSlab(p, wl, lh, lt, m, dir * wl / 2, 0, 0);
    for (const f of [-1, 1]) {
      p.cyl(2.2, 0.35, 2.2, M.nickel(), dir * (wl - 2.4), 36, f * (lt / 2 + 0.18)).rotation.x = Math.PI / 2;
      p.box(4, 0.6, 0.6, M.nickel(), dir * (wl - 2.4 - 1.6), 35.7, f * (lt / 2 + 0.9));
    }
  };
  const jw = W - 1.5;
  if (o.kind === "door") leaf(jw, hingeStart ? -W / 2 + 0.75 : W / 2 - 0.75, hingeStart ? 1 : -1, 1.2);
  else if (o.kind === "double") { leaf(jw / 2, -W / 2 + 0.75, 1, 1.25); leaf(jw / 2, W / 2 - 0.75, -1, 1.25); }
  else if (o.kind === "pocket") {
    const sg = hingeStart ? 1 : -1;
    K.box(jw, lh, lt, dm, sg * (-W / 2 - jw / 2 + 3.75), 0.5, 0);
    K.box(0.3, 4, 1.6, M.nickel(), sg * (-W / 2 + 3.9), 34, 0);
  } else if (o.kind === "barn") {
    const z = side * (t / 2 + 2.75), bw = W + 4, wood = finishMat("oak");
    K.box(2 * W + 8, 1.2, 0.6, M.blackMetal(), W / 2, top + 3, side * (t / 2 + 0.8));
    K.box(bw, top + 1.5, 1.4, wood, W, 0.5, z);
    for (const y of [3, top - 5]) K.box(bw, 4, 0.6, wood, W, y, z + side * 0.9);
    const br = K.box(Math.hypot(bw - 6, top - 12), 4, 0.6, wood, W, 0, z + side * 0.9);
    br.position.y = top / 2 + 1; br.rotation.z = Math.atan2(top - 12, bw - 6);
    for (const s of [-1, 1]) K.box(1.5, 6, 0.4, M.blackMetal(), W + s * (bw / 2 - 5), top - 2, z + side * 0.4);
    K.box(1, 10, 1.2, M.blackMetal(), W - bw / 2 + 4, 32, z + side * 1.2);
  } else if (o.kind === "slider") {
    const pw = W / 2 + 1, fr = M.bronze();
    const panel = (x, z) => {
      K.box(pw, 2.5, 1.6, fr, x, 0.75, z); K.box(pw, 2.5, 1.6, fr, x, top - 3.25, z);
      for (const s of [-1, 1]) K.box(2.2, top - 1.5, 1.6, fr, x + s * (pw / 2 - 1.1), 0.75, z);
      K.box(pw - 4, top - 6.5, 0.3, M.glass(), x, 3.25, z, false);
    };
    panel(W / 4 - 0.5, -1); panel(W / 4 - 0.5, 1);
    K.box(1, 10, 1.6, M.blackMetal(), W / 4 - 0.5 - pw / 2 + 2.6, 34, 2);
  } else if (o.kind === "bifold") {
    const pw = jw / 4;
    for (const [hx, dir] of [[-W / 2 + 0.75, 1], [W / 2 - 0.75, -1]]) {
      const a = 1.1, p = K.sub(hx, 0.5, side * (t / 2 - 0.6), -side * dir * a);
      p.box(pw, lh, 1.1, M.door(), dir * pw / 2, 0, 0);
      const q = p.sub(dir * pw, 0, 0, side * dir * 2 * a);
      q.box(pw, lh, 1.1, M.door(), dir * pw / 2, 0, 0);
      q.sph(1.2, 1.2, 1.2, M.nickel(), dir * (pw - 1.5), 36, side * 0.9);
    }
  } else if (win) {
    const fw = M.plastic(), ft = Math.min(3.5, t - 0.5), y0 = bot + 0.75, y1 = top - 0.75, iw = W - 1.5;
    K.box(iw, 2, ft, fw, 0, y0, 0); K.box(iw, 2, ft, fw, 0, y1 - 2, 0);
    for (const s of [-1, 1]) K.box(2, y1 - y0, ft, fw, s * (iw / 2 - 1), y0, 0);
    K.box(iw, 1.6, ft - 0.8, fw, 0, (y0 + y1) / 2 - 0.8, 0);
    K.box(iw - 4, y1 - y0 - 4, 0.25, M.glass(), 0, y0 + 2, 0, false);
  } else if (o.kind === "garage") {
    const gm = S("garage", { color: "#f1f0ec", roughness: 0.5 }), n = 4, ph = top / n;
    for (let i = 0; i < n; i++) {
      K.box(W, ph - 0.15, 1.75, gm, 0, i * ph, 0);
      for (const f of [-1, 1]) for (let c = 0; c < Math.round(W / 24); c++) {
        const cw = W / Math.round(W / 24);
        K.box(cw - 4, ph - 6, 0.25, gm, -W / 2 + cw * (c + 0.5), i * ph + 3, f * 0.95).castShadow = false;
      }
    }
    for (const s of [-1, 1]) K.box(3.5, top + 3.5, 1.5, M.trim(), s * (W / 2 + 1.75), 0, side * (t / 2 + 0.75));
    K.box(W + 7, 3.5, 1.5, M.trim(), 0, top, side * (t / 2 + 0.75));
  }
  return mergeGroup(g);
}
