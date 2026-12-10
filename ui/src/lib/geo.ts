import type { Candidate, CityRow, Granularity, Road, RoadFile } from './types';

export const normalize = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase();

export const hasPoint = (c: { latitude?: number; longitude?: number }): c is { latitude: number; longitude: number } =>
  Number.isFinite(c.latitude) && Number.isFinite(c.longitude);

export function formatCoordinates(latitude: number, longitude: number) {
  const lat = `${Math.abs(latitude).toFixed(4)}° ${latitude >= 0 ? 'N' : 'S'}`;
  const lon = `${Math.abs(longitude).toFixed(4)}° ${longitude >= 0 ? 'E' : 'W'}`;
  return `${lat}, ${lon}`;
}

export const radiusLabel = (radius: number) => (radius >= 1000 ? `${(radius / 1000).toFixed(1)} km` : `${radius} m`);

export const DEFAULT_RADIUS: Record<string, number> = { street: 150, neighborhood: 600, city: 8000, region: 60000, country: 200000 };
export const defaultRadius = (g?: Granularity) => (g && DEFAULT_RADIUS[g]) || 1000;

export const googleMapsUrl = (query: string) =>
  `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query })}`;

export const capitalize = (s: string) => `${s[0]?.toUpperCase() ?? ''}${s.slice(1)}`;

/** Match a named city with its country in the atlas; exactly one hit or nothing. */
export function matchCity(place: string | undefined, cities: CityRow[]) {
  const parts = (place ?? '').split(/[,()]/).map(normalize).filter(Boolean);
  const found = cities.filter(([names, country]) =>
    parts.includes(normalize(country)) && names.some((name) => parts.includes(normalize(name))));
  if (found.length !== 1) return null;
  const [names, country, latitude, longitude] = found[0];
  const city = names.find((name) => parts.includes(normalize(name))) ?? names[0];
  return { city, country, latitude, longitude };
}

/** Place candidates lacking coordinates through the atlas (used by globe and map). */
export function resolveCandidate(candidate: Candidate, cities: CityRow[]): Candidate {
  if (hasPoint(candidate)) return candidate;
  const hit = matchCity(candidate.place, cities);
  return hit ? { ...candidate, latitude: hit.latitude, longitude: hit.longitude, granularity: 'city' } : candidate;
}

export function prepareRoads(data: RoadFile | null | undefined): Road[] {
  return (data?.roads ?? []).map(([type, name, coordinates]) => {
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const [lon, lat] of coordinates) {
      west = Math.min(west, lon); south = Math.min(south, lat);
      east = Math.max(east, lon); north = Math.max(north, lat);
    }
    return [type, name, coordinates, west, south, east, north] as Road;
  });
}

export const stageDetail = (stages: { stage: string; status: string; error?: string }[] | undefined) => {
  if (!stages?.length) return 'Review the visual evidence or try a photo with clearer landmarks or signage.';
  const lines = stages.map((s) => `${s.stage} — ${s.status}${s.error ? `: ${s.error.slice(0, 120)}` : ''}`);
  return `Checks: ${lines.join('; ')}.`;
};
