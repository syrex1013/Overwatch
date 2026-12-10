// Minimal JPEG EXIF reader. Parses the GPS IFD (latitude, longitude, altitude)
// and the IFD0 camera fields (make, model, software, date/time, dimensions).

const GPS_IFD = 0x8825;
const TAGS = { latitudeRef: 1, latitude: 2, longitudeRef: 3, longitude: 4, altitudeRef: 5, altitude: 6 };
const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

function readRationals(buffer, view, offset, count, little) {
  const values = [];
  for (let index = 0; index < count; index++) {
    const base = offset + index * 8;
    if (base + 8 > buffer.length) return null;
    const numerator = little ? view.getUint32(base, true) : view.getUint32(base);
    const denominator = little ? view.getUint32(base + 4, true) : view.getUint32(base + 4);
    values.push(denominator === 0 ? NaN : numerator / denominator);
  }
  return values;
}

function readAscii(buffer, offset, length) {
  if (offset + length > buffer.length) return '';
  return buffer.toString('latin1', offset, offset + length).replace(/\0.*$/, '').trim();
}

function readGpsEntries(buffer, view, tiffStart, little) {
  const entries = new Map();
  const ifdOffset = view.getUint32(tiffStart + 4, little);
  const ifd = tiffStart + ifdOffset;
  if (ifd + 2 > buffer.length) return entries;
  const count = view.getUint16(ifd, little);
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > buffer.length) return entries;
    const tag = view.getUint16(entry, little);
    if (tag !== GPS_IFD) continue;
    const gpsIfd = tiffStart + view.getUint32(entry + 8, little);
    if (gpsIfd + 2 > buffer.length) return entries;
    const gpsCount = view.getUint16(gpsIfd, little);
    for (let gps = 0; gps < gpsCount; gps++) {
      const item = gpsIfd + 2 + gps * 12;
      if (item + 12 > buffer.length) return entries;
      const gpsTag = view.getUint16(item, little);
      const type = view.getUint16(item + 2, little);
      const length = view.getUint32(item + 4, little);
      const size = TYPE_SIZES[type];
      if (!size || !length) continue;
      const total = size * length;
      const valueOffset = total <= 4 ? item + 8 : tiffStart + view.getUint32(item + 8, little);
      if (valueOffset + total > buffer.length) continue;
      if (type === 2) entries.set(gpsTag, readAscii(buffer, valueOffset, length));
      else if (type === 5) {
        const values = readRationals(buffer, view, valueOffset, length, little);
        if (values) entries.set(gpsTag, values);
      } else if (type === 1) entries.set(gpsTag, buffer[valueOffset]);
    }
    return entries;
  }
  return entries;
}

function sexagesimal(values, ref) {
  if (!Array.isArray(values) || values.length < 2 || values.some((value) => !Number.isFinite(value))) {
    return null;
  }
  const [degrees, minutes, seconds = 0] = values;
  const magnitude = Math.abs(degrees) + minutes / 60 + seconds / 3600;
  if (!Number.isFinite(magnitude) || magnitude > 180) return null;
  return /^[SW]$/i.test(ref) ? -magnitude : magnitude;
}

function locateTiff(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let start = 2;
  while (start + 4 <= bytes.length) {
    if (bytes[start] !== 0xff) return null;
    const marker = bytes[start + 1];
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = bytes.readUInt16BE(start + 2);
    if (length < 2) return null;
    const segment = start + 4;
    if (marker === 0xe1 && bytes.length >= segment + 6
        && bytes.toString('latin1', segment, segment + 6) === 'Exif\0\0') {
      const tiffStart = segment + 6;
      if (tiffStart + 8 > bytes.length) return null;
      const order = bytes.toString('latin1', tiffStart, tiffStart + 2);
      if (order !== 'II' && order !== 'MM') return null;
      const little = order === 'II';
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      if (view.getUint16(tiffStart + 2, little) !== 42) return null;
      return { tiffStart, little, view };
    }
    start = segment + length - 2;
  }
  return null;
}

function readIfdEntries(buffer, view, tiffStart, ifd, little) {
  const entries = new Map();
  if (ifd + 2 > buffer.length) return entries;
  const count = view.getUint16(ifd, little);
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > buffer.length) return entries;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const length = view.getUint32(entry + 4, little);
    const size = TYPE_SIZES[type];
    if (!size || !length) continue;
    const total = size * length;
    const valueOffset = total <= 4 ? entry + 8 : tiffStart + view.getUint32(entry + 8, little);
    if (valueOffset + total > buffer.length) continue;
    if (type === 2) entries.set(tag, readAscii(buffer, valueOffset, length));
    else if (type === 5) {
      const values = readRationals(buffer, view, valueOffset, length, little);
      if (values) entries.set(tag, values);
    } else if (type === 3) {
      entries.set(tag, Array.from({ length }, (_, i) => view.getUint16(valueOffset + i * 2, little)));
    } else if (type === 4) {
      entries.set(tag, Array.from({ length }, (_, i) => view.getUint32(valueOffset + i * 4, little)));
    } else if (type === 1) entries.set(tag, buffer[valueOffset]);
  }
  return entries;
}

const META_TAGS = {
  width: 256, height: 257, make: 271, model: 272, software: 305, dateTime: 306,
};

/**
 * Camera and image fields from IFD0, or null when the file carries no EXIF
 * block. Missing fields are null. No location is implied by these fields.
 */
export function parseExifMetadata(bytes) {
  const located = locateTiff(bytes);
  if (!located) return null;
  const { tiffStart, little, view } = located;
  const ifd0 = tiffStart + view.getUint32(tiffStart + 4, little);
  const entries = readIfdEntries(bytes, view, tiffStart, ifd0, little);
  const text = (tag) => {
    const value = typeof entries.get(tag) === 'string' ? entries.get(tag).trim() : '';
    return value ? value.slice(0, 80) : null;
  };
  const number = (tag) => {
    const raw = entries.get(tag);
    const value = Array.isArray(raw) ? raw[0] : raw;
    return Number.isFinite(value) && value > 0 ? value : null;
  };
  return {
    make: text(META_TAGS.make),
    model: text(META_TAGS.model),
    software: text(META_TAGS.software),
    dateTime: text(META_TAGS.dateTime),
    width: number(META_TAGS.width),
    height: number(META_TAGS.height),
  };
}

export function parseExifGps(bytes) {
  const located = locateTiff(bytes);
  if (!located) return null;
  const { tiffStart, little, view } = located;
  const entries = readGpsEntries(bytes, view, tiffStart, little);
  const latitude = sexagesimal(entries.get(TAGS.latitude), entries.get(TAGS.latitudeRef));
  const longitude = sexagesimal(entries.get(TAGS.longitude), entries.get(TAGS.longitudeRef));
  if (latitude === null || longitude === null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const altitudes = entries.get(TAGS.altitude);
  const altitude = Array.isArray(altitudes) && Number.isFinite(altitudes[0])
    ? (entries.get(TAGS.altitudeRef) === 1 ? -altitudes[0] : altitudes[0])
    : null;
  return {
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
    altitude: altitude === null ? null : Number(altitude.toFixed(1)),
  };
}
