import * as THREE from 'three';
import { MOON_ANGULAR_DIAMETER_DEG } from '../physics/orbit';
import type { LightingMode, ViewMode } from '../types';

const DEG_TO_RAD = Math.PI / 180;

function createGlintTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.14, 'rgba(235, 246, 255, 0.95)');
  grad.addColorStop(0.32, 'rgba(186, 230, 253, 0.35)');
  grad.addColorStop(0.65, 'rgba(125, 211, 252, 0.06)');
  grad.addColorStop(1, 'rgba(125, 211, 252, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Subtle diffraction spikes for crisp satellite glint readability
  ctx.save();
  ctx.translate(c, c);
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillRect(-c * 0.65, -0.8, c * 1.3, 1.6);
  ctx.fillRect(-0.8, -c * 0.65, 1.6, c * 1.3);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createMoonRulerTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  const r = size * 0.38;

  // Translucent ghost Moon disk
  const grad = ctx.createRadialGradient(c - r * 0.18, c - r * 0.12, r * 0.08, c, c, r);
  grad.addColorStop(0, 'rgba(248, 250, 252, 0.72)');
  grad.addColorStop(0.75, 'rgba(203, 213, 225, 0.56)');
  grad.addColorStop(1, 'rgba(148, 163, 184, 0.45)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();

  // Subtle maria
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = 'rgba(71, 85, 105, 0.28)';
  ctx.beginPath();
  ctx.ellipse(c - r * 0.25, c - r * 0.15, r * 0.25, r * 0.18, 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(c + r * 0.2, c + r * 0.12, r * 0.2, r * 0.14, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Crisp cyan caliper ring so it stands out on Day, Night, and AR sky
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
  ctx.lineWidth = 5;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.arc(c, c, r + 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Small horizontal diameter ticks
  ctx.strokeStyle = 'rgba(224, 242, 254, 0.95)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(c - r - 18, c);
  ctx.lineTo(c - r + 2, c);
  ctx.moveTo(c + r - 2, c);
  ctx.lineTo(c + r + 18, c);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface OpticalHelpers {
  glintSprite: THREE.Sprite;
  moonRulerSprite: THREE.Sprite;
  updateGlint: (params: {
    direction: THREE.Vector3;
    anchorRadius: number;
    projectedMaxPx: number;
    angularLengthDeg: number;
    vFovDeg: number;
    viewportHeightPx: number;
    lightingMode: LightingMode;
    viewMode: ViewMode;
  }) => void;
  updateMoonRuler: (params: {
    visible: boolean;
    craftDirection: THREE.Vector3;
    cameraUp: THREE.Vector3;
    anchorRadius: number;
    craftAngularLengthDeg: number;
    craftAngularDiameterDeg: number;
    vFovDeg: number;
    viewportHeightPx: number;
  }) => void;
  dispose: () => void;
}

export function createOpticalHelpers(): OpticalHelpers {
  const glintMat = new THREE.SpriteMaterial({
    map: createGlintTexture(),
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
  const glintSprite = new THREE.Sprite(glintMat);
  glintSprite.renderOrder = 20;

  const moonMat = new THREE.SpriteMaterial({
    map: createMoonRulerTexture(),
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
  });
  const moonRulerSprite = new THREE.Sprite(moonMat);
  moonRulerSprite.renderOrder = 15;

  const tempRight = new THREE.Vector3();
  const tempOffset = new THREE.Vector3();

  const updateGlint: OpticalHelpers['updateGlint'] = ({
    direction,
    anchorRadius,
    projectedMaxPx,
    angularLengthDeg,
    vFovDeg,
    viewportHeightPx,
    lightingMode,
    viewMode,
  }) => {
    // Smooth cross-fade: invisible above 7px, full crisp point light below 2.5px
    const fade = Math.max(0, Math.min(1, (7.0 - projectedMaxPx) / 4.5));
    if (fade <= 0.01) {
      glintSprite.visible = false;
      return;
    }

    glintSprite.visible = true;
    glintSprite.position.copy(direction).multiplyScalar(anchorRadius);

    // Base brightness from lighting & sky contrast
    let brightness = 1.0;
    if (lightingMode === 'twilight') brightness = 0.85;
    if (lightingMode === 'shadow') brightness = 0.48;
    if (viewMode === 'day') brightness *= 0.8;

    // Slight apparent magnitude boost based on angular size so larger sub-pixel crafts gleam brighter
    const sizeBoost = Math.max(0.75, Math.min(1.55, Math.pow(angularLengthDeg / 0.012, 0.25)));
    const targetPx = 18 * sizeBoost + (lightingMode === 'sunlit' ? 4 : 0);

    // Convert desired screen pixels to world size at anchorRadius
    const worldPerPx =
      (2 * anchorRadius * Math.tan((vFovDeg * 0.5) * DEG_TO_RAD)) / Math.max(1, viewportHeightPx);
    const s = targetPx * worldPerPx;
    glintSprite.scale.set(s, s, 1);

    glintMat.opacity = Math.min(1, fade * brightness);
    glintMat.color.set(lightingMode === 'twilight' ? '#ffe5c2' : '#f8fcff');
  };

  const updateMoonRuler: OpticalHelpers['updateMoonRuler'] = ({
    visible,
    craftDirection,
    cameraUp,
    anchorRadius,
    craftAngularLengthDeg,
    craftAngularDiameterDeg,
    vFovDeg,
    viewportHeightPx,
  }) => {
    moonRulerSprite.visible = visible;
    if (!visible) return;

    // Exact 0.518° Moon diameter on the anchor sky sphere
    const moonRadiusWorld =
      anchorRadius * Math.tan((MOON_ANGULAR_DIAMETER_DEG * 0.5) * DEG_TO_RAD);
    const moonDiameterWorld = moonRadiusWorld * 2;
    // Disk occupies 76% of texture (r = 0.38 * size)
    const spriteSize = moonDiameterWorld / 0.76;
    moonRulerSprite.scale.set(spriteSize, spriteSize, 1);

    // Place ruler cleanly below/beside the craft so it never overlaps the hull
    const maxCraftHalfAng = Math.max(craftAngularLengthDeg, craftAngularDiameterDeg) * 0.5;
    const minVisibleGapDeg = (18 / Math.max(1, viewportHeightPx)) * vFovDeg;
    const offsetDeg = Math.min(
      14,
      Math.max(MOON_ANGULAR_DIAMETER_DEG * 1.15, maxCraftHalfAng * 0.65 + MOON_ANGULAR_DIAMETER_DEG * 0.9, minVisibleGapDeg),
    );

    // Offset downward in camera screen space (perpendicular to craftDirection)
    tempRight.crossVectors(craftDirection, cameraUp);
    if (tempRight.lengthSq() < 1e-6) tempRight.set(1, 0, 0);
    tempRight.normalize();
    tempOffset.crossVectors(tempRight, craftDirection).normalize(); // camera-down-ish relative to craft

    const offsetAngle = offsetDeg * DEG_TO_RAD;
    const posDir = craftDirection
      .clone()
      .multiplyScalar(Math.cos(offsetAngle))
      .addScaledVector(tempOffset, -Math.sin(offsetAngle))
      .normalize();

    moonRulerSprite.position.copy(posDir).multiplyScalar(anchorRadius * 0.985);
  };

  const dispose = () => {
    glintMat.map?.dispose();
    glintMat.dispose();
    moonMat.map?.dispose();
    moonMat.dispose();
  };

  return { glintSprite, moonRulerSprite, updateGlint, updateMoonRuler, dispose };
}
