// The construction sheet: the plan drawn to a true architectural scale on a real paper size,
// with a title block, door/window marks and schedules, room areas, fixture counts and a scale bar.
// Exports a to-scale PDF (prints at 100%) or a PNG.
import * as G from "./geom.js";
import { BY_TYPE } from "./catalog.js";
import { drawPlan } from "./plan2d.js";

const PAPER = { letter: { name: 'Letter 11" × 8½"', w: 11, h: 8.5, tb: 2.35 }, tabloid: { name: 'Tabloid 17" × 11"', w: 17, h: 11, tb: 3.0 }, archd: { name: 'Arch D 36" × 24"', w: 36, h: 24, tb: 4.6 } };
const SCALES = [[0.5, '1/2" = 1\'-0"'], [0.375, '3/8" = 1\'-0"'], [0.25, '1/4" = 1\'-0"'], [0.1875, '3/16" = 1\'-0"'], [0.125, '1/8" = 1\'-0"'], [0.09375, '3/32" = 1\'-0"'], [0.0625, '1/16" = 1\'-0"']];
const FURNITURE = new Set(["Living", "Bedroom", "Dining"]);
const KIND_NAME = { door: "Swing", double: "Double swing", pocket: "Pocket", barn: "Barn (sliding)", slider: "Patio slider", bifold: "Bifold", cased: "Cased opening", garage: "Overhead garage" };

export class Sheet {
  constructor(el, app) {
    this.el = el; this.app = app;
    this.opts = { paper: "tabloid", scale: "auto", furniture: true };
    el.innerHTML = `
      <div class="shbar">
        <select data-o="paper" aria-label="Paper size">${Object.entries(PAPER).map(([k, p]) => `<option value="${k}">${p.name}</option>`).join("")}</select>
        <select data-o="scale" aria-label="Scale"><option value="auto">Scale: best fit</option>${SCALES.map(([s, n]) => `<option value="${s}">${n}</option>`).join("")}</select>
        <label class="check"><input type="checkbox" data-o="furniture" checked> Furniture</label>
        <button data-a="pdf" class="primary">Share PDF</button><button data-a="png">PNG</button>
      </div>
      <div class="shwrap"><canvas></canvas></div>
      <p class="shnote">The PDF prints to scale: print at 100% (“Actual size”).</p>`;
    this.cv = el.querySelector("canvas");
    el.querySelector('[data-o="paper"]').value = this.opts.paper;
    el.querySelectorAll("[data-o]").forEach((s) => s.onchange = () => {
      const k = s.dataset.o; this.opts[k] = s.type === "checkbox" ? s.checked : s.value; this.render();
    });
    this.cv.onclick = () => this.el.querySelector(".shwrap").classList.toggle("zoom");
    el.querySelector('[data-a="pdf"]').onclick = () => this.exportPdf();
    el.querySelector('[data-a="png"]').onclick = () => this.cv.toBlob((b) => b && app.shareFile(b, this.fileName("png")), "image/png");
  }
  show() { this.render(); }
  fileName(ext) { return `${(this.app.project.name || "plan").replace(/[^\w\- ]+/g, "").trim() || "plan"} - Floor Plan.${ext}`; }

  render() {
    const app = this.app, P0 = app.project, A = app.analysis();
    const P = this.opts.furniture ? P0 : { ...P0, items: P0.items.filter((it) => !FURNITURE.has(BY_TYPE[it.type]?.cat)) };
    const paper = PAPER[this.opts.paper];
    const dpi = Math.min(200, Math.floor(Math.sqrt(9e6 / (paper.w * paper.h))));
    const cv = this.cv, ctx = cv.getContext("2d");
    cv.width = Math.round(paper.w * dpi); cv.height = Math.round(paper.h * dpi);
    this.dpi = dpi; this.paper = paper;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);

