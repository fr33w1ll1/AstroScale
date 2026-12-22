import * as THREE from 'three';
import { buildCraftModel, type BuiltCraftModel } from './craftModels';
import { createOpticalHelpers, type OpticalHelpers } from './glint';
import { createSkySystem, type SkySystem } from './sky';
import type { AppState, CraftConfig, OrbitPassState } from '../types';

export const ANCHOR_RADIUS = 1000;

export interface CraftScreenProjection {
  x: number;
  y: number;
  inFront: boolean;
  onScreen: boolean;
  angleFromCenterDeg: number;
  edgeAngleRad: number;
}

export class SkyRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;

  private sky: SkySystem;
  private helpers: OpticalHelpers;
  private craftModel: BuiltCraftModel | null = null;
  private currentCraftKey = '';
  private spinAngleRad = 0;

  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.HemisphereLight;
  private ambientLight: THREE.AmbientLight;

  private craftDir = new THREE.Vector3(0, 1, 0);
  private velDir = new THREE.Vector3(1, 0, 0);
  private radialUp = new THREE.Vector3(0, 1, 0);
  private tempX = new THREE.Vector3();
  private tempY = new THREE.Vector3();
  private tempZ = new THREE.Vector3();
  private basisMat = new THREE.Matrix4();
  private projVec = new THREE.Vector3();
  private camForward = new THREE.Vector3();
  private camUp = new THREE.Vector3();
  private camRight = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, 1, 0.5, 40000);
    this.camera.position.set(0, 0, 0);

    this.sky = createSkySystem();
    this.scene.add(this.sky.group);

    this.helpers = createOpticalHelpers();
    this.scene.add(this.helpers.glintSprite, this.helpers.moonRulerSprite);

    this.keyLight = new THREE.DirectionalLight('#fff8eb', 3.0);
    this.keyLight.position.copy(this.sky.sunDirection).multiplyScalar(2000);
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.HemisphereLight('#9bc4f7', '#1e293b', 0.85);
    this.scene.add(this.fillLight);

    this.ambientLight = new THREE.AmbientLight('#cbd5e1', 0.2);
    this.scene.add(this.ambientLight);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  setVerticalFov(vFovDeg: number): void {
    const clamped = Math.max(0.5, Math.min(110, vFovDeg));
    if (Math.abs(this.camera.fov - clamped) > 0.01) {
      this.camera.fov = clamped;
      this.camera.updateProjectionMatrix();
    }
  }

  private ensureCraftModel(config: CraftConfig): void {
    const key = `${config.shape}|${config.lengthKm.toFixed(5)}|${config.diameterKm.toFixed(5)}|${config.mirrors}`;
    if (key === this.currentCraftKey && this.craftModel) return;

    if (this.craftModel) {
      this.scene.remove(this.craftModel.group);
      this.craftModel.dispose();
    }
    this.craftModel = buildCraftModel(config);
    this.scene.add(this.craftModel.group);
    this.currentCraftKey = key;
  }

  private updateLightingRig(state: AppState): void {
    if (state.lightingMode === 'sunlit') {
      this.keyLight.color.set('#fff9ec');
      this.keyLight.intensity = state.viewMode === 'day' ? 3.2 : 2.9;
      this.keyLight.position.copy(this.sky.sunDirection).multiplyScalar(2000);
      this.fillLight.color.set(state.viewMode === 'day' ? '#93c5fd' : '#3b5378');
      this.fillLight.groundColor.set(state.viewMode === 'day' ? '#2c4a6b' : '#0f172a');
      this.fillLight.intensity = state.viewMode === 'day' ? 1.1 : 0.42;
      this.ambientLight.intensity = state.viewMode === 'day' ? 0.28 : 0.14;
    } else if (state.lightingMode === 'twilight') {
      this.keyLight.color.set('#ffae6b');
      this.keyLight.intensity = 2.6;
      this.keyLight.position.set(-1800, 260, 800);
      this.fillLight.color.set('#64748b');
      this.fillLight.groundColor.set('#0f172a');
      this.fillLight.intensity = 0.35;
      this.ambientLight.intensity = 0.1;
    } else {
      // Earth shadow: silhouette with subtle earthshine + warm habitat windows
      this.keyLight.color.set('#93c5fd');
      this.keyLight.intensity = 0.45;
      this.keyLight.position.set(0, -1500, 300);
      this.fillLight.color.set('#1e293b');
      this.fillLight.groundColor.set('#334155');
      this.fillLight.intensity = 0.38;
      this.ambientLight.intensity = 0.08;
    }
  }

  render(
    state: AppState,
    pass: OrbitPassState,
    cameraQuat: THREE.Quaternion,
    dtSec: number,
    viewportW: number,
    viewportH: number,
  ): CraftScreenProjection {
    this.ensureCraftModel(state.craft);
    this.sky.updateMode(state.viewMode, state.showAngleGrid, state.camera.zoomFactor);
    this.updateLightingRig(state);

    this.camera.quaternion.copy(cameraQuat);
    this.camera.updateMatrixWorld();

    this.craftDir.set(pass.direction.x, pass.direction.y, pass.direction.z).normalize();
    this.velDir.set(pass.velocityDir.x, pass.velocityDir.y, pass.velocityDir.z).normalize();
    this.radialUp.set(pass.radialUp.x, pass.radialUp.y, pass.radialUp.z).normalize();

    if (this.craftModel) {
      this.craftModel.updateLighting(state.lightingMode);

      // Scale-exact anchor projection:
      // Place craft at distance ANCHOR_RADIUS and scale by ANCHOR_RADIUS / slantRangeKm.
      // Preserves exact angular size AND perspective foreshortening with zero precision jitter.
      this.craftModel.group.position.copy(this.craftDir).multiplyScalar(ANCHOR_RADIUS);
      const scale = ANCHOR_RADIUS / Math.max(1, pass.slantRangeKm);
      this.craftModel.group.scale.setScalar(scale);

      // Orient craft according to chosen attitude mode (model primary axis = +X)
      if (state.craft.attitude === 'prograde') {
        this.tempX.copy(this.velDir);
        this.tempY.copy(this.radialUp);
        this.tempZ.crossVectors(this.tempX, this.tempY).normalize();
        this.tempY.crossVectors(this.tempZ, this.tempX).normalize();
      } else if (state.craft.attitude === 'broadside') {
        // Primary axis perpendicular to line of sight for guaranteed full broadside silhouette
        this.tempZ.copy(this.craftDir).negate();
        this.tempX.crossVectors(new THREE.Vector3(0, 1, 0), this.tempZ);
        if (this.tempX.lengthSq() < 1e-4) this.tempX.set(1, 0, 0);
        this.tempX.normalize();
        this.tempY.crossVectors(this.tempZ, this.tempX).normalize();
      } else {
        // End-on: primary axis points straight toward the observer
        this.tempX.copy(this.craftDir).negate();
        this.tempY.set(0, 1, 0);
        if (Math.abs(this.tempX.dot(this.tempY)) > 0.95) this.tempY.set(0, 0, -1);
        this.tempZ.crossVectors(this.tempX, this.tempY).normalize();
        this.tempY.crossVectors(this.tempZ, this.tempX).normalize();
      }
      this.basisMat.makeBasis(this.tempX, this.tempY, this.tempZ);
      this.craftModel.group.quaternion.setFromRotationMatrix(this.basisMat);

      // Gentle axial spin cue
      if (state.craft.spinRpm > 0) {
        this.spinAngleRad += (state.craft.spinRpm * Math.PI * 2 * dtSec) / 60;
        this.craftModel.spinner.rotation.x = this.spinAngleRad;
      }

      // Cross-fade craft geometry down smoothly only when deep inside sub-pixel glint territory
      this.craftModel.group.visible = pass.projectedMaxPx >= 1.2;
    }

    this.helpers.updateGlint({
      direction: this.craftDir,
      anchorRadius: ANCHOR_RADIUS,
      projectedMaxPx: pass.projectedMaxPx,
      angularLengthDeg: pass.angularLengthDeg,
      vFovDeg: this.camera.fov,
      viewportHeightPx: viewportH,
      lightingMode: state.lightingMode,
      viewMode: state.viewMode,
    });

    this.camUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();
    this.helpers.updateMoonRuler({
      visible: state.showMoonRuler,
      craftDirection: this.craftDir,
      cameraUp: this.camUp,
      anchorRadius: ANCHOR_RADIUS,
      craftAngularLengthDeg: pass.angularLengthDeg,
      craftAngularDiameterDeg: pass.angularDiameterDeg,
      vFovDeg: this.camera.fov,
      viewportHeightPx: viewportH,
    });

    this.renderer.render(this.scene, this.camera);

    // Project craft position into screen coordinates for off-screen finder arrow
    this.camForward.set(0, 0, -1).applyQuaternion(this.camera.quaternion).normalize();
    this.camRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();

    const dot = Math.max(-1, Math.min(1, this.camForward.dot(this.craftDir)));
    const angleFromCenterDeg = Math.acos(dot) * (180 / Math.PI);

    this.projVec.copy(this.craftDir).multiplyScalar(ANCHOR_RADIUS).project(this.camera);
    const inFront = dot > 0;
    const x = (this.projVec.x * 0.5 + 0.5) * viewportW;
    const y = (-this.projVec.y * 0.5 + 0.5) * viewportH;
    const margin = 12;
    const onScreen =
      inFront &&
      x >= margin &&
      x <= viewportW - margin &&
      y >= margin &&
      y <= viewportH - margin;

    // Direction angle in screen coordinates from center toward craft (works even behind camera!)
    const dx = this.craftDir.dot(this.camRight);
    const dy = -this.craftDir.dot(this.camUp); // screen +Y is down
    const edgeAngleRad = Math.atan2(dy, dx);

    return { x, y, inFront, onScreen, angleFromCenterDeg, edgeAngleRad };
  }

  dispose(): void {
    this.craftModel?.dispose();
    this.sky.dispose();
    this.helpers.dispose();
    this.renderer.dispose();
  }
}
