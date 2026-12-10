const major = /^(motorway|trunk|primary|secondary|tertiary)$/;

/** Project longitude/latitude bounds into a padded canvas rectangle. */
export function coverageScale(bounds, width, height, padding = 18) {
  const midLat = (bounds.south + bounds.north) / 2;
  const lonScale = Math.max(0.01, Math.cos(midLat * Math.PI / 180));
  const spanX = Math.max((bounds.east - bounds.west) * lonScale, 1e-9);
  const spanY = Math.max(bounds.north - bounds.south, 1e-9);
  const pxPerDegree = Math.min((width - padding * 2) / spanX, (height - padding * 2) / spanY);
  const centerX = padding + ((width - padding * 2) - spanX * pxPerDegree) / 2;
  const centerY = padding + ((height - padding * 2) - spanY * pxPerDegree) / 2;
  const x = (lon) => centerX + (lon - bounds.west) * lonScale * pxPerDegree;
  const y = (lat) => centerY + (bounds.north - lat) * pxPerDegree;
  return { x, y, pxPerDegree, lonScale };
}

function cellColor(count, max) {
  const t = max > 0 ? Math.log1p(count) / Math.log1p(max) : 0;
  const r = Math.round(14 + 20 * t);
  const g = Math.round(80 + 131 * t);
  const b = Math.round(110 + 128 * t);
  return `rgba(${r}, ${g}, ${b}, ${0.25 + 0.65 * t})`;
}

/**
 * Draw photo-density cells over the road basemap, with landmark pins on top.
 * Returns false when there is nothing geolocated to plot.
 */
export function drawCoverageMap(canvas, coverage, roads = []) {
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height || !coverage?.cells?.length) return false;
  const ratio = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
  const context = canvas.getContext('2d');
  if (!context) return false;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = '#0f172a';
  context.fillRect(0, 0, width, height);

  const cell = coverage.cellDegrees || 0.001;
  const grown = {
    west: coverage.bounds.west - cell, east: coverage.bounds.east + cell,
    south: coverage.bounds.south - cell, north: coverage.bounds.north + cell,
  };
  const { x, y, pxPerDegree, lonScale } = coverageScale(grown, width, height);
  const cellW = cell * lonScale * pxPerDegree;
  const cellH = cell * pxPerDegree;

  let drawnRoads = false;
  for (const [type, , coordinates, west, south, east, north] of roads) {
    if (x(east) < 0 || x(west) > width || y(south) > height || y(north) < 0) continue;
    drawnRoads = true;
    context.beginPath();
    coordinates.forEach(([lon, lat], index) => {
      if (index === 0) context.moveTo(x(lon), y(lat));
      else context.lineTo(x(lon), y(lat));
    });
    context.strokeStyle = major.test(type) ? '#94a3b8' : '#334155';
    context.lineWidth = major.test(type) ? 1.4 : 0.7;
    context.stroke();
  }

  const max = Math.max(...coverage.cells.map((entry) => entry.count));
  for (const entry of coverage.cells) {
    context.fillStyle = cellColor(entry.count, max);
    context.fillRect(x(entry.longitude) - cellW / 2, y(entry.latitude) - cellH / 2, cellW + 0.5, cellH + 0.5);
  }

  const labelOffsets = [-28, 0, 28];
  (coverage.landmarks ?? []).forEach((site, index) => {
    if (!Number.isFinite(site.latitude) || !Number.isFinite(site.longitude)) return;
    const sx = x(site.longitude);
    const sy = y(site.latitude);
    context.beginPath();
    context.arc(sx, sy, 6, 0, Math.PI * 2);
    context.fillStyle = '#fbbf24';
    context.fill();
    context.strokeStyle = '#0f172a';
    context.lineWidth = 1.5;
    context.stroke();
    context.fillStyle = '#e6edf2';
    context.font = '600 11px system-ui';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText(site.name.split('(')[0].trim(), sx + 9, sy + labelOffsets[index % labelOffsets.length]);
  });
  return drawnRoads;
}
