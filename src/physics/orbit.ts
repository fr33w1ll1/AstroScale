import type { CraftConfig, OrbitConfig, OrbitPassState, Vec3 } from '../types';

export const EARTH_RADIUS_KM = 6371.0;
export const EARTH_MU_KM3_S2 = 398600.4418;
export const MOON_ANGULAR_DIAMETER_DEG = 0.518;
export const SUN_ANGULAR_DIAMETER_DEG = 0.533;
export const POINT_LIGHT_THRESHOLD_PX = 4.5;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Exact curved-Earth slant range from a surface observer to a spacecraft at
 * altitude `altitudeKm` and apparent elevation `elevationDeg`.
 */
export function slantRangeKm(altitudeKm: number, elevationDeg: number): number {
  const h = Math.max(1, altitudeKm);
  const sinEl = Math.sin(Math.max(0, Math.min(90, elevationDeg)) * DEG_TO_RAD);
  const r = EARTH_RADIUS_KM;
  const term = r * sinEl;
  return Math.sqrt(term * term + 2 * r * h + h * h) - term;
}

/**
 * Exact angular diameter in degrees of an object of linear size `sizeKm`
 * viewed perpendicular to the line of sight at distance `distanceKm`.
 */
export function angularSizeDeg(sizeKm: number, distanceKm: number): number {
  if (sizeKm <= 0 || distanceKm <= 0) return 0;
  return 2 * Math.atan(sizeKm / (2 * distanceKm)) * RAD_TO_DEG;
}

/**
 * Exact vertical pixel span on screen for an angular size `angularDeg`
 * given vertical camera FOV `vFovDeg` and viewport pixel height `viewportHeightPx`.
 */
export function projectedPixels(
  angularDeg: number,
  vFovDeg: number,
  viewportHeightPx: number,
): number {
  if (angularDeg <= 0 || vFovDeg <= 0 || viewportHeightPx <= 0) return 0;
  const clampedAng = Math.min(angularDeg, 170);
  const halfAng = clampedAng * 0.5 * DEG_TO_RAD;
  const halfFov = vFovDeg * 0.5 * DEG_TO_RAD;
  return (Math.tan(halfAng) / Math.tan(halfFov)) * viewportHeightPx;
}

/**
 * Converts a 35mm full-frame equivalent focal length (e.g. 24mm, 26mm, 28mm)
 * to vertical FOV in degrees for the current viewport aspect ratio (width / height).
 *
 * Smartphones typically quote 35mm-equivalent focal length across the 36x24mm
 * sensor frame (diagonal 43.27mm). Using the long-axis match gives accurate
 * lens FOV in both portrait (height > width) and landscape (width > height).
 */
export function focalLengthToVFovDeg(focalMm: number, aspectRatio: number): number {
  const f = Math.max(10, Math.min(200, focalMm));
  const safeAspect = Math.max(0.25, Math.min(4.0, aspectRatio));
  const sensorLongMm = 36.0;
  const hFovLongRad = 2 * Math.atan(sensorLongMm / (2 * f));

  if (safeAspect >= 1.0) {
    // Landscape: long edge is horizontal; derive vertical FOV from aspect ratio.
    const vFovRad = 2 * Math.atan(Math.tan(hFovLongRad / 2) / safeAspect);
    return vFovRad * RAD_TO_DEG;
  }
  // Portrait: phone is rotated 90 deg, so the camera's long edge is vertical.
  return hFovLongRad * RAD_TO_DEG;
}

/**
 * Circular orbital speed or hyperbolic swing-by speed at perigee altitude (km/s).
 */
export function perigeeSpeedKmS(
  altitudeKm: number,
  orbitType: 'circular' | 'flyby',
  flybyVInfKmS = 4.5,
): number {
  const r = EARTH_RADIUS_KM + Math.max(1, altitudeKm);
  if (orbitType === 'flyby') {
    const vInf = Math.max(0, flybyVInfKmS);
    return Math.sqrt(vInf * vInf + (2 * EARTH_MU_KM3_S2) / r);
  }
  return Math.sqrt(EARTH_MU_KM3_S2 / r);
}

/**
 * Half-central angle (radians) from observer zenith to the spacecraft's geometric horizon.
 */
