// The item library: sizes, where things mount, and the 2D construction-drawing symbol of each.
// Item local coordinates: x across the width, y through the depth, the BACK at y = −d/2 (against a wall).

export const FINISHES = [
  { id: "white", name: "White", c: "#f2f1ec" }, { id: "gray", name: "Gray", c: "#8d9196" },
  { id: "navy", name: "Navy", c: "#2c3e5c" }, { id: "sage", name: "Sage", c: "#9aa892" },
  { id: "black", name: "Black", c: "#2a2a2a" }, { id: "oak", name: "Natural oak", c: "#b8895a" },
  { id: "walnut", name: "Walnut", c: "#6b4a32" }, { id: "espresso", name: "Espresso", c: "#3d2a20" },
];
export const TOPS = [
  { id: "quartz", name: "White quartz", c: "#eceae5" }, { id: "marble", name: "Marble", c: "#f4f3f0" },
  { id: "granite", name: "Black granite", c: "#2b2b2d" }, { id: "butcher", name: "Butcher block", c: "#c49a6c" },
  { id: "concrete", name: "Concrete", c: "#a7a7a2" },
];
export const FABRICS = [
  { id: "linen", name: "Linen", c: "#d9d2c3" }, { id: "charcoal", name: "Charcoal", c: "#4a4c50" },
  { id: "navy", name: "Navy", c: "#2f4566" }, { id: "olive", name: "Olive", c: "#76784e" },
  { id: "rust", name: "Rust", c: "#a5573a" }, { id: "cream", name: "Cream", c: "#efe8d8" },
  { id: "leather", name: "Brown leather", c: "#7a4b2e" },
];
export const FLOORS = [
  { id: "oak", name: "Oak wood" }, { id: "walnut", name: "Dark wood" }, { id: "lvp", name: "Gray vinyl plank" },
  { id: "tile", name: "White tile" }, { id: "tile_dark", name: "Slate tile" }, { id: "carpet", name: "Carpet" },
  { id: "concrete", name: "Concrete" },
];
export const WALL_COLORS = [
  { id: "white", name: "White", c: "#f3f1ea" }, { id: "greige", name: "Greige", c: "#d8d2c4" },
  { id: "gray", name: "Light gray", c: "#cfd2d3" }, { id: "blue", name: "Soft blue", c: "#c6d3dc" },
  { id: "green", name: "Sage", c: "#cdd5c3" }, { id: "warm", name: "Warm beige", c: "#e6d6bd" },
  { id: "navy", name: "Navy", c: "#3b4a63" },
];

