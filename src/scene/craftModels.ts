import * as THREE from 'three';
import type { CraftConfig, LightingMode } from '../types';

export interface BuiltCraftModel {
  group: THREE.Group;
  spinner: THREE.Group;
  updateLighting: (mode: LightingMode) => void;
  dispose: () => void;
}

/**
 * Generates an O'Neill-style cylinder texture with 3 alternating metallic land
 * strips (subtle ribbed plating + tiny city lights) and 3 giant glass window valleys.
 */
function createCylinderTextures(): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = 1024;
  const h = 512;

  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = w;
  mapCanvas.height = h;
  const ctx = mapCanvas.getContext('2d')!;

  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const eCtx = emCanvas.getContext('2d')!;

  // Base hull
  ctx.fillStyle = '#c4cdd8';
  ctx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  // 3 alternating land / window strips around circumference (horizontal UV wraps around cylinder)
  const bandW = w / 6;
  for (let i = 0; i < 6; i++) {
    const x = i * bandW;
    if (i % 2 === 0) {
      // Metallic exterior shell covering land strip
      const grad = ctx.createLinearGradient(x, 0, x + bandW, 0);
      grad.addColorStop(0, '#9aa6b5');
      grad.addColorStop(0.5, '#d5dde7');
      grad.addColorStop(1, '#94a0af');
      ctx.fillStyle = grad;
      ctx.fillRect(x, 0, bandW, h);

      // Subtle structural ring seams
      ctx.fillStyle = 'rgba(55, 68, 86, 0.25)';
      for (let y = 0; y < h; y += 32) {
        ctx.fillRect(x, y, bandW, 2);
      }
      // Axial rib lines
      ctx.fillRect(x + bandW * 0.25, 0, 1.5, h);
      ctx.fillRect(x + bandW * 0.75, 0, 1.5, h);
    } else {
      // Giant sunlit glass window strip
      const wGrad = ctx.createLinearGradient(x, 0, x + bandW, 0);
      wGrad.addColorStop(0, '#163554');
      wGrad.addColorStop(0.5, '#2b6fa8');
      wGrad.addColorStop(1, '#163554');
      ctx.fillStyle = wGrad;
      ctx.fillRect(x, 0, bandW, h);

      // Mullion grid
      ctx.fillStyle = 'rgba(180, 200, 220, 0.35)';
      for (let y = 0; y < h; y += 24) {
        ctx.fillRect(x, y, bandW, 2);
      }
      for (let sx = 0; sx < bandW; sx += bandW / 4) {
        ctx.fillRect(x + sx, 0, 2, h);
      }

      // Warm city/interior habitation glow in emissive map
      const glowGrad = eCtx.createLinearGradient(x, 0, x + bandW, 0);
      glowGrad.addColorStop(0, '#1e2c3f');
      glowGrad.addColorStop(0.2, '#e6b873');
      glowGrad.addColorStop(0.5, '#fff3d6');
      glowGrad.addColorStop(0.8, '#e6b873');
      glowGrad.addColorStop(1, '#1e2c3f');
      eCtx.fillStyle = glowGrad;
      eCtx.fillRect(x + 6, 36, bandW - 12, h - 72);

      // Mask emissive mullions so light looks architectural
      eCtx.fillStyle = '#09101a';
      for (let y = 0; y < h; y += 24) {
        eCtx.fillRect(x, y, bandW, 3);
      }
      for (let sx = 0; sx < bandW; sx += bandW / 4) {
        eCtx.fillRect(x + sx, 0, 3, h);
      }
    }
  }

  // Reinforced end collars
  ctx.fillStyle = '#7e8b9b';
  ctx.fillRect(0, 0, w, 28);
  ctx.fillRect(0, h - 28, w, 28);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, 32);
  eCtx.fillRect(0, h - 32, w, 32);

  const map = new THREE.CanvasTexture(mapCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = 4;

  return { map, emissiveMap };
}

function createSolarPanelTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#9a5b1e';
  ctx.fillRect(0, 0, 256, 128);
  for (let y = 0; y < 128; y += 16) {
    for (let x = 0; x < 256; x += 16) {
      ctx.fillStyle = (x + y) % 32 === 0 ? '#b67428' : '#854e19';
      ctx.fillRect(x + 1, y + 1, 14, 14);
    }
  }
  ctx.strokeStyle = '#3b240c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 64);
  ctx.lineTo(256, 64);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Builds a parametric 3D spacecraft model in exact **kilometer units**,
 * oriented with its primary length axis along +X (so prograde alignment maps
 * cleanly to the orbital velocity vector).
 */
