import { drawCandidateMap, prepareRoads, radiusLabel } from './candidate-map.js';
import { initGlobe } from './globe.js';
import { renderTrace } from './trace.js';

const get = (id) => document.getElementById(id);
const photo = get('image-input');
const dropzone = get('dropzone');
const preview = get('preview');
const analyze = get('analyze');
const example = get('example');
const remove = get('clear-image');
const list = get('candidates');
const evidence = get('evidence');
const comparison = get('comparison');
const state = get('result-state');
const layer = get('map-layer');
const candidateMap = get('candidate-map');
const supported = ['image/jpeg', 'image/png', 'image/webp'];
const zooms = [1, 1.65, 2.5];
const atlas = fetch('/assets/cities.json').then((response) => response.json()).catch(() => []);
let source = null;
let running = false;
let zoom = 0;
let mapRevision = 0;
let visibleMatches = [];
let localCandidate = null;
let roadPromise = null;
let roads = [];
let globe = null;
let globeTried = false;
let globeRevision = 0;
let selectedIndex = -1;

// The globe/trace containers are optional: every call below tolerates their absence.
function getGlobe() {
  if (!globeTried && get('globe-canvas')) {
    globeTried = true;
    try {
      globe = initGlobe(get('globe-canvas'), {
        onSelect: (index) => { if (visibleMatches[index]) selectCandidate(visibleMatches[index], index); },
      });
    } catch (error) { console.warn('Globe unavailable', error); }
  }
  return globe;
}

function safeTrace(report) {
  try { renderTrace(report, { onSelect: (candidate, index) => selectCandidate(candidate, index) }); } catch (error) { console.warn(error); }
}

// Place candidates lacking coordinates through the city atlas, mirroring selectCandidate.
async function resolveForGlobe(matches) {
  const cities = await atlas;
  return matches.map((candidate) => {
    if (Number.isFinite(candidate.latitude) && Number.isFinite(candidate.longitude)) return candidate;
    const parts = (candidate.place ?? '').split(/[,()]/).map(normalize).filter(Boolean);
    const found = cities.filter(([names, country]) =>
      parts.includes(normalize(country)) && names.some((name) => parts.includes(normalize(name))));
    if (found.length !== 1) return candidate;
    return { ...candidate, latitude: found[0][2], longitude: found[0][3], granularity: 'city' };
  });
}

