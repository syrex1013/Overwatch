export type Confidence = 'high' | 'medium' | 'low';

export interface GlobeCandidate {
  place?: string;
  latitude: number;
  longitude: number;
  /** metres */
  radius?: number;
  confidence: Confidence;
  granularity?: string;
  reason?: string;
}

export interface GlobeViewProps {
  candidates: GlobeCandidate[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}
