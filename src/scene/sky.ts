import * as THREE from 'three';
import { MOON_ANGULAR_DIAMETER_DEG, SUN_ANGULAR_DIAMETER_DEG } from '../physics/orbit';
import type { ViewMode } from '../types';

const SKY_RADIUS = 18000;
const DEG_TO_RAD = Math.PI / 180;

export interface SkySystem {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  moonDirection: THREE.Vector3;
  updateMode: (mode: ViewMode, showAngleGrid: boolean, zoomFactor?: number) => void;
  dispose: () => void;
}

function createTextSprite(text: string, color: string, size = 1100): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.font = '700 56px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = color;
  ctx.fillText(text, 256, 64);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(size * 4, size, 1);
  return sprite;
}

function createMoonTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const cy = size / 2;
  const r = size * 0.44;

  // Outer soft atmospheric glow
  const glow = ctx.createRadialGradient(cx, cy, r * 0.88, cx, cy, size * 0.5);
  glow.addColorStop(0, 'rgba(235, 241, 255, 0.35)');
  glow.addColorStop(1, 'rgba(235, 241, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // Moon disk clipped
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  const baseGrad = ctx.createRadialGradient(cx - r * 0.2, cy - r * 0.15, r * 0.1, cx, cy, r);
  baseGrad.addColorStop(0, '#f4f6fa');
  baseGrad.addColorStop(0.75, '#d5dae3');
  baseGrad.addColorStop(1, '#aeb5c2');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle maria patches (deterministic)
  const maria: Array<[number, number, number, number]> = [
    [-0.28, -0.18, 0.24, 0.18],
    [0.12, -0.22, 0.2, 0.14],
    [0.24, 0.08, 0.19, 0.16],
    [-0.14, 0.12, 0.17, 0.13],
    [-0.36, 0.06, 0.16, 0.11],
    [0.02, -0.02, 0.14, 0.12],
  ];
  for (const [ox, oy, rx, ry] of maria) {
    const gx = cx + ox * r;
    const gy = cy + oy * r;
    const mGrad = ctx.createRadialGradient(gx, gy, 1, gx, gy, Math.max(rx, ry) * r);
    mGrad.addColorStop(0, 'rgba(95, 102, 118, 0.36)');
    mGrad.addColorStop(1, 'rgba(95, 102, 118, 0)');
    ctx.fillStyle = mGrad;
    ctx.beginPath();
    ctx.ellipse(gx, gy, rx * r, ry * r, 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Tiny crisp craters
  const craters: Array<[number, number, number]> = [
    [-0.08, 0.46, 0.055],
    [-0.3, -0.05, 0.04],
    [0.32, -0.28, 0.035],
    [0.05, 0.25, 0.03],
    [-0.45, -0.2, 0.025],
    [0.18, 0.38, 0.028],
    [-0.18, -0.45, 0.024],
    [0.42, -0.04, 0.03],
  ];
  for (const [ox, oy, cr] of craters) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.beginPath();
    ctx.arc(cx + ox * r, cy + oy * r, cr * r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(85, 92, 108, 0.22)';
    ctx.beginPath();
    ctx.arc(cx + ox * r + 1.2, cy + oy * r + 1.2, cr * r * 0.72, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSunGlowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const cx = size / 2;
  const grad = ctx.createRadialGradient(cx, cx, 1, cx, cx, cx);
  grad.addColorStop(0, 'rgba(255, 252, 235, 1.0)');
  grad.addColorStop(0.14, 'rgba(255, 240, 195, 0.85)');
  grad.addColorStop(0.35, 'rgba(255, 224, 150, 0.22)');
  grad.addColorStop(1, 'rgba(255, 200, 120, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildDayDome(sunDirection: THREE.Vector3): THREE.Mesh {
  const geo = new THREE.SphereGeometry(SKY_RADIUS, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uZenithColor: { value: new THREE.Color('#134e9c') },
      uMidSkyColor: { value: new THREE.Color('#3b82d6') },
      uHorizonColor: { value: new THREE.Color('#c8e1f5') },
      uGroundColor: { value: new THREE.Color('#253142') },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, -1.0, 1.0);
        vec3 sky;
        if (elev >= 0.0) {
          float t1 = pow(elev, 0.42);
          float t2 = pow(elev, 1.15);
          sky = mix(uHorizonColor, uMidSkyColor, t1);
          sky = mix(sky, uZenithColor, t2);
        } else {
          sky = mix(uHorizonColor * 0.42, uGroundColor, clamp(-elev * 5.0, 0.0, 1.0));
        }

        float sunCos = max(dot(dir, normalize(uSunDir)), 0.0);
        float mieHalo = pow(sunCos, 16.0) * 0.24 + pow(sunCos, 128.0) * 0.35;
        vec3 sunTint = vec3(1.0, 0.94, 0.8);
        sky += sunTint * mieHalo * smoothstep(-0.08, 0.1, elev);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

function buildNightDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(SKY_RADIUS, 40, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color('#02050d') },
      uMidColor: { value: new THREE.Color('#060d1f') },
      uHorizonColor: { value: new THREE.Color('#13213d') },
      uGroundColor: { value: new THREE.Color('#03050a') },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      varying vec3 vDir;

      void main() {
        float e = clamp(vDir.y, -1.0, 1.0);
        vec3 col;
        if (e >= 0.0) {
          col = mix(uHorizonColor, uMidColor, pow(e, 0.38));
          col = mix(col, uZenithColor, pow(e, 1.1));
        } else {
          col = mix(uHorizonColor * 0.28, uGroundColor, clamp(-e * 6.0, 0.0, 1.0));
        }
        // Subtle tilted Milky Way glow band
        vec3 galNormal = normalize(vec3(0.45, 0.72, -0.52));
        float band = exp(-pow(dot(normalize(vDir), galNormal) * 6.5, 2.0));
        col += vec3(0.055, 0.075, 0.13) * band * smoothstep(0.0, 0.25, e);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

function buildStarfield(): THREE.Points {
  // Deterministic PRNG for a stable, crisp fixed-epoch equatorial starfield
  let seed = 20261222;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const starCount = 2600;
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const galNormal = new THREE.Vector3(0.45, 0.72, -0.52).normalize();
  const v = new THREE.Vector3();

  for (let i = 0; i < starCount; i++) {
    // Bias 35% of stars slightly closer to the Milky Way band
    let u: number;
    let w: number;
    if (i < starCount * 0.35) {
      const phi = rand() * Math.PI * 2;
      const lat = (rand() - 0.5) * 0.38;
      v.set(Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi));
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), galNormal);
      v.applyQuaternion(q);
      if (v.y < -0.04) v.y = Math.abs(v.y);
    } else {
      u = rand() * Math.PI * 2;
      w = rand() * 1.05 - 0.05; // mostly above horizon
      const s = Math.sqrt(Math.max(0, 1 - w * w));
      v.set(s * Math.cos(u), w, s * Math.sin(u));
    }

    const r = SKY_RADIUS * 0.92;
    positions[i * 3] = v.x * r;
    positions[i * 3 + 1] = v.y * r;
    positions[i * 3 + 2] = v.z * r;

    // Power-law brightness + realistic B-V temperature tint
    const brightness = 0.25 + Math.pow(rand(), 3.2) * 0.75;
    const temp = rand();
    let cr = 1.0;
    let cg = 1.0;
    let cb = 1.0;
    if (temp < 0.2) {
      cr = 0.78;
      cg = 0.88;
      cb = 1.0; // blue-white
    } else if (temp > 0.82) {
      cr = 1.0;
      cg = 0.84;
      cb = 0.68; // warm amber
    }
    colors[i * 3] = cr * brightness;
    colors[i * 3 + 1] = cg * brightness;
    colors[i * 3 + 2] = cb * brightness;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.PointsMaterial({
    size: 2.3,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
  });

  return new THREE.Points(geo, mat);
}

function buildHorizonSilhouette(): THREE.Group {
  const group = new THREE.Group();
  const radius = SKY_RADIUS * 0.85;
  const segments = 180;
  const verts: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    // Gentle distant ridge silhouette, never exceeding ~1.2 deg so true 0 deg horizon remains obvious
    const ridge =
      0.004 +
      0.007 * Math.sin(a * 5 + 0.6) +
      0.004 * Math.sin(a * 11 + 2.1) +
      0.002 * Math.cos(a * 23);
    const topY = Math.max(-0.001, ridge) * radius;
    const botY = -0.35 * radius;
    verts.push(x, topY, z, x, botY, z);
    if (i < segments) {
      const k = i * 2;
      indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshBasicMaterial({
    color: '#0d1526',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.92,
  });
  const mesh = new THREE.Mesh(geo, mat);
  group.add(mesh);

  // Subtle glowing 0 deg horizon line
  const linePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 128; i++) {
    const a = (i / 128) * Math.PI * 2;
    linePts.push(new THREE.Vector3(Math.cos(a) * radius * 0.995, 0, Math.sin(a) * radius * 0.995));
  }
  const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
  const lineMat = new THREE.LineBasicMaterial({
    color: '#93c5fd',
    transparent: true,
    opacity: 0.28,
  });
  group.add(new THREE.Line(lineGeo, lineMat));

  return group;
}

function buildAngleGrid(): { group: THREE.Group; labels: THREE.Group } {
  const group = new THREE.Group();
  const labels = new THREE.Group();
  const radius = SKY_RADIUS * 0.8;
  const lineMat = new THREE.LineBasicMaterial({
    color: '#7dd3fc',
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const accentMat = new THREE.LineBasicMaterial({
    color: '#e0f2fe',
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });

  // Elevation circles: 0°, 15°, 30°, 60°
  const elevations = [0, 15, 30, 60];
  for (const el of elevations) {
    const phi = el * DEG_TO_RAD;
    const r = Math.cos(phi) * radius;
    const y = Math.sin(phi) * radius;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    group.add(new THREE.Line(geo, el === 0 ? accentMat : lineMat));

    if (el > 0) {
      const lbl = createTextSprite(`${el}°`, 'rgba(186, 230, 253, 0.85)', 620);
      lbl.position.set(r * 0.96, y + 360, -r * 0.26);
      labels.add(lbl);
    }
  }

  // Cardinal meridians (N-S and E-W arcs)
  const azimuths = [0, 90, 180, 270];
  for (const az of azimuths) {
    const azRad = az * DEG_TO_RAD;
    const pts: THREE.Vector3[] = [];
    for (let el = 0; el <= 90; el += 2) {
      const phi = el * DEG_TO_RAD;
      const r = Math.cos(phi) * radius;
      pts.push(new THREE.Vector3(Math.sin(azRad) * r, Math.sin(phi) * radius, -Math.cos(azRad) * r));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    group.add(new THREE.Line(geo, lineMat));
  }

  // Cardinal labels slightly above horizon
  const cardinals: Array<[string, number]> = [
    ['N', 0],
    ['E', 90],
    ['S', 180],
    ['W', 270],
  ];
  for (const [label, az] of cardinals) {
    const azRad = az * DEG_TO_RAD;
    const sprite = createTextSprite(label, '#bae6fd', 900);
    sprite.position.set(Math.sin(azRad) * radius * 0.97, 820, -Math.cos(azRad) * radius * 0.97);
    labels.add(sprite);
  }

  const zenithLbl = createTextSprite('ZENITH 90°', 'rgba(224, 242, 254, 0.78)', 580);
  zenithLbl.position.set(0, radius * 0.95, 1950);
  labels.add(zenithLbl);

  group.add(labels);
  return { group, labels };
}

export function createSkySystem(): SkySystem {
  const group = new THREE.Group();

  // Fixed dramatic Sun position: West-Southwest, 36° elevation (rakes cleanly across overhead passes)
  const sunEl = 36 * DEG_TO_RAD;
  const sunAz = 232 * DEG_TO_RAD;
  const sunDirection = new THREE.Vector3(
    Math.cos(sunEl) * Math.sin(sunAz),
    Math.sin(sunEl),
    -Math.cos(sunEl) * Math.cos(sunAz),
  ).normalize();

  // Fixed Full Moon position in Night sky: East-Southeast, 42° elevation
  const moonEl = 42 * DEG_TO_RAD;
  const moonAz = 128 * DEG_TO_RAD;
  const moonDirection = new THREE.Vector3(
    Math.cos(moonEl) * Math.sin(moonAz),
    Math.sin(moonEl),
    -Math.cos(moonEl) * Math.cos(moonAz),
  ).normalize();

  const dayDome = buildDayDome(sunDirection);
  const nightDome = buildNightDome();
  const stars = buildStarfield();
  const horizon = buildHorizonSilhouette();
  const angleGridBundle = buildAngleGrid();
  const angleGrid = angleGridBundle.group;
  const angleGridLabels = angleGridBundle.labels;

  // Exact 0.533° Sun disc + soft solar corona
  const sunDist = SKY_RADIUS * 0.9;
  const sunDiscRadius = sunDist * Math.tan((SUN_ANGULAR_DIAMETER_DEG * 0.5) * DEG_TO_RAD);
  const sunDisc = new THREE.Mesh(
    new THREE.CircleGeometry(sunDiscRadius, 32),
    new THREE.MeshBasicMaterial({ color: '#fffdf2', depthWrite: false }),
  );
  sunDisc.position.copy(sunDirection).multiplyScalar(sunDist);
  sunDisc.lookAt(0, 0, 0);

  const sunGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createSunGlowTexture(),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  sunGlow.position.copy(sunDirection).multiplyScalar(sunDist * 0.99);
  const sunGlowScale = sunDiscRadius * 12;
  sunGlow.scale.set(sunGlowScale, sunGlowScale, 1);

  const dayGroup = new THREE.Group();
  dayGroup.add(dayDome, sunDisc, sunGlow);

  // Exact 0.518° Full Moon sprite in Night sky
  const moonDist = SKY_RADIUS * 0.88;
  const moonDiameterWorld = 2 * moonDist * Math.tan((MOON_ANGULAR_DIAMETER_DEG * 0.5) * DEG_TO_RAD);
  const moonSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: createMoonTexture(),
      transparent: true,
      depthWrite: false,
    }),
  );
  moonSprite.position.copy(moonDirection).multiplyScalar(moonDist);
  // Texture moon disk fills 88% of canvas width (radius = 0.44 * size)
  const moonSpriteSize = moonDiameterWorld / 0.88;
  moonSprite.scale.set(moonSpriteSize, moonSpriteSize, 1);

  const nightGroup = new THREE.Group();
  nightGroup.add(nightDome, stars, moonSprite);

  group.add(dayGroup, nightGroup, horizon, angleGrid);

  const updateMode = (mode: ViewMode, showAngleGrid: boolean, zoomFactor = 1) => {
    dayGroup.visible = mode === 'day';
    nightGroup.visible = mode === 'night';
    horizon.visible = mode === 'day' || mode === 'night';
    angleGrid.visible = showAngleGrid && mode !== 'scale2d';
    angleGridLabels.visible = zoomFactor <= 2;

    const horizonMesh = horizon.children[0] as THREE.Mesh;
    const horizonMat = horizonMesh.material as THREE.MeshBasicMaterial;
    if (mode === 'day') {
      horizonMat.color.set('#1e324b');
      horizonMat.opacity = 0.72;
    } else {
      horizonMat.color.set('#050912');
      horizonMat.opacity = 0.95;
    }
  };

  const dispose = () => {
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if ('map' in m && m.map instanceof THREE.Texture) m.map.dispose();
          m.dispose();
        });
      }
      if (obj instanceof THREE.Sprite) {
        obj.material.map?.dispose();
        obj.material.dispose();
      }
    });
  };

  return { group, sunDirection, moonDirection, updateMode, dispose };
}