function updateGlobe(matches) {
  const revision = ++globeRevision;
  const target = getGlobe();
  if (!target) return;
  if (!matches.length) { target.setCandidates([]); return; }
  resolveForGlobe(matches).then((resolved) => {
    if (revision !== globeRevision) return;
    target.setCandidates(resolved);
    if (selectedIndex >= 0) target.focus(selectedIndex);
  }).catch(() => {});
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function message(title, details, isError = false) {
  state.hidden = false;
  state.classList.toggle('error', isError);
  state.replaceChildren(node('strong', '', title), node('p', '', details));
}

function updateControls() {
  analyze.disabled = running || !source;
  photo.disabled = running;
  example.disabled = running;
  remove.disabled = running;
  get('forensics-opt-in').disabled = running;
  get('analyze-label').textContent = running ? 'Analyzing…' : 'Analyze image';
  get('source-state').textContent = running ? 'Analyzing' : source?.label ?? 'Empty';
}

function setZoom(index) {
  zoom = index;
  layer.style.setProperty('--zoom', zooms[zoom]);
  get('zoom-in').disabled = zoom === zooms.length - 1;
  get('zoom-out').disabled = zoom === 0;
  get('reset-map').disabled = zoom === (localCandidate ? 1 : 0);
  redrawCandidateMap();
}

function resetAtlas() {
  mapRevision++;
  localCandidate = null;
  candidateMap.hidden = true;
  layer.classList.remove('with-local-map');
  get('map-callout').hidden = true;
  get('atlas-credit').hidden = false;
  get('local-map-credit').hidden = true;
  get('map-status').textContent = 'World view';
  get('map-coordinate').textContent = 'Satellite atlas';
  setZoom(0);
}

const normalize = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase();

const formatCoordinates = (latitude, longitude) => {
  const lat = `${Math.abs(latitude).toFixed(4)}° ${latitude >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(longitude).toFixed(4)}° ${longitude >= 0 ? 'E' : 'W'}`;
  return `${lat}, ${lon}`;
};

function redrawCandidateMap() {
  if (!localCandidate) return;
  const streetMap = drawCandidateMap(candidateMap, localCandidate, visibleMatches, [0.65, 1, 1.7][zoom], roads);
  get('local-map-credit').hidden = !streetMap;
}

function showCandidateMap(candidate, title) {
  const defaults = { street: 150, neighborhood: 600, city: 8000, region: 60000, country: 200000 };
  const reported = Number.isFinite(candidate.radius) && candidate.radius > 0;
  const radius = reported ? candidate.radius : (defaults[candidate.granularity] ?? 1000);
  localCandidate = reported ? candidate : { ...candidate, radius };
  const label = reported ? 'Search radius' : 'Illustrative radius';
  const coordinates = formatCoordinates(candidate.latitude, candidate.longitude);
  candidateMap.hidden = false;
  candidateMap.setAttribute('aria-label', `${title}. ${label} ${radiusLabel(radius)}. ${candidate.confidence || 'unknown'} confidence.`);
  layer.classList.add('with-local-map');
  get('atlas-credit').hidden = true;
  get('map-status').textContent = title;
  get('map-coordinate').textContent = `${coordinates} · ${label} ${radiusLabel(radius)}`;
  get('callout-kicker').textContent = title;
  get('callout-title').textContent = candidate.place ?? 'Selected candidate';
  get('callout-coords').textContent = coordinates;
  const score = candidate.reference?.similarity;
  get('callout-status').textContent = `${label} ${radiusLabel(radius)} · ${candidate.confidence || 'unknown'} confidence`
    + (Number.isFinite(score) ? ` · Visual similarity ${score.toFixed(3)}` : '');
  get('map-callout').hidden = false;
  roadPromise ??= fetch('/assets/lublin-road-map.json')
    .then((response) => response.ok ? response.json() : null)
    .then((data) => { roads = prepareRoads(data); redrawCandidateMap(); })
    .catch(() => {});
  setZoom(1);
}

new ResizeObserver(redrawCandidateMap).observe(get('workspace-map'));

function showReference(reference) {
  comparison.hidden = !reference;
  if (!reference) return;
  get('comparison-source').src = source.url;
  get('comparison-reference').src = reference.imageUrl;
  get('reference-evidence').textContent = reference.inliers != null
    ? `${reference.inliers} aligned features` : 'Similar reference photo';
  const attribution = get('reference-source');
  if (reference.source?.startsWith('https://')) attribution.href = reference.source;
  else attribution.removeAttribute('href');
  attribution.textContent = reference.sourceLabel || [reference.author, reference.year].filter(Boolean).join(', ');
  const author = get('reference-author');
  author.hidden = !reference.author || (!reference.sourceLabel && !reference.authorUrl);
  author.textContent = reference.author || '';
  if (reference.authorUrl) author.href = reference.authorUrl;
  else author.removeAttribute('href');
  const license = get('reference-license');
  if (reference.licenseUrl) license.href = reference.licenseUrl;
  else license.removeAttribute('href');
  license.textContent = reference.license;
}

async function selectCandidate(candidate, index) {
  for (const [position, row] of [...list.children].entries()) {
    row.classList.toggle('selected', position === index);
    row.querySelector('button').setAttribute('aria-pressed', String(position === index));
  }
  resetAtlas();
  selectedIndex = index;
  getGlobe()?.focus(index);
  showReference(candidate.reference);
  const confidence = candidate.confidence || 'unknown';
  const score = candidate.reference?.similarity;
  get('certainty-heading').hidden = false;
  get('certainty').hidden = false;
  get('certainty').textContent = `${confidence[0].toUpperCase()}${confidence.slice(1)} confidence${Number.isFinite(score) ? ` · Visual similarity ${score.toFixed(3)}` : ''}.`;
  if (Number.isFinite(candidate.latitude) && Number.isFinite(candidate.longitude)) {
    const title = candidate.confidence === 'high' ? 'Closest supported location'
      : index === 0 ? 'Closest visual location' : `Approximate location ${index + 1}`;
    showCandidateMap(candidate, title);
    return;
  }
  const revision = mapRevision;
  // Match a named city with its country before placing an approximate atlas point.
  const parts = (candidate.place ?? '').split(/[,()]/).map(normalize).filter(Boolean);
  const matches = (await atlas).filter(([names, country]) =>
    parts.includes(normalize(country)) && names.some((name) => parts.includes(normalize(name))));
  if (revision !== mapRevision) return;
  if (matches.length !== 1) {
    get('map-status').textContent = 'Use map link for this candidate';
    return;
  }
  const [names, country, latitude, longitude] = matches[0];
  const city = names.find((name) => parts.includes(normalize(name)));
  showCandidateMap({ ...candidate, latitude, longitude, granularity: 'city' }, `${city}, ${country}`);
}

// When nothing was found, say which checks ran and why each one stopped.
function stageDetail(report) {
  const stages = report.stages ?? [];
  if (!stages.length) return 'Review the visual evidence or try a photo with clearer landmarks or signage.';
  const lines = stages.map((stage) => {
    const error = stage.error ? `: ${stage.error.slice(0, 120)}` : '';
    return `${stage.stage} — ${stage.status}${error}`;
  });
  return `Checks: ${lines.join('; ')}.`;
}

const signalLabels = {
  ela_score: 'ELA residual', double_jpeg: 'Double-JPEG periodicity',
  resampling_fft: 'Resampling FFT peak', metadata_consistency: 'Metadata consistency',
  noise_inconsistency: 'Noise inconsistency',
};

function renderRegions(report) {
  const panel = get('region-panel');
  const regions = report.regionCandidates ?? [];
  panel.hidden = !regions.length;
  if (!regions.length) return;
  get('region-count').textContent = `${regions.length} ${regions.length === 1 ? 'region' : 'regions'}`;
  const items = regions.slice(0, 5).map((region) => {
    const item = node('li', '', '');
    const name = region.place || region.city || region.country
      || (Number.isFinite(region.latitude) ? formatCoordinates(region.latitude, region.longitude) : 'Region');
    item.append(node('span', 'region-name', name));
    const bits = [];
    if (Number.isFinite(region.similarity?.max)) {
      bits.push(`max similarity ${region.similarity.max.toFixed(3)}`);
      if (Number.isFinite(region.similarity.mean)) bits.push(`mean ${region.similarity.mean.toFixed(3)}`);
    }
    if (Number.isFinite(region.radiusMeters)) bits.push(`radius ≈ ${radiusLabel(region.radiusMeters)}`);
    if (Number.isFinite(region.latitude)) bits.push(formatCoordinates(region.latitude, region.longitude));
    if (region.hitCount) bits.push(`${region.hitCount} photos`);
    const meta = node('span', 'region-meta', '');
    bits.forEach((bit, index) => {
      if (index) meta.append(document.createTextNode(' · '));
      meta.append(node('span', index === 0 ? 'similarity' : '', bit));
    });
    item.append(meta);
    return item;
  });
  get('region-candidates').replaceChildren(...items);
}

function renderForensics(report) {
  const box = get('forensics-box');
  const result = report.forensics;
  box.hidden = !result;
  if (!result) return;
  const items = (result.signals ?? []).map((signal) => {
    const item = node('li', '', '');
    const value = Number.isFinite(signal.value)
      ? String(Number(signal.value.toPrecision(3)))
      : signal.detail?.error || 'not measured';
    item.append(node('span', '', signalLabels[signal.name] ?? signal.name ?? 'Signal'),
      node('span', 'signal-value', value));
    return item;
  });
  get('forensics-signals').replaceChildren(...items);
  const summary = result.summary ?? {};
  get('forensics-summary').textContent = Number.isFinite(summary.measured_count)
    ? `${summary.measured_count} of ${summary.signal_count ?? items.length} signals measured${summary.width ? ` · ${summary.width}×${summary.height}` : ''}`
    : '';
  get('forensics-disclaimer').textContent = result.disclaimer ?? '';
}

function renderReport(report, sample = false) {
  visibleMatches = (report.matches ?? report.candidates).slice(0, 3);
  list.replaceChildren();
  list.hidden = visibleMatches.length === 0;
  state.hidden = !list.hidden;
  const count = visibleMatches.length;
  get('result-count').textContent = sample ? 'Example result' : `${count} ${count === 1 ? 'match' : 'matches'}`;
  get('certainty-heading').hidden = true;
  get('certainty').hidden = true;
  renderRegions(report);
  renderForensics(report);
  selectedIndex = -1;
  updateGlobe(visibleMatches);
  safeTrace(report);

  for (const [index, candidate] of visibleMatches.entries()) {
    const row = node('li', 'candidate', '');
    const rank = node('span', 'rank', String(index + 1));
    rank.setAttribute('aria-hidden', 'true');
    const summary = node('div', 'candidate-summary', '');
    if (candidate.reference?.imageUrl) {
      const thumbnail = node('img', 'candidate-thumb', '');
      thumbnail.src = candidate.reference.imageUrl;
      thumbnail.alt = '';
      summary.append(thumbnail);
    }
    const detailsText = document.createElement('div');
    const hasPoint = Number.isFinite(candidate.latitude) && Number.isFinite(candidate.longitude);
    const location = candidate.place || (hasPoint ? formatCoordinates(candidate.latitude, candidate.longitude) : 'Location unavailable');
    const name = node('button', 'text-button candidate-name', location);
    name.type = 'button';
    name.setAttribute('aria-pressed', 'false');
    name.addEventListener('click', () => selectCandidate(candidate, index));
    detailsText.append(name, node('p', '', candidate.reason));
    const metaBits = [];
    if (hasPoint) metaBits.push(formatCoordinates(candidate.latitude, candidate.longitude));
    if (Number.isFinite(candidate.radius)) metaBits.push(`radius ≈ ${radiusLabel(candidate.radius)}`);
    const similarity = candidate.reference?.similarity;
    if (Number.isFinite(similarity)) metaBits.push(`Visual similarity ${similarity.toFixed(3)}`);
    if (metaBits.length) {
      const meta = node('p', 'candidate-meta', '');
      metaBits.forEach((bit, bitIndex) => {
        if (bitIndex) meta.append(document.createTextNode(' · '));
        meta.append(node('span', bit.startsWith('Visual similarity') ? 'similarity' : '', bit));
      });
      detailsText.append(meta);
    }
    summary.append(detailsText);

    const details = node('div', 'candidate-details', '');
    const confidence = candidate.confidence || 'unknown';
    const label = `${confidence[0].toUpperCase()}${confidence.slice(1)} confidence`;
    const badge = node('span', `confidence ${confidence}`, label);
    const link = node('a', 'map-link', 'Open map');
    const target = hasPoint ? `${candidate.latitude},${candidate.longitude}` : candidate.place;
    link.href = `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: target })}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    details.append(badge);
    if (target) details.append(link);
    row.append(rank, summary, details);
    list.append(row);
  }

  get('clues').replaceChildren(...report.clues.map((clue) => node('li', '', clue)));
  get('clues').hidden = !report.clues.length;
  get('uncertainty').textContent = report.uncertainty;
  evidence.hidden = false;
  if (count) selectCandidate(visibleMatches[0], 0);
  else {
    resetAtlas();
    showReference(report.comparison);
    message('No location candidates', stageDetail(report));
  }
}

function clearAnalysisViews() {
  selectedIndex = -1;
  updateGlobe([]);
  safeTrace(null);
}

function useSource(next) {
  if (source?.file) URL.revokeObjectURL(source.url);
  source = next;
  photo.value = '';
  preview.hidden = !source;
  dropzone.hidden = Boolean(source);
  if (source) {
    get('preview-image').src = source.url;
    get('file-name').textContent = source.name;
    get('file-name').title = source.name;
  } else get('preview-image').removeAttribute('src');
  list.replaceChildren();
  list.hidden = true;
  evidence.hidden = true;
  comparison.hidden = true;
  get('region-panel').hidden = true;
  get('result-count').textContent = '0 results';
  clearAnalysisViews();
  resetAtlas();
  if (source) message('Ready to analyze', 'Select Analyze image to generate location candidates.');
  else message('Awaiting an image', 'Analyze a source to see ranked locations and the clues behind them.');
  updateControls();
}

function selectFile(file) {
  if (!file || running) return;
  if (!file.size || file.size > 12 * 1024 * 1024 || (file.type && !supported.includes(file.type))) {
    photo.value = '';
    message('Image could not be loaded', 'Choose a JPEG, PNG or WebP between 1 byte and 12 MiB.', true);
    return;
  }
  useSource({ file, url: URL.createObjectURL(file), name: file.name, label: 'Loaded' });
  analyze.focus();
}

photo.addEventListener('change', () => selectFile(photo.files[0]));
dropzone.addEventListener('dragover', (event) => {
  event.preventDefault();
  dropzone.classList.add('drag-over');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
dropzone.addEventListener('drop', (event) => {
  event.preventDefault();
  dropzone.classList.remove('drag-over');
  selectFile(event.dataTransfer.files[0]);
});
remove.addEventListener('click', () => {
  useSource(null);
  photo.focus();
});
example.addEventListener('click', async () => {
  const demo = { url: '/assets/lublin-example.jpg', name: 'Cracow Gate example', label: 'Example' };
  useSource(demo);
  try {
    const response = await fetch('/assets/lublin-example.json');
    if (!response.ok) throw new Error('Sample report unavailable.');
    const report = await response.json();
    if (source === demo && !running) renderReport(report, true);
  } catch (error) {
    if (source === demo && !running) message('Example could not load', error.message, true);
  }
});
get('zoom-in').addEventListener('click', () => setZoom(zoom + 1));
get('zoom-out').addEventListener('click', () => setZoom(zoom - 1));
get('reset-map').addEventListener('click', () => setZoom(localCandidate ? 1 : 0));

analyze.addEventListener('click', async () => {
  if (running || !source) return;
  running = true;
  updateControls();
  list.hidden = true;
  evidence.hidden = true;
  comparison.hidden = true;
  resetAtlas();
  get('region-panel').hidden = true;
  clearAnalysisViews();
  get('result-count').textContent = 'Analyzing';
  message('Analyzing the image', 'Checking local Lublin reference photos and looking for geographic clues.');
  try {
    const body = source.file ?? await fetch(source.url).then((response) => response.blob());
    const forensics = get('forensics-opt-in').checked;
    const endpoint = forensics ? '/api/locate?forensics=1'
      : get('lublin-only').checked ? '/api/locate?mode=lublin' : '/api/locate';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/x-ndjson' },
      body,
    });
    if (response.body && response.headers.get('content-type')?.includes('application/x-ndjson')) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const handle = (line) => {
        if (!line.trim()) return;
        const report = JSON.parse(line);
        if (report.error) throw new Error(report.error);
        renderReport(report);
        if (report.status === 'searching') message('Analyzing the image', 'Top matches shown. Confirming the scene geometry…');
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        lines.forEach(handle);
      }
      handle(buffer);
    } else {
      const report = await response.json();
      if (!response.ok) throw new Error(report.error);
      renderReport(report);
    }
  } catch (error) {
    get('result-count').textContent = '0 results';
    message('Analysis could not finish', error.message || 'Check OMP and retry the analysis.', true);
  } finally {
    running = false;
    updateControls();
  }
});
