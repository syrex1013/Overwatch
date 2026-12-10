import { describe, expect, it } from 'vitest';
import { circlePolygon, confidenceColor, radiusToZoom } from './math';

describe('map3d math', () => {
  it('maps tighter radii to higher zoom levels', () => {
    expect(radiusToZoom(80)).toBeGreaterThan(radiusToZoom(600));
    expect(radiusToZoom(600)).toBeGreaterThan(radiusToZoom(20_000));
  });

  it('builds a closed circle polygon around center', () => {
    const ring = circlePolygon(51.2475, 22.5663, 250, 24);
    expect(ring).toHaveLength(25);
    expect(ring[0]).toEqual(ring[24]);
  });

  it('maps confidence levels to Raven palette colors', () => {
    expect(confidenceColor('high')).toBe('#22c55e');
    expect(confidenceColor('medium')).toBe('#6366f1');
    expect(confidenceColor('low')).toBe('#f5a524');
  });
});
