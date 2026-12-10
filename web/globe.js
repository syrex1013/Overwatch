// Dependency-free interactive globe: WebGL ray-cast sphere (2D-canvas fallback) + 2D overlay.
const DEG = Math.PI / 180;
const EARTH_RADIUS = 6371000;
const COLORS = { high: '#22d3ee', medium: '#fbbf24', low: '#94a3b8', unknown: '#94a3b8' };
const DEFAULT_RADIUS = { street: 150, neighborhood: 600, landmark: 100, city: 8000, region: 60000, country: 200000 };

const styleText = `
:where(#globe-legend) { display: grid; gap: 8px; font: 12px/1.35 system-ui, sans-serif; color: #cbd5e1; }
:where(#globe-legend) .globe-key { display: flex; flex-wrap: wrap; gap: 6px 14px; }
:where(#globe-legend) .globe-key span { display: inline-flex; align-items: center; gap: 6px; }
:where(#globe-legend) .globe-swatch { width: 10px; height: 10px; border-radius: 50%; background: var(--c); box-shadow: 0 0 8px var(--c); }
:where(#globe-legend) .globe-swatch.ring { background: none; border: 1.5px dashed var(--c); box-shadow: none; }
:where(#globe-legend) .globe-swatch.arc { width: 16px; height: 0; border-radius: 0; background: none; border-top: 1.5px solid var(--c); box-shadow: none; }
:where(#globe-legend) .globe-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
:where(#globe-legend) .globe-list button { all: unset; box-sizing: border-box; display: flex; gap: 8px; align-items: center; width: 100%; padding: 4px 6px; border-radius: 6px; cursor: pointer; }
:where(#globe-legend) .globe-list button:hover, :where(#globe-legend) .globe-list button:focus-visible { background: rgba(34, 211, 238, 0.12); }
:where(#globe-legend) .globe-list button[aria-pressed="true"] { background: rgba(34, 211, 238, 0.2); color: #f1f5f9; }
:where(#globe-legend) .globe-rank { display: inline-grid; place-items: center; min-width: 18px; height: 18px; border-radius: 50%; background: var(--c); color: #020617; font-weight: 700; font-size: 11px; }
:where(#globe-legend) .globe-note { color: #94a3b8; margin: 0; }
`;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const hasPoint = (c) => c && Number.isFinite(c.latitude) && Number.isFinite(c.longitude);

function toVector(lat, lon) {
  const cl = Math.cos(lat);
  return [cl * Math.cos(lon), Math.sin(lat), cl * Math.sin(lon)];
}

function candidateRadius(candidate) {
  if (Number.isFinite(candidate.radius) && candidate.radius > 0) return candidate.radius;
  return DEFAULT_RADIUS[candidate.granularity] ?? 1000;
}

function radiusText(radius) {
  return radius >= 1000 ? `${(radius / 1000).toFixed(1)} km` : `${Math.round(radius)} m`;
}

const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
const FRAGMENT = `
precision highp float;
uniform vec2 uRes; uniform vec2 uCenter; uniform float uR; uniform vec2 uView; uniform sampler2D uTex;
void main() {
  vec2 p = (gl_FragCoord.xy - vec2(uCenter.x, uRes.y - uCenter.y)) / uR;
  float d = length(p);
  vec3 cyan = vec3(0.133, 0.827, 0.933);
  float a = 0.0; vec3 col = vec3(0.0);
  if (d <= 1.0) {
    float z = sqrt(max(0.0, 1.0 - d * d));
    float lat0 = uView.x; float lon0 = uView.y;
    float lat = asin(clamp(p.y * cos(lat0) + z * sin(lat0), -1.0, 1.0));
    float lon = lon0 + atan(p.x, z * cos(lat0) - p.y * sin(lat0));
    vec2 uv = vec2(fract(lon / 6.2831853 + 0.5), 0.5 - lat / 3.14159265);
    vec3 tex = texture2D(uTex, uv).rgb;
    col = mix(tex, tex * vec3(0.72, 0.92, 1.12), 0.6);
    float ndl = max(dot(vec3(p.x, p.y, z), normalize(vec3(-0.45, 0.5, 0.75))), 0.0);
    col *= 0.45 + 0.75 * ndl;
    col += cyan * pow(1.0 - z, 3.0) * 0.55;
    a = 1.0 - smoothstep(1.0 - 1.5 / uR, 1.0, d);
  }
  float glow = d > 1.0 ? exp(-(d - 1.0) * 9.0) * 0.6 : 0.0;
  vec3 rgb = col * a + cyan * glow * (1.0 - a);
  float alpha = a + glow * (1.0 - a);
  gl_FragColor = vec4(rgb, alpha);
}`;

