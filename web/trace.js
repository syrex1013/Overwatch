// Analysis trace timeline: turns a locate report into an ordered, auditable list of steps.
const styleText = `
:where(#trace-list) { list-style: none; margin: 0; padding: 0 0 0 14px; position: relative; display: grid; gap: 10px; }
:where(#trace-list)::before { content: ''; position: absolute; left: 5px; top: 6px; bottom: 6px; width: 2px; background: linear-gradient(#22d3ee66, #22d3ee11); }
:where(#trace-list) .trace-item { position: relative; padding: 8px 10px 8px 14px; border-radius: 8px; background: rgba(15, 23, 42, 0.7); border: 1px solid #1e293b; animation: trace-in 0.3s ease both; animation-delay: calc(var(--i, 0) * 35ms); }
:where(#trace-list) .trace-dot { position: absolute; left: -14px; top: 14px; width: 12px; height: 12px; border-radius: 50%; background: #0f172a; border: 2px solid var(--tone, #22d3ee); box-shadow: 0 0 8px var(--tone, #22d3ee); }
:where(#trace-list) .trace-item[data-state="warn"] { --tone: #fbbf24; }
:where(#trace-list) .trace-item[data-state="error"] { --tone: #f87171; }
:where(#trace-list) .trace-item[data-state="info"] { --tone: #94a3b8; }
:where(#trace-list) .trace-head { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
:where(#trace-list) .trace-title { color: #e2e8f0; font-weight: 600; font-size: 13px; }
:where(#trace-list) .trace-tag { color: var(--tone, #22d3ee); font: 600 10px/1 ui-monospace, Menlo, monospace; text-transform: uppercase; letter-spacing: 0.06em; white-space: nowrap; }
:where(#trace-list) .trace-detail { margin: 4px 0 0; color: #94a3b8; font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
:where(#trace-list) .trace-narrow { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin-top: 6px; font-size: 12px; }
:where(#trace-list) .trace-narrow b { color: #22d3ee; font-weight: 600; }
:where(#trace-list) .trace-narrow small { color: #64748b; text-transform: uppercase; font-size: 9px; letter-spacing: 0.06em; margin-right: 3px; }
:where(#trace-list) .trace-narrow .sep { color: #475569; }
:where(#trace-list) button.trace-item-link { all: unset; cursor: pointer; color: #22d3ee; font-size: 12px; margin-top: 4px; display: inline-block; }
@keyframes trace-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { :where(#trace-list) .trace-item { animation: none; } }
`;

const OK = /^(ok|done|complete|completed|success|match|matched|ran|passed|finished)$/i;
const FAIL = /(error|fail|timeout|unavailable)/i;
const DEFAULT_RADIUS = { street: 150, neighborhood: 600, landmark: 100, city: 8000, region: 60000, country: 200000 };
const signalLabels = {
  ela_score: 'ELA residual', double_jpeg: 'Double-JPEG periodicity', resampling_fft: 'Resampling FFT peak',
  metadata_consistency: 'Metadata consistency', noise_inconsistency: 'Noise inconsistency',
};

