// Parses coordinates out of text found in a photo.
//
// Many camera and GPS-stamp apps burn the position into the pixels, so a photo
// whose EXIF metadata was stripped still carries exact coordinates. Typical
// layouts:
//
//   Latitude: 51.252392          51.252392, 22.585128
//   Longitude: 22.585128         51°15'08.6"N 22°35'06.5"E
//   Accuracy: 8.62 m             Szerokość: 51.252392
//
// Anything else that happens to be numeric on the wall or a sign is ignored:
// a pair must either be labelled or carry at least three decimals.

const latitudeLabel = /\b(?:latitude|lat|szeroko[sś][cć]|breite|shirina|широта)(?![a-z])/i;
const longitudeLabel = /\b(?:longitude|long|lng|lon|d[lł]ugo[sś][cć]|l[aä]nge|dolgota|долгота)(?![a-z])/i;
const accuracyLabel = /(?:accuracy|dok[lł]adno[sś][cć]|genauigkeit|±|\+\/-)/i;
const elevationLabel = /\b(?:elevation|altitude|wysoko[sś][cć]|h[oö]he)\b/i;

const decimalSource = '-?\\d{1,3}[.,]\\d+';
const dmsSource = '(-?\\d{1,3})\\s*°\\s*(\\d{1,2})\\s*[\'′]\\s*(\\d{1,2}(?:[.,]\\d+)?)\\s*["″]?\\s*([NSEW])?';

const numberIn = (text) => new RegExp(decimalSource).exec(text)?.[0] ?? null;

const clean = (value) =>
  value
    .replace(/\u00a0/g, ' ')
    .replace(/(\d),(?=\d)/g, '$1.')
    .trim();

function dmsToDecimal(degrees, minutes, seconds, direction) {
  const magnitude = Math.abs(Number(degrees)) + Number(minutes) / 60 + Number(seconds) / 3600;
  const sign = Number(degrees) < 0 || direction === 'S' || direction === 'W' ? -1 : 1;
  return sign * magnitude;
}

function validPoint(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return false;
  if (latitude === 0 && longitude === 0) return false;
  if (latitude === longitude) return false;
  return true;
}

function firstDecimalAfter(line, label) {
  const match = label.exec(line);
  if (!match) return null;
  const tail = line.slice(match.index + match[0].length);
  const number = numberIn(tail);
  return number ? Number(number.replace(',', '.')) : null;
}

/** First value carrying `label`, with the line it came from so a hemisphere word can sign it. */
function labelledValue(lines, label, negativeWord) {
  for (const line of lines) {
    const value = firstDecimalAfter(line, label);
    if (value == null) continue;
    const negative = new RegExp(`\\b${negativeWord}\\b`, 'i').test(line);
    return { value: negative ? -Math.abs(value) : value, line };
  }
  return null;
}

function parseDms(text) {
  const found = [];
  const dms = new RegExp(dmsSource, 'gi');
  let match;
  while ((match = dms.exec(text)) !== null) {
    found.push({
      value: dmsToDecimal(match[1], match[2], match[3].replace(',', '.'), (match[4] ?? '').toUpperCase()),
      direction: (match[4] ?? '').toUpperCase(),
    });
  }
  if (found.length < 2) return null;
  const [a, b] = found;
  if (a.direction === 'N' || b.direction === 'S') return { latitude: a.value, longitude: b.value };
  if (a.direction === 'S' || b.direction === 'N') return { latitude: b.value, longitude: a.value };
  if (a.direction === 'E' || b.direction === 'W') return { latitude: b.value, longitude: a.value };
  return { latitude: a.value, longitude: b.value };
}

/**
 * Extract a coordinate from recognised text lines.
 *
 * @param {Array<string | { text: string }>} lines
 * @returns {{latitude: number, longitude: number, radius: number, accuracy: number|null, elevation: number|null, labels: string[]} | null}
 */
export function parseStamp(lines) {
  const texts = lines
    .map((line) => (typeof line === 'string' ? line : line?.text))
    .filter((text) => typeof text === 'string' && text.trim())
    .map(clean);
  if (texts.length === 0) return null;

  const joined = texts.join('\n');
  const accuracy = (() => {
    for (const line of texts) {
      // An elevation line may carry its own tolerance ("179.21±1.16 m"); that
      // number is not a horizontal accuracy, so only quantity labels count.
      if (elevationLabel.test(line) || !accuracyLabel.test(line)) continue;
      const labelled = /accuracy|dok[lł]adno[sś][cć]|genauigkeit/i.test(line);
      const number = numberIn(labelled ? line : line.slice(line.search(accuracyLabel)));
      if (number) return Number(number.replace(',', '.'));
    }
    return null;
  })();

  const radius = Number.isFinite(accuracy) && accuracy > 0
    ? Math.max(5, Math.min(2000, Math.round(accuracy)))
    : 25;

  const labels = [];
  const accept = (latitude, longitude, pattern) => {
    if (!validPoint(latitude, longitude)) return null;
    labels.push(pattern);
    const elevation = /\b(?:elevation|altitude|wysoko[sś][cć]|h[oö]he)\b[^\d-]{0,4}(-?\d+(?:[.,]\d+)?)/i.exec(joined);
    return {
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
      radius,
      accuracy: Number.isFinite(accuracy) ? accuracy : null,
      elevation: elevation ? Number(elevation[1].replace(',', '.')) : null,
      labels,
    };
  };

  // 1. Labelled latitude/longitude, possibly on separate lines.
  const labelledLatitude = labelledValue(texts, latitudeLabel, 'S');
  const labelledLongitude = labelledValue(texts, longitudeLabel, 'W');
  if (labelledLatitude && labelledLongitude) {
    const result = accept(labelledLatitude.value, labelledLongitude.value, 'labelled');
    if (result) return result;
  }

  // 2. Degrees/minutes/seconds pair.
  const dmsPoint = parseDms(joined);
  if (dmsPoint) {
    const result = accept(dmsPoint.latitude, dmsPoint.longitude, 'dms');
    if (result) return result;
  }

  // 3. Bare decimal pairs with enough precision to be a stamp, not scenery.
  // Stamps often print each value on its own line, so neighbours count too.
  const precise = [];
  texts.forEach((line, index) => {
    for (const number of line.match(/-?\d{1,3}\.\d{3,}/g) ?? []) {
      precise.push({ value: Number(number), index });
    }
  });
  for (let position = 0; position < precise.length - 1; position += 1) {
    const first = precise[position];
    const second = precise[position + 1];
    if (second.index > first.index + 1) continue;
    for (const [latitude, longitude] of [[first.value, second.value], [second.value, first.value]]) {
      if (!validPoint(latitude, longitude)) continue;
      const result = accept(latitude, longitude, 'pair');
      if (result) return result;
    }
  }

  return null;
}
