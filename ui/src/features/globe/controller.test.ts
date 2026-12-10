import { describe, expect, it } from 'vitest';
import { createView, drag, flyTo, step, zoom, MIN_DIST } from './controller';

describe('view controller', () => {
  it('auto-rotates until interaction', () => {
    const v = createView();
    const l0 = v.lon;
    step(v, 1);
    expect(v.lon).not.toBe(l0);
    flyTo(v, 10, 20);
    expect(v.auto).toBe(false);
  });
  it('flies to target taking the short way round', () => {
    const v = createView();
    v.lon = 170;
    flyTo(v, 0, -170, 2);
    for (let i = 0; i < 600; i++) step(v, 1 / 60);
    expect(v.fly).toBeNull();
    expect(Math.abs(v.lon + 170)).toBeLessThan(0.1);
  });
  it('clamps zoom and latitude', () => {
    const v = createView();
    zoom(v, 0.01);
    expect(v.dist).toBe(MIN_DIST);
    drag(v, 0, 1e6, 0.016);
    expect(v.lat).toBeLessThanOrEqual(85);
  });
});