const radiusText = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`);
const cap = (text) => (text ? `${text[0].toUpperCase()}${text.slice(1)}` : text);
const finite = Number.isFinite;

function el(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function step(title, { tag = '', detail = '', state = 'ok', narrow = null, link = null } = {}) {
  return { title, tag, detail, state, narrow, link };
}

/** Build a plain-data timeline from a report. Exported for testing. */
export function buildTrace(report) {
  const steps = [];
  if (!report) return steps;
  const matches = report.matches ?? report.candidates ?? [];
  const top = matches[0];

  steps.push(step('Image received', {
    tag: 'input', state: 'info',
    detail: report.model ? `Pipeline model: ${report.model}.` : 'Image decoded and queued for analysis.',
  }));

  for (const stage of report.stages ?? []) {
    const status = String(stage.status ?? 'unknown');
    const failed = Boolean(stage.error) || FAIL.test(status);
    const state = failed ? 'error' : OK.test(status) ? 'ok' : 'warn';
    const bits = [];
    if (stage.error) bits.push(String(stage.error).slice(0, 160));
    if (finite(stage.elapsedMs)) bits.push(`${Math.round(stage.elapsedMs)} ms`);
    if (finite(stage.duration)) bits.push(`${stage.duration.toFixed(2)} s`);
    steps.push(step(cap(String(stage.stage ?? 'stage').replace(/[_-]/g, ' ')), { tag: status, state, detail: bits.join(' · ') }));
  }
  if (report.status && !(report.stages ?? []).length) {
    steps.push(step('Pipeline status', { tag: String(report.status), state: report.status === 'searching' ? 'warn' : 'info' }));
  }

  for (const clue of report.clues ?? []) steps.push(step('Evidence clue', { tag: 'evidence', detail: String(clue) }));

  // Regional narrowing: country -> region -> city -> radius.
  if (top?.place || report.regionCandidates?.length) {
    const parts = String(top?.place ?? '').split(',').map((part) => part.trim()).filter(Boolean);
    const narrowing = [];
    const regionTop = report.regionCandidates?.[0];
    const country = parts.length > 1 ? parts[parts.length - 1] : regionTop?.country;
    if (country) narrowing.push(['Country', country]);
    if (parts.length >= 4) narrowing.push(['Region', parts[parts.length - 3]]);
    const city = parts.length > 1 ? parts[parts.length - 2] : (regionTop?.city ?? parts[0]);
    if (city && city !== country) narrowing.push(['City', city]);
    if (parts.length >= 3) narrowing.push(['Site', parts[0]]);
    const radius = finite(top?.radius) ? top.radius : finite(regionTop?.radiusMeters) ? regionTop.radiusMeters
      : DEFAULT_RADIUS[top?.granularity];
    if (finite(radius)) narrowing.push([finite(top?.radius) ? 'Radius' : 'Radius (est.)', `≈ ${radiusText(radius)}`]);
    if (narrowing.length) {
      const conf = top?.confidence || 'unknown';
      steps.push(step('Regional narrowing', {
        tag: `${conf} confidence`, state: conf === 'high' ? 'ok' : 'warn', narrow: narrowing,
        detail: top?.reason ?? '',
      }));
    }
  }

  (report.regionCandidates ?? []).slice(0, 3).forEach((region, index) => {
    const name = region.place || region.city || region.country || 'Region';
    const bits = [];
    if (finite(region.similarity?.max)) bits.push(`max similarity ${region.similarity.max.toFixed(3)}`);
    if (finite(region.radiusMeters)) bits.push(`radius ≈ ${radiusText(region.radiusMeters)}`);
    if (region.hitCount) bits.push(`${region.hitCount} reference photos`);
    steps.push(step(`Region hypothesis ${index + 1}: ${name}`, { tag: 'region', detail: bits.join(' · ') }));
  });

  matches.slice(0, 3).forEach((candidate, index) => {
    const bits = [];
    if (finite(candidate.reference?.similarity)) bits.push(`visual similarity ${candidate.reference.similarity.toFixed(3)}`);
    if (finite(candidate.reference?.inliers)) bits.push(`${candidate.reference.inliers} aligned features`);
    if (candidate.reason) bits.push(candidate.reason);
    steps.push(step(`Rank ${index + 1}: ${candidate.place || 'Location unavailable'}`, {
      tag: candidate.confidence || 'unknown', state: candidate.confidence === 'high' ? 'ok' : 'warn',
      detail: bits.join(' · '), link: { index, candidate },
    }));
  });

  if (report.forensics) {
    const summary = report.forensics.summary ?? {};
    const signals = report.forensics.signals ?? [];
    const measured = finite(summary.measured_count) ? summary.measured_count : signals.filter((s) => finite(s.value)).length;
    steps.push(step('Forensics', {
      tag: 'forensics', state: measured ? 'ok' : 'warn',
      detail: `${measured} of ${summary.signal_count ?? signals.length} signals measured.`,
    }));
    for (const signal of signals) {
      steps.push(step(signalLabels[signal.name] ?? signal.name ?? 'Signal', {
        tag: 'signal', state: finite(signal.value) ? 'info' : 'warn',
        detail: finite(signal.value) ? String(Number(signal.value.toPrecision(3))) : (signal.detail?.error || 'not measured'),
      }));
    }
  }

  if (!matches.length) steps.push(step('No location candidates', { tag: 'result', state: 'warn', detail: 'No stage produced a usable location.' }));
  if (report.uncertainty) steps.push(step('Uncertainty', { tag: 'caveat', state: 'warn', detail: String(report.uncertainty) }));
  return steps;
}

/** Render the trace into #trace-list; hides #trace-empty when populated. Pass null to clear. */
export function renderTrace(report, options = {}) {
  const list = document.getElementById('trace-list');
  const empty = document.getElementById('trace-empty');
  if (!list) return [];
  if (!document.getElementById('trace-style')) {
    const style = el('style', '', styleText);
    style.id = 'trace-style';
    document.head.append(style);
  }
  const steps = buildTrace(report);
  const rows = steps.map((entry, index) => {
    const row = el('li', 'trace-item');
    row.dataset.state = entry.state;
    row.style.setProperty('--i', String(Math.min(index, 20)));
    row.append(el('span', 'trace-dot'));
    const head = el('div', 'trace-head');
    head.append(el('span', 'trace-title', entry.title));
    if (entry.tag) head.append(el('span', 'trace-tag', entry.tag));
    row.append(head);
    if (entry.narrow) {
      const chain = el('div', 'trace-narrow');
      entry.narrow.forEach(([label, value], i) => {
        if (i) chain.append(el('span', 'sep', '→'));
        const part = el('span');
        part.append(el('small', '', label), el('b', '', value));
        chain.append(part);
      });
      row.append(chain);
    }
    if (entry.detail) row.append(el('p', 'trace-detail', entry.detail));
    if (entry.link && options.onSelect) {
      const button = el('button', 'trace-item-link', 'Show on map');
      button.type = 'button';
      button.addEventListener('click', () => options.onSelect(entry.link.candidate, entry.link.index));
      row.append(button);
    }
    return row;
  });
  list.replaceChildren(...rows);
  list.hidden = rows.length === 0;
  if (empty) empty.hidden = rows.length > 0;
  return steps;
}
