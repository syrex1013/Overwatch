import { prepareRoads } from './candidate-map.js';
import { drawCoverageMap } from './coverage-map.js';

const get = (id) => document.getElementById(id);
const tabs = ['tab-locate', 'tab-globe', 'tab-trace', 'tab-coverage'].map(get).filter(Boolean);
const number = new Intl.NumberFormat('en-US');
const format = (value) => (Number.isFinite(value) ? number.format(Math.round(value)) : '—');
const formatKm = (value) => (Number.isFinite(value) ? `${value.toLocaleString('en-US')} km` : '—');

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

const counts = (map) => Object.entries(map ?? {})
  .sort((a, b) => b[1] - a[1])
  .map(([name, count]) => `${name} · ${format(count)}`)
  .join(', ') || '—';

const dateLabel = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');

function spanKm(bbox) {
  if (!bbox) return '—';
  const midLat = (bbox.south + bbox.north) / 2;
  const height = (bbox.north - bbox.south) * 111.32;
  const width = (bbox.east - bbox.west) * 111.32 * Math.cos(midLat * Math.PI / 180);
  return `${width.toFixed(1)} × ${height.toFixed(1)} km`;
}

let coverageData = null;
let roads = [];
let loaded = false;
let loading = false;

function drawMap() {
  if (!coverageData || get('coverage-panel').hidden) return;
  const drawnRoads = drawCoverageMap(get('coverage-map'), {
    ...coverageData.map,
    landmarks: coverageData.landmarks,
  }, roads);
  get('atlas-credit-coverage').hidden = drawnRoads;
  get('local-map-credit-coverage').hidden = !drawnRoads;
}

function renderCards(data) {
  const { summary, roads: roadReport } = data;
  const cards = [
    ['Indexed gallery photos', format(summary.indexedPhotos), summary.stagedPhotos ? `${format(summary.stagedPhotos)} more staged, not yet searched` : 'Searched automatically when matching'],
    ['Geolocated catalog photos', format(summary.catalogRecords), 'Returned by gallery syncs, before downloading'],
    ['Landmark references', `${format(summary.landmarkReferencePhotos)} at ${format(summary.landmarkSites)} sites`, `${format(summary.landmarkQueryPhotos)} benchmark queries, ${format(summary.benchmarkNegatives)} outside negatives`],
    ['Roads with a camera within 50 m', roadReport ? `${roadReport.coveredPct}%` : '—', roadReport ? `${formatKm(summary.roadTotalKm)} of roads and paths measured` : 'No road coverage report yet'],
  ];
  const wrap = get('coverage-cards');
  wrap.replaceChildren(...cards.map(([label, value, note]) => {
    const card = node('div', 'coverage-card');
    card.append(node('span', 'coverage-card-label', label), node('strong', 'coverage-card-value', value), node('small', '', note));
    return card;
  }));
}

function renderRoads(data) {
  const { roads: report, summary } = data;
  get('roads-generated').textContent = report ? `Measured ${dateLabel(report.generatedAt)}` : 'Not measured';
  get('roads-bar').hidden = !report;
  get('roads-empty').hidden = Boolean(report);
  if (!report) return;
  const bar = get('roads-bar-fill');
  bar.style.width = `${report.coveredPct}%`;
  const track = get('roads-bar');
  track.setAttribute('aria-valuenow', String(report.coveredPct));
  track.setAttribute('aria-label', `${report.coveredPct} percent of measured road length has a camera within 50 meters`);
  const rows = [
    ['Roads and paths measured', `${formatKm(summary.roadTotalKm)} (${format(report.segments)} segments)`],
    ['Within 50 m of a camera', `${formatKm(Math.round(report.coveredM / 100) / 10)}`],
    ['Without a camera within 50 m', `${formatKm(summary.roadGapKm)} — capture priorities`],
    ['Credit', data.roadsAttribution ?? '© OpenStreetMap contributors'],
  ];
  get('roads-numbers').replaceChildren(...rows.map(([term, value]) => {
    const row = node('div', 'definition-row');
    row.append(node('dt', '', term), node('dd', '', value));
    return row;
  }));
}

function renderLandmarks(data) {
  const body = get('landmarks-body');
  body.replaceChildren(...data.landmarks.map((site) => {
    const row = node('tr');
    const nameCell = node('td');
    if (Number.isFinite(site.latitude) && Number.isFinite(site.longitude)) {
      const link = node('a', 'site-link', site.name);
      link.href = `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: `${site.latitude},${site.longitude}` })}`;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      nameCell.append(link);
    } else {
      nameCell.textContent = site.name;
    }
    row.append(
      nameCell,
      node('td', '', format(site.references)),
      node('td', '', format(site.queries)),
      node('td', '', counts(site.licenses)),
    );
    return row;
  }));
  get('landmarks-empty').hidden = data.landmarks.length > 0;
  get('landmarks-table').hidden = data.landmarks.length === 0;
}