// ---------------------------------------------------------------- 2D drawing kit
// Each symbol is drawn centered on the item, in inches; `k` = inches per screen pixel (for line weights).
function kit(ctx, k, style) {
  const ink = style.ink, fill = style.fill;
  const lw = (px) => { ctx.lineWidth = px * k; };
  const path = (fn, doFill = true, w = 1.1) => {
    ctx.beginPath(); fn(); if (doFill) { ctx.fillStyle = fill; ctx.fill(); }
    lw(w); ctx.strokeStyle = ink; ctx.stroke();
  };
  return {
    ctx, k, ink, fill,
    rect: (x, y, w, h, f = true, wt = 1.1) => path(() => ctx.rect(x, y, w, h), f, wt),
    rrect: (x, y, w, h, r, f = true, wt = 1.1) => path(() => { r = Math.min(r, w / 2, h / 2); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }, f, wt),
    ellipse: (x, y, rx, ry, f = true, wt = 1.1) => path(() => ctx.ellipse(x, y, Math.max(rx, 0.1), Math.max(ry, 0.1), 0, 0, Math.PI * 2), f, wt),
    circle: (x, y, r, f = true, wt = 1.1) => path(() => ctx.arc(x, y, Math.max(r, 0.1), 0, Math.PI * 2), f, wt),
    line: (x1, y1, x2, y2, wt = 1) => { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); lw(wt); ctx.strokeStyle = ink; ctx.stroke(); },
    dashed: (fn, wt = 1) => { ctx.save(); ctx.setLineDash([6 * k, 4 * k]); ctx.beginPath(); fn(); lw(wt); ctx.strokeStyle = ink; ctx.stroke(); ctx.restore(); },
    text: (s, x, y, px = 10, upright = 0) => {
      ctx.save(); ctx.translate(x, y); if (upright) ctx.rotate(-upright * Math.PI / 180);
      ctx.fillStyle = ink; ctx.font = `600 ${px * k}px -apple-system, system-ui, sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(s, 0, 0); ctx.restore();
    },
  };
}

const box = (K, w, d) => K.rect(-w / 2, -d / 2, w, d);
const labelBox = (txt) => (K, it) => { box(K, it.w, it.d); K.text(txt, 0, 0, Math.min(11, it.d / K.k * 0.35), it.rot); };

function doorsFront(K, w, d, n) {            // base cabinet doors shown by a thin front line
  K.line(-w / 2, d / 2 - 2, w / 2, d / 2 - 2, 0.6);
  for (let i = 1; i < n; i++) K.line(-w / 2 + (w * i) / n, d / 2 - 2, -w / 2 + (w * i) / n, d / 2, 0.6);
}

// ---------------------------------------------------------------- the library
// mount: floor | wall (hangs at elev) | ceiling (hangs from the ceiling) ; snap: wall = backs up to walls
const D = [];
const def = (o) => D.push({ mount: "floor", snap: "wall", elev: 0, resize: ["w", "d", "h"], ...o });

// Doors & windows (they go IN walls)
const OPEN = "Doors & Windows";
def({ type: "door", name: "Door", cat: OPEN, opening: "door", w: 32, h: 80 });
def({ type: "ext_door", name: "Entry door", cat: OPEN, opening: "door", w: 36, h: 80, ext: true });
def({ type: "double_door", name: "Double door", cat: OPEN, opening: "double", w: 60, h: 80 });
def({ type: "pocket_door", name: "Pocket door", cat: OPEN, opening: "pocket", w: 30, h: 80 });
def({ type: "barn_door", name: "Barn door", cat: OPEN, opening: "barn", w: 36, h: 84 });
def({ type: "slider", name: "Patio slider", cat: OPEN, opening: "slider", w: 72, h: 80 });
def({ type: "bifold", name: "Closet bifold", cat: OPEN, opening: "bifold", w: 48, h: 80 });
def({ type: "cased", name: "Cased opening", cat: OPEN, opening: "cased", w: 36, h: 82 });
def({ type: "window", name: "Window", cat: OPEN, opening: "window", w: 36, h: 48, sill: 36 });
def({ type: "window_wide", name: "Wide window", cat: OPEN, opening: "window", w: 72, h: 48, sill: 36 });
def({ type: "window_small", name: "Small window", cat: OPEN, opening: "window", w: 24, h: 36, sill: 54 });
def({ type: "garage_door", name: "Garage door", cat: OPEN, opening: "garage", w: 192, h: 84 });

// Bath
const BATH = "Bath";
def({ type: "toilet", name: "Toilet", cat: BATH, w: 20, d: 28, h: 30, resize: [], color: "#fbfbfa",
  draw: (K, it) => { K.rrect(-9, -14, 18, 8, 1.5); K.ellipse(0, 3.5, 7.5, 9.5); K.ellipse(0, 4, 5, 6.5, false, 0.7); } });
def({ type: "vanity", name: "Vanity", cat: BATH, w: 36, d: 21, h: 34.5, finish: "white", top: "quartz",
  draw: (K, it) => { box(K, it.w, it.d); const n = it.w >= 60 ? 2 : 1;
    for (let i = 0; i < n; i++) { const x = n === 1 ? 0 : (i ? 1 : -1) * it.w / 4; K.ellipse(x, 1.5, 8, 6); K.circle(x, -6, 0.9, false); } } });
def({ type: "pedestal_sink", name: "Pedestal sink", cat: BATH, w: 22, d: 18, h: 34, color: "#fbfbfa",
  draw: (K, it) => { K.ellipse(0, 0, it.w / 2, it.d / 2); K.ellipse(0, 1, it.w / 2 - 3.5, it.d / 2 - 3.5, false, 0.7); } });
def({ type: "tub", name: "Bathtub", cat: BATH, w: 60, d: 30, h: 20, color: "#fbfbfa",
  draw: (K, it) => { box(K, it.w, it.d); K.rrect(-it.w / 2 + 3, -it.d / 2 + 3, it.w - 6, it.d - 6, 8, false, 0.8); K.circle(-it.w / 2 + 9, 0, 1.2, false, 0.8); } });
def({ type: "tub_free", name: "Freestanding tub", cat: BATH, w: 66, d: 32, h: 23, snap: "none", color: "#fbfbfa",
  draw: (K, it) => { K.ellipse(0, 0, it.w / 2, it.d / 2); K.ellipse(0, 0, it.w / 2 - 3, it.d / 2 - 3, false, 0.8); } });
def({ type: "shower", name: "Shower", cat: BATH, w: 48, d: 36, h: 80,
  draw: (K, it) => { box(K, it.w, it.d); K.line(-it.w / 2, -it.d / 2, it.w / 2, it.d / 2, 0.6); K.line(it.w / 2, -it.d / 2, -it.w / 2, it.d / 2, 0.6); K.circle(0, 0, 1.6); } });
def({ type: "mirror", name: "Mirror", cat: BATH, mount: "wall", w: 30, d: 1, h: 36, elev: 40, resize: ["w", "h"],
  draw: (K, it) => { K.rect(-it.w / 2, -it.d / 2, it.w, Math.max(it.d, 1.5)); } });
def({ type: "towel_bar", name: "Towel bar", cat: BATH, mount: "wall", w: 24, d: 3, h: 2, elev: 48, resize: ["w"],
  draw: (K, it) => { K.line(-it.w / 2, it.d / 2, it.w / 2, it.d / 2, 1.4); } });
def({ type: "bath_fan", name: "Exhaust fan", cat: BATH, mount: "ceiling", snap: "none", w: 10, d: 10, h: 2, resize: [],
  draw: (K, it) => { box(K, 10, 10); K.circle(0, 0, 3.5, false, 0.8); K.text("EF", 0, 7.5, 8, it.rot); } });

// Kitchen appliances
const KIT = "Kitchen";
def({ type: "fridge", name: "Refrigerator", cat: KIT, w: 36, d: 30, h: 70, finish: "steel", draw: labelBox("REF") });
def({ type: "range", name: "Range", cat: KIT, w: 30, d: 26, h: 36, finish: "steel",
  draw: (K, it) => { box(K, it.w, it.d); for (const [x, y, r] of [[-7, -5, 4], [7, -5, 3.2], [-7, 6, 3.2], [7, 6, 4]]) K.circle(x * it.w / 30, y, r, false, 0.8); } });
def({ type: "dishwasher", name: "Dishwasher", cat: KIT, w: 24, d: 24, h: 34.5, finish: "steel", top: "quartz", draw: labelBox("DW") });
def({ type: "micro_hood", name: "Microwave hood", cat: KIT, mount: "wall", w: 30, d: 15, h: 16, elev: 66, finish: "steel",
  draw: (K, it) => { K.dashed(() => K.ctx.rect(-it.w / 2, -it.d / 2, it.w, it.d)); K.text("MW", 0, 0, 8, it.rot); } });
def({ type: "range_hood", name: "Range hood", cat: KIT, mount: "wall", w: 30, d: 20, h: 30, elev: 66, finish: "steel",
  draw: (K, it) => { K.dashed(() => K.ctx.rect(-it.w / 2, -it.d / 2, it.w, it.d)); K.text("HOOD", 0, 0, 8, it.rot); } });
def({ type: "island", name: "Island", cat: KIT, snap: "none", w: 72, d: 36, h: 36, finish: "navy", top: "quartz",
  draw: (K, it) => { box(K, it.w, it.d); K.dashed(() => K.ctx.rect(-it.w / 2 + 1, -it.d / 2 + 1, it.w - 2, it.d - 12)); } });

// Cabinets
const CAB = "Cabinets";
def({ type: "base_cab", name: "Base cabinet", cat: CAB, w: 24, d: 24, h: 34.5, finish: "white", top: "quartz",
  draw: (K, it) => { box(K, it.w, it.d); doorsFront(K, it.w, it.d, it.w > 21 ? 2 : 1); K.line(-it.w / 2, -it.d / 2, it.w / 2, it.d / 2, 0.5); } });
def({ type: "drawer_base", name: "Drawer base", cat: CAB, w: 18, d: 24, h: 34.5, finish: "white", top: "quartz",
  draw: (K, it) => { box(K, it.w, it.d); doorsFront(K, it.w, it.d, 1); K.line(-it.w / 2, -it.d / 2, it.w / 2, it.d / 2, 0.5); } });
def({ type: "sink_base", name: "Sink base", cat: CAB, w: 36, d: 24, h: 34.5, finish: "white", top: "quartz",
  draw: (K, it) => { box(K, it.w, it.d); const sw = Math.min(30, it.w - 6); K.rrect(-sw / 2, -it.d / 2 + 4, sw, 16, 2, false, 0.9); K.circle(0, -it.d / 2 + 2.5, 0.9, false); } });
def({ type: "corner_base", name: "Corner base", cat: CAB, w: 36, d: 36, h: 34.5, finish: "white", top: "quartz",
  draw: (K, it) => { box(K, it.w, it.d); K.line(-it.w / 2, -it.d / 2, it.w / 2, it.d / 2, 0.5); } });
def({ type: "wall_cab", name: "Wall cabinet", cat: CAB, mount: "wall", w: 30, d: 12, h: 30, elev: 54, finish: "white",
  draw: (K, it) => { K.dashed(() => { K.ctx.rect(-it.w / 2, -it.d / 2, it.w, it.d); K.ctx.moveTo(-it.w / 2, -it.d / 2); K.ctx.lineTo(it.w / 2, it.d / 2); }); } });
def({ type: "pantry", name: "Tall pantry", cat: CAB, w: 24, d: 24, h: 84, finish: "white",
  draw: (K, it) => { box(K, it.w, it.d); K.line(-it.w / 2, -it.d / 2, it.w / 2, it.d / 2, 0.5); K.line(it.w / 2, -it.d / 2, -it.w / 2, it.d / 2, 0.5); } });
def({ type: "linen_cab", name: "Linen tower", cat: CAB, w: 18, d: 15, h: 84, finish: "white",
  draw: (K, it) => { box(K, it.w, it.d); K.line(-it.w / 2, -it.d / 2, it.w / 2, it.d / 2, 0.5); K.line(it.w / 2, -it.d / 2, -it.w / 2, it.d / 2, 0.5); } });
def({ type: "shelf", name: "Closet shelf & rod", cat: CAB, mount: "wall", w: 48, d: 12, h: 2, elev: 66, resize: ["w", "d"],
  draw: (K, it) => { K.dashed(() => K.ctx.rect(-it.w / 2, -it.d / 2, it.w, it.d)); K.line(-it.w / 2, 0, it.w / 2, 0, 0.6); } });

// Lighting
const LIT = "Lighting";
def({ type: "recessed", name: "Recessed light", cat: LIT, mount: "ceiling", snap: "none", w: 6, d: 6, h: 1, resize: [], light: 1,
  draw: (K) => { K.circle(0, 0, 3); K.line(-2.1, -2.1, 2.1, 2.1, 0.8); K.line(2.1, -2.1, -2.1, 2.1, 0.8); } });
def({ type: "pendant", name: "Pendant", cat: LIT, mount: "ceiling", snap: "none", w: 12, d: 12, h: 30, resize: ["w", "h"], light: 1.2,
  draw: (K, it) => { K.circle(0, 0, it.w / 2); K.circle(0, 0, 1.2, true); } });
def({ type: "chandelier", name: "Chandelier", cat: LIT, mount: "ceiling", snap: "none", w: 28, d: 28, h: 26, resize: ["w", "h"], light: 1.6,
  draw: (K, it) => { K.circle(0, 0, it.w / 2); for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; K.circle(Math.cos(a) * it.w / 3, Math.sin(a) * it.w / 3, 1.6); } } });
def({ type: "fan", name: "Ceiling fan + light", cat: LIT, mount: "ceiling", snap: "none", w: 52, d: 52, h: 12, resize: ["w"], light: 1.2,
  draw: (K, it) => { K.circle(0, 0, 4); for (let i = 0; i < 5; i++) { K.ctx.save(); K.ctx.rotate(i * Math.PI * 2 / 5); K.rrect(3, -2.4, it.w / 2 - 3, 4.8, 2); K.ctx.restore(); } K.circle(0, 0, 4); } });
def({ type: "flush", name: "Flush mount", cat: LIT, mount: "ceiling", snap: "none", w: 14, d: 14, h: 6, resize: ["w"], light: 1,
  draw: (K, it) => { K.circle(0, 0, it.w / 2); K.circle(0, 0, it.w / 2 - 2.5, false, 0.7); } });
def({ type: "vanity_light", name: "Vanity light", cat: LIT, mount: "wall", w: 24, d: 6, h: 8, elev: 78, resize: ["w"], light: 0.8,
  draw: (K, it) => { K.rect(-it.w / 2, -it.d / 2, it.w, 2); const n = Math.max(2, Math.round(it.w / 9)); for (let i = 0; i < n; i++) K.circle(-it.w / 2 + it.w * (i + 0.5) / n, 0.8, 2.2); } });
def({ type: "sconce", name: "Wall sconce", cat: LIT, mount: "wall", w: 6, d: 6, h: 12, elev: 66, resize: [], light: 0.6,
  draw: (K) => { K.ctx.beginPath(); K.ctx.arc(0, -3, 3.5, 0, Math.PI); K.ctx.closePath(); K.ctx.fillStyle = K.fill; K.ctx.fill(); K.ctx.lineWidth = 1.1 * K.k; K.ctx.strokeStyle = K.ink; K.ctx.stroke(); } });

// Electrical
const ELE = "Electrical";
const outletSym = (lab) => (K, it) => { K.circle(0, 0, 2.6); K.line(-1, -1.3, -1, 1.3, 0.8); K.line(1, -1.3, 1, 1.3, 0.8); if (lab) K.text(lab, 0, 6, 7, it.rot); };
def({ type: "outlet", name: "Outlet", cat: ELE, mount: "wall", w: 3, d: 1, h: 5, elev: 12, resize: [], draw: outletSym("") });
def({ type: "gfci", name: "GFCI outlet", cat: ELE, mount: "wall", w: 3, d: 1, h: 5, elev: 42, resize: [], draw: outletSym("GFI") });
def({ type: "outlet_240", name: "240V outlet", cat: ELE, mount: "wall", w: 4, d: 1, h: 5, elev: 18, resize: [], draw: outletSym("240") });
def({ type: "switch", name: "Switch", cat: ELE, mount: "wall", w: 3, d: 1, h: 5, elev: 46, resize: [], draw: (K, it) => K.text("S", 0, 2, 11, it.rot) });
def({ type: "smoke", name: "Smoke detector", cat: ELE, mount: "ceiling", snap: "none", w: 5, d: 5, h: 2, resize: [],
  draw: (K, it) => { K.circle(0, 0, 3); K.text("SD", 0, 0, 6, it.rot); } });

// Living
const LIV = "Living";
const sofaSym = (K, it) => { box(K, it.w, it.d); K.rect(-it.w / 2, -it.d / 2, it.w, 9, false, 0.8); K.rect(-it.w / 2, -it.d / 2 + 9, 7, it.d - 9, false, 0.8); K.rect(it.w / 2 - 7, -it.d / 2 + 9, 7, it.d - 9, false, 0.8);
  const n = it.w > 70 ? 3 : 2; for (let i = 1; i < n; i++) { const x = -it.w / 2 + 7 + (it.w - 14) * i / n; K.line(x, -it.d / 2 + 9, x, it.d / 2, 0.6); } };
def({ type: "sofa", name: "Sofa", cat: LIV, w: 84, d: 36, h: 34, fabric: "linen", draw: sofaSym });
def({ type: "loveseat", name: "Loveseat", cat: LIV, w: 62, d: 36, h: 34, fabric: "linen", draw: sofaSym });
def({ type: "armchair", name: "Armchair", cat: LIV, w: 34, d: 34, h: 34, fabric: "charcoal", draw: sofaSym });
def({ type: "coffee_table", name: "Coffee table", cat: LIV, snap: "none", w: 48, d: 24, h: 18, finish: "walnut", draw: (K, it) => K.rrect(-it.w / 2, -it.d / 2, it.w, it.d, 2) });
def({ type: "end_table", name: "End table", cat: LIV, w: 22, d: 22, h: 24, finish: "walnut", draw: (K, it) => box(K, it.w, it.d) });
def({ type: "tv_stand", name: "TV + stand", cat: LIV, w: 60, d: 18, h: 24, finish: "walnut",
  draw: (K, it) => { box(K, it.w, it.d); K.rect(-it.w * 0.45, -it.d / 2 + 4, it.w * 0.9, 2, true, 1.4); } });
def({ type: "bookshelf", name: "Bookshelf", cat: LIV, w: 36, d: 12, h: 72, finish: "oak", draw: (K, it) => { box(K, it.w, it.d); K.line(-it.w / 2, 0, it.w / 2, 0, 0.5); } });
def({ type: "rug", name: "Area rug", cat: LIV, snap: "none", w: 96, d: 60, h: 0.4, resize: ["w", "d"], fabric: "cream",
  draw: (K, it) => { K.dashed(() => K.ctx.rect(-it.w / 2, -it.d / 2, it.w, it.d), 0.8); } });

// Bedroom
const BED = "Bedroom";
const bedSym = (K, it) => { box(K, it.w, it.d); K.rect(-it.w / 2, -it.d / 2, it.w, 3, true, 1); const pw = Math.min(26, (it.w - 8) / 2);
  K.rrect(-it.w / 2 + 3, -it.d / 2 + 5, pw, 11, 3, false, 0.8); K.rrect(it.w / 2 - 3 - pw, -it.d / 2 + 5, pw, 11, 3, false, 0.8); K.line(-it.w / 2, -it.d / 2 + 26, it.w / 2, -it.d / 2 + 26, 0.7); };
def({ type: "bed_queen", name: "Queen bed", cat: BED, w: 64, d: 86, h: 24, fabric: "navy", draw: bedSym });
def({ type: "bed_king", name: "King bed", cat: BED, w: 80, d: 86, h: 24, fabric: "charcoal", draw: bedSym });
def({ type: "bed_twin", name: "Twin bed", cat: BED, w: 42, d: 80, h: 22, fabric: "navy", draw: bedSym });
def({ type: "nightstand", name: "Nightstand", cat: BED, w: 24, d: 18, h: 26, finish: "walnut", draw: (K, it) => box(K, it.w, it.d) });
def({ type: "dresser", name: "Dresser", cat: BED, w: 60, d: 20, h: 34, finish: "walnut", draw: (K, it) => { box(K, it.w, it.d); K.line(0, -it.d / 2, 0, it.d / 2, 0.5); } });
def({ type: "desk", name: "Desk", cat: BED, w: 48, d: 24, h: 30, finish: "oak", draw: (K, it) => box(K, it.w, it.d) });
def({ type: "chair", name: "Chair", cat: BED, snap: "none", w: 20, d: 21, h: 34, finish: "oak", draw: (K, it) => { box(K, it.w, it.d); K.rect(-it.w / 2, -it.d / 2, it.w, 3, true, 0.9); } });

// Dining
const DIN = "Dining";
def({ type: "dining_table", name: "Dining table + chairs", cat: DIN, snap: "none", w: 72, d: 40, h: 30, finish: "oak",
  draw: (K, it) => { const per = Math.max(1, Math.floor((it.w - 12) / 26));
    for (let i = 0; i < per; i++) { const x = -it.w / 2 + (it.w) * (i + 0.5) / per; for (const s of [-1, 1]) K.rect(x - 9, s * (it.d / 2 + 2) - (s < 0 ? 17 : 0), 18, 17); }
    if (it.w >= 60) for (const s of [-1, 1]) K.rect(s * (it.w / 2 + 2) - (s < 0 ? 17 : 0), -9, 17, 18);
    box(K, it.w, it.d); } });
def({ type: "round_table", name: "Round table + chairs", cat: DIN, snap: "none", w: 48, d: 48, h: 30, finish: "oak",
  draw: (K, it) => { for (let i = 0; i < 4; i++) { K.ctx.save(); K.ctx.rotate(i * Math.PI / 2 + Math.PI / 4); K.rect(-9, it.d / 2 + 2, 18, 17); K.ctx.restore(); } K.circle(0, 0, it.w / 2); } });
def({ type: "bar_stool", name: "Bar stool", cat: DIN, snap: "none", w: 17, d: 17, h: 30, finish: "black", draw: (K, it) => K.circle(0, 0, it.w / 2) });

// Laundry & utility
const UTL = "Laundry & Utility";
def({ type: "washer", name: "Washer", cat: UTL, w: 27, d: 30, h: 38, color: "#f4f4f2", draw: (K, it) => { box(K, it.w, it.d); K.circle(0, 2, it.w * 0.32, false, 0.8); K.text("W", 0, 2, 8, it.rot); } });
def({ type: "dryer", name: "Dryer", cat: UTL, w: 27, d: 30, h: 38, color: "#f4f4f2", draw: (K, it) => { box(K, it.w, it.d); K.circle(0, 2, it.w * 0.32, false, 0.8); K.text("D", 0, 2, 8, it.rot); } });
def({ type: "water_heater", name: "Water heater", cat: UTL, w: 22, d: 22, h: 60, resize: ["w", "h"], color: "#e9e9e6", draw: (K, it) => { K.circle(0, 0, it.w / 2); K.text("WH", 0, 0, 8, it.rot); } });
def({ type: "laundry_sink", name: "Utility sink", cat: UTL, w: 24, d: 22, h: 34, color: "#f4f4f2", draw: (K, it) => { box(K, it.w, it.d); K.rrect(-it.w / 2 + 3, -it.d / 2 + 4, it.w - 6, it.d - 7, 2, false, 0.8); } });

// Structure
const STR = "Structure";
def({ type: "stairs", name: "Stairs", cat: STR, snap: "none", w: 36, d: 120, h: 108, resize: ["w", "d", "h"],
  draw: (K, it) => { box(K, it.w, it.d); const n = Math.max(3, Math.round(it.h / 7.5) - 1);
    for (let i = 1; i < n; i++) { const y = -it.d / 2 + it.d * i / n; K.line(-it.w / 2, y, it.w / 2, y, 0.6); }
    K.line(0, it.d / 2 - 6, 0, -it.d / 2 + 10, 0.9); K.line(0, -it.d / 2 + 10, -4, -it.d / 2 + 16, 0.9); K.line(0, -it.d / 2 + 10, 4, -it.d / 2 + 16, 0.9); K.text("UP", 5, it.d / 2 - 12, 8, it.rot); } });
def({ type: "column", name: "Post / column", cat: STR, snap: "none", w: 6, d: 6, h: 0, resize: ["w", "d"], color: "#efeee9",
  draw: (K, it) => { K.ctx.fillStyle = K.ink; K.ctx.fillRect(-it.w / 2, -it.d / 2, it.w, it.d); } });

export const CATALOG = D;
export const BY_TYPE = Object.assign(Object.create(null), Object.fromEntries(D.map((d) => [d.type, d])));
export const CATEGORIES = [...new Set(D.map((d) => d.cat))];

/** Draws an item's symbol. ctx is in plan inches with the item's center at the origin, already rotated. */
export function drawSymbol(ctx, it, k, style = { ink: "#1d232b", fill: "#ffffff" }) {
  const d = BY_TYPE[it.type];
  const K = kit(ctx, k, style);
  if (d && d.draw) d.draw(K, it); else box(K, it.w, it.d);
}

/** A fresh item of a library type at (x, y). */
export function makeItem(type, x, y, id) {
  const d = BY_TYPE[type];
  const it = { id, type, x, y, rot: 0, w: d.w, d: d.d, h: d.h, elev: d.elev || 0 };
  if (d.finish) it.finish = d.finish;
  if (d.top) it.top = d.top;
  if (d.fabric) it.fabric = d.fabric;
  return it;
}
