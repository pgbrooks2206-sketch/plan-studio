// The 3D view: dollhouse (orbit) and walk-through (first person, with wall collision).
import * as THREE from "../vendor/three.module.js";
import { OrbitControls } from "../vendor/OrbitControls.js";
import { RoomEnvironment } from "../vendor/RoomEnvironment.js";
import * as G from "./geom.js";
import { BY_TYPE } from "./catalog.js";
import { buildItem, buildOpening, floorMaterial, wallMat, M, unitBox } from "./models3d.js";

const IN = 0.0254;                 // inches → meters

// ---------------------------------------------------------------- ceilings (walk-through only)
const CEIL = new Map();
/** Ceiling and wall-infill materials, seen from either side (a tray's step, a gable). */
function twoSided(key, base) {
  if (!CEIL.has(key)) { const m = base.clone(); m.side = THREE.DoubleSide; CEIL.set(key, m); }
  return CEIL.get(key);
}

/** Ceiling height (inches) over plan point p: the room's scanned ceiling, else the wall height. */
function ceilingOver(A, p, H) {
  const r = A.rooms.find((x) => G.pointInPoly(p, x.inner));
  return r ? G.ceilingAt(G.roomCeiling(r.meta.ceiling, r.inner), p, H) : H;
}

/** Triangles → a mesh in plan inches (x, height, y), each facing `down` or not. */
function triMesh(tris, mat, down) {
  const pos = [];
  for (const [a, b, c] of tris) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const ny = uz * vx - ux * vz;
    const flip = down != null && (down ? ny > 0 : ny < 0);
    for (const q of flip ? [a, c, b] : [a, b, c]) pos.push(q[0] * IN, q[1] * IN, q[2] * IN);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.userData.own = true; m.receiveShadow = true;
  return m;
}

/**
 * A room's ceiling for the walk-through: flat, a tray (the raised middle and its step), or sloped (vault,
 * cathedral), from the scan. Where the ceiling rises above the walls (a gable end, a tall tray room), the wall
 * is carried up to it.
 */
function ceilingMeshes(r, H, wallColor) {
  const c = G.roomCeiling(r.meta.ceiling, r.inner), out = [];
  const { pieces, steps } = G.ceilingPieces(c, r.inner, H);
  const cm = twoSided("ceiling", M.ceiling()), wm = twoSided("wall:" + wallColor, wallMat(wallColor));
  const tris = [];
  for (const pc of pieces) {
    const v2 = (q) => new THREE.Vector2(q.x, q.y), pts = pc.poly.map(v2), holes = pc.holes.map((h) => h.map(v2));
    const all = [...pc.poly, ...pc.holes.flat()], ht = (q) => pc.plane.h + pc.plane.gx * q.x + pc.plane.gy * q.y;
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(pts, holes)) {
      tris.push([i, j, k].map((m) => [all[m].x, ht(all[m]), all[m].y]));
    }
  }
  if (tris.length) out.push(triMesh(tris, cm, true));
  const side = [];
  for (const st of steps) {
    side.push([[st.a.x, st.low, st.a.y], [st.b.x, st.low, st.b.y], [st.b.x, st.high, st.b.y]]);
    side.push([[st.a.x, st.low, st.a.y], [st.b.x, st.high, st.b.y], [st.a.x, st.high, st.a.y]]);
  }
  if (side.length) out.push(triMesh(side, cm, null));
  // walls carried up to a ceiling that's higher than they are
  const up = [], n = r.inner.length;
  for (let i = 0; i < n; i++) {
    const a = r.inner[i], b = r.inner[(i + 1) % n], L = G.dist(a, b), wall = r.edges[i] && r.edges[i].wall;
    const top = (wall && wall.height) || H;
    if (L < 1) continue;
    const N = Math.max(2, Math.ceil(L / 6)), pts = [];
    for (let k = 0; k <= N; k++) { const p = G.lerp(a, b, k / N); pts.push({ p, h: Math.max(top, G.ceilingAt(c, p, H)) }); }
    if (!pts.some((q) => q.h > top + 0.25)) continue;
    for (let k = 0; k < N; k++) {
      const p = pts[k], q = pts[k + 1];
      if (p.h <= top + 0.01 && q.h <= top + 0.01) continue;
      up.push([[p.p.x, top, p.p.y], [q.p.x, top, q.p.y], [q.p.x, q.h, q.p.y]]);
      up.push([[p.p.x, top, p.p.y], [q.p.x, q.h, q.p.y], [p.p.x, p.h, p.p.y]]);
    }
  }
  if (up.length) out.push(triMesh(up, wm, null));
  return out;
}
const EYE = 64 * IN;               // eye height when walking
const BODY = 0.22;                 // walking "body" radius (m)
const MAX_LIGHTS = 12;             // point lights (phones slow down with many)
let ghostM = null;                 // see-through blue: where a door or window will cut the wall
const ghostMat = () => ghostM || (ghostM = new THREE.MeshBasicMaterial({ color: 0x1d6fd8, transparent: true, opacity: 0.3, depthWrite: false }));
const PASS = new Set(["door", "double", "pocket", "barn", "slider", "bifold", "cased"]);

