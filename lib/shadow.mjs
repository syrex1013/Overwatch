// Solar geometry for environmental evidence: approximate sun azimuth/elevation
// for a lat/lon + UTC instant. Standard low-precision solar position
// (declination + hour angle); accuracy ~1 degree, ample for shadow-direction
// consistency checks. Output is evidence, not proof.

import { validCoordinates } from './geo.mjs';

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** Solar declination in degrees for a Date (Cooper formula, ±0.4°). */
export function solarDeclination(date) {
  const day = dayOfYear(date);
  return -23.44 * Math.cos(rad((360 / 365) * (day + 10)));
}

function dayOfYear(date) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  return Math.floor((date.getTime() - start) / 86_400_000);
}

/**
 * Sun position at an instant. Returns {azimuthDeg (0=N, clockwise),
 * elevationDeg, declinationDeg, hourAngleDeg} or null below horizon note
 * via elevationDeg <= 0.
 */
export function sunPosition({ latitude, longitude }, date) {
  if (!validCoordinates(latitude, longitude)) throw new TypeError('sunPosition needs valid coordinates.');
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new TypeError('sunPosition needs a valid Date.');
  const declination = solarDeclination(date);
  // Solar noon UTC shifts by longitude; equation-of-time correction omitted
  // (max ~16 min ≈ 4° hour angle) and documented as the error budget.
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const hourAngle = 15 * (utcHours - 12 + longitude / 15);
  const lat = rad(latitude); const dec = rad(declination); const ha = rad(hourAngle);
  const elevation = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha));
  const azimuth = Math.atan2(
    Math.sin(ha),
    Math.cos(ha) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat),
  );
  return {
    azimuthDeg: Number(((deg(azimuth) + 180 + 360) % 360).toFixed(2)),
    elevationDeg: Number(deg(elevation).toFixed(2)),
    declinationDeg: Number(declination.toFixed(2)),
    hourAngleDeg: Number(hourAngle.toFixed(2)),
  };
}

const angularDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Check an observed shadow direction (azimuth the shadow points TOWARD,
 * degrees) against the sun computed for a claimed place/time. A shadow is
 * cast opposite the sun, so expected shadow azimuth = sun azimuth + 180.
 * toleranceDeg default 30 accounts for non-level ground, object shape,
 * and the omitted equation of time.
 */
export function checkShadow({ latitude, longitude, date, shadowAzimuthDeg, toleranceDeg = 30 }) {
  if (!Number.isFinite(shadowAzimuthDeg)) throw new TypeError('checkShadow needs shadowAzimuthDeg.');
  const sun = sunPosition({ latitude, longitude }, date);
  const expected = (sun.azimuthDeg + 180) % 360;
  const deviation = angularDiff(shadowAzimuthDeg, expected);
  return {
    sun,
    expectedShadowAzimuthDeg: Number(expected.toFixed(2)),
    deviationDeg: Number(deviation.toFixed(2)),
    consistent: sun.elevationDeg > 0 && deviation <= toleranceDeg,
    note: sun.elevationDeg <= 0
      ? 'Sun below horizon at this place/time — a cast shadow contradicts the claimed time.'
      : deviation <= toleranceDeg ? 'Shadow direction consistent within tolerance.' : 'Shadow direction inconsistent with claimed place/time.',
  };
}
