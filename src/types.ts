export type CraftShape = 'cylinder' | 'torus' | 'truss' | 'sphere';

export type AttitudeMode = 'prograde' | 'broadside' | 'endon';

export type LightingMode = 'sunlit' | 'twilight' | 'shadow';

export type ViewMode = 'day' | 'night' | 'ar' | 'scale2d';

export type OrbitType = 'circular' | 'flyby';

export type ScaleOrientation = 'horizontal' | 'vertical';

export type DrawerTab = 'craft' | 'orbit' | 'camera';

export interface CraftConfig {
  presetId: string;
  name: string;
  shape: CraftShape;
  /** Primary span / length in kilometers (outer diameter for torus, diameter for sphere). */
  lengthKm: number;
  /** Cross-section diameter / width in kilometers (tube cross-section for torus). */
  diameterKm: number;
  /** Whether cylinder includes O'Neill-style solar reflection mirror panels. */
  mirrors: boolean;
  /** Attitude relative to the observer/orbit frame. */
  attitude: AttitudeMode;
  /** Optional axial spin speed in RPM (visual cue). */
  spinRpm: number;
}

export interface OrbitConfig {
  /** Altitude at closest approach (perigee / overhead pass peak) in km above Earth's surface. */
  altitudeKm: number;
  /** Maximum elevation above horizon during the pass in degrees (15–90). */
  peakElevationDeg: number;
  /** Normalized pass progress: -1 = horizon rise, 0 = closest approach (peak), +1 = horizon set. */
  passProgress: number;
  /** Circular orbit or hyperbolic swing-by flyby. */
  orbitType: OrbitType;
  /** Hyperbolic excess velocity (v_inf) in km/s when orbitType === 'flyby'. */
  flybyVInfKmS: number;
  /** Horizontal rotation of the orbital ground track in degrees (useful for AR sky alignment). */
  azimuthOffsetDeg: number;
}

export interface CameraConfig {
  /** Binocular / telescope magnification factor: 1, 5, 15, 50. */
  zoomFactor: number;
  /** Default vertical FOV in degrees for non-AR sky modes at 1x magnification. */
  baseFovDeg: number;
  /** 35mm-equivalent focal length of the phone's main rear camera (24, 26, 28 mm). */
  arFocalLengthMm: number;
  /** If true, override AR vertical FOV with manualArFovDeg. */
  useManualArFov: boolean;
  /** Manual vertical FOV in degrees for AR calibration. */
  manualArFovDeg: number;
  /** Whether device gyroscope/orientation controls the camera. */
  gyroEnabled: boolean;
}

export interface LandmarkDef {
  id: string;
  name: string;
  shortName: string;
  heightM: number;
  widthM: number;
  color: string;
  category: 'human' | 'rocket' | 'structure' | 'nature';
  subtitle: string;
}

export interface CraftPreset {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  craft: CraftConfig;
  orbit: Partial<OrbitConfig>;
}

export interface AppState {
  craft: CraftConfig;
  orbit: OrbitConfig;
  camera: CameraConfig;
  viewMode: ViewMode;
  lightingMode: LightingMode;
  playing: boolean;
  playbackSpeed: number;
  showMoonRuler: boolean;
  showAngleGrid: boolean;
  scaleOrientation: ScaleOrientation;
  selectedLandmarks: string[];
  drawerOpen: boolean;
  activeTab: DrawerTab;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface OrbitPassState {
  /** Unit direction vector in Three.js ENU frame (+X East, +Y Up/Zenith, -Z North). */
  direction: Vec3;
  /** Unit prograde velocity tangent vector in Three.js ENU frame. */
  velocityDir: Vec3;
  /** Unit local-vertical vector from Earth center through spacecraft. */
  radialUp: Vec3;
  /** Exact curved-Earth slant range in km. */
  slantRangeKm: number;
  /** Exact elevation angle above horizon in degrees. */
  elevationDeg: number;
  /** Exact azimuth angle in degrees clockwise from North (0=N, 90=E, 180=S, 270=W). */
  azimuthDeg: number;
  /** Orbital / flyby speed at perigee in km/s. */
  speedKmS: number;
  /** Total horizon-to-horizon pass duration in seconds. */
  passDurationSec: number;
  /** Apparent angular length (along craft's primary axis) in degrees. */
  angularLengthDeg: number;
  /** Apparent angular diameter/width in degrees. */
  angularDiameterDeg: number;
  /** Ratio of craft's angular length to the Full Moon's 0.518 deg angular diameter. */
  moonRatio: number;
  /** Projected maximum angular extent in screen pixels at current FOV and viewport height. */
  projectedMaxPx: number;
  /** Projected angular width in screen pixels. */
  projectedMinorPx: number;
  /** True when the craft is too small to resolve cleanly and collapses toward a point light. */
  isPointLight: boolean;
  /** Apparent angular speed across the sky right now in degrees/second. */
  angularSpeedDegS: number;
  /** Central Earth angle swept from perigee to current point in radians. */
  centralAngleRad: number;
  /** Half central Earth angle from horizon rise/set to zenith in radians. */
  horizonHalfAngleRad: number;
}