    // frame
    const L = 0.5, M = 0.35, tbX = paper.w - M - paper.tb;
    const box = { x: L + 0.2, y: M + 0.2, w: tbX - L - 0.4, h: paper.h - 2 * M - 0.85 };
    ctx.strokeStyle = "#111"; ctx.lineWidth = 0.025 * dpi;
    ctx.strokeRect(L * dpi, M * dpi, (paper.w - L - M) * dpi, (paper.h - 2 * M) * dpi);
    ctx.lineWidth = 0.015 * dpi;
    ctx.beginPath(); ctx.moveTo(tbX * dpi, M * dpi); ctx.lineTo(tbX * dpi, (paper.h - M) * dpi); ctx.stroke();

    // which scale fits
    const pts = [...P.walls.flatMap((w) => [w.a, w.b]), ...P.items.map((i) => ({ x: i.x, y: i.y }))];
    let bb = { x0: 0, y0: 0, x1: 240, y1: 240 };
    if (pts.length) bb = { x0: Math.min(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), x1: Math.max(...pts.map((p) => p.x)), y1: Math.max(...pts.map((p) => p.y)) };
    const pad = 0.6;                                         // paper inches around the building for dimensions/tags
    const fits = (s) => (bb.x1 - bb.x0) * s / 12 + 2 * pad <= box.w && (bb.y1 - bb.y0) * s / 12 + 2 * pad <= box.h;
    let scale, scaleName;
    if (this.opts.scale !== "auto") { scale = +this.opts.scale; scaleName = SCALES.find(([s]) => s === scale)[1]; }
    else {
      const f = SCALES.find(([s]) => fits(s));
      if (f) [scale, scaleName] = f;
      else { scale = Math.min((box.w - 2 * pad) / (bb.x1 - bb.x0), (box.h - 2 * pad) / (bb.y1 - bb.y0)) * 12; scaleName = "Not to scale (too big for this paper)"; }
    }
    const ppi = dpi * scale / 12;                              // pixels per plan inch
    const k = 12 / (100 * scale);                              // 1 "unit" of line/text = 1/100 paper inch
    const cx = (box.x + box.w / 2) * dpi, cy = (box.y + box.h / 2) * dpi;
    ctx.save();
    ctx.beginPath(); ctx.rect(box.x * dpi, box.y * dpi, box.w * dpi, box.h * dpi); ctx.clip();
    ctx.setTransform(ppi, 0, 0, ppi, cx - (bb.x0 + bb.x1) / 2 * ppi, cy - (bb.y0 + bb.y1) / 2 * ppi);
    const tags = this.marks(P);
    drawPlan(ctx, P, A, k, { style: "print", tags: tags.map, dims: true });
    ctx.restore();

