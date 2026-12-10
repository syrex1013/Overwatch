const userAgent = 'ImageOSINT/0.1 (local geolocation tool)';
const endpoint = 'https://nominatim.openstreetmap.org';
const requestTimeout = 8_000;

export function haversine(from, to) {
  const radians = (degrees) => (degrees * Math.PI) / 180;
  const earthRadius = 6_371_008.8;
  const dLat = radians(to.latitude - from.latitude);
  const dLon = radians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(from.latitude)) * Math.cos(radians(to.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function formatCoordinates({ latitude, longitude }) {
  const lat = Math.abs(latitude).toFixed(4);
  const lon = Math.abs(longitude).toFixed(4);
  return `${lat}° ${latitude >= 0 ? 'N' : 'S'}, ${lon}° ${longitude >= 0 ? 'E' : 'W'}`;
}

export function validCoordinates(latitude, longitude) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

export async function reverseGeocode({ latitude, longitude }, { fetchImpl = fetch } = {}) {
  if (!validCoordinates(latitude, longitude)) return null;
  const url = `${endpoint}/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=18&addressdetails=1`;
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': userAgent, Accept: 'application/json' },
    signal: AbortSignal.timeout(requestTimeout),
  });
  if (!response.ok) throw new Error(`Reverse geocoding failed with status ${response.status}.`);
  const body = await response.json();
  if (typeof body?.display_name !== 'string') return null;
  const address = body.address ?? {};
  return {
    displayName: body.display_name.slice(0, 300),
    category: typeof body.category === 'string' ? body.category : null,
    type: typeof body.type === 'string' ? body.type : null,
    city: address.city ?? address.town ?? address.village ?? address.municipality ?? null,
    state: address.state ?? address.region ?? null,
    country: address.country ?? null,
    countryCode: typeof address.country_code === 'string' ? address.country_code.toUpperCase() : null,
    road: address.road ?? null,
    houseNumber: address.house_number ?? null,
  };
}

/**
 * Resolve a place name to a point. Used when a model names the area but cannot
 * give coordinates: a geocoded city beats an empty answer and an invented pin.
 */
export async function geocodePlace(place, { fetchImpl = fetch } = {}) {
  const query = typeof place === 'string' ? place.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
  if (!query) return null;
  const url = `${endpoint}/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(query)}`;
  const response = await fetchImpl(url, {
    headers: { 'User-Agent': userAgent, Accept: 'application/json' },
    signal: AbortSignal.timeout(requestTimeout),
  });
  if (!response.ok) throw new Error(`Geocoding failed with status ${response.status}.`);
  const body = await response.json();
  const hit = Array.isArray(body) ? body[0] : null;
  const latitude = Number(hit?.lat);
  const longitude = Number(hit?.lon);
  if (!validCoordinates(latitude, longitude)) return null;
  const address = hit.address ?? {};
  return {
    displayName: String(hit.display_name ?? query).slice(0, 300),
    latitude,
    longitude,
    category: typeof hit.category === 'string' ? hit.category : null,
    type: typeof hit.type === 'string' ? hit.type : null,
    city: address.city ?? address.town ?? address.village ?? address.municipality ?? null,
    country: address.country ?? null,
    countryCode: typeof address.country_code === 'string' ? address.country_code.toUpperCase() : null,
  };
}
