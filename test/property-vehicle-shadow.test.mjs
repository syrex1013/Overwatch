import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cosineSimilarity, matchRooms, rankProperties } from '../lib/property.mjs';
import { rankVehicles } from '../lib/vehicle.mjs';
import { checkShadow, solarDeclination, sunPosition } from '../lib/shadow.mjs';

test('cosine similarity: identical=1, orthogonal=0, rejects bad input', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.throws(() => cosineSimilarity([1], [1, 2]), TypeError);
  assert.throws(() => cosineSimilarity([0, 0], [1, 1]), TypeError);
});

test('property aggregation keeps best per room and penalises missing rooms', () => {
  const rooms = [
    { propertyId: 'p1', room: 'kitchen', similarity: 0.8 },
    { propertyId: 'p1', room: 'kitchen', similarity: 0.4 },
    { propertyId: 'p1', room: 'bathroom', similarity: 0.6 },
    { propertyId: 'p2', room: 'kitchen', similarity: 0.9 },
  ];
  const ranked = rankProperties(rooms, { expectedRooms: 2 });
  const p1 = ranked.find((r) => r.propertyId === 'p1');
  assert.equal(p1.rooms.length, 2);
  assert.equal(p1.rooms.find((r) => r.room === 'kitchen').similarity, 0.8);
  assert.equal(p1.roomCoverage, 1);
  const p2 = ranked.find((r) => r.propertyId === 'p2');
  assert.equal(p2.roomCoverage, 0.5);
  assert.ok(p2.similarity < 0.9, 'uncovered rooms penalise score');
});

test('matchRooms picks best reference per room kind', () => {
  const rooms = matchRooms(
    [{ room: 'kitchen', embedding: [1, 0] }],
    [
      { propertyId: 'p1', room: 'kitchen', embedding: [1, 0] },
      { propertyId: 'p2', room: 'kitchen', embedding: [0, 1] },
      { propertyId: 'p2', room: 'bathroom', embedding: [1, 0] },
    ],
  );
  assert.equal(rooms[0].propertyId, 'p1');
});

test('vehicle ranking reports close-call uncertainty', () => {
  const ranked = rankVehicles([
    { make: 'Skoda', model: 'Octavia', yearFrom: 2020, yearTo: 2023, similarity: 0.601 },
    { make: 'VW', model: 'Golf', similarity: 0.595 },
    { make: 'VW', model: 'Golf', similarity: 0.4 },
  ]);
  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].make, 'Skoda');
  assert.match(ranked[0].uncertainty, /close call/);
  assert.equal(ranked[0].margin, 0.006);
});

test('sun position: summer noon north temperate sun is southerly and high', () => {
  const sun = sunPosition({ latitude: 51.25, longitude: 22.58 }, new Date('2026-06-21T10:30:00Z'));
  assert.ok(sun.elevationDeg > 40, `elevation ${sun.elevationDeg}`);
  assert.ok(sun.azimuthDeg > 120 && sun.azimuthDeg < 240, `azimuth ${sun.azimuthDeg}`);
  assert.ok(Math.abs(solarDeclination(new Date('2026-06-21T00:00:00Z')) - 23.44) < 1);
  assert.ok(Math.abs(solarDeclination(new Date('2026-12-21T00:00:00Z')) + 23.44) < 1);
});

test('shadow check: shadow opposite sun is consistent, toward sun is not', () => {
  const date = new Date('2026-06-21T10:30:00Z');
  const point = { latitude: 51.25, longitude: 22.58 };
  const sun = sunPosition(point, date);
  const ok = checkShadow({ ...point, date, shadowAzimuthDeg: (sun.azimuthDeg + 180) % 360 });
  assert.equal(ok.consistent, true);
  const bad = checkShadow({ ...point, date, shadowAzimuthDeg: sun.azimuthDeg });
  assert.equal(bad.consistent, false);
});

test('shadow check: night sun below horizon is inconsistent', () => {
  const result = checkShadow({ latitude: 51.25, longitude: 22.58, date: new Date('2026-06-21T23:00:00Z'), shadowAzimuthDeg: 0 });
  assert.equal(result.consistent, false);
  assert.match(result.note, /below horizon/);
});
