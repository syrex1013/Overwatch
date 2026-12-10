import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseExifGps } from '../lib/exif.mjs';
import { haversine, reverseGeocode, formatCoordinates } from '../lib/geo.mjs';

test('EXIF parser extracts GPS from a JPEG with GPS IFD', async (t) => {
  const bytes = buildJpegWithGps({ latitude: 45.75504, longitude: 4.83497, altitude: 12.3 });
  const result = parseExifGps(bytes);
  assert.deepEqual(result, { latitude: 45.75504, longitude: 4.83497, altitude: 12.3 });
});

test('EXIF parser returns null when no GPS data is present', async (t) => {
  const bytes = Buffer.from('ffd8ffe000104a46494600010100000100010000ffdb004300' + '00'.repeat(64) + 'ffd9', 'hex');
  assert.equal(parseExifGps(bytes), null);
});

test('EXIF parser returns null for non-JPEG input', async (t) => {
  assert.equal(parseExifGps(Buffer.from('not an image')), null);
  assert.equal(parseExifGps(Buffer.alloc(0)), null);
});

test('reverseGeocode returns a display name with injected fetch', async (t) => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      display_name: 'Brama Krakowska, Lublin, Polska',
      category: 'tourism',
      type: 'attraction',
      address: {
        city: 'Lublin',
        state: 'województwo lubelskie',
        country: 'Polska',
        country_code: 'pl',
        road: 'Bramowa',
        house_number: '1',
      },
    }),
  });
  const result = await reverseGeocode({ latitude: 51.247523, longitude: 22.566314 }, { fetchImpl });
  assert.equal(result.displayName, 'Brama Krakowska, Lublin, Polska');
  assert.equal(result.city, 'Lublin');
  assert.equal(result.countryCode, 'PL');
  assert.equal(formatCoordinates({ latitude: 51.247523, longitude: 22.566314 }), '51.2475° N, 22.5663° E');
});

test('haversine is approximately zero for identical points', async (t) => {
  assert.ok(haversine({ latitude: 1, longitude: 2 }, { latitude: 1, longitude: 2 }) < 1e-6);
});

function toDms(value) {
  const deg = Math.floor(value);
  const minFloat = (value - deg) * 60;
  const min = Math.floor(minFloat);
  const sec = (minFloat - min) * 60;
  return [[deg, 1], [min, 1], [Math.round(sec * 1000), 1000]];
}

function buildJpegWithGps({ latitude, longitude, altitude }) {
  const latRef = latitude >= 0 ? 'N' : 'S';
  const lonRef = longitude >= 0 ? 'E' : 'W';
  const latDms = toDms(Math.abs(latitude));
  const lonDms = toDms(Math.abs(longitude));
  const altRational = [[Math.round(altitude * 10), 10]];

  // Build GPS IFD rational data blob: lat (3 rationals) + lon (3) + alt (1)
  const rationalEntries = [
    { tag: 2, values: latDms },
    { tag: 4, values: lonDms },
    { tag: 6, values: altRational },
  ];

  // We'll assemble TIFF with dynamic offsets. Collect rational bytes.
  const rationalChunks = [];
  const rationalOffsets = new Map();
  for (const entry of rationalEntries) {
    rationalOffsets.set(entry.tag, rationalChunks.reduce((a, b) => a + b.length, 0));
    for (const [n, d] of entry.values) {
      const buf = Buffer.alloc(8);
      buf.writeUInt32LE(n, 0);
      buf.writeUInt32LE(d, 4);
      rationalChunks.push(buf);
    }
  }
  const rationalBlob = Buffer.concat(rationalChunks);

  // GPS IFD entries (excluding rationals inline): ref tags are ASCII inline.
  // tag 1 latRef (ASCII), 2 lat (rational offset), 3 lonRef (ASCII), 4 lon (rational offset),
  // 5 altRef (BYTE), 6 alt (rational offset)
  const gpsIfdEntries = [
    { tag: 1, type: 2, count: 2, inline: Buffer.from(latRef + '\0', 'ascii') },
    { tag: 2, type: 5, count: 3, rationalTag: 2 },
    { tag: 3, type: 2, count: 2, inline: Buffer.from(lonRef + '\0', 'ascii') },
    { tag: 4, type: 5, count: 3, rationalTag: 4 },
    { tag: 5, type: 1, count: 1, inline: Buffer.from([0]) },
    { tag: 6, type: 5, count: 1, rationalTag: 6 },
  ];

  // Layout: TIFF header (8) + IFD0 (2 + 1*12 + 4) + GPS IFD (2 + 6*12 + 4) + rationals
  const ifd0Size = 2 + 12 + 4;
  const gpsIfdSize = 2 + gpsIfdEntries.length * 12 + 4;
  const gpsIfdOffset = 8 + ifd0Size;
  const rationalBase = gpsIfdOffset + gpsIfdSize;

  // Build GPS IFD buffer
  const gpsIfd = Buffer.alloc(2 + gpsIfdEntries.length * 12 + 4);
  gpsIfd.writeUInt16LE(gpsIfdEntries.length, 0);
  for (let i = 0; i < gpsIfdEntries.length; i++) {
    const e = gpsIfdEntries[i];
    const base = 2 + i * 12;
    gpsIfd.writeUInt16LE(e.tag, base);
    gpsIfd.writeUInt16LE(e.type, base + 2);
    gpsIfd.writeUInt32LE(e.count, base + 4);
    if (e.type === 2) {
      // ASCII inline (<=4 bytes)
      for (let j = 0; j < e.inline.length; j++) gpsIfd.writeUInt8(e.inline[j], base + 8 + j);
    } else if (e.type === 1) {
      gpsIfd.writeUInt8(e.inline[0], base + 8);
    } else if (e.type === 5) {
      const off = rationalBase + rationalOffsets.get(e.rationalTag);
      gpsIfd.writeUInt32LE(off, base + 8);
    }
  }
  // next IFD offset = 0
  gpsIfd.writeUInt32LE(0, 2 + gpsIfdEntries.length * 12);

  // Build IFD0 buffer: 1 entry (GPS IFD pointer 0x8825)
  const ifd0 = Buffer.alloc(2 + 12 + 4);
  ifd0.writeUInt16LE(1, 0);
  ifd0.writeUInt16LE(0x8825, 2);
  ifd0.writeUInt16LE(4, 4); // LONG
  ifd0.writeUInt32LE(1, 6);
  ifd0.writeUInt32LE(gpsIfdOffset, 10);
  ifd0.writeUInt32LE(0, 14);

  // TIFF header
  const tiff = Buffer.alloc(8);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4); // IFD0 offset = 8

  const tiffBuffer = Buffer.concat([tiff, ifd0, gpsIfd, rationalBlob]);

  // APP1 segment
  const exifHeader = Buffer.from('Exif\0\0', 'ascii');
  const app1Payload = Buffer.concat([exifHeader, tiffBuffer]);
  const segmentLength = app1Payload.length + 2;
  const marker = Buffer.alloc(4);
  marker[0] = 0xff; marker[1] = 0xe1;
  marker.writeUInt16BE(segmentLength, 2);

  const soi = Buffer.from([0xff, 0xd8]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, marker, app1Payload, eoi]);
}