export class Viewer {
  constructor(el, app) {
    this.el = el; this.app = app;
    this.mode = "orbit"; this.night = false; this.dirty = true;
    this.keys = new Set(); this.stick = { x: 0, y: 0 }; this.yaw = 0; this.pitch = 0;
    this.pos = new THREE.Vector3(); this.obst = []; this.points = [];
    this.rc = new THREE.Raycaster(); this.pickables = []; this.itemGroups = new Map(); this.openingGroups = new Map();
    this.ghost = null; this.moving = null; this.selBox = null;

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    r.domElement.className = "v3canvas";
    el.innerHTML = `
      <div class="v3top">
        <div class="seg"><button data-v="orbit" class="on">Dollhouse</button><button data-v="walk">Walk</button></div>
        <button class="pill" data-v="light">☀︎ Day</button>
        <button class="pill" data-v="roof" hidden>Roof</button>
        <button class="pill" data-v="shot" aria-label="Save a picture">📷</button>
      </div>
      <div class="joy" hidden><div class="knob"></div></div>
      <button class="v3add" data-v="add" aria-label="Add things"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg><span>Add</span></button>
      <div class="v3hint" hidden></div>`;
    el.prepend(r.domElement);

    const S = this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(r);
    S.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
    this.hemi = new THREE.HemisphereLight("#ffffff", "#8a857c", 0.45);
    this.sun = new THREE.DirectionalLight("#fff3e2", 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.02;
    S.add(this.hemi, this.sun, this.sun.target);
    this.world = new THREE.Group(); S.add(this.world);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 400);
    this.camera.rotation.order = "YXZ";
    const c = this.controls = new OrbitControls(this.camera, r.domElement);
    c.enableDamping = true; c.dampingFactor = 0.09;
    c.maxPolarAngle = Math.PI * 0.495; c.minDistance = 0.8; c.screenSpacePanning = false;
    c.addEventListener("change", () => { this.dirty = true; });

    this.bindUI();
    new ResizeObserver(() => this.resize()).observe(el);
    r.domElement.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.lost = true; });
    r.domElement.addEventListener("webglcontextrestored", () => { this.lost = false; this.rebuild(true); });
    this.applyLighting();
  }

  /** The Roof button only when the plan has a scanned roof; the roof only in the dollhouse, when it's on. */
  syncRoof() {
    const has = !!(this.roof && this.roof.children.length), b = this.el.querySelector('[data-v="roof"]');
    if (b) { b.hidden = !has || this.mode === "walk"; b.classList.toggle("on", !!this.showRoof); }
    if (this.roof) this.roof.visible = has && !!this.showRoof && this.mode !== "walk";
    this.dirty = true;
  }

  // ------------------------------------------------------------ UI
  bindUI() {
    const el = this.el, cv = this.renderer.domElement;
    el.querySelectorAll("[data-v]").forEach((b) => b.onclick = () => {
      const v = b.dataset.v;
      if (v === "orbit" || v === "walk") this.setMode(v);
      if (v === "light") { this.night = !this.night; b.textContent = this.night ? "☾ Night" : "☀︎ Day"; this.applyLighting(); }
      if (v === "roof") { this.showRoof = !this.showRoof; this.syncRoof(); }
      if (v === "shot") this.snapshot();
      if (v === "add") this.app.openLibrary(!this.app.libraryOpen());
    });
    this.bindEditing();
    // look around (walk mode): drag anywhere on the picture
    let look = null;
    cv.addEventListener("pointerdown", (e) => {
      if (this.mode !== "walk") return;
      look = { id: e.pointerId, x: e.clientX, y: e.clientY };
      cv.setPointerCapture(e.pointerId);
    });
    cv.addEventListener("pointermove", (e) => {
      if (!look || e.pointerId !== look.id) return;
      const k = 0.0042 * (60 / this.camera.fov) ** 0.5;
      this.yaw -= (e.clientX - look.x) * k; this.pitch = G.clamp(this.pitch - (e.clientY - look.y) * k, -1.25, 1.25);
      look.x = e.clientX; look.y = e.clientY;
      this.placeCamera();
    });
    const endLook = (e) => { if (look && e.pointerId === look.id) look = null; };
    cv.addEventListener("pointerup", endLook); cv.addEventListener("pointercancel", endLook);
    // joystick
    const joy = el.querySelector(".joy"), knob = joy.querySelector(".knob");
    let jid = null;
    const setStick = (e) => {
      const r = joy.getBoundingClientRect(), R = r.width / 2;
      let x = (e.clientX - r.left - R) / R, y = (e.clientY - r.top - R) / R;
      const L = Math.hypot(x, y); if (L > 1) { x /= L; y /= L; }
      this.stick = { x, y };
      knob.style.transform = `translate(${x * R * 0.55}px, ${y * R * 0.55}px)`;
    };
    joy.addEventListener("pointerdown", (e) => { e.preventDefault(); jid = e.pointerId; joy.setPointerCapture(jid); setStick(e); });
    joy.addEventListener("pointermove", (e) => { if (e.pointerId === jid) setStick(e); });
    const endJoy = (e) => { if (e.pointerId !== jid) return; jid = null; this.stick = { x: 0, y: 0 }; knob.style.transform = ""; };
    joy.addEventListener("pointerup", endJoy); joy.addEventListener("pointercancel", endJoy);
    // keyboard (computer)
    window.addEventListener("keydown", (e) => {
      if (!this.visible || this.mode !== "walk" || /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift"].includes(k)) { this.keys.add(k); e.preventDefault(); }
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => this.keys.clear());
  }

  // ------------------------------------------------------------ adding, picking and moving things in 3D
  bindEditing() {
    const el = this.el, cv = this.renderer.domElement, ptrs = new Set();
    el.addEventListener("pointerdown", (e) => {
      if (e.target !== cv) return;
      ptrs.add(e.pointerId);
      if (ptrs.size > 1) { this.tap = null; return; }
      this.tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
      const s = this.app.sel;
      if (!s || (s.kind !== "item" && s.kind !== "opening")) return;
      const h = this.pick({ x: e.clientX, y: e.clientY });
      if (!h || h.kind !== s.kind || h.id !== s.id) return;
      // finger down on the selected thing: drag moves it (and the camera stays put)
      e.stopPropagation();
      cv.setPointerCapture(e.pointerId);
      this.moving = { id: e.pointerId, sel: { ...s }, payload: this.payloadOf(s), moved: false, x: e.clientX, y: e.clientY };
    }, true);
    el.addEventListener("pointermove", (e) => {
      const m = this.moving;
      if (!m || e.pointerId !== m.id) return;
      e.stopPropagation();
      if (!m.moved && Math.hypot(e.clientX - m.x, e.clientY - m.y) < 6) return;
      if (!m.moved) {
        m.moved = true;
        const obj = this.groupOf(m.sel); if (obj) obj.visible = false;
        if (this.selBox) this.selBox.visible = false;
      }
      m.g = this.ghostAt({ x: e.clientX, y: e.clientY }, m.payload);
    }, true);
    const up = (e, cancel) => {
      ptrs.delete(e.pointerId);
      const m = this.moving;
      if (m && e.pointerId === m.id) {
        e.stopPropagation();
        this.moving = null; this.tap = null;
        this.clearGhost();
        if (m.moved && !cancel && m.g && this.app.moveTo(m.sel, m.g)) return;
        const obj = this.groupOf(m.sel); if (obj) obj.visible = true;
        this.showSel();
        return;
      }
      const t = this.tap; this.tap = null;
      if (cancel || !t || t.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > 8 || performance.now() - t.t > 500) return;
      const h = this.pick({ x: e.clientX, y: e.clientY });
      this.app.select(h);
      if (h && !this.toldMove) { this.toldMove = true; this.hint("Drag it to move it. The panel below turns, resizes or deletes it."); }
    };
    el.addEventListener("pointerup", (e) => up(e, false), true);
    el.addEventListener("pointercancel", (e) => up(e, true), true);
  }

  ndc(pt) {
    const r = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2((pt.x - r.left) / r.width * 2 - 1, -(pt.y - r.top) / r.height * 2 + 1);
  }
  /** What a screen point (or, with none, the middle of the view) is aimed at: the thing it would be placed on. */
  spotAt(pt, payload) {
    const P = this.app.project;
    this.rc.setFromCamera(pt ? this.ndc(pt) : new THREE.Vector2(0, this.mode === "walk" ? -0.12 : 0), this.camera);
    const h = this.rc.intersectObjects(this.pickables, false)[0];
    let p, wall = null;
    if (h) {
      p = { x: h.point.x / IN, y: h.point.z / IN };
      if (h.object.userData.wall) wall = P.walls.find((w) => w.id === h.object.userData.wall) || null;
    } else {
      const ray = this.rc.ray, t = this.mode === "walk" ? this.pos : this.controls.target;
      p = ray.direction.y < -1e-3
        ? { x: (ray.origin.x - ray.direction.x * ray.origin.y / ray.direction.y) / IN, y: (ray.origin.z - ray.direction.z * ray.origin.y / ray.direction.y) / IN }
        : { x: t.x / IN, y: t.z / IN };
    }
    if (payload.opening) {
      const width = payload.opening.width;
      let spot = null;
      if (wall && G.wallLen(wall) >= width + 2) {
        const L = G.wallLen(wall), n = G.nearestOnSeg(p, wall.a, wall.b);
        spot = { wall, pos: Math.round(G.clamp(n.t * L, width / 2 + 1, L - width / 2 - 1)) };
      } else spot = this.app.openingSpotNear(p, width);
      return { opening: { ...payload.opening, pos: spot ? spot.pos : 0 }, wall: spot ? spot.wall : null, p };
    }
    const it = { ...payload.item };
    if (wall) {        // aimed at a wall: stand it against the wall's room side (or this side), facing out from it
      const d = G.wallDir(wall), s = G.clamp(G.dot(G.sub(p, wall.a), d), 0, G.wallLen(wall));
      const base = G.add(wall.a, G.mul(d, s)), off = wall.thickness / 2 + (it.d || 12) / 2 + 0.5, cam = this.camera.position;
      const rooms = this.app.analysis().rooms, inRoom = (q) => rooms.some((r) => G.pointInPoly(q, r.inner));
      let n = G.perp(d);
      const plus = inRoom(G.add(base, G.mul(n, off))), minus = inRoom(G.sub(base, G.mul(n, off)));
      const camSide = G.dot(n, { x: cam.x / IN - base.x, y: cam.z / IN - base.y }) >= 0;
      if (plus === minus ? !camSide : minus) n = G.mul(n, -1);
      p = G.add(base, G.mul(n, off));
      it.rot = Math.round(Math.atan2(-n.x, n.y) * 180 / Math.PI * 100) / 100;
      it.rot = ((it.rot % 360) + 360) % 360;
    }
    it.x = Math.round(p.x); it.y = Math.round(p.y);
    this.app.editor.snapItem(it);
    return { item: it };
  }
  /** Live preview while dragging something in: the real model, following the finger. */
  ghostAt(pt, payload) {
    const r = this.renderer.domElement.getBoundingClientRect();
    if (pt.x < r.left || pt.x > r.right || pt.y < r.top || pt.y > r.bottom) { this.clearGhost(); return null; }
    const g = this.spotAt(pt, payload), P = this.app.project, H = P.settings.wallHeight;
    if (g.item) {
      if (!this.ghost || this.ghost.src !== payload) {
        this.clearGhost();
        const { group } = buildItem(g.item, { H });
        group.scale.setScalar(IN);
        this.ghost = { src: payload, obj: group }; this.scene.add(group);
      }
      const def = BY_TYPE[g.item.type] || {}, y = def.mount === "wall" ? g.item.elev : def.mount === "ceiling" ? ceilingOver(this.app.analysis(), g.item, H) : 0;
      this.ghost.obj.position.set(g.item.x * IN, y * IN, g.item.y * IN);
      this.ghost.obj.rotation.y = -g.item.rot * Math.PI / 180;
    } else {
      const w = g.wall, key = w ? w.id : "";
      if (!this.ghost || this.ghost.src !== payload || this.ghost.key !== key) {
        this.clearGhost();
        const grp = new THREE.Group();
        if (w) {
          const o = { ...g.opening, type: payload.type };
          const m = buildOpening(o, w.thickness, w.height || H, !!(BY_TYPE[o.type] && BY_TYPE[o.type].ext));
          m.scale.setScalar(IN); grp.add(m);
          const hole = new THREE.Mesh(unitBox, ghostMat());
          hole.scale.set(o.width * IN, o.height * IN, (w.thickness + 1.5) * IN);
          hole.position.y = ((o.kind === "window" ? o.sill : 0) + o.height / 2) * IN;
          grp.add(hole);
        }
        this.ghost = { src: payload, key, obj: grp }; this.scene.add(grp);
      }
      if (w) {
        const d = G.wallDir(w), c = G.add(w.a, G.mul(d, g.opening.pos));
        this.ghost.obj.position.set(c.x * IN, 0, c.y * IN);
        this.ghost.obj.rotation.y = -Math.atan2(d.y, d.x);
      }
    }
    this.dirty = true;
    return g;
  }
  clearGhost() {
    if (!this.ghost) return;
    this.scene.remove(this.ghost.obj);
    this.ghost.obj.traverse((o) => { if (o.isMesh && o.userData.own) o.geometry.dispose(); });
    this.ghost = null; this.dirty = true;
  }
  payloadOf(s) {
    const o = this.app.find(s);
    if (s.kind === "item") return { item: { ...o } };
    return { type: o.type, opening: { kind: o.kind, width: o.width, height: o.height, sill: o.sill || 0, hinge: o.hinge || 1, side: o.side || 1 } };
  }
  groupOf(s) { return !s ? null : s.kind === "item" ? this.itemGroups.get(s.id) : s.kind === "opening" ? this.openingGroups.get(s.id) : null; }
  /** Which item or door/window is under a screen point (walls in front hide what's behind them). */
  pick(pt) {
    this.rc.setFromCamera(this.ndc(pt), this.camera);
    const things = [...this.itemGroups.values(), ...this.openingGroups.values()].filter((g) => g.visible);
    const hits = this.rc.intersectObjects([...things, ...this.pickables.filter((o) => o.userData.wall)], true);
    for (const h of hits) {
      let o = h.object;
      while (o && !o.userData.item && !o.userData.opening && !o.userData.wall) o = o.parent;
      if (!o || o.userData.wall) return null;
      return o.userData.item ? { kind: "item", id: o.userData.item } : { kind: "opening", id: o.userData.opening };
    }
    return null;
  }
  /** Outline the selected thing. */
  showSel() {
    if (this.selBox) { this.scene.remove(this.selBox); this.selBox.geometry.dispose(); this.selBox = null; }
    const obj = this.groupOf(this.app.sel);
    if (obj && obj.visible) {
      this.selBox = new THREE.BoxHelper(obj, 0x1d6fd8);
      this.selBox.material.depthTest = false; this.selBox.material.transparent = true; this.selBox.renderOrder = 10;
      this.scene.add(this.selBox);
    }
    this.dirty = true;
  }

  hint(text, ms = 4500) {
    const h = this.el.querySelector(".v3hint");
    h.textContent = text; h.hidden = false;
    clearTimeout(this.hintT); this.hintT = setTimeout(() => { h.hidden = true; }, ms);
  }

  setMode(m) {
    if (m === this.mode) return;
    this.el.querySelectorAll(".seg [data-v]").forEach((b) => b.classList.toggle("on", b.dataset.v === m));
    this.el.querySelector(".joy").hidden = m !== "walk";
    if (m === "walk") {
      this.saved = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
      this.controls.enabled = false;
      this.mode = "walk";
      this.startWalk();
      this.hint("Left thumb stick walks. Drag anywhere else to look around.");
    } else {
      this.mode = "orbit";
      this.controls.enabled = true;
      this.camera.fov = this.orbitFov(); this.camera.updateProjectionMatrix();
      if (this.saved) { this.camera.position.copy(this.saved.pos); this.controls.target.copy(this.saved.target); }
      this.camera.up.set(0, 1, 0);
      this.controls.update();
    }
    if (this.ceilings) this.ceilings.visible = m === "walk";     // walking: the ceiling shades the sun, daylight comes in the windows
    this.syncRoof();
    this.applyLighting();
    this.dirty = true;
  }

  applyLighting() {
    const n = this.night, S = this.scene;
    S.background = new THREE.Color(n ? "#0f141d" : "#dbe3ea");
    const walk = this.mode === "walk";
    S.environmentIntensity = n ? 0.05 : walk ? 0.3 : 0.55;
    this.hemi.intensity = n ? 0.03 : walk ? 0.2 : 0.45;
    this.sun.intensity = n ? 0 : 2.2;
    this.sun.castShadow = !n;
    this.renderer.toneMappingExposure = n ? 1.2 : walk ? 0.92 : 0.82;
    for (const p of this.points) p.intensity = p.userData.base * (n ? 3.2 : 1);
    this.dirty = true;
  }

  resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = this.mode === "walk" ? this.walkFov() : this.orbitFov();
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }
  orbitFov() {  // at least ~42° across, so a tall phone screen doesn't zoom in
    return G.clamp(2 * Math.atan(Math.tan(21 * Math.PI / 180) / this.camera.aspect) * 180 / Math.PI, 40, 72);
  }
  walkFov() {   // about 80° across, kept sane on tall phone screens
    const a = this.camera.aspect;
    return G.clamp(2 * Math.atan(Math.tan(40 * Math.PI / 180) / a) * 180 / Math.PI, 58, 88);
  }

  show() {
    this.visible = true;
    this.resize();
    this.rebuild();
    this.last = performance.now();
    this.renderer.setAnimationLoop(() => this.tick());
    this.dirty = true;
  }
  hide() {
    this.visible = false;
    this.clearGhost(); this.moving = null;
    this.renderer.setAnimationLoop(null);
    this.keys.clear();
  }

  tick() {
    const now = performance.now(), dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (this.lost) return;
    if (this.mode === "walk") this.walkStep(dt); else this.controls.update();
    if (this.dirty) { this.renderer.render(this.scene, this.camera); this.dirty = false; }
  }

  // ------------------------------------------------------------ building the scene
  clearWorld() {
    this.world.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      else if (o.isMesh && o.userData.own) o.geometry.dispose();
    });
    this.world.clear();
    this.points = []; this.pickables = []; this.itemGroups.clear(); this.openingGroups.clear();
  }

  rebuild(force = false) {
    const key = this.app.cur;
    if (!force && key === this.builtKey) return;
    this.builtKey = key;
    this.clearWorld();
    const P = this.app.project, A = this.app.analysis(), H = P.settings.wallHeight, W = this.world;
    const wm = wallMat(P.settings.wallColor), cap = M.wallCap();
    const capMats = [wm, wm, cap, wm, wm, wm];
    const box = (len, hgt, thick, mats, cx, cy, cz, ang, shadow = true) => {
      const m = new THREE.Mesh(unitBox, mats);
      m.scale.set(len * IN, hgt * IN, thick * IN);
      m.position.set(cx * IN, cy * IN, cz * IN);
      m.rotation.y = ang; m.castShadow = shadow; m.receiveShadow = true;
      W.add(m); return m;
    };
    // walls, with the wall above doors and above/below windows
    for (const w of P.walls) {
      const L = G.wallLen(w); if (L < 0.5) continue;
      const d = G.wallDir(w), ang = -Math.atan2(d.y, d.x), Hw = w.height || H;
      const piece = (s0, s1, y0, y1) => {
        if (s1 - s0 < 0.05 || y1 - y0 < 0.05) return;
        const c = G.add(w.a, G.mul(d, (s0 + s1) / 2));
        const m = box(s1 - s0, y1 - y0, w.thickness, y1 >= Hw - 0.01 ? capMats : wm, c.x, (y0 + y1) / 2, c.y, ang);
        m.userData.wall = w.id; this.pickables.push(m);
      };
      for (const s of G.wallSolids(w, P.openings, A.ext)) piece(s.s0, s.s1, 0, Hw);
      for (const c of G.wallCuts(w, P.openings)) {
        const o = c.o, bot = o.kind === "window" ? o.sill : 0, top = Math.min(Hw, bot + o.height);
        if (bot > 0) piece(c.s0, c.s1, 0, bot);
        if (top < Hw) piece(c.s0, c.s1, top, Hw);
      }
      for (const o of P.openings.filter((x) => x.wall === w.id)) {
        const g = buildOpening(o, w.thickness, Hw, !!(BY_TYPE[o.type] && BY_TYPE[o.type].ext));
        const p = G.add(w.a, G.mul(d, o.pos));
        g.scale.setScalar(IN); g.position.set(p.x * IN, 0, p.y * IN); g.rotation.y = ang;
        g.userData.opening = o.id; this.openingGroups.set(o.id, g);
        W.add(g);
      }
    }
    // a roof the scan saw from outside: in the dollhouse, when asked for
    this.roof = new THREE.Group(); W.add(this.roof);
    const rm = twoSided("roof", M.roof());
    for (const q of P.roof || []) {
      const ht = (p) => q.h + q.gx * p.x + q.gy * p.y, tris = [];
      for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(q.outline.map((p) => new THREE.Vector2(p.x, p.y)), [])) {
        tris.push([i, j, k].map((m) => [q.outline[m].x, ht(q.outline[m]), q.outline[m].y]));
      }
      if (tris.length) { const m = triMesh(tris, rm, false); m.castShadow = true; this.roof.add(m); }
    }
    this.syncRoof();
    // floors, ceilings, baseboards
    this.ceilings = new THREE.Group(); this.ceilings.visible = this.mode === "walk"; W.add(this.ceilings);
    for (const r of A.rooms) {
      const fl = new THREE.ShapeGeometry(new THREE.Shape(r.inner.map((p) => new THREE.Vector2(p.x * IN, -p.y * IN))));
      fl.rotateX(-Math.PI / 2);
      const f = new THREE.Mesh(fl, floorMaterial(r.meta.floor)); f.position.y = 0.002; f.receiveShadow = true; f.userData.own = true; W.add(f);
      this.pickables.push(f);
      for (const m of ceilingMeshes(r, H, P.settings.wallColor)) this.ceilings.add(m);
      const n = r.inner.length;
      for (let i = 0; i < n; i++) {
        const a = r.inner[i], b = r.inner[(i + 1) % n], wall = r.edges[i].wall;
        const L = G.dist(a, b); if (L < 2) continue;
        const u = G.unit(G.sub(b, a)); let nn = G.perp(u);
        if (!G.pointInPoly(G.add(G.lerp(a, b, 0.5), G.mul(nn, 1.5)), r.inner)) nn = G.mul(nn, -1);
        const wd = G.wallDir(wall), sOf = (p) => G.dot(G.sub(p, wall.a), wd);
        const sa = sOf(a), sb = sOf(b), lo = Math.min(sa, sb), hi = Math.max(sa, sb);
        let runs = [[lo, hi]];
        for (const c of G.wallCuts(wall, P.openings)) {
          if (c.o.kind === "window") continue;
          const c0 = c.s0 - 3.5, c1 = c.s1 + 3.5;
          runs = runs.flatMap(([x0, x1]) => (c1 <= x0 || c0 >= x1) ? [[x0, x1]] : [[x0, c0], [c1, x1]].filter(([p0, p1]) => p1 - p0 > 0.5));
        }
        for (const [x0, x1] of runs) {
          const t0 = (x0 - sa) / (sb - sa), t1 = (x1 - sa) / (sb - sa);
          const m = G.add(G.lerp(a, b, (t0 + t1) / 2), G.mul(nn, 0.3));
          box(x1 - x0, 3.5, 0.6, M.trim(), m.x, 1.75, m.y, -Math.atan2(u.y, u.x), false);
        }
      }
    }
    // furniture and fixtures
    const lights = [];
    for (const it of P.items) {
      const def = BY_TYPE[it.type]; if (!def) continue;
      const { group, lights: ls } = buildItem(it, { H });
      const y = def.mount === "wall" ? it.elev : def.mount === "ceiling" ? ceilingOver(A, it, H) : 0;
      group.scale.setScalar(IN);
      group.position.set(it.x * IN, y * IN, it.y * IN);
      group.rotation.y = -it.rot * Math.PI / 180;
      group.updateMatrix();
      group.userData.item = it.id; this.itemGroups.set(it.id, group);
      W.add(group);
      for (const l of ls) lights.push({ pos: new THREE.Vector3(l.x, l.y, l.z).applyMatrix4(group.matrix), i: l.i });
    }
    // point lights: merge close ones, keep the count low
    lights.sort((a, b) => b.i - a.i);
    const chosen = [];
    for (const l of lights) {
      let near = null, nd = 1e9;
      for (const c of chosen) { const d = c.pos.distanceTo(l.pos); if (d < nd) { nd = d; near = c; } }
      if (near && (nd < 0.9 || chosen.length >= MAX_LIGHTS)) near.i = Math.min(near.i + l.i * 0.45, 3);
      else chosen.push({ pos: l.pos.clone(), i: l.i });
    }
    for (const c of chosen) {
      const pl = new THREE.PointLight("#ffd9ad", 0, 9, 2);
      pl.userData.base = c.i * 9;
      pl.position.copy(c.pos); W.add(pl); this.points.push(pl);
    }
    // ground
    const bb = this.bounds(P);
    const gr = new THREE.Mesh(new THREE.PlaneGeometry(bb.r * 8 + 40, bb.r * 8 + 40), M.ground());
    gr.rotation.x = -Math.PI / 2; gr.position.set(bb.cx, -0.004, bb.cz); gr.receiveShadow = true; gr.userData.own = true; W.add(gr);
    this.pickables.push(gr);
    // sun + shadows sized to the plan
    const sh = this.sun.shadow.camera, R = bb.r + 1.5;
    this.sun.position.set(bb.cx - R * 0.9, R * 2.2, bb.cz + R * 1.3);
    this.sun.target.position.set(bb.cx, 0, bb.cz);
    sh.left = -R * 1.3; sh.right = R * 1.3; sh.top = R * 1.3; sh.bottom = -R * 1.3; sh.near = 0.1; sh.far = R * 6;
    sh.updateProjectionMatrix();
    // walking collision: wall stretches, minus doorways
    const passable = P.openings.filter((o) => PASS.has(o.kind));
    this.obst = [];
    for (const w of P.walls) {
      const d = G.wallDir(w);
      for (const s of G.wallSolids(w, passable, A.ext)) {
        const c = G.add(w.a, G.mul(d, (s.s0 + s.s1) / 2));
        this.obst.push({ cx: c.x * IN, cz: c.y * IN, ux: d.x, uz: d.y, hl: (s.s1 - s.s0) / 2 * IN, ht: w.thickness / 2 * IN });
      }
    }
    this.applyLighting();
    // first time for this plan: frame it
    if (this.framedFor !== P.id) { this.framedFor = P.id; this.frame(bb); if (this.mode === "walk") this.startWalk(); }
    this.showSel();
    this.dirty = true;
  }

  bounds(P) {
    const pts = [...P.walls.flatMap((w) => [w.a, w.b]), ...P.items.map((i) => ({ x: i.x, y: i.y }))];
    if (!pts.length) return { cx: 0, cz: 0, r: 4 };
    const xs = pts.map((p) => p.x * IN), zs = pts.map((p) => p.y * IN);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, r: Math.max(2, Math.hypot(x1 - x0, z1 - z0) / 2) };
  }

  frame(bb) {
    const cam = this.camera, v = cam.fov * Math.PI / 180, hz = 2 * Math.atan(Math.tan(v / 2) * cam.aspect);
    const d = (bb.r + 0.3) / Math.sin(Math.min(v, hz) / 2) * 0.92;
    const dir = new THREE.Vector3(-0.42, 0.78, 0.62).normalize();
    this.controls.target.set(bb.cx, 0.5, bb.cz);
    cam.position.set(bb.cx + dir.x * d, 0.5 + dir.y * d, bb.cz + dir.z * d);
    this.controls.maxDistance = d * 3;
    this.controls.update();
  }

  // ------------------------------------------------------------ walking
  blocked(x, z) {
    for (const o of this.obst) {
      const dx = x - o.cx, dz = z - o.cz;
      const lu = dx * o.ux + dz * o.uz, ln = -dx * o.uz + dz * o.ux;
      if (Math.hypot(lu - G.clamp(lu, -o.hl, o.hl), ln - G.clamp(ln, -o.ht, o.ht)) < BODY) return true;
    }
    return false;
  }
  collide(x, z) {
    for (let pass = 0; pass < 4; pass++) {
      let moved = false;
      for (const o of this.obst) {
        const dx = x - o.cx, dz = z - o.cz;
        const lu = dx * o.ux + dz * o.uz, ln = -dx * o.uz + dz * o.ux;
        let eu = lu - G.clamp(lu, -o.hl, o.hl), en = ln - G.clamp(ln, -o.ht, o.ht);
        const dd = Math.hypot(eu, en);
        if (dd >= BODY) continue;
        if (dd > 1e-6) { const k = (BODY - dd) / dd; eu *= k; en *= k; }
        else {
          const pu = o.hl - Math.abs(lu), pn = o.ht - Math.abs(ln);
          if (pu < pn) { eu = (lu < 0 ? -1 : 1) * (pu + BODY); en = 0; } else { en = (ln < 0 ? -1 : 1) * (pn + BODY); eu = 0; }
        }
        x += eu * o.ux - en * o.uz; z += eu * o.uz + en * o.ux;
        moved = true;
      }
      if (!moved) break;
    }
    return [x, z];
  }
  /** Stand somewhere sensible: in the room you were looking at, facing its longest view. */
  startWalk() {
    const A = this.app.analysis(), t = this.controls.target;
    const tp = { x: t.x / IN, y: t.z / IN };
    const room = A.rooms.find((r) => G.pointInPoly(tp, r.inner)) || [...A.rooms].sort((a, b) => b.area - a.area)[0];
    let x = t.x, z = t.z;
    this.camera.fov = this.walkFov(); this.camera.updateProjectionMatrix();
    if (room) {
      // like walking in: stand just inside the room's door, looking into the room
      const P = this.app.project, walls = new Set(room.edges.map((e) => e.wall.id));
      const rank = ["door", "double", "cased", "slider", "barn", "pocket", "bifold"];
      const door = P.openings.filter((o) => PASS.has(o.kind) && walls.has(o.wall)).sort((a, b) => rank.indexOf(a.kind) - rank.indexOf(b.kind))[0];
      if (door) {
        const w = P.walls.find((q) => q.id === door.wall), d = G.wallDir(w), c = G.add(w.a, G.mul(d, door.pos));
        let n = G.perp(d);
        if (!G.pointInPoly(G.add(c, G.mul(n, w.thickness / 2 + 6)), room.inner)) n = G.mul(n, -1);
        // a door that swings into this room: step past the open leaf, toward the latch side
        const swingsIn = (door.kind === "door" || door.kind === "double") && (door.side || 1) * G.dot(G.perp(d), n) > 0;
        const latch = door.kind === "door" ? ((door.hinge || 1) > 0 ? 1 : -1) : 0;
        const s = G.add(G.add(c, G.mul(n, w.thickness / 2 + 14)), G.mul(d, swingsIn ? latch * door.width * 0.25 : 0));
        [x, z] = this.collide(s.x * IN, s.y * IN);
        const at = { x: x / IN, y: z / IN };
        // aim like a photographer would: the direction that gets the most of the room's furnishings in frame
        const v = this.camera.fov * Math.PI / 180, half = Math.atan(Math.tan(v / 2) * this.camera.aspect) * 0.92;
        const things = P.items.filter((i) => G.pointInPoly(i, room.inner)).map((i) => {
          const mount = (BY_TYPE[i.type] || {}).mount;
          return { a: Math.atan2(-(i.x - at.x), -(i.y - at.y)), r: Math.hypot(i.x - at.x, i.y - at.y), floor: mount !== "ceiling", wt: Math.sqrt(Math.max(i.w * i.d, 4)) * (mount === "ceiling" ? 0.4 : 1) };
        });
        const base = Math.atan2(-n.x, -n.y), wrap = (q) => Math.atan2(Math.sin(q), Math.cos(q));
        let best = -1, yaw = base;
        for (let k = -16; k <= 16; k++) {
          const y = base + k * Math.PI / 36;
          let sc = 0;
          for (const t2 of things) if (Math.abs(wrap(t2.a - y)) < half) sc += t2.wt;
          sc -= Math.abs(k) * 0.5;               // all else equal, look straight in
          if (sc > best) { best = sc; yaw = y; }
        }
        // tilt down toward the fixtures: more in a small room, less in a big one
        const seen = things.filter((t2) => t2.floor && Math.abs(wrap(t2.a - yaw)) < half);
        const avg = seen.length ? seen.reduce((q, t2) => q + t2.r, 0) / seen.length : 120;
        this.pos.set(x, EYE, z); this.yaw = yaw; this.pitch = -G.clamp(0.55 * Math.atan((EYE / IN - 30) / avg), 0.14, 0.34);
        this.placeCamera();
        return;
      }
      x = room.label.x * IN; z = room.label.y * IN;
    }
    const free = (yaw) => { let s = 0; const dx = -Math.sin(yaw), dz = -Math.cos(yaw); while (s < 15 && !this.blocked(x + dx * s, z + dz * s)) s += 0.1; return s; };
    let best = 0, by = 0;
    for (let i = 0; i < 16; i++) { const y = i * Math.PI / 8, f = free(y); if (f > best) { best = f; by = y; } }
    const back = Math.max(0, Math.min(free(by + Math.PI) - 0.4, 4));
    x += Math.sin(by) * back; z += Math.cos(by) * back;
    [x, z] = this.collide(x, z);
    this.pos.set(x, EYE, z); this.yaw = by; this.pitch = -0.1;
    this.placeCamera();
  }
  placeCamera() {
    this.camera.position.copy(this.pos);
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
    this.dirty = true;
  }
  walkStep(dt) {
    const k = this.keys;
    let f = -this.stick.y, s = this.stick.x;
    if (k.has("w") || k.has("arrowup")) f += 1;
    if (k.has("s") || k.has("arrowdown")) f -= 1;
    if (k.has("d")) s += 1;
    if (k.has("a")) s -= 1;
    if (k.has("arrowleft")) { this.yaw += 1.8 * dt; this.placeCamera(); }
    if (k.has("arrowright")) { this.yaw -= 1.8 * dt; this.placeCamera(); }
    const mag = Math.hypot(f, s);
    if (mag < 0.06) return;
    if (mag > 1) { f /= mag; s /= mag; }
    const speed = (k.has("shift") ? 2.6 : 1.5) * dt, sy = Math.sin(this.yaw), cy = Math.cos(this.yaw);
    let x = this.pos.x + (-sy * f + cy * s) * speed, z = this.pos.z + (-cy * f - sy * s) * speed;
    [x, z] = this.collide(x, z);
    this.pos.x = x; this.pos.z = z;
    this.placeCamera();
  }

  // ------------------------------------------------------------ picture
  snapshot() {
    this.renderer.render(this.scene, this.camera);
    this.renderer.domElement.toBlob((b) => {
      if (b) this.app.shareFile(b, `${(this.app.project.name || "plan").replace(/[^\w\- ]+/g, "").trim() || "plan"} 3D.png`);
    }, "image/png");
  }
}