    // drawing title + scale bar
    const T = (s, x, y, size, { bold = false, align = "left", color = "#111" } = {}) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.font = `${bold ? 700 : 500} ${size * dpi}px -apple-system, system-ui, "Helvetica Neue", Arial, sans-serif`;
      ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = "alphabetic";
      ctx.fillText(s, x * dpi, y * dpi);
      return ctx.measureText(s).width / dpi;
    };
    const ty = paper.h - M - 0.3;
    const tw = T("FLOOR PLAN", L + 0.25, ty, 0.17, { bold: true });
    ctx.lineWidth = 0.02 * dpi; ctx.beginPath(); ctx.moveTo((L + 0.25) * dpi, (ty + 0.05) * dpi); ctx.lineTo((L + 0.25 + Math.max(tw, 2.2)) * dpi, (ty + 0.05) * dpi); ctx.stroke();
    T(`SCALE: ${scaleName}`, L + 0.25, ty + 0.19, 0.09);
    if (!scaleName.startsWith("Not")) {
      const feet = scale >= 0.25 ? [0, 2, 4, 8] : scale >= 0.125 ? [0, 4, 8, 16] : [0, 8, 16, 32];
      const x0 = L + 0.25 + Math.max(tw, 2.2) + 0.4, y0 = ty - 0.05, u = scale / 12 * 12;   // paper inches per foot
      ctx.lineWidth = 0.01 * dpi;
      for (let i = 0; i < feet.length - 1; i++) {
        ctx.fillStyle = i % 2 ? "#fff" : "#111";
        ctx.fillRect((x0 + feet[i] * u) * dpi, y0 * dpi, (feet[i + 1] - feet[i]) * u * dpi, 0.06 * dpi);
        ctx.strokeRect((x0 + feet[i] * u) * dpi, y0 * dpi, (feet[i + 1] - feet[i]) * u * dpi, 0.06 * dpi);
      }
      for (const f of feet) T(f + "'", x0 + f * u, y0 + 0.2, 0.08, { align: "center" });
    }

    // title block
    const tx = tbX + 0.15, tR = paper.w - M - 0.15, tWid = tR - tx;
    let y = M + 0.3;
    const info = P0.info || {};
    T((info.brand || "PLAN STUDIO").toUpperCase(), tx, y, 0.075, { color: "#666" }); y += 0.32;
    for (const line of wrap(ctx, (P0.name || "Plan").toUpperCase(), tWid, 0.2 * dpi, 700)) { T(line, tx, y, 0.2, { bold: true }); y += 0.25; }
    for (const [k, v] of [["", info.job], ["Client: ", info.client], ["", info.address]]) {
      if (!v) continue;
      for (const line of wrap(ctx, k + v, tWid, 0.095 * dpi, 400)) { T(line, tx, y, 0.095); y += 0.14; }
    }
    T(new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }), tx, y, 0.09); y += 0.12;
    const hr = () => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.lineWidth = 0.012 * dpi; ctx.strokeStyle = "#111"; ctx.beginPath(); ctx.moveTo(tbX * dpi, y * dpi); ctx.lineTo((paper.w - M) * dpi, y * dpi); ctx.stroke(); };
    hr(); y += 0.25;
    const bottom = paper.h - M - 1.0;
    const fs = paper.w > 20 ? 0.11 : 0.085, lh = fs * 1.45;
    const section = (title, rows, cols) => {
      if (!rows.length || y > bottom - 0.4) return;
      T(title, tx, y, fs * 1.05, { bold: true }); y += lh * 1.1;
      let shown = 0;
      for (const r of rows) {
        if (y > bottom - lh) { T(`+ ${rows.length - shown} more`, tx, y, fs, { color: "#555" }); y += lh; break; }
        cols.forEach(([fx, al], i) => T(String(r[i]), tx + fx * tWid, y, fs, { align: al || "left", bold: i === 0 && cols.length > 2 }));
        y += lh; shown++;
      }
      y += lh * 0.6;
    };
    // rooms
    const rooms = A.rooms.map((r) => {
      const e = G.innerEdges(r);
      const size = e.length === 4 ? `${G.fmt(Math.max(e[0].len, e[1].len), 2)} × ${G.fmt(Math.min(e[0].len, e[1].len), 2)}` : "";
      return [r.name, size, `${Math.round(G.sqft(r.area))} sf`];
    });
    const total = A.rooms.reduce((s, r) => s + G.sqft(r.area), 0);
    const foot = A.outer.reduce((s, o) => s + Math.abs(G.polyArea(o.outline)) / 144, 0);
    section("ROOMS", rooms.length ? [...rooms, ["Total (inside)", "", `${Math.round(total)} sf`], ...(foot ? [["Footprint (outside)", "", `${Math.round(foot)} sf`]] : [])] : [], [[0], [0.42], [1, "right"]]);
    const ceilings = A.rooms.filter((r) => r.meta.note).map((r) => [r.name, r.meta.note]);
    section("CEILINGS", ceilings, [[0], [1, "right"]]);
    section("DOORS", tags.doors.map(({ o, tag }) => [tag, KIND_NAME[o.kind] || "Door", `${G.fmtShort(o.width)} × ${G.fmtShort(o.height)}`]), [[0], [0.16], [1, "right"]]);
    section("WINDOWS", tags.windows.map(({ o, tag }) => [tag, `Sill ${G.fmtShort(o.sill)}`, `${G.fmtShort(o.width)} × ${G.fmtShort(o.height)}`]), [[0], [0.16], [1, "right"]]);
    const counts = new Map();
    for (const it of P0.items) {
      const d = BY_TYPE[it.type]; if (!d || FURNITURE.has(d.cat) || it.type === "rug") continue;
      const sized = ["Cabinets", "Kitchen", "Bath"].includes(d.cat) && d.resize.includes("w") && !d.light;
      const key = d.name + (sized ? ` ${G.fmtShort(it.w)}` : "");
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    section("FIXTURES & EQUIPMENT", [...counts].sort((a, b) => a[0].localeCompare(b[0])).map(([n, c]) => [n, `× ${c}`]), [[0], [1, "right"]]);
    // notes + sheet number
    y = bottom; hr(); y += 0.2;
    const nts = ["Dimensions are to finished wall faces inside rooms,", "and to outside face of walls outside.", "Verify all dimensions in the field."];
    if (P0.source && P0.source.kind === "scan") nts.unshift("Walls, doors and windows measured by LiDAR scan.");
    for (const n of nts) { T(n, tx, y, fs * 0.9, { color: "#333" }); y += lh * 0.95; }
    y = paper.h - M - 0.2;
    T("SHEET", tx, y - 0.18, 0.07, { color: "#666" }); T("A-1", tx, y + 0.02, 0.22, { bold: true });
    T(scaleName.startsWith("Not") ? "" : scaleName, tR, y, 0.085, { align: "right" });
  }

  /** Door and window marks (D1, W1…), numbered top-left to bottom-right. */
  marks(P) {
    const at = (o) => { const w = P.walls.find((x) => x.id === o.wall); return w ? G.add(w.a, G.mul(G.wallDir(w), o.pos)) : { x: 0, y: 0 }; };
    const order = (a, b) => { const p = at(a), q = at(b); return Math.abs(p.y - q.y) > 24 ? p.y - q.y : p.x - q.x; };
    const live = P.openings.filter((o) => P.walls.some((w) => w.id === o.wall));
    const doors = live.filter((o) => o.kind !== "window").sort(order).map((o, i) => ({ o, tag: "D" + (i + 1) }));
    const windows = live.filter((o) => o.kind === "window").sort(order).map((o, i) => ({ o, tag: "W" + (i + 1) }));
    return { doors, windows, map: new Map([...doors, ...windows].map(({ o, tag }) => [o.id, tag])) };
  }

  exportPdf() {
    const { w, h } = this.paper;
    this.cv.toBlob(async (b) => {
      if (!b) return;
      const jpg = new Uint8Array(await b.arrayBuffer());
      this.app.shareFile(pdfFromJpeg(jpg, this.cv.width, this.cv.height, w, h), this.fileName("pdf"));
    }, "image/jpeg", 0.92);
  }
}

function wrap(ctx, text, maxIn, px, weight) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `${weight} ${px}px -apple-system, system-ui, sans-serif`;
  const dpi = px / 0.2, words = text.split(/\s+/), out = [];
  let line = "";
  for (const wd of words) {
    const t = line ? line + " " + wd : wd;
    if (ctx.measureText(t).width / dpi > maxIn && line) { out.push(line); line = wd; } else line = t;
  }
  if (line) out.push(line);
  return out.slice(0, 3);
}

/** A one-page PDF holding a JPEG at an exact paper size (so it prints to scale). */
export function pdfFromJpeg(jpg, pw, ph, wIn, hIn) {
  const W = (wIn * 72).toFixed(2), H = (hIn * 72).toFixed(2);
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const push = (x) => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); body(); push("\nendobj\n"); };
  push("%PDF-1.4\n%âãÏÓ\n");
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"));
  obj(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => { push(`<< /Type /XObject /Subtype /Image /Width ${pw} /Height ${ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); push(jpg); push("\nendstream"); });
  const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  const xref = len;
  push("xref\n0 6\n0000000000 65535 f \n" + [1, 2, 3, 4, 5].map((n) => String(offs[n]).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}