export function initGlobe(canvas, options = {}) {
  if (!canvas) return null;
  if (!document.getElementById('globe-style')) {
    const style = document.createElement('style');
    style.id = 'globe-style';
    style.textContent = styleText;
    document.head.append(style);
  }
  const legend = document.getElementById('globe-legend');
  const onSelect = options.onSelect;

  const view = { lat: 20 * DEG, lon: 10 * DEG, zoom: 1 };
  let items = [];
  let selected = -1;
  let fly = null;
  let velocity = { x: 0, y: 0 };
  let dragging = null;
  let lastInput = -Infinity;
  let dirty = true;
  let hits = [];
  let hover = -1;
  let textureReady = false;

  // Overlay canvas (markers, graticule, arcs) sits exactly over the globe canvas.
  const overlay = document.createElement('canvas');
  overlay.className = 'globe-overlay';
  overlay.tabIndex = 0;
  overlay.setAttribute('role', 'application');
  overlay.setAttribute('aria-label', 'Interactive globe. Drag to rotate, scroll to zoom, arrow keys to pan.');
  Object.assign(overlay.style, { position: 'absolute', touchAction: 'none', cursor: 'grab', outline: 'none' });
  canvas.after(overlay);
  const octx = overlay.getContext('2d');

  let gl = null;
  let program = null;
  let uniforms = null;
  let texture = null;
  let fallback = null;
  try {
    gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false })
      || canvas.getContext('experimental-webgl');
  } catch { gl = null; }

  const earth = new Image();
  earth.decoding = 'async';

  if (gl) {
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    program = gl.createProgram();
    if (vs && fs) {
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
    }
    if (!vs || !fs || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl = null;
    } else {
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const location = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
      uniforms = Object.fromEntries(['uRes', 'uCenter', 'uR', 'uView', 'uTex'].map((n) => [n, gl.getUniformLocation(program, n)]));
      texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([10, 24, 48, 255]));
      for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
      gl.uniform1i(uniforms.uTex, 0);
      gl.clearColor(0, 0, 0, 0);
      earth.onload = () => {
        try {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
          let source = earth;
          if (earth.naturalWidth > max) {
            const shrink = document.createElement('canvas');
            shrink.width = max;
            shrink.height = Math.round(max / 2);
            shrink.getContext('2d').drawImage(earth, 0, 0, shrink.width, shrink.height);
            source = shrink;
          }
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
          textureReady = true;
          dirty = true;
        } catch { /* keep the dark placeholder */ }
      };
      canvas.addEventListener('webglcontextlost', (event) => event.preventDefault());
      canvas.addEventListener('webglcontextrestored', () => { dirty = true; });
    }
  }
  if (!gl) {
    const context = canvas.getContext('2d');
    fallback = { context, size: 300, buffer: document.createElement('canvas'), pixels: null, width: 0, height: 0 };
    fallback.buffer.width = fallback.buffer.height = fallback.size;
    earth.onload = () => {
      const scratch = document.createElement('canvas');
      scratch.width = Math.min(earth.naturalWidth, 1100);
      scratch.height = Math.round(scratch.width / 2);
      const sctx = scratch.getContext('2d', { willReadFrequently: true });
      sctx.drawImage(earth, 0, 0, scratch.width, scratch.height);
      fallback.pixels = sctx.getImageData(0, 0, scratch.width, scratch.height).data;
      fallback.width = scratch.width;
      fallback.height = scratch.height;
      textureReady = true;
      dirty = true;
    };
  }
  earth.src = '/assets/earth.jpg';

  // ---- layout -----------------------------------------------------------------
  let cssW = 0;
  let cssH = 0;
  let ratio = 1;
  function layout() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(rect.width * ratio);
    const h = Math.round(rect.height * ratio);
    Object.assign(overlay.style, {
      left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`,
      width: `${canvas.offsetWidth}px`, height: `${canvas.offsetHeight}px`,
    });
    if (canvas.width !== w || canvas.height !== h || cssW !== rect.width || cssH !== rect.height) {
      canvas.width = w;
      canvas.height = h;
      overlay.width = w;
      overlay.height = h;
      cssW = rect.width;
      cssH = rect.height;
      dirty = true;
    }
    return true;
  }
  const radius = () => Math.min(cssW, cssH) * 0.4 * view.zoom;

  // ---- projection -------------------------------------------------------------
  function project(lat, lon, lift = 0) {
    const dl = lon - view.lon;
    const cl = Math.cos(lat);
    const k = 1 + lift;
    const x = cl * Math.sin(dl) * k;
    const y = (Math.cos(view.lat) * Math.sin(lat) - Math.sin(view.lat) * cl * Math.cos(dl)) * k;
    const z = (Math.sin(view.lat) * Math.sin(lat) + Math.cos(view.lat) * cl * Math.cos(dl)) * k;
    const R = radius();
    return { x: cssW / 2 + R * x, y: cssH / 2 - R * y, visible: z > 0 || x * x + y * y > 1 };
  }

  function offsetPoint(lat, lon, bearing, angle) {
    const lat2 = Math.asin(Math.sin(lat) * Math.cos(angle) + Math.cos(lat) * Math.sin(angle) * Math.cos(bearing));
    const lon2 = lon + Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(lat),
      Math.cos(angle) - Math.sin(lat) * Math.sin(lat2));
    return [lat2, lon2];
  }

  // ---- sphere rendering -------------------------------------------------------
  function drawSphereGL() {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uniforms.uRes, canvas.width, canvas.height);
    gl.uniform2f(uniforms.uCenter, canvas.width / 2, canvas.height / 2);
    gl.uniform1f(uniforms.uR, radius() * ratio);
    gl.uniform2f(uniforms.uView, view.lat, view.lon);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function drawSphere2D() {
    const { context, buffer, size } = fallback;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    const R = radius() * ratio;
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const glow = context.createRadialGradient(cx, cy, R * 0.98, cx, cy, R * 1.25);
    glow.addColorStop(0, 'rgba(34, 211, 238, 0.45)');
    glow.addColorStop(1, 'rgba(34, 211, 238, 0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, canvas.width, canvas.height);
    const bctx = buffer.getContext('2d');
    const image = bctx.createImageData(size, size);
    const out = image.data;
    const sinLat = Math.sin(view.lat);
    const cosLat = Math.cos(view.lat);
    const { pixels, width, height } = fallback;
    for (let j = 0; j < size; j++) {
      const py = 1 - (2 * (j + 0.5)) / size;
      for (let i = 0; i < size; i++) {
        const px = (2 * (i + 0.5)) / size - 1;
        const d2 = px * px + py * py;
        if (d2 > 1) continue;
        const z = Math.sqrt(1 - d2);
        const lat = Math.asin(clamp(py * cosLat + z * sinLat, -1, 1));
        const lon = view.lon + Math.atan2(px, z * cosLat - py * sinLat);
        let r = 10; let g = 24; let b = 48;
        if (pixels) {
          let u = (lon / (2 * Math.PI) + 0.5) % 1;
          if (u < 0) u += 1;
          const k = ((Math.min(height - 1, Math.floor((0.5 - lat / Math.PI) * height))) * width + Math.floor(u * width)) * 4;
          r = pixels[k]; g = pixels[k + 1]; b = pixels[k + 2];
        }
        const light = 0.45 + 0.75 * Math.max(0, (-0.45 * px + 0.5 * py + 0.75 * z) / 1.0);
        const rim = Math.pow(1 - z, 3) * 140;
        const o = (j * size + i) * 4;
        out[o] = Math.min(255, r * 0.72 * light + rim * 0.13);
        out[o + 1] = Math.min(255, g * 0.92 * light + rim * 0.83);
        out[o + 2] = Math.min(255, b * 1.12 * light + rim * 0.93);
        out[o + 3] = 255;
      }
    }
    bctx.putImageData(image, 0, 0);
    context.imageSmoothingEnabled = true;
    context.save();
    context.beginPath();
    context.arc(cx, cy, R, 0, Math.PI * 2);
    context.clip();
    context.drawImage(buffer, cx - R, cy - R, R * 2, R * 2);
    context.restore();
  }

  // ---- overlay ----------------------------------------------------------------
  function strokePath(points) {
    let open = false;
    octx.beginPath();
    for (const point of points) {
      if (!point.visible) { open = false; continue; }
      if (open) octx.lineTo(point.x, point.y);
      else octx.moveTo(point.x, point.y);
      open = true;
    }
    octx.stroke();
  }

  function drawGraticule() {
    octx.strokeStyle = 'rgba(34, 211, 238, 0.16)';
    octx.lineWidth = 1;
    for (let lat = -60; lat <= 60; lat += 30) {
      const pts = [];
      for (let lon = -180; lon <= 180; lon += 4) pts.push(project(lat * DEG, lon * DEG));
      strokePath(pts);
    }
    for (let lon = -180; lon < 180; lon += 30) {
      const pts = [];
      for (let lat = -88; lat <= 88; lat += 4) pts.push(project(lat * DEG, lon * DEG));
      strokePath(pts);
    }
  }

  function drawRing(item, time, isSelected) {
    const color = COLORS[item.confidence] ?? COLORS.unknown;
    const lat = item.latitude * DEG;
    const lon = item.longitude * DEG;
    const angle = item.radius / EARTH_RADIUS;
    const R = radius();
    const center = project(lat, lon);
    if (!center.visible) return;
    octx.setLineDash(item.confidence === 'high' ? [] : [6, 4]);
    octx.strokeStyle = color;
    octx.fillStyle = `${color}26`;
    octx.lineWidth = isSelected ? 2 : 1.2;
    if (angle * R < 14) {
      octx.beginPath();
      octx.arc(center.x, center.y, 14, 0, Math.PI * 2);
      octx.stroke();
    } else {
      const pts = [];
      for (let k = 0; k <= 72; k++) {
        const [la, lo] = offsetPoint(lat, lon, (k / 72) * Math.PI * 2, angle);
        pts.push(project(la, lo));
      }
      if (pts.every((p) => p.visible)) {
        octx.beginPath();
        pts.forEach((p, k) => (k ? octx.lineTo(p.x, p.y) : octx.moveTo(p.x, p.y)));
        octx.fill();
      }
      strokePath(pts);
    }
    octx.setLineDash([]);
    // Pulse: expanding fading ring around the marker.
    const phase = (time / 1800 + item.index * 0.23) % 1;
    octx.strokeStyle = color;
    octx.globalAlpha = (1 - phase) * (isSelected ? 0.9 : 0.5);
    octx.lineWidth = 1.5;
    octx.beginPath();
    octx.arc(center.x, center.y, 8 + phase * (isSelected ? 30 : 20), 0, Math.PI * 2);
    octx.stroke();
    octx.globalAlpha = 1;
  }

  function drawArcs(time) {
    const top = items.find((item) => item.index === 0) ?? items[0];
    if (!top) return;
    const a = toVector(top.latitude * DEG, top.longitude * DEG);
    for (const item of items) {
      if (item === top) continue;
      const b = toVector(item.latitude * DEG, item.longitude * DEG);
      const dot = clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1);
      const omega = Math.acos(dot);
      if (omega < 1e-4) continue;
      const sinO = Math.sin(omega);
      const arc = [];
      const steps = 56;
      const height = Math.min(0.28, 0.12 + omega * 0.12);
      const at = (t) => {
        const s1 = Math.sin((1 - t) * omega) / sinO;
        const s2 = Math.sin(t * omega) / sinO;
        const v = [s1 * a[0] + s2 * b[0], s1 * a[1] + s2 * b[1], s1 * a[2] + s2 * b[2]];
        return project(Math.asin(clamp(v[1], -1, 1)), Math.atan2(v[2], v[0]), Math.sin(Math.PI * t) * height);
      };
      for (let k = 0; k <= steps; k++) arc.push(at(k / steps));
      octx.strokeStyle = 'rgba(34, 211, 238, 0.55)';
      octx.lineWidth = 1.4;
      octx.setLineDash([4, 5]);
      strokePath(arc);
      octx.setLineDash([]);
      const traveller = at((time / 2400 + item.index * 0.31) % 1);
      if (traveller.visible) {
        octx.fillStyle = '#e0f2fe';
        octx.shadowColor = '#22d3ee';
        octx.shadowBlur = 8;
        octx.beginPath();
        octx.arc(traveller.x, traveller.y, 2.4, 0, Math.PI * 2);
        octx.fill();
        octx.shadowBlur = 0;
      }
    }
  }

  function drawOverlay(time) {
    octx.setTransform(ratio, 0, 0, ratio, 0, 0);
    octx.clearRect(0, 0, cssW, cssH);
    drawGraticule();
    for (const item of items) drawRing(item, time, item.index === selected);
    drawArcs(time);
    hits = [];
    const ordered = [...items].sort((p, q) => (p.index === selected) - (q.index === selected));
    for (const item of ordered) {
      const point = project(item.latitude * DEG, item.longitude * DEG);
      if (!point.visible) continue;
      const color = COLORS[item.confidence] ?? COLORS.unknown;
      const isSelected = item.index === selected;
      const size = isSelected ? 11 : 9;
      hits.push({ item, x: point.x, y: point.y, size });
      octx.shadowColor = color;
      octx.shadowBlur = isSelected ? 16 : 8;
      octx.fillStyle = color;
      octx.beginPath();
      octx.arc(point.x, point.y, size, 0, Math.PI * 2);
      octx.fill();
      octx.shadowBlur = 0;
      octx.lineWidth = hover === item.index ? 3 : 1.5;
      octx.strokeStyle = hover === item.index ? '#f8fafc' : '#020617';
      octx.stroke();
      octx.fillStyle = '#020617';
      octx.font = '700 11px system-ui, sans-serif';
      octx.textAlign = 'center';
      octx.textBaseline = 'middle';
      octx.fillText(String(item.index + 1), point.x, point.y + 0.5);
      if (isSelected || hover === item.index) {
        const label = item.place || `${item.latitude.toFixed(3)}, ${item.longitude.toFixed(3)}`;
        octx.font = '600 12px system-ui, sans-serif';
        octx.textAlign = 'left';
        const width = octx.measureText(label).width + 14;
        const lx = clamp(point.x + 16, 4, cssW - width - 4);
        const ly = clamp(point.y - 28, 4, cssH - 24);
        octx.fillStyle = 'rgba(2, 6, 23, 0.85)';
        octx.strokeStyle = color;
        octx.lineWidth = 1;
        octx.beginPath();
        octx.roundRect(lx, ly, width, 22, 6);
        octx.fill();
        octx.stroke();
        octx.fillStyle = '#f1f5f9';
        octx.textBaseline = 'middle';
        octx.fillText(label, lx + 7, ly + 11);
      }
    }
    // Readout
    const lat = view.lat / DEG;
    const lon = ((view.lon / DEG + 540) % 360) - 180;
    octx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    octx.fillStyle = 'rgba(148, 163, 184, 0.9)';
    octx.textAlign = 'left';
    octx.textBaseline = 'bottom';
    octx.fillText(`${Math.abs(lat).toFixed(1)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lon).toFixed(1)}°${lon >= 0 ? 'E' : 'W'} · ×${view.zoom.toFixed(1)}`, 12, cssH - 10);
  }

  // ---- animation loop ---------------------------------------------------------
  let frame = 0;
  let previous = 0;
  function tick(time) {
    frame = requestAnimationFrame(tick);
    const dt = Math.min(64, time - previous || 16);
    previous = time;
    if (!layout()) return;
    if (fly) {
      const t = clamp((time - fly.start) / fly.duration, 0, 1);
      const e = t < 0.5 ? 4 * t ** 3 : 1 - ((-2 * t + 2) ** 3) / 2;
      view.lat = fly.lat0 + (fly.lat1 - fly.lat0) * e;
      view.lon = fly.lon0 + (fly.lon1 - fly.lon0) * e;
      const bump = Math.sin(Math.PI * e) * fly.lift;
      view.zoom = Math.exp(Math.log(fly.zoom0) + (Math.log(fly.zoom1) - Math.log(fly.zoom0)) * e) / (1 + bump);
      if (t >= 1) fly = null;
      dirty = true;
    } else if (!dragging) {
      if (Math.abs(velocity.x) > 1e-5 || Math.abs(velocity.y) > 1e-5) {
        view.lon += velocity.x * dt;
        view.lat = clamp(view.lat + velocity.y * dt, -85 * DEG, 85 * DEG);
        const decay = Math.exp(-dt / 260);
        velocity.x *= decay;
        velocity.y *= decay;
        dirty = true;
      } else if (!items.length && time - lastInput > 4000) {
        view.lon += 0.00001 * dt * 4;
        dirty = true;
      }
    }
    if (dirty) {
      dirty = false;
      if (gl) drawSphereGL(); else drawSphere2D();
    }
    drawOverlay(time);
  }
  frame = requestAnimationFrame(tick);

  // ---- interaction ------------------------------------------------------------
  const markInput = () => { lastInput = performance.now(); fly = null; };

  overlay.addEventListener('pointerdown', (event) => {
    overlay.setPointerCapture(event.pointerId);
    markInput();
    velocity = { x: 0, y: 0 };
    dragging = { x: event.clientX, y: event.clientY, startX: event.clientX, startY: event.clientY, time: event.timeStamp };
    overlay.style.cursor = 'grabbing';
  });
  overlay.addEventListener('pointermove', (event) => {
    const rect = overlay.getBoundingClientRect();
    if (dragging) {
      const dx = event.clientX - dragging.x;
      const dy = event.clientY - dragging.y;
      const R = radius();
      view.lon -= dx / R / Math.max(0.2, Math.cos(view.lat) * 0.6 + 0.4);
      view.lat = clamp(view.lat + dy / R, -85 * DEG, 85 * DEG);
      const dt = Math.max(1, event.timeStamp - dragging.time);
      velocity = { x: (-dx / R) / dt, y: (dy / R) / dt };
      dragging.x = event.clientX;
      dragging.y = event.clientY;
      dragging.time = event.timeStamp;
      dirty = true;
      return;
    }
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    const found = hits.find((h) => Math.hypot(h.x - mx, h.y - my) <= h.size + 5);
    const next = found ? found.item.index : -1;
    if (next !== hover) {
      hover = next;
      overlay.style.cursor = found ? 'pointer' : 'grab';
    }
  });
  const endDrag = (event) => {
    if (!dragging) return;
    const moved = Math.hypot(event.clientX - dragging.startX, event.clientY - dragging.startY);
    const wasClick = moved < 5;
    dragging = null;
    overlay.style.cursor = hover >= 0 ? 'pointer' : 'grab';
    if (event.type === 'pointercancel') return;
    if (wasClick) {
      velocity = { x: 0, y: 0 };
      const rect = overlay.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const found = hits.slice().reverse().find((h) => Math.hypot(h.x - mx, h.y - my) <= h.size + 6);
      if (found) {
        focusItem(found.item);
        onSelect?.(found.item.index, found.item.source);
      }
    }
  };
  overlay.addEventListener('pointerup', endDrag);
  overlay.addEventListener('pointercancel', endDrag);
  overlay.addEventListener('pointerleave', () => { hover = -1; });
  overlay.addEventListener('wheel', (event) => {
    event.preventDefault();
    markInput();
    view.zoom = clamp(view.zoom * Math.exp(-event.deltaY * 0.0015), 0.7, 12);
    dirty = true;
  }, { passive: false });
  overlay.addEventListener('keydown', (event) => {
    const step = 0.12 / view.zoom;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[event.key]) {
      markInput();
      view.lon += moves[event.key][0];
      view.lat = clamp(view.lat + moves[event.key][1], -85 * DEG, 85 * DEG);
    } else if (event.key === '+' || event.key === '=') { markInput(); view.zoom = Math.min(12, view.zoom * 1.25); }
    else if (event.key === '-') { markInput(); view.zoom = Math.max(0.7, view.zoom / 1.25); }
    else return;
    event.preventDefault();
    dirty = true;
  });

  // ---- public API -------------------------------------------------------------
  function flyTo(lat, lon, zoom, duration = 1400) {
    const lat1 = clamp(lat * DEG, -85 * DEG, 85 * DEG);
    let lon1 = lon * DEG;
    while (lon1 - view.lon > Math.PI) lon1 -= 2 * Math.PI;
    while (lon1 - view.lon < -Math.PI) lon1 += 2 * Math.PI;
    const distance = Math.abs(lon1 - view.lon) + Math.abs(lat1 - view.lat);
    fly = {
      start: performance.now(), duration: Math.min(2200, duration + distance * 250),
      lat0: view.lat, lon0: view.lon, lat1, lon1, zoom0: view.zoom, zoom1: zoom,
      lift: clamp(distance * 0.5, 0, 0.6),
    };
    velocity = { x: 0, y: 0 };
  }

  function zoomFor(item) {
    const meters = item.radius;
    if (meters <= 300) return 5;
    if (meters <= 3000) return 4;
    if (meters <= 30000) return 3;
    return 2;
  }

  function focusItem(item) {
    selected = item.index;
    flyTo(item.latitude, item.longitude, zoomFor(item));
    renderLegend();
  }

  function renderLegend() {
    if (!legend) return;
    const key = document.createElement('div');
    key.className = 'globe-key';
    const entry = (cls, color, text) => {
      const span = document.createElement('span');
      const swatch = document.createElement('i');
      swatch.className = `globe-swatch ${cls}`;
      swatch.style.setProperty('--c', color);
      span.append(swatch, document.createTextNode(text));
      return span;
    };
    key.append(entry('', COLORS.high, 'High confidence'), entry('', COLORS.medium, 'Medium'), entry('', COLORS.low, 'Low / unknown'),
      entry('ring', '#22d3ee', 'Search radius'), entry('arc', '#22d3ee', 'Link to top match'));
    const nodes = [key];
    if (!items.length) {
      const note = document.createElement('p');
      note.className = 'globe-note';
      note.textContent = 'No plotted candidates. Drag to rotate, scroll to zoom.';
      nodes.push(note);
    } else {
      const ul = document.createElement('ul');
      ul.className = 'globe-list';
      for (const item of items) {
        const li = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(item.index === selected));
        button.style.setProperty('--c', COLORS[item.confidence] ?? COLORS.unknown);
        const rank = document.createElement('span');
        rank.className = 'globe-rank';
        rank.textContent = String(item.index + 1);
        const label = document.createElement('span');
        label.textContent = `${item.place || 'Candidate'} · ±${radiusText(item.radius)}`;
        button.append(rank, label);
        button.addEventListener('click', () => {
          focusItem(item);
          onSelect?.(item.index, item.source);
        });
        li.append(button);
        ul.append(li);
      }
      nodes.push(ul);
    }
    legend.replaceChildren(...nodes);
  }

  renderLegend();

  return {
    /** Plot ranked candidates. List position is the rank; entries without coordinates are skipped. */
    setCandidates(list = []) {
      items = [];
      (list ?? []).forEach((candidate, index) => {
        if (!hasPoint(candidate)) return;
        items.push({
          index, source: candidate, place: candidate.place, confidence: candidate.confidence || 'unknown',
          latitude: candidate.latitude, longitude: candidate.longitude, radius: candidateRadius(candidate),
          granularity: candidate.granularity,
        });
      });
      selected = -1;
      hover = -1;
      fly = null;
      if (items.length) {
        const first = items[0];
        flyTo(first.latitude, first.longitude, view.zoom < 1.6 ? 1.6 : view.zoom, 900);
      }
      renderLegend();
    },
    /** Fly to and highlight a candidate (object from the list or its index). */
    focus(candidate) {
      const item = typeof candidate === 'number' ? items.find((i) => i.index === candidate)
        : items.find((i) => i.source === candidate)
          ?? items.find((i) => i.latitude === candidate?.latitude && i.longitude === candidate?.longitude);
      if (item) focusItem(item);
      else if (hasPoint(candidate)) {
        selected = -1;
        flyTo(candidate.latitude, candidate.longitude, 3);
        renderLegend();
      }
    },
    get webgl() { return Boolean(gl); },
    get textureReady() { return textureReady; },
    destroy() { cancelAnimationFrame(frame); overlay.remove(); },
  };
}
