import assert from 'node:assert/strict';
import test from 'node:test';
import { parseStamp } from '../lib/stamp.mjs';

const lines = (...texts) => texts.map((text) => ({ text, confidence: 1 }));

test('reads a NoteCam-style labelled stamp', () => {
  const stamp = parseStamp(lines(
    'Latitude: 51.252392',
    'Longitude: 22.585128',
    'Elevation: 179.21±1.16 m',
    'Accuracy: 8.62 m',
    'Note: Przysyp 5-7cm żółty',
  ));
  assert.equal(stamp.latitude, 51.252392);
  assert.equal(stamp.longitude, 22.585128);
  assert.equal(stamp.radius, 9);
  assert.equal(stamp.accuracy, 8.62);
  assert.equal(stamp.elevation, 179.21);
  assert.deepEqual(stamp.labels, ['labelled']);
});

test('reads bare decimal pairs only with enough precision', () => {
  assert.deepEqual(
    (({ latitude, longitude }) => ({ latitude, longitude }))(parseStamp(lines('51.252392, 22.585128'))),
    { latitude: 51.252392, longitude: 22.585128 },
  );
  assert.equal(parseStamp(lines('Cafe 12.50 zl', 'Burger 5-7cm')), null);
});

test('reads degrees-minutes-seconds coordinates', () => {
  const stamp = parseStamp(lines(`51°15'08.6"N 22°35'06.5"E`));
  assert.equal(stamp.latitude, 51.252389);
  assert.equal(stamp.longitude, 22.585139);
});

test('reads localised labels and applies hemispheres', () => {
  const polish = parseStamp(lines('Szerokość: 51,252392', 'Długość: 22,585128'));
  assert.equal(polish.latitude, 51.252392);
  assert.equal(polish.longitude, 22.585128);

  const south = parseStamp(lines('Latitude 45.75504 S', 'Longitude 4.83497 W'));
  assert.equal(south.latitude, -45.75504);
  assert.equal(south.longitude, -4.83497);
});

test('joins a decimal pair split across two lines', () => {
  const stamp = parseStamp(lines('51,252392', '22,585128'));
  assert.equal(stamp.latitude, 51.252392);
  assert.equal(stamp.longitude, 22.585128);
});

test('rejects nonsense and out-of-range values', () => {
  assert.equal(parseStamp(lines()), null);
  assert.equal(parseStamp(lines('Latitude: 191.0', 'Longitude: 22.5')), null);
  assert.equal(parseStamp(lines('Latitude: 0.0', 'Longitude: 0.0')), null);
});