export function buildCraftModel(config: CraftConfig): BuiltCraftModel {
  const group = new THREE.Group();
  const spinner = new THREE.Group();
  group.add(spinner);

  const L = Math.max(0.005, config.lengthKm);
  const D = Math.max(0.002, config.diameterKm);
  const R = D * 0.5;

  const hullMat = new THREE.MeshStandardMaterial({
    color: '#d4dce6',
    metalness: 0.55,
    roughness: 0.36,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: '#6b7788',
    metalness: 0.72,
    roughness: 0.42,
  });
  const windowEmissiveMats: THREE.MeshStandardMaterial[] = [];

  if (config.shape === 'cylinder') {
    const { map, emissiveMap } = createCylinderTextures();
    const bodyMat = new THREE.MeshStandardMaterial({
      map,
      emissiveMap,
      emissive: new THREE.Color('#ffdca3'),
      emissiveIntensity: 0.15,
      metalness: 0.45,
      roughness: 0.35,
    });
    windowEmissiveMats.push(bodyMat);

    // Main cylinder hull: exact L × D (Three.js CylinderGeometry axis is Y -> rotate Z 90° to align with X)
    const bodyLen = config.mirrors ? L * 0.88 : L * 0.92;
    const capLen = (L - bodyLen) * 0.5;

    const cylGeo = new THREE.CylinderGeometry(R, R, bodyLen, 36, 1, false);
    cylGeo.rotateZ(Math.PI / 2);
    spinner.add(new THREE.Mesh(cylGeo, bodyMat));

    // Hemispherical/flattened end-caps so total length equals exactly L
    const capGeo = new THREE.SphereGeometry(R, 32, 16);
    capGeo.scale(capLen / R, 1, 1);

    const frontCap = new THREE.Mesh(capGeo, hullMat);
    frontCap.position.x = bodyLen * 0.5;
    spinner.add(frontCap);

    const backCap = new THREE.Mesh(capGeo, hullMat);
    backCap.position.x = -bodyLen * 0.5;
    spinner.add(backCap);

    // Axial docking hubs / radiator cones
    const hubGeo = new THREE.CylinderGeometry(R * 0.14, R * 0.24, capLen * 0.95, 16);
    hubGeo.rotateZ(Math.PI / 2);
    const frontHub = new THREE.Mesh(hubGeo, darkMetalMat);
    frontHub.position.x = bodyLen * 0.5 + capLen * 0.55;
    spinner.add(frontHub);

    const backHub = new THREE.Mesh(hubGeo, darkMetalMat);
    backHub.position.x = -(bodyLen * 0.5 + capLen * 0.55);
    spinner.add(backHub);

    // Optional O'Neill solar reflection mirrors (3 hinged panels matching the 3 window bands)
    if (config.mirrors) {
      const mirrorMat = new THREE.MeshStandardMaterial({
        color: '#e5edf7',
        metalness: 0.92,
        roughness: 0.12,
        side: THREE.DoubleSide,
      });
      const panelLen = bodyLen * 0.96;
      const panelW = R * 1.1;
      const panelGeo = new THREE.PlaneGeometry(panelLen, panelW);
      panelGeo.translate(0, panelW * 0.5, 0);

      for (let i = 0; i < 3; i++) {
        const angle = (i * Math.PI * 2) / 3 + Math.PI / 3;
        const hinge = new THREE.Group();
        hinge.rotation.x = angle;
        hinge.position.x = 0;

        const panel = new THREE.Mesh(panelGeo, mirrorMat);
        // Radially-hinged O'Neill mirror panels flared outward along the hull
        panel.position.set(0, R * 1.02, 0);
        panel.rotation.set(-Math.PI * 0.28, 0, 0);
        hinge.add(panel);
        spinner.add(hinge);
      }
    }
  } else if (config.shape === 'torus') {
    const outerD = L;
    const tubeD = Math.min(D, outerD * 0.34);
    const tubeR = tubeD * 0.5;
    const majorR = Math.max(tubeR * 1.5, outerD * 0.5 - tubeR);

    const torusMat = new THREE.MeshStandardMaterial({
      color: '#d8e0ea',
      emissive: new THREE.Color('#ffd99e'),
      emissiveIntensity: 0.08,
      metalness: 0.5,
      roughness: 0.35,
    });
    windowEmissiveMats.push(torusMat);

    // Wheel sits in the Y-Z plane so its rotation axis is X
    const torusGeo = new THREE.TorusGeometry(majorR, tubeR, 20, 64);
    torusGeo.rotateY(Math.PI / 2);
    spinner.add(new THREE.Mesh(torusGeo, torusMat));

    // Inner bright skylight ring accent
    const glowRingGeo = new THREE.TorusGeometry(majorR - tubeR * 0.72, tubeR * 0.22, 10, 48);
    glowRingGeo.rotateY(Math.PI / 2);
    const glowRingMat = new THREE.MeshStandardMaterial({
      color: '#5fa4db',
      emissive: new THREE.Color('#ffebc2'),
      emissiveIntensity: 0.25,
      metalness: 0.3,
      roughness: 0.25,
    });
    windowEmissiveMats.push(glowRingMat);
    spinner.add(new THREE.Mesh(glowRingGeo, glowRingMat));

    // 6 structural spokes + central hub
    const spokeGeo = new THREE.CylinderGeometry(tubeR * 0.22, tubeR * 0.22, majorR * 2, 10);
    for (let i = 0; i < 3; i++) {
      const spoke = new THREE.Mesh(spokeGeo, darkMetalMat);
      spoke.rotation.x = (i * Math.PI) / 3;
      spinner.add(spoke);
    }

    const hubGeo = new THREE.CylinderGeometry(tubeR * 1.15, tubeR * 1.15, tubeD * 2.2, 20);
    hubGeo.rotateZ(Math.PI / 2);
    spinner.add(new THREE.Mesh(hubGeo, hullMat));
  } else if (config.shape === 'truss') {
    const solarTex = createSolarPanelTexture();
    const solarMat = new THREE.MeshStandardMaterial({
      map: solarTex,
      metalness: 0.65,
      roughness: 0.28,
      side: THREE.DoubleSide,
    });

    // Main integrated truss backbone along X (exact span = L)
    const trussGeo = new THREE.BoxGeometry(L, D * 0.06, D * 0.06);
    spinner.add(new THREE.Mesh(trussGeo, darkMetalMat));

    // Central pressurized habitat modules perpendicular to truss (along Z)
    const modGeo = new THREE.CylinderGeometry(D * 0.075, D * 0.075, D * 0.56, 16);
    modGeo.rotateX(Math.PI / 2);
    const modMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      emissive: new THREE.Color('#ffe0a8'),
      emissiveIntensity: 0.1,
      metalness: 0.45,
      roughness: 0.35,
    });
    windowEmissiveMats.push(modMat);
    spinner.add(new THREE.Mesh(modGeo, modMat));

    // Cross lab module
    const labGeo = new THREE.CylinderGeometry(D * 0.055, D * 0.055, L * 0.38, 12);
    labGeo.rotateZ(Math.PI / 2);
    const lab = new THREE.Mesh(labGeo, hullMat);
    lab.position.set(0, 0, D * 0.08);
    spinner.add(lab);

    // 4 pairs of twin solar array wings spanning exact cross-width D
    const wingW = L * 0.11;
    const wingL = D * 0.42;
    const wingGeo = new THREE.BoxGeometry(wingW, wingL, Math.max(0.0005, D * 0.005));
    const offsets = [-0.42, -0.28, 0.28, 0.42];
    for (const frac of offsets) {
      const topWing = new THREE.Mesh(wingGeo, solarMat);
      topWing.position.set(L * frac, D * 0.27, 0);
      spinner.add(topWing);

      const botWing = new THREE.Mesh(wingGeo, solarMat);
      botWing.position.set(L * frac, -D * 0.27, 0);
      spinner.add(botWing);
    }

    // White radiator panels
    const radGeo = new THREE.BoxGeometry(L * 0.07, D * 0.22, Math.max(0.0005, D * 0.004));
    for (const frac of [-0.14, 0.14]) {
      const rad = new THREE.Mesh(radGeo, hullMat);
      rad.position.set(L * frac, 0, -D * 0.18);
      spinner.add(rad);
    }
  } else {
    // Sphere habitat / station (exact diameter = max(L, D))
    const sphereD = Math.max(L, D);
    const sphereR = sphereD * 0.5;
    const sphereGeo = new THREE.SphereGeometry(sphereR, 36, 24);
    const sphereMat = new THREE.MeshStandardMaterial({
      color: '#cfd8e3',
      metalness: 0.55,
      roughness: 0.34,
    });
    spinner.add(new THREE.Mesh(sphereGeo, sphereMat));

    // Equatorial illuminated viewport band
    const beltGeo = new THREE.TorusGeometry(sphereR * 0.995, sphereR * 0.045, 12, 48);
    beltGeo.rotateY(Math.PI / 2);
    const beltMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      emissive: new THREE.Color('#ffe5b4'),
      emissiveIntensity: 0.28,
      metalness: 0.4,
      roughness: 0.25,
    });
    windowEmissiveMats.push(beltMat);
    spinner.add(new THREE.Mesh(beltGeo, beltMat));

    // Polar docking hubs
    const capGeo = new THREE.CylinderGeometry(sphereR * 0.16, sphereR * 0.28, sphereR * 0.2, 20);
    capGeo.rotateZ(Math.PI / 2);
    const capA = new THREE.Mesh(capGeo, darkMetalMat);
    capA.position.x = sphereR * 0.96;
    spinner.add(capA);
    const capB = new THREE.Mesh(capGeo, darkMetalMat);
    capB.position.x = -sphereR * 0.96;
    spinner.add(capB);
  }

  const updateLighting = (mode: LightingMode) => {
    if (mode === 'sunlit') {
      hullMat.color.set('#d8e0ea');
      for (const m of windowEmissiveMats) {
        m.emissiveIntensity = 0.14;
      }
    } else if (mode === 'twilight') {
      hullMat.color.set('#f0d8c0');
      for (const m of windowEmissiveMats) {
        m.emissiveIntensity = 0.55;
      }
    } else {
      hullMat.color.set('#748296');
      for (const m of windowEmissiveMats) {
        m.emissiveIntensity = 1.15;
      }
    }
  };

  const dispose = () => {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m instanceof THREE.MeshStandardMaterial) {
            m.map?.dispose();
            m.emissiveMap?.dispose();
          }
          m.dispose();
        });
      }
    });
  };

  return { group, spinner, updateLighting, dispose };
}