function renderGalleries(data) {
  const body = get('galleries-body');
  body.replaceChildren(...data.galleries.map((gallery) => {
    const row = node('tr');
    const nameCell = node('td');
    nameCell.append(node('strong', '', gallery.slug));
    const sub = [gallery.label, gallery.city].filter(Boolean).join(' · ');
    if (sub) nameCell.append(node('small', 'cell-sub', sub));
    const badge = node('span', `status-badge ${gallery.status}`, gallery.status === 'staging' ? 'Staged' : 'Active');
    const statusCell = node('td');
    statusCell.append(badge);
    const sources = counts(gallery.sources) !== '—' ? counts(gallery.sources) : counts(gallery.catalog?.sources);
    row.append(
      nameCell,
      statusCell,
      node('td', '', gallery.error ? 'Unreadable' : format(gallery.indexed)),
      node('td', '', format(gallery.catalog?.records)),
      node('td', '', sources),
      node('td', '', gallery.bbox ? spanKm(gallery.bbox) : gallery.radiusM ? `${formatKm(gallery.radiusM / 1000)} radius` : format(gallery.thumbnailFiles)),
      node('td', '', dateLabel(gallery.updatedAt)),
    );
    return row;
  }));
  get('galleries-empty').hidden = data.galleries.length > 0;
  get('galleries-table').hidden = data.galleries.length === 0;
}

function renderMapNote(data) {
  const status = get('coverage-map-status');
  const note = get('coverage-map-note');
  if (!data.map) {
    status.textContent = 'No geolocated photos yet';
    note.textContent = 'Sync a city gallery to plot photo locations here.';
    return;
  }
  const { bounds, cellDegrees } = data.map;
  const midLat = (bounds.south + bounds.north) / 2;
  const cellM = Math.round(cellDegrees * 111320 * Math.cos(midLat * Math.PI / 180));
  const total = data.map.cells.reduce((sum, cell) => sum + cell.count, 0);
  status.textContent = `${spanKm(bounds)} · ${format(total)} photos`;
  note.textContent = `Darker cells hold more photos. Each cell is about ${format(cellM)} m across. Amber pins are Lublin landmark sites.`;
}

function render(data) {
  coverageData = data;
  renderCards(data);
  renderRoads(data);
  renderLandmarks(data);
  renderGalleries(data);
  renderMapNote(data);
  get('coverage-notes').replaceChildren(...(data.notes ?? []).map((text) => node('li', '', text)));
  get('coverage-content').hidden = false;
  get('coverage-state').hidden = true;
  drawMap();
  fetch('/assets/lublin-road-map.json')
    .then((response) => (response.ok ? response.json() : null))
    .then((roadData) => {
      roads = prepareRoads(roadData);
      drawMap();
    })
    .catch(() => {});
}

async function loadCoverage() {
  if (loading || loaded) return;
  loading = true;
  get('coverage-state').hidden = false;
  get('coverage-content').hidden = true;
  get('coverage-error').hidden = true;
  try {
    const response = await fetch('/api/coverage');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Coverage request failed.');
    loaded = true;
    render(data);
  } catch (error) {
    get('coverage-state').hidden = false;
    get('coverage-content').hidden = true;
    get('coverage-message').textContent = `Coverage could not be loaded: ${error.message}`;
    get('coverage-error').hidden = false;
  } finally {
    loading = false;
  }
}

const PANELS = { 'tab-locate': ['locate-panel', 'Locate', 'locate'], 'tab-globe': ['globe-panel', 'Globe', 'globe'], 'tab-trace': ['trace-view', 'Trace', 'trace'], 'tab-coverage': ['coverage-panel', 'Coverage', 'coverage'] };

function activate(tab, focus = false) {
  const isCoverage = tab.id === 'tab-coverage';
  const [activePanel, label, hash] = PANELS[tab.id];
  for (const entry of tabs) {
    const selected = entry === tab;
    entry.setAttribute('aria-selected', String(selected));
    entry.tabIndex = selected ? 0 : -1;
  }
  for (const [panelId] of Object.values(PANELS)) {
    const panel = get(panelId);
    if (panel) panel.hidden = panelId !== activePanel;
  }
  history.replaceState(null, '', '#' + hash);
  const crumb = get('view-crumb');
  if (crumb) crumb.textContent = label;
  for (const rail of document.querySelectorAll('.rail-button')) {
    const active = rail.dataset.tab === tab.id;
    rail.classList.toggle('is-active', active);
    if (active) rail.setAttribute('aria-current', 'page');
    else rail.removeAttribute('aria-current');
  }
  if (focus) tab.focus();
  window.dispatchEvent(new CustomEvent('viewchange', { detail: { view: hash } }));
  if (isCoverage) {
    loadCoverage();
    requestAnimationFrame(drawMap);
  }
}

for (const tab of tabs) {
  tab.addEventListener('click', () => activate(tab));
  tab.addEventListener('keydown', (event) => {
    const index = tabs.indexOf(tab);
    let next = null;
    if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
    if (event.key === 'ArrowLeft') next = tabs[(index + tabs.length - 1) % tabs.length];
    if (event.key === 'Home') next = tabs[0];
    if (event.key === 'End') next = tabs[tabs.length - 1];
    if (next) {
      event.preventDefault();
      activate(next, true);
    }
  });
}

for (const rail of document.querySelectorAll('.rail-button')) {
  rail.addEventListener('click', () => get(rail.dataset.tab)?.click());
}
document.querySelector('.rail-brand')?.addEventListener('click', (event) => {
  event.preventDefault();
  get('tab-locate')?.click();
});

get('coverage-retry').addEventListener('click', () => {
  loaded = false;
  loadCoverage();
});
new ResizeObserver(drawMap).observe(get('coverage-map'));

const initial = get('tab-' + location.hash.slice(1));
if (initial && PANELS[initial.id] && initial.id !== 'tab-locate') activate(initial);
else history.replaceState(null, '', '#locate');
