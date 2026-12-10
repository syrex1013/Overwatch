/**
 * Geohash cells (base32) for coarse-to-fine geographic indexing.
 * Precision 1–12. Neighbours are the eight adjacent cells.
 * Hierarchical helpers: parent (one char shorter), children (32 one-char extensions).
 */

import { haversine, validCoordinates } from './geo.mjs';

export { haversine, validCoordinates };

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
const BASE32_MAP = new Map([...BASE32].map((char, index) => [char, index]));
const MIN_PRECISION = 1;
const MAX_PRECISION = 12;

function assertPrecision(precision) {
  if (!Number.isInteger(precision) || precision < MIN_PRECISION || precision > MAX_PRECISION) {
    throw new RangeError(`Geohash precision must be an integer from ${MIN_PRECISION} to ${MAX_PRECISION}.`);
  }
}

function assertHash(hash) {
  if (typeof hash !== 'string' || hash.length < MIN_PRECISION || hash.length > MAX_PRECISION) {
    throw new TypeError(`Geohash must be a string of length ${MIN_PRECISION}–${MAX_PRECISION}.`);
  }
  for (const char of hash) {
    if (!BASE32_MAP.has(char)) throw new TypeError(`Invalid geohash character: ${char}`);
  }
}

/** Encode decimal degrees to a geohash of the given precision. */
export function encode(latitude, longitude, precision = 9) {
  assertPrecision(precision);
  if (!validCoordinates(latitude, longitude)) {
    throw new TypeError('encode needs valid latitude/longitude.');
  }

  let minLat = -90;
  let maxLat = 90;
  let minLon = -180;
  let maxLon = 180;
  let hash = '';
  let bit = 0;
  let ch = 0;
  let longitudeBit = true;

  while (hash.length < precision) {
    if (longitudeBit) {
      const mid = (minLon + maxLon) / 2;
      if (longitude >= mid) {
        ch = (ch << 1) + 1;
        minLon = mid;
      } else {
        ch = (ch << 1) + 0;
        maxLon = mid;
      }
    } else {
      const mid = (minLat + maxLat) / 2;
      if (latitude >= mid) {
        ch = (ch << 1) + 1;
        minLat = mid;
      } else {
        ch = (ch << 1) + 0;
        maxLat = mid;
      }
    }
    longitudeBit = !longitudeBit;
    if (++bit === 5) {
      hash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

/** Decode a geohash to its cell bounds (south/north/west/east). */
export function bounds(hash) {
  assertHash(hash);
  let minLat = -90;
  let maxLat = 90;
  let minLon = -180;
  let maxLon = 180;
  let longitudeBit = true;

  for (const char of hash) {
    const value = BASE32_MAP.get(char);
    for (let mask = 16; mask > 0; mask >>= 1) {
      if (longitudeBit) {
        const mid = (minLon + maxLon) / 2;
        if (value & mask) minLon = mid;
        else maxLon = mid;
      } else {
        const mid = (minLat + maxLat) / 2;
        if (value & mask) minLat = mid;
        else maxLat = mid;
      }
      longitudeBit = !longitudeBit;
    }
  }
  return { south: minLat, north: maxLat, west: minLon, east: maxLon };
}

/** Decode a geohash to its cell-center latitude/longitude. */
export function decode(hash) {
  const box = bounds(hash);
  return {
    latitude: (box.south + box.north) / 2,
    longitude: (box.west + box.east) / 2,
  };
}

/** Cell-center convenience alias. */
export function center(hash) {
  return decode(hash);
}

/** Great-circle length of the cell diagonal in metres. */
export function cellDiagonalMeters(hash) {
  const box = bounds(hash);
  return haversine(
    { latitude: box.south, longitude: box.west },
    { latitude: box.north, longitude: box.east },
  );
}

function adjacent(hash, direction) {
  // Neighbor lookup tables (Gustavo Niemeyer / geohash.org convention).
  const neighbors = {
    n: ['p0r21436x8zb9dcf5h7kjnmqesgutwvy', 'bc01fg45238967deuvhjyznpkmstqrwx'],
    s: ['14365h7k9dcfesgujnmqp0r2twvyx8zb', '238967debc01fg45kmstqrwxuvhjyznp'],
    e: ['bc01fg45238967deuvhjyznpkmstqrwx', 'p0r21436x8zb9dcf5h7kjnmqesgutwvy'],
    w: ['238967debc01fg45kmstqrwxuvhjyznp', '14365h7k9dcfesgujnmqp0r2twvyx8zb'],
  };
  const borders = {
    n: ['prxz', 'bcfguvyz'],
    s: ['028b', '0145hjnp'],
    e: ['bcfguvyz', 'prxz'],
    w: ['0145hjnp', '028b'],
  };

  const last = hash.at(-1);
  const parentHash = hash.slice(0, -1);
  const type = hash.length % 2;
  let prefix = parentHash;

  if (borders[direction][type].includes(last) && parentHash) {
    prefix = adjacent(parentHash, direction);
  }
  return prefix + BASE32[neighbors[direction][type].indexOf(last)];
}

/**
 * Eight neighbouring cells at the same precision:
 * N, NE, E, SE, S, SW, W, NW.
 */
export function neighbors(hash) {
  assertHash(hash);
  const n = adjacent(hash, 'n');
  const s = adjacent(hash, 's');
  const e = adjacent(hash, 'e');
  const w = adjacent(hash, 'w');
  return {
    n,
    ne: adjacent(n, 'e'),
    e,
    se: adjacent(s, 'e'),
    s,
    sw: adjacent(s, 'w'),
    w,
    nw: adjacent(n, 'w'),
  };
}

/** Drop the last character; precision-1 cells have no parent. */
export function parent(cell) {
  assertHash(cell);
  if (cell.length === MIN_PRECISION) {
    throw new RangeError('Geohash precision-1 cells have no parent.');
  }
  return cell.slice(0, -1);
}

/** Thirty-two child cells one precision finer (refuses at precision 12). */
export function children(cell) {
  assertHash(cell);
  if (cell.length === MAX_PRECISION) {
    throw new RangeError('Geohash precision-12 cells have no children.');
  }
  return [...BASE32].map((char) => cell + char);
}