export function horizonCentralAngleRad(altitudeKm: number): number {
  const r = EARTH_RADIUS_KM;
  const rs = r + Math.max(1, altitudeKm);
  return Math.acos(Math.min(1, r / rs));
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-12) return { x: 0, y: 1, z: 0 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

/**
 * Computes the complete exact curved-Earth pass geometry, optics, and telemetry
 * for the given orbit, craft, camera vertical FOV, and viewport height.
 *
 * Coordinate system (Three.js right-handed ENU):
 *   +X = East
 *   +Y = Up (Zenith)
 *   -Z = North (+Z = South)
 *
 * By default (azimuthOffsetDeg = 0), the spacecraft rises in the West (-X),
 * reaches peak elevation due South (+Z tilt if peakElevationDeg < 90),
 * and sets in the East (+X).
 */
export function computeOrbitPassState(
  orbit: OrbitConfig,
  craft: CraftConfig,
  vFovDeg: number,
  viewportHeightPx: number,
): OrbitPassState {
  const h = Math.max(1, orbit.altitudeKm);
  const rEarth = EARTH_RADIUS_KM;
  const rSat = rEarth + h;
  const peakElDeg = Math.max(5, Math.min(90, orbit.peakElevationDeg));
  const progress = Math.max(-1, Math.min(1, orbit.passProgress));

  // Central Earth angle psi_0 from observer zenith to sub-satellite point at closest approach.
  const dPeak = slantRangeKm(h, peakElDeg);
  const cosPsi0 = Math.max(
    -1,
    Math.min(1, (rEarth * rEarth + rSat * rSat - dPeak * dPeak) / (2 * rEarth * rSat)),
  );
  const psi0 = Math.acos(cosPsi0);

  // Maximum central angle where spacecraft is at 0° geometric horizon:
  // cos(psi_max) = rEarth / rSat. On an inclined great-circle track with minimum
  // offset psi0, spherical right triangle gives cos(psi_max) = cos(psi0) * cos(theta_max).
  const cosHorizon = rEarth / rSat;
  const cosThetaMax = Math.max(-1, Math.min(1, cosHorizon / Math.max(1e-9, Math.cos(psi0))));
  const thetaMax = Math.acos(cosThetaMax);

  // Current along-track central angle theta in [-thetaMax, +thetaMax].
  const theta = progress * thetaMax;

  // Position of spacecraft in Earth-centered local frame (aligned with Three.js ENU axes):
  // Observer is at (0, rEarth, 0).
  // Along-track moves from West (-X) to East (+X). Cross-track tilts toward South (+Z).
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  const sinP0 = Math.sin(psi0);
  const cosP0 = Math.cos(psi0);

  const satX0 = rSat * sinT;
  const satY0 = rSat * cosT * cosP0;
  const satZ0 = rSat * cosT * sinP0;

  // Tangent prograde velocity unit vector (derivative w.r.t. theta).
  const velX0 = cosT;
  const velY0 = -sinT * cosP0;
  const velZ0 = -sinT * sinP0;

  // Rotate around +Y (vertical zenith axis) by azimuthOffsetDeg (clockwise from North).
  const azRad = orbit.azimuthOffsetDeg * DEG_TO_RAD;
  const cosAz = Math.cos(azRad);
  const sinAz = Math.sin(azRad);

  const rotateY = (x: number, y: number, z: number): Vec3 => ({
    x: x * cosAz - z * sinAz,
    y,
    z: x * sinAz + z * cosAz,
  });

  const sat = rotateY(satX0, satY0, satZ0);
  const velocityDir = normalizeVec3(rotateY(velX0, velY0, velZ0));
  const radialUp = normalizeVec3(sat);

  // Vector from surface observer (0, rEarth, 0) to spacecraft.
  const relX = sat.x;
  const relY = sat.y - rEarth;
  const relZ = sat.z;
  const rangeKm = Math.hypot(relX, relY, relZ);
  const direction = normalizeVec3({ x: relX, y: relY, z: relZ });

  // Elevation & Azimuth (0° = North [-Z], 90° = East [+X], 180° = South [+Z], 270° = West [-X]).
  const elevationDeg = Math.asin(Math.max(-1, Math.min(1, direction.y))) * RAD_TO_DEG;
  let azimuthDeg = Math.atan2(direction.x, -direction.z) * RAD_TO_DEG;
  if (azimuthDeg < 0) azimuthDeg += 360;

  // Speed & approximate horizon-to-horizon pass duration.
  const speedKmS = perigeeSpeedKmS(h, orbit.orbitType, orbit.flybyVInfKmS);
  const arcLengthKm = 2 * thetaMax * rSat;
  const passDurationSec = arcLengthKm / Math.max(0.01, speedKmS);

  // Apparent angular speed across observer sky: v_perp / d (deg/s).
  const vDotD =
    velocityDir.x * direction.x +
    velocityDir.y * direction.y +
    velocityDir.z * direction.z;
  const vPerpKmS = speedKmS * Math.sqrt(Math.max(0, 1 - vDotD * vDotD));
  const angularSpeedDegS = (vPerpKmS / Math.max(1, rangeKm)) * RAD_TO_DEG;

  // True angular dimensions of the craft.
  const majorSizeKm = craft.shape === 'sphere' ? Math.max(craft.lengthKm, craft.diameterKm) : craft.lengthKm;
  const minorSizeKm =
    craft.shape === 'sphere'
      ? majorSizeKm
      : craft.shape === 'torus'
        ? majorSizeKm
        : craft.diameterKm;

  const angularLengthDeg = angularSizeDeg(majorSizeKm, rangeKm);
  const angularDiameterDeg = angularSizeDeg(minorSizeKm, rangeKm);
  const moonRatio = angularLengthDeg / MOON_ANGULAR_DIAMETER_DEG;

  const projectedMaxPx = projectedPixels(Math.max(angularLengthDeg, angularDiameterDeg), vFovDeg, viewportHeightPx);
  const projectedMinorPx = projectedPixels(Math.min(angularLengthDeg, angularDiameterDeg), vFovDeg, viewportHeightPx);

  return {
    direction,
    velocityDir,
    radialUp,
    slantRangeKm: rangeKm,
    elevationDeg,
    azimuthDeg,
    speedKmS,
    passDurationSec,
    angularLengthDeg,
    angularDiameterDeg,
    moonRatio,
    projectedMaxPx,
    projectedMinorPx,
    isPointLight: projectedMaxPx < POINT_LIGHT_THRESHOLD_PX,
    angularSpeedDegS,
    centralAngleRad: theta,
    horizonHalfAngleRad: thetaMax,
  };
}

/**
 * Formats an angle in degrees using the most readable astronomical unit:
 * degrees (°) for ≥ 0.1°, arcminutes (') for ≥ 0.01°, arcseconds (") below that.
 */
export function formatAngle(deg: number): string {
  if (deg >= 10) return `${deg.toFixed(1)}°`;
  if (deg >= 0.1) return `${deg.toFixed(2)}°`;
  const arcmin = deg * 60;
  if (arcmin >= 1) return `${arcmin.toFixed(1)}'`;
  const arcsec = arcmin * 60;
  if (arcsec >= 1) return `${arcsec.toFixed(0)}"`;
  return `${arcsec.toFixed(2)}"`;
}

/**
 * Formats a linear distance in meters or kilometers cleanly.
 */
export function formatDistanceKm(km: number): string {
  if (km >= 10000) return `${Math.round(km).toLocaleString('en-US')} km`;
  if (km >= 100) return `${Math.round(km)} km`;
  if (km >= 1) return `${km.toFixed(1)} km`;
  return `${Math.round(km * 1000)} m`;
}

/**
 * Formats meters cleanly for the 2D ground scale view.
 */
export function formatMeters(meters: number): string {
  if (meters >= 10000) return `${(meters / 1000).toFixed(1)} km`;
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  if (meters >= 10) return `${Math.round(meters)} m`;
  if (meters >= 1) return `${meters.toFixed(1)} m`;
  return `${meters.toFixed(2)} m`;
}

/**
 * Formats a duration in seconds as m:ss or h:mm.
 */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${m}m`;
  }
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

/**
 * Formats a ratio vs Moon diameter cleanly.
 */
export function formatMoonRatio(ratio: number): string {
  if (ratio >= 10) return `${ratio.toFixed(1)}× Moon`;
  if (ratio >= 0.5) return `${ratio.toFixed(2)}× Moon`;
  if (ratio >= 0.05) return `${(ratio * 100).toFixed(0)}% Moon`;
  return `${(ratio * 100).toFixed(1)}% Moon`;
}

/**
 * Returns compass label for an azimuth in degrees.
 */
export function compassLabel(azimuthDeg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(((azimuthDeg % 360) + 360) % 360 / 45) % 8;
  return dirs[idx];
}
