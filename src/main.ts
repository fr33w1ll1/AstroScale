import './styles/main.css';
import { ArCameraController } from './ar/ArCameraController';
import { OrientationController } from './controls/OrientationController';
import {
  CRAFT_PRESETS,
  LANDMARKS,
  PLAYBACK_SPEEDS,
  ZOOM_LEVELS,
  createInitialState,
  getSmartLandmarksForSize,
} from './data/presets';
import { computeOrbitPassState, focalLengthToVFovDeg } from './physics/orbit';
import { ScaleCompareView } from './scaleCompare/ScaleCompareView';
import { SkyRenderer, type CraftScreenProjection } from './scene/SkyRenderer';
import type { AppState, ViewMode } from './types';
import { HudController } from './ui/HudController';

function bootstrap(): void {
  const appRoot = document.getElementById('app')!;
  const state: AppState = createInitialState();

  // Viewport layers: AR rear camera -> 3D WebGL sky canvas -> 2D 1:1 ground scale canvas
  const viewport = document.createElement('div');
  viewport.className = 'viewport';

  const arVideo = document.createElement('video');
  arVideo.className = 'ar-video';
  arVideo.setAttribute('playsinline', '');
  arVideo.setAttribute('muted', '');
  arVideo.setAttribute('autoplay', '');

  const skyCanvas = document.createElement('canvas');
  skyCanvas.className = 'sky-canvas';

  const scaleCanvas = document.createElement('canvas');
  scaleCanvas.className = 'scale-canvas';

  viewport.append(arVideo, skyCanvas, scaleCanvas);
  appRoot.appendChild(viewport);

  const skyRenderer = new SkyRenderer(skyCanvas);
  const arCamera = new ArCameraController(arVideo);
  const scaleView = new ScaleCompareView(scaleCanvas, (landmarkId) => {
    const lm = LANDMARKS.find((l) => l.id === landmarkId);
    if (lm) hud.showToast(`Zoomed to ${lm.name} (${lm.subtitle})`, 1800);
  });

  const getBaseVerticalFov = (): number => {
    const aspect = Math.max(0.25, window.innerWidth / Math.max(1, window.innerHeight));
    if (state.viewMode === 'ar') {
      return state.camera.useManualArFov
        ? state.camera.manualArFovDeg
        : focalLengthToVFovDeg(state.camera.arFocalLengthMm, aspect);
    }
    return state.camera.baseFovDeg;
  };

  const getEffectiveVerticalFov = (): number => {
    return Math.max(0.6, Math.min(100, getBaseVerticalFov() / Math.max(1, state.camera.zoomFactor)));
  };

  const stepZoom = (direction: 1 | -1) => {
    const idx = ZOOM_LEVELS.indexOf(state.camera.zoomFactor as (typeof ZOOM_LEVELS)[number]);
    const currentIdx = idx === -1 ? 0 : idx;
    const nextIdx = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, currentIdx + direction));
    if (nextIdx !== currentIdx) {
      state.camera.zoomFactor = ZOOM_LEVELS[nextIdx];
      hud.syncUI(state);
      hud.showToast(`${state.camera.zoomFactor}× magnification`, 1000);
    }
  };

  let pinchAccum = 1;
  const orientation = new OrientationController(
    skyCanvas,
    getEffectiveVerticalFov,
    (ratio) => {
      pinchAccum *= ratio;
      if (pinchAccum > 1.32) {
        pinchAccum = 1;
        stepZoom(1);
      } else if (pinchAccum < 0.76) {
        pinchAccum = 1;
        stepZoom(-1);
      }
    },
    (deltaY) => {
      if (deltaY < -10) stepZoom(1);
      else if (deltaY > 10) stepZoom(-1);
    },
  );

  const recenterOnCraft = (instant = false) => {
    const pass = computeOrbitPassState(
      state.orbit,
      state.craft,
      getEffectiveVerticalFov(),
      window.innerHeight,
    );
    orientation.lookAtDirection(pass.direction, instant);
  };

  const handleViewModeChange = async (mode: ViewMode) => {
    if (mode === state.viewMode) return;
    const prevMode = state.viewMode;
    state.viewMode = mode;

    if (mode === 'ar') {
      const status = await arCamera.start();
      if (status !== 'ok') {
        const msg =
          status === 'insecure'
            ? 'AR camera needs HTTPS on smartphones — run npm run dev:https'
            : status === 'denied'
              ? 'Camera permission denied — showing sky overlay without feed'
              : 'No rear camera detected — showing AR overlay on dark sky';
        hud.showToast(msg, 3800);
      } else {
        hud.showToast('AR live — use Camera tab to match your lens FOV', 2600);
      }
    } else if (prevMode === 'ar') {
      arCamera.stop();
    }

    const isScale2d = mode === 'scale2d';
    skyCanvas.classList.toggle('hidden', isScale2d);
    scaleCanvas.classList.toggle('active', isScale2d);
    if (isScale2d) {
      scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
    }

    hud.syncUI(state);
  };

  const hud = new HudController(appRoot, state, {
    onViewModeChange: handleViewModeChange,
    onToggleGyro: async () => {
      if (state.camera.gyroEnabled) {
        orientation.disableGyro();
        state.camera.gyroEnabled = false;
        hud.showToast('Drag mode — swipe to look around', 1600);
      } else {
        const status = await orientation.enableGyro();
        if (status === 'ok') {
          state.camera.gyroEnabled = true;
          hud.showToast('Gyro active — tilt phone up toward the sky', 2200);
          window.setTimeout(() => {
            if (state.camera.gyroEnabled && !orientation.hasGyroSignal()) {
              hud.showToast('No motion sensor detected — drag still works', 2400);
            }
          }, 1200);
        } else {
          state.camera.gyroEnabled = false;
          hud.showToast(
            status === 'denied' ? 'Motion permission denied' : 'Gyroscope unavailable on this device',
            2200,
          );
        }
      }
      hud.syncUI(state);
    },
    onToggleMoonRuler: () => {
      state.showMoonRuler = !state.showMoonRuler;
      hud.syncUI(state);
      hud.showToast(state.showMoonRuler ? '0.52° Moon ruler ON' : 'Moon ruler OFF', 1100);
    },
    onToggleAngleGrid: () => {
      state.showAngleGrid = !state.showAngleGrid;
      hud.syncUI(state);
    },
    onCycleZoom: () => {
      const idx = ZOOM_LEVELS.indexOf(state.camera.zoomFactor as (typeof ZOOM_LEVELS)[number]);
      state.camera.zoomFactor = ZOOM_LEVELS[(idx + 1) % ZOOM_LEVELS.length];
      hud.syncUI(state);
    },
    onSetZoom: (z) => {
      state.camera.zoomFactor = z;
      hud.syncUI(state);
    },
    onRecenter: () => {
      if (state.camera.gyroEnabled) {
        hud.showToast('Turn off Gyro to auto-recenter, or follow arrow', 1800);
        return;
      }
      recenterOnCraft(false);
    },
    onTogglePlay: () => {
      state.playing = !state.playing;
      hud.syncUI(state);
    },
    onCycleSpeed: () => {
      const idx = PLAYBACK_SPEEDS.indexOf(state.playbackSpeed as (typeof PLAYBACK_SPEEDS)[number]);
      state.playbackSpeed = PLAYBACK_SPEEDS[(idx + 1) % PLAYBACK_SPEEDS.length];
      hud.syncUI(state);
    },
    onScrubPass: (progress) => {
      state.orbit.passProgress = progress;
      state.playing = false;
      hud.syncUI(state);
    },
    onSelectPreset: (presetId) => {
      const preset = CRAFT_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      state.craft = { ...preset.craft };
      state.orbit = {
        ...state.orbit,
        ...preset.orbit,
      };
      state.camera.zoomFactor = 1;
      state.selectedLandmarks = getSmartLandmarksForSize(state.craft.lengthKm * 1000);
      if (state.viewMode === 'scale2d') {
        scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
      } else if (!state.camera.gyroEnabled) {
        recenterOnCraft(false);
      }
      hud.syncUI(state);
      hud.showToast(preset.shortLabel, 1400);
    },
    onUpdateCraft: (patch) => {
      state.craft = { ...state.craft, ...patch };
      if (state.viewMode === 'scale2d') {
        scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
      }
      hud.syncUI(state);
    },
    onUpdateOrbit: (patch) => {
      state.orbit = { ...state.orbit, ...patch };
      hud.syncUI(state);
    },
    onUpdateCamera: (patch) => {
      state.camera = { ...state.camera, ...patch };
      hud.syncUI(state);
    },
    onSetLighting: (mode) => {
      state.lightingMode = mode;
      hud.syncUI(state);
    },
    onToggleLandmark: (id) => {
      if (state.selectedLandmarks.includes(id)) {
        state.selectedLandmarks = state.selectedLandmarks.filter((x) => x !== id);
      } else {
        state.selectedLandmarks = [...state.selectedLandmarks, id];
      }
      hud.syncUI(state);
    },
    onSmartMatchLandmarks: () => {
      state.selectedLandmarks = getSmartLandmarksForSize(state.craft.lengthKm * 1000);
      scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
      hud.syncUI(state);
    },
    onAllLandmarks: () => {
      state.selectedLandmarks = LANDMARKS.map((l) => l.id);
      scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
      hud.syncUI(state);
    },
    onFitScaleCraft: () => {
      scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
    },
    onFlipScaleOrientation: () => {
      state.scaleOrientation = state.scaleOrientation === 'horizontal' ? 'vertical' : 'horizontal';
      scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
      hud.syncUI(state);
    },
    onDrawerOpenChange: (open) => {
      state.drawerOpen = open;
      hud.syncUI(state);
    },
    onTabChange: (tab) => {
      state.activeTab = tab;
      hud.syncUI(state);
    },
  });

  const handleResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    skyRenderer.resize(w, h);
    scaleView.resize(w, h);
    if (state.viewMode === 'scale2d') {
      scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);
    }
  };
  window.addEventListener('resize', handleResize);
  handleResize();

  // Aim immediately at the O'Neill Cylinder passing overhead at launch
  recenterOnCraft(true);
  scaleView.fitCraft(state.craft, state.scaleOrientation, state.selectedLandmarks);

  let lastTime = performance.now();
  let rafId = 0;

  const animate = (now: number) => {
    rafId = requestAnimationFrame(animate);
    const dtSec = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const vFovDeg = getEffectiveVerticalFov();

    const pass = computeOrbitPassState(state.orbit, state.craft, vFovDeg, vh);

    if (state.playing && state.viewMode !== 'scale2d') {
      const progressDelta = (dtSec * state.playbackSpeed * 2) / Math.max(10, pass.passDurationSec);
      state.orbit.passProgress += progressDelta;
      if (state.orbit.passProgress > 1) state.orbit.passProgress = -1;
      hud.syncUI(state);
    }

    let proj: CraftScreenProjection | null = null;
    if (state.viewMode === 'scale2d') {
      scaleView.render(state.craft, state.scaleOrientation, state.selectedLandmarks);
    } else {
      skyRenderer.setVerticalFov(vFovDeg);
      const quat = orientation.update(dtSec);
      proj = skyRenderer.render(state, pass, quat, dtSec, vw, vh);
    }

    hud.updateTelemetry(pass, proj, vFovDeg);
  };

  rafId = requestAnimationFrame(animate);

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(rafId);
    window.removeEventListener('resize', handleResize);
    arCamera.stop();
    orientation.dispose();
    skyRenderer.dispose();
    scaleView.dispose();
  });
}

bootstrap();
