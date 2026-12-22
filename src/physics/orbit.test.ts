import { describe, expect, it } from 'vitest';
import {
  MOON_ANGULAR_DIAMETER_DEG,
  angularSizeDeg,
  computeOrbitPassState,
  focalLengthToVFovDeg,
  formatAngle,
  projectedPixels,
  slantRangeKm,
} from './orbit';
import type { CraftConfig, OrbitConfig } from '../types';

const oneillCraft: CraftConfig = {
  presetId: 'oneill-500',
  name: "O'Neill Cylinder",
  shape: 'cylinder',
  lengthKm: 32,
  diameterKm: 8,
  mirrors: true,
  attitude: 'prograde',
  spinRpm: 0.5,
};

const issCraft: CraftConfig = {
  presetId: 'iss-400',
  name: 'ISS',
  shape: 'truss',
  lengthKm: 0.109,
  diameterKm: 0.073,
  mirrors: false,
  attitude: 'prograde',
  spinRpm: 0,
};

const baseOrbit = (altitudeKm: number, passProgress = 0, peakElevationDeg = 90): OrbitConfig => ({
  altitudeKm,
  peakElevationDeg,
  passProgress,
  orbitType: 'circular',
  flybyVInfKmS: 4.5,
  azimuthOffsetDeg: 0,
});

describe('curved-Earth slant range', () => {
  it('equals altitude directly overhead (90 deg)', () => {
    expect(slantRangeKm(500, 90)).toBeCloseTo(500, 5);
    expect(slantRangeKm(200, 90)).toBeCloseTo(200, 5);
  });

  it('matches analytical horizon distance at 0 deg for 500 km LEO', () => {
    expect(slantRangeKm(500, 0)).toBeCloseTo(2573.13, 1);
  });

  it('matches analytical 30 deg elevation slant range for 500 km LEO', () => {
    expect(slantRangeKm(500, 30)).toBeCloseTo(909.38, 1);
  });
});

describe('angular size & Moon comparison', () => {
  it("computes O'Neill cylinder (32x8 km) at 500 km zenith accurately", () => {
    const state = computeOrbitPassState(baseOrbit(500, 0, 90), oneillCraft, 60, 844);
    expect(state.slantRangeKm).toBeCloseTo(500, 3);
    expect(state.elevationDeg).toBeCloseTo(90, 3);
    expect(state.angularLengthDeg).toBeCloseTo(3.666, 2);
    expect(state.angularDiameterDeg).toBeCloseTo(0.917, 2);
    expect(state.moonRatio).toBeCloseTo(3.666 / MOON_ANGULAR_DIAMETER_DEG, 1);
    expect(state.isPointLight).toBe(false);
  });

  it("computes O'Neill cylinder (32x8 km) at 200 km swing-by zenith accurately", () => {
    const flybyOrbit: OrbitConfig = { ...baseOrbit(200, 0, 90), orbitType: 'flyby' };
    const state = computeOrbitPassState(flybyOrbit, oneillCraft, 60, 844);
    expect(state.slantRangeKm).toBeCloseTo(200, 3);
    expect(state.angularLengthDeg).toBeCloseTo(9.148, 2);
    expect(state.angularDiameterDeg).toBeCloseTo(2.292, 2);
    expect(state.speedKmS).toBeGreaterThan(10.5);
  });

  it('flags ISS (109 m) at 400 km zenith as a point light at 1x eye FOV', () => {
    const state = computeOrbitPassState(baseOrbit(400, 0, 90), issCraft, 60, 844);
    expect(state.angularLengthDeg).toBeCloseTo(0.01561, 4);
    expect(state.projectedMaxPx).toBeLessThan(1.0);
    expect(state.isPointLight).toBe(true);
    expect(formatAngle(state.angularLengthDeg)).toBe('56"');
  });

  it('resolves ISS above point-light threshold at 50x magnification', () => {
    const zoomedFov = 60 / 50;
    const state = computeOrbitPassState(baseOrbit(400, 0, 90), issCraft, zoomedFov, 844);
    expect(state.projectedMaxPx).toBeGreaterThan(8);
    expect(state.isPointLight).toBe(false);
  });

  it('verifies exact angularSizeDeg & projectedPixels formulas', () => {
    expect(angularSizeDeg(32, 500)).toBeCloseTo(3.6657, 3);
    expect(projectedPixels(60, 60, 1000)).toBeCloseTo(1000, 3);
  });
});

describe('pass geometry endpoints', () => {
  it('places rise and set right on the 0 deg horizon and peak at peakElevationDeg', () => {
    const rise = computeOrbitPassState(baseOrbit(500, -1, 90), oneillCraft, 60, 844);
    const peak = computeOrbitPassState(baseOrbit(500, 0, 90), oneillCraft, 60, 844);
    const set = computeOrbitPassState(baseOrbit(500, 1, 90), oneillCraft, 60, 844);

    expect(rise.elevationDeg).toBeCloseTo(0, 1);
    expect(set.elevationDeg).toBeCloseTo(0, 1);
    expect(peak.elevationDeg).toBeCloseTo(90, 2);
    expect(rise.slantRangeKm).toBeCloseTo(2573.1, 0);
    expect(set.slantRangeKm).toBeCloseTo(2573.1, 0);
    expect(rise.azimuthDeg).toBeCloseTo(270, 0);
    expect(set.azimuthDeg).toBeCloseTo(90, 0);
  });

  it('honors lower peak elevations like 45 deg', () => {
    const peak = computeOrbitPassState(baseOrbit(500, 0, 45), oneillCraft, 60, 844);
    expect(peak.elevationDeg).toBeCloseTo(45, 1);
    expect(peak.slantRangeKm).toBeCloseTo(slantRangeKm(500, 45), 1);
  });

  it('converts phone focal length to sensible portrait & landscape vertical FOV', () => {
    const portraitVFov = focalLengthToVFovDeg(26, 390 / 844);
    const landscapeVFov = focalLengthToVFovDeg(26, 16 / 9);
    expect(portraitVFov).toBeGreaterThan(60);
    expect(portraitVFov).toBeLessThan(76);
    expect(landscapeVFov).toBeGreaterThan(38);
    expect(landscapeVFov).toBeLessThan(48);
  });
});
