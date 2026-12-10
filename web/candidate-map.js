const major = /^(motorway|trunk|primary|secondary|tertiary)$/;
const path = /^(footway|pedestrian|path|cycleway|steps|track)$/;

export function radiusLabel(radius) {
  return radius >= 1000 ? `${(radius / 1000).toFixed(1)} km` : `${radius} m`;
}

export function drawCandidateMap(canvas, candidate, matches, zoom, roads) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return false;
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const context = canvas.getContext('2d');
  if (!context) return false;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);

  const { latitude, longitude, radius, confidence } = candidate;
  const centerX = width / 2;
  const centerY = height / 2;
  const ppm = Math.min(width, height) * 0.32 * zoom / radius;
  const latScale = 111320 * ppm;
  const lonScale = latScale * Math.max(0.01, Math.cos(latitude * Math.PI / 180));
  const x = (lon) => centerX + (lon - longitude) * lonScale;
  const y = (lat) => centerY - (lat - latitude) * latScale;

  context.fillStyle = '#0b1220';
  context.fillRect(0, 0, width, height);
  const interval = 10 ** Math.floor(Math.log10(100 / ppm));
  const step = interval * (interval * ppm < 35 ? 5 : 1) * ppm;
  context.beginPath();
  for (let gridX = centerX % step; gridX < width; gridX += step) {
    context.moveTo(gridX, 0);
    context.lineTo(gridX, height);
  }
  for (let gridY = centerY % step; gridY < height; gridY += step) {
    context.moveTo(0, gridY);
    context.lineTo(width, gridY);
  }
  context.strokeStyle = '#1e293b';
  context.lineWidth = 1;
  context.stroke();

  let drawnRoads = false;
  for (const [type, name, coordinates, west, south, east, north] of roads) {
    if (x(east) < 0 || x(west) > width || y(south) < 0 || y(north) > height) continue;
    drawnRoads = true;
    context.beginPath();
    coordinates.forEach(([lon, lat], index) => {
      if (index === 0) context.moveTo(x(lon), y(lat));
      else context.lineTo(x(lon), y(lat));
    });
    const large = major.test(type);
    const footway = path.test(type);
    context.strokeStyle = large ? '#94a3b8' : footway ? '#334155' : '#475569';
    context.lineWidth = large ? 2 : footway ? 0.75 : 1.2;
    context.stroke();
  }

  const tint = confidence === 'high' ? '34, 211, 238' : '251, 191, 36';
  context.beginPath();
  context.arc(centerX, centerY, radius * ppm, 0, Math.PI * 2);
  context.fillStyle = `rgba(${tint}, 0.15)`;
  context.fill();
  context.strokeStyle = `rgb(${tint})`;
  context.lineWidth = 2;
  context.setLineDash(confidence === 'high' ? [] : [7, 5]);
  context.stroke();
  context.setLineDash([]);

  for (const [index, match] of matches.entries()) {
    if (match === candidate || !Number.isFinite(match.latitude) || !Number.isFinite(match.longitude)) continue;
    const mx = x(match.longitude);
    const my = y(match.latitude);
    if (mx < 0 || mx > width || my < 0 || my > height) continue;
    context.beginPath();
    context.arc(mx, my, 9, 0, Math.PI * 2);
    context.fillStyle = '#ecf0f3';
    context.fill();
    context.fillStyle = '#020617';
    context.font = 'bold 11px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(index + 1), mx, my);
  }
  context.beginPath();
  context.arc(centerX, centerY, 10, 0, Math.PI * 2);
  context.fillStyle = `rgb(${tint})`;
  context.fill();
  context.strokeStyle = '#020617';
  context.stroke();
  const rank = matches.findIndex((m) => m.latitude === candidate.latitude && m.longitude === candidate.longitude);
  if (rank >= 0) {
    context.fillStyle = '#020617';
    context.font = 'bold 11px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(String(rank + 1), centerX, centerY);
  }

  const line = Math.floor(interval * 2 * ppm);
  context.beginPath();
  context.moveTo(16, height - 42);
  context.lineTo(16 + line, height - 42);
  context.strokeStyle = '#e6edf2';
  context.stroke();
  context.textAlign = 'left';
  context.textBaseline = 'bottom';
  context.font = '11px system-ui';
  context.fillStyle = '#e6edf2';
  context.fillText(radiusLabel(interval * 2), 16, height - 47);
  return drawnRoads;
}

export function prepareRoads(data) {
  return (data?.roads ?? []).map(([type, name, coordinates]) => {
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const [longitude, latitude] of coordinates) {
      west = Math.min(west, longitude);
      south = Math.min(south, latitude);
      east = Math.max(east, longitude);
      north = Math.max(north, latitude);
    }
    return [type, name, coordinates, west, south, east, north];
  });
}
