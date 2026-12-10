export type Confidence = 'high' | 'medium' | 'low' | (string & {});
export type Granularity = 'street' | 'neighborhood' | 'city' | 'region' | 'country' | (string & {});

export interface Reference {
  imageUrl?: string;
  similarity?: number;
  inliers?: number | null;
  source?: string;
  sourceLabel?: string;
  author?: string;
  authorUrl?: string;
  year?: number | string;
  license?: string;
  licenseUrl?: string;
  gallery?: string;
}

export interface Candidate {
  place?: string;
  latitude?: number;
  longitude?: number;
  radius?: number;
  confidence?: Confidence;
  granularity?: Granularity;
  reason?: string;
  reference?: Reference;
}

export interface Stage {
  stage: string;
  status: string;
  error?: string;
  [key: string]: unknown;
}

export interface Region {
  place?: string;
  city?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  radiusMeters?: number;
  hitCount?: number;
  similarity?: { max?: number; mean?: number };
}

export interface ForensicSignal {
  name?: string;
  value?: number | null;
  detail?: { error?: string } | null;
}

export interface Forensics {
  signals?: ForensicSignal[];
  summary?: { measured_count?: number; signal_count?: number; width?: number; height?: number };
  disclaimer?: string;
}

export interface Report {
  model?: string;
  status?: string;
  candidates: Candidate[];
  matches?: Candidate[];
  clues: string[];
  uncertainty: string;
  stages?: Stage[];
  regionCandidates?: Region[];
  forensics?: Forensics | null;
  comparison?: Reference | null;
  supportingFrames?: unknown[];
  pilot?: { status?: string };
  error?: string;
}

export type CityRow = [names: string[], country: string, latitude: number, longitude: number];
/** [type, name, [lon, lat][], west, south, east, north] */
export type Road = [string, string, [number, number][], number, number, number, number];
export interface RoadFile { roads?: [string, string, [number, number][]][] }

export interface Source {
  file?: File;
  url: string;
  name: string;
  label: string;
}

export interface Notice { title: string; details: string; error?: boolean }

export interface CoverageCell { latitude: number; longitude: number; count: number }
export interface CoverageBounds { west: number; south: number; east: number; north: number }
export interface CoverageMapData {
  bounds: CoverageBounds;
  cellDegrees: number;
  cells: CoverageCell[];
}
export interface Landmark {
  name: string;
  latitude?: number;
  longitude?: number;
  references?: number;
  queries?: number;
  licenses?: Record<string, number>;
}
export interface Gallery {
  slug: string;
  label?: string;
  city?: string;
  status: string;
  error?: string;
  indexed?: number;
  thumbnailFiles?: number;
  radiusM?: number;
  bbox?: CoverageBounds;
  updatedAt?: string;
  sources?: Record<string, number>;
  catalog?: { records?: number; sources?: Record<string, number> };
}
export interface Coverage {
  summary: {
    indexedPhotos?: number; stagedPhotos?: number; catalogRecords?: number;
    landmarkReferencePhotos?: number; landmarkSites?: number; landmarkQueryPhotos?: number;
    benchmarkNegatives?: number; roadTotalKm?: number; roadGapKm?: number;
  };
  roads?: { coveredPct: number; coveredM: number; segments?: number; generatedAt?: string } | null;
  roadsAttribution?: string;
  map?: CoverageMapData | null;
  landmarks: Landmark[];
  galleries: Gallery[];
  notes?: string[];
}
