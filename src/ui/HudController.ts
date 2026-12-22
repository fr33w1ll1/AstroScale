import { CRAFT_PRESETS, LANDMARKS, ZOOM_LEVELS, getSmartLandmarksForSize } from '../data/presets';
import {
  compassLabel,
  formatAngle,
  formatDistanceKm,
  formatDuration,
  formatMeters,
  formatMoonRatio,
} from '../physics/orbit';
import type { CraftScreenProjection } from '../scene/SkyRenderer';
import type {
  AppState,
  AttitudeMode,
  CraftShape,
  DrawerTab,
  LightingMode,
  OrbitPassState,
  ViewMode,
} from '../types';

export interface HudCallbacks {
  onViewModeChange: (mode: ViewMode) => void;
  onToggleGyro: () => void;
  onToggleMoonRuler: () => void;
  onToggleAngleGrid: () => void;
  onCycleZoom: () => void;
  onSetZoom: (zoom: number) => void;
  onRecenter: () => void;
  onTogglePlay: () => void;
  onCycleSpeed: () => void;
  onScrubPass: (progress: number) => void;
  onSelectPreset: (presetId: string) => void;
  onUpdateCraft: (patch: Partial<AppState['craft']>) => void;
  onUpdateOrbit: (patch: Partial<AppState['orbit']>) => void;
  onUpdateCamera: (patch: Partial<AppState['camera']>) => void;
  onSetLighting: (mode: LightingMode) => void;
  onToggleLandmark: (id: string) => void;
  onSmartMatchLandmarks: () => void;
  onAllLandmarks: () => void;
  onFitScaleCraft: () => void;
  onFlipScaleOrientation: () => void;
  onDrawerOpenChange: (open: boolean) => void;
  onTabChange: (tab: DrawerTab) => void;
}

const ALT_MIN = 150;
const ALT_MAX = 36000;

function altToSlider(altKm: number): number {
  const clamped = Math.max(ALT_MIN, Math.min(ALT_MAX, altKm));
  return Math.round(((Math.log(clamped) - Math.log(ALT_MIN)) / (Math.log(ALT_MAX) - Math.log(ALT_MIN))) * 1000);
}

function sliderToAlt(val: number): number {
  const t = Math.max(0, Math.min(1, val / 1000));
  const alt = Math.exp(Math.log(ALT_MIN) + t * (Math.log(ALT_MAX) - Math.log(ALT_MIN)));
  if (alt < 1000) return Math.round(alt / 5) * 5;
  if (alt < 10000) return Math.round(alt / 50) * 50;
  return Math.round(alt / 250) * 250;
}

export class HudController {
  private root: HTMLElement;
  private cb: HudCallbacks;
  private state: AppState;
  private dimUnit: 'km' | 'm' = 'km';

  private elTelemetryPill!: HTMLButtonElement;
  private elCraftTitle!: HTMLSpanElement;
  private elAltChip!: HTMLSpanElement;
  private elStats!: HTMLDivElement;
  private elModeBtns!: NodeListOf<HTMLButtonElement>;
  private elFinder!: HTMLButtonElement;
  private elFinderChevron!: HTMLSpanElement;
  private elFinderDist!: HTMLSpanElement;
  private elQuickRail!: HTMLDivElement;
  private elBtnGyro!: HTMLButtonElement;
  private elBtnMoon!: HTMLButtonElement;
  private elBtnGrid!: HTMLButtonElement;
  private elBtnZoom!: HTMLButtonElement;
  private elZoomLabel!: HTMLSpanElement;
  private elBottomBar!: HTMLDivElement;
  private elPlayBtn!: HTMLButtonElement;
  private elSpeedBtn!: HTMLButtonElement;
  private elPassScrubber!: HTMLInputElement;
  private elPassMeta!: HTMLSpanElement;
  private elScaleBar!: HTMLDivElement;
  private elScaleChips!: HTMLDivElement;
  private elRatioSummary!: HTMLDivElement;
  private elFlipBtn!: HTMLButtonElement;
  private elBackdrop!: HTMLDivElement;
  private elDrawer!: HTMLDivElement;
  private elDrawerBody!: HTMLDivElement;
  private elTabBtns!: NodeListOf<HTMLButtonElement>;
  private elToast!: HTMLDivElement;
  private toastTimer = 0;
  private lastStatsHtml = '';
  private lastPassMetaText = '';

  constructor(container: HTMLElement, initialState: AppState, callbacks: HudCallbacks) {
    this.root = container;
    this.state = initialState;
    this.cb = callbacks;
    this.dimUnit = initialState.craft.lengthKm < 1 ? 'm' : 'km';

    this.buildDom();
    this.bindEvents();
    this.syncUI(initialState);
    this.renderDrawerContent();
  }

  private buildDom(): void {
    const hud = document.createElement('div');
    hud.className = 'hud';
    hud.innerHTML = `
      <div class="top-stack">
        <button class="telemetry-pill" id="as-telemetry" type="button" title="Tap to recenter on spacecraft">
          <div class="telemetry-row">
            <span class="craft-title"><span class="brand-dot"></span><span id="as-craft-name">O'Neill Cylinder</span></span>
            <span class="alt-chip" id="as-alt-chip">500 km LEO</span>
          </div>
          <div class="telemetry-stats" id="as-stats"></div>
        </button>
        <div class="mode-bar" role="tablist" aria-label="View mode">
          <button class="mode-btn" data-mode="day" type="button">Day</button>
          <button class="mode-btn" data-mode="night" type="button">Night</button>
          <button class="mode-btn" data-mode="ar" type="button">AR</button>
          <button class="mode-btn" data-mode="scale2d" type="button">Scale 2D</button>
        </div>
      </div>

      <button class="finder-arrow" id="as-finder" type="button" aria-label="Point toward spacecraft">
        <span class="finder-chevron" id="as-finder-chev">▲</span>
        <span id="as-finder-dist">28°</span>
      </button>

      <div class="quick-rail" id="as-quick-rail">
        <button class="rail-btn" id="as-btn-gyro" type="button" title="Toggle phone gyroscope">
          <span class="rail-icon">◎</span>
          <span class="rail-label">Drag</span>
        </button>
        <button class="rail-btn" id="as-btn-moon" type="button" title="Toggle 0.52° Moon scale ruler">
          <span class="rail-icon">◐</span>
          <span class="rail-label">Moon</span>
        </button>
        <button class="rail-btn" id="as-btn-grid" type="button" title="Toggle altitude-angle grid">
          <span class="rail-icon">#</span>
          <span class="rail-label">Grid</span>
        </button>
        <button class="rail-btn" id="as-btn-zoom" type="button" title="Cycle binocular zoom">
          <span class="rail-icon" id="as-zoom-label">1×</span>
          <span class="rail-label">Zoom</span>
        </button>
      </div>

      <div class="bottom-bar" id="as-bottom-bar">
        <button class="circle-btn" id="as-btn-play" type="button" title="Play/pause orbital pass">▶</button>
        <button class="speed-btn" id="as-btn-speed" type="button" title="Playback speed">10×</button>
        <div class="scrubber-wrap">
          <input id="as-scrubber" type="range" min="-1000" max="1000" value="0" aria-label="Orbital pass progress" />
          <div class="scrubber-labels">
            <span>Rise</span>
            <span id="as-pass-meta">Peak 90°</span>
            <span>Set</span>
          </div>
        </div>
        <button class="circle-btn" id="as-btn-settings" type="button" title="Configure craft, orbit, and AR">⚙</button>
      </div>

      <div class="scale-bar hidden" id="as-scale-bar">
        <div class="scale-chips" id="as-scale-chips"></div>
        <div class="scale-actions">
          <div class="ratio-summary" id="as-ratio-summary"></div>
          <button class="mini-btn" id="as-btn-smart" type="button">Match</button>
          <button class="mini-btn" id="as-btn-all" type="button">All</button>
          <button class="mini-btn" id="as-btn-flip" type="button">Flip H</button>
          <button class="mini-btn" id="as-btn-fit" type="button">Fit</button>
          <button class="mini-btn" id="as-btn-scale-cfg" type="button">⚙</button>
        </div>
      </div>

      <div class="drawer-backdrop" id="as-backdrop"></div>
      <div class="drawer" id="as-drawer" role="dialog" aria-label="AstroScale settings">
        <div class="drawer-header">
          <div class="drawer-tabs">
            <button class="tab-btn" data-tab="craft" type="button">Craft</button>
            <button class="tab-btn" data-tab="orbit" type="button">Orbit &amp; Sky</button>
            <button class="tab-btn" data-tab="camera" type="button">Camera &amp; AR</button>
          </div>
          <button class="close-btn" id="as-drawer-close" type="button" aria-label="Close settings">×</button>
        </div>
        <div class="drawer-body" id="as-drawer-body"></div>
      </div>

      <div class="toast" id="as-toast" role="status"></div>
    `;
    this.root.appendChild(hud);

    this.elTelemetryPill = hud.querySelector('#as-telemetry')!;
    this.elCraftTitle = hud.querySelector('#as-craft-name')!;
    this.elAltChip = hud.querySelector('#as-alt-chip')!;
    this.elStats = hud.querySelector('#as-stats')!;
    this.elModeBtns = hud.querySelectorAll('.mode-btn');
    this.elFinder = hud.querySelector('#as-finder')!;
    this.elFinderChevron = hud.querySelector('#as-finder-chev')!;
    this.elFinderDist = hud.querySelector('#as-finder-dist')!;
    this.elQuickRail = hud.querySelector('#as-quick-rail')!;
    this.elBtnGyro = hud.querySelector('#as-btn-gyro')!;
    this.elBtnMoon = hud.querySelector('#as-btn-moon')!;
    this.elBtnGrid = hud.querySelector('#as-btn-grid')!;
    this.elBtnZoom = hud.querySelector('#as-btn-zoom')!;
    this.elZoomLabel = hud.querySelector('#as-zoom-label')!;
    this.elBottomBar = hud.querySelector('#as-bottom-bar')!;
    this.elPlayBtn = hud.querySelector('#as-btn-play')!;
    this.elSpeedBtn = hud.querySelector('#as-btn-speed')!;
    this.elPassScrubber = hud.querySelector('#as-scrubber')!;
    this.elPassMeta = hud.querySelector('#as-pass-meta')!;
    this.elScaleBar = hud.querySelector('#as-scale-bar')!;
    this.elScaleChips = hud.querySelector('#as-scale-chips')!;
    this.elRatioSummary = hud.querySelector('#as-ratio-summary')!;
    this.elFlipBtn = hud.querySelector('#as-btn-flip')!;
    this.elBackdrop = hud.querySelector('#as-backdrop')!;
    this.elDrawer = hud.querySelector('#as-drawer')!;
    this.elDrawerBody = hud.querySelector('#as-drawer-body')!;
    this.elTabBtns = hud.querySelectorAll('.tab-btn');
    this.elToast = hud.querySelector('#as-toast')!;

    // Populate landmark chips once
    this.elScaleChips.innerHTML = LANDMARKS.map(
      (l) => `<button class="chip-btn" data-landmark="${l.id}" type="button">${l.shortName}</button>`,
    ).join('');
  }

  private bindEvents(): void {
    this.elTelemetryPill.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('.point-light-badge')) {
        this.cb.onSetZoom(15);
        return;
      }
      if (this.state.viewMode === 'scale2d') {
        this.cb.onFitScaleCraft();
      } else {
        this.cb.onRecenter();
      }
    });

    this.elModeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode as ViewMode;
        this.cb.onViewModeChange(mode);
      });
    });

    this.elFinder.addEventListener('click', () => this.cb.onRecenter());
    this.elBtnGyro.addEventListener('click', () => this.cb.onToggleGyro());
    this.elBtnMoon.addEventListener('click', () => this.cb.onToggleMoonRuler());
    this.elBtnGrid.addEventListener('click', () => this.cb.onToggleAngleGrid());
    this.elBtnZoom.addEventListener('click', () => this.cb.onCycleZoom());

    this.elPlayBtn.addEventListener('click', () => this.cb.onTogglePlay());
    this.elSpeedBtn.addEventListener('click', () => this.cb.onCycleSpeed());
    this.elPassScrubber.addEventListener('input', () => {
      this.cb.onScrubPass(Number(this.elPassScrubber.value) / 1000);
    });

    this.root.querySelector('#as-btn-settings')!.addEventListener('click', () => {
      this.cb.onDrawerOpenChange(!this.state.drawerOpen);
    });
    this.root.querySelector('#as-btn-scale-cfg')!.addEventListener('click', () => {
      this.cb.onTabChange('craft');
      this.cb.onDrawerOpenChange(true);
    });
    this.root.querySelector('#as-drawer-close')!.addEventListener('click', () => {
      this.cb.onDrawerOpenChange(false);
    });
    this.elBackdrop.addEventListener('click', () => this.cb.onDrawerOpenChange(false));

    this.elTabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onTabChange(btn.dataset.tab as DrawerTab);
      });
    });

    this.elScaleChips.querySelectorAll<HTMLButtonElement>('.chip-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.cb.onToggleLandmark(btn.dataset.landmark!);
      });
    });
    this.root.querySelector('#as-btn-smart')!.addEventListener('click', () => this.cb.onSmartMatchLandmarks());
    this.root.querySelector('#as-btn-all')!.addEventListener('click', () => this.cb.onAllLandmarks());
    this.elFlipBtn.addEventListener('click', () => this.cb.onFlipScaleOrientation());
    this.root.querySelector('#as-btn-fit')!.addEventListener('click', () => this.cb.onFitScaleCraft());
  }

  showToast(message: string, durationMs = 2800): void {
    this.elToast.textContent = message;
    this.elToast.classList.add('visible');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.elToast.classList.remove('visible');
    }, durationMs);
  }

  syncUI(state: AppState): void {
    const prevTab = this.state.activeTab;
    const prevPreset = this.state.craft.presetId;
    const prevDrawer = this.state.drawerOpen;
    this.state = state;

    const isScale2d = state.viewMode === 'scale2d';
    this.elCraftTitle.textContent = state.craft.name;
    const orbitLabel = state.orbit.orbitType === 'flyby' ? 'Swing-By' : 'LEO';
    const altText =
      state.orbit.altitudeKm >= 35000
        ? `${formatDistanceKm(state.orbit.altitudeKm)} GEO`
        : `${formatDistanceKm(state.orbit.altitudeKm)} ${orbitLabel}`;
    this.elAltChip.textContent = isScale2d ? '1:1 Ground Scale' : altText;

    this.elModeBtns.forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === state.viewMode);
    });

    this.elQuickRail.classList.toggle('hidden', isScale2d);
    this.elBottomBar.classList.toggle('hidden', isScale2d);
    this.elScaleBar.classList.toggle('hidden', !isScale2d);

    this.elBtnGyro.classList.toggle('active', state.camera.gyroEnabled);
    this.elBtnGyro.querySelector('.rail-label')!.textContent = state.camera.gyroEnabled ? 'Gyro' : 'Drag';
    this.elBtnMoon.classList.toggle('active', state.showMoonRuler);
    this.elBtnGrid.classList.toggle('active', state.showAngleGrid);
    this.elBtnZoom.classList.toggle('active', state.camera.zoomFactor > 1);
    this.elZoomLabel.textContent = `${state.camera.zoomFactor}×`;

    this.elPlayBtn.textContent = state.playing ? '❚❚' : '▶';
    this.elPlayBtn.classList.toggle('active', state.playing);
    this.elSpeedBtn.textContent = `${state.playbackSpeed}×`;
    this.elPassScrubber.value = String(Math.round(state.orbit.passProgress * 1000));

    this.elFlipBtn.textContent = state.scaleOrientation === 'horizontal' ? 'Flip V' : 'Flip H';
    this.elScaleChips.querySelectorAll<HTMLButtonElement>('.chip-btn').forEach((btn) => {
      btn.classList.toggle('active', state.selectedLandmarks.includes(btn.dataset.landmark!));
    });

    this.updateScaleRatioSummary();

    this.elDrawer.classList.toggle('open', state.drawerOpen);
    this.elBackdrop.classList.toggle('open', state.drawerOpen);
    this.elTabBtns.forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === state.activeTab);
    });

    if (prevTab !== state.activeTab || prevPreset !== state.craft.presetId || (state.drawerOpen && !prevDrawer)) {
      this.renderDrawerContent();
    }
  }

  private updateScaleRatioSummary(): void {
    const lengthM = this.state.craft.lengthKm * 1000;
    const refs = [
      { label: 'Mt. Everest', h: 8849 },
      { label: 'Eiffel', h: 330 },
      { label: 'Starship', h: 121 },
      { label: 'Human', h: 1.8 },
    ];
    const parts = refs
      .filter((r) => lengthM / r.h >= 0.4 && lengthM / r.h <= 10000)
      .slice(0, 3)
      .map((r) => {
        const ratio = lengthM / r.h;
        return `${ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)}× ${r.label}`;
      });
    this.elRatioSummary.textContent = `${formatMeters(lengthM)} = ${parts.join(' · ') || `${(lengthM / 1.8).toFixed(0)}× Human`}`;
  }

  updateTelemetry(pass: OrbitPassState, proj: CraftScreenProjection | null, vFovDeg: number): void {
    if (this.state.viewMode === 'scale2d') {
      const lengthM = this.state.craft.lengthKm * 1000;
      const diamM = this.state.craft.diameterKm * 1000;
      const nextStats = `
        <strong>${formatMeters(lengthM)} × ${formatMeters(diamM)}</strong>
        <span class="stat-sep">·</span>
        <span>Drag to pan · Scroll/pinch to zoom · Tap pins</span>
      `;
      if (nextStats !== this.lastStatsHtml) {
        this.lastStatsHtml = nextStats;
        this.elStats.innerHTML = nextStats;
      }
      this.elFinder.classList.remove('visible');
      return;
    }

    const angLen = formatAngle(pass.angularLengthDeg);
    const angWid = formatAngle(pass.angularDiameterDeg);
    const moonStr = formatMoonRatio(pass.moonRatio);
    const rangeStr = formatDistanceKm(pass.slantRangeKm);
    const elevStr = `${Math.round(pass.elevationDeg)}° ${compassLabel(pass.azimuthDeg)}`;

    const badge = pass.isPointLight
      ? `<span class="point-light-badge" title="Tap to zoom 15×">• Point light · 15×</span>`
      : '';

    const nextStats = `
      <strong>${angLen} × ${angWid}</strong>
      <span class="stat-sep">·</span>
      <span>${moonStr}</span>
      <span class="stat-sep">·</span>
      <span>${rangeStr}</span>
      <span class="stat-sep">·</span>
      <span>${elevStr}</span>
      ${badge}
    `;
    if (nextStats !== this.lastStatsHtml) {
      this.lastStatsHtml = nextStats;
      this.elStats.innerHTML = nextStats;
    }

    const nextPassMeta =
      `Peak ${Math.round(this.state.orbit.peakElevationDeg)}° · ${formatDuration(pass.passDurationSec)} · ${pass.speedKmS.toFixed(1)} km/s`;
    if (nextPassMeta !== this.lastPassMetaText) {
      this.lastPassMetaText = nextPassMeta;
      this.elPassMeta.textContent = nextPassMeta;
    }

    // Update off-screen finder arrow position & angle
    if (!proj || proj.onScreen || this.state.drawerOpen) {
      this.elFinder.classList.remove('visible');
      return;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cx = vw * 0.5;
    const cy = vh * 0.5;
    const cos = Math.cos(proj.edgeAngleRad);
    const sin = Math.sin(proj.edgeAngleRad);

    const padX = Math.min(vw * 0.42, cx - 64);
    const padTop = 132;
    const padBottom = 104;
    const maxYUp = cy - padTop;
    const maxYDown = vh - padBottom - cy;

    let t = Infinity;
    if (Math.abs(cos) > 1e-4) t = Math.min(t, padX / Math.abs(cos));
    if (sin < -1e-4) t = Math.min(t, maxYUp / -sin);
    if (sin > 1e-4) t = Math.min(t, maxYDown / sin);

    const fx = cx + cos * t;
    const fy = cy + sin * t;
    this.elFinder.style.left = `${fx}px`;
    this.elFinder.style.top = `${fy}px`;
    const deg = (proj.edgeAngleRad * 180) / Math.PI + 90;
    this.elFinderChevron.style.transform = `rotate(${deg}deg)`;
    this.elFinderDist.textContent = `${Math.round(proj.angleFromCenterDeg)}°`;
    this.elFinder.classList.add('visible');

    // Keep zoom label crisp if camera FOV changed via pinch
    if (this.state.camera.zoomFactor === 1) {
      this.elBtnZoom.title = `Vertical FOV ${vFovDeg.toFixed(1)}°`;
    }
  }

  private renderDrawerContent(): void {
    const body = this.elDrawerBody;
    const tab = this.state.activeTab;

    if (tab === 'craft') {
      const unitFactor = this.dimUnit === 'km' ? 1 : 1000;
      const lenVal = Number((this.state.craft.lengthKm * unitFactor).toFixed(this.dimUnit === 'km' ? 3 : 1));
      const diaVal = Number((this.state.craft.diameterKm * unitFactor).toFixed(this.dimUnit === 'km' ? 3 : 1));

      body.innerHTML = `
        <div>
          <div class="section-label">Iconic Presets</div>
          <div class="preset-grid">
            ${CRAFT_PRESETS.map(
              (p) => `
              <button class="preset-card ${p.id === this.state.craft.presetId ? 'active' : ''}" data-preset="${p.id}" type="button">
                <span class="preset-name">${p.shortLabel}</span>
                <span class="preset-sub">${formatMeters(p.craft.lengthKm * 1000)} × ${formatMeters(p.craft.diameterKm * 1000)}</span>
              </button>
            `,
            ).join('')}
          </div>
        </div>

        <div>
          <div class="section-label">Shape</div>
          <div class="segmented">
            ${(['cylinder', 'torus', 'truss', 'sphere'] as CraftShape[])
              .map(
                (s) =>
                  `<button class="seg-btn ${this.state.craft.shape === s ? 'active' : ''}" data-shape="${s}" type="button">${s.charAt(0).toUpperCase() + s.slice(1)}</button>`,
              )
              .join('')}
          </div>
        </div>

        <div>
          <div class="control-row" style="margin-bottom:6px">
            <span class="section-label" style="margin:0">Dimensions</span>
            <div class="segmented" style="width:96px">
              <button class="seg-btn ${this.dimUnit === 'km' ? 'active' : ''}" data-unit="km" type="button">km</button>
              <button class="seg-btn ${this.dimUnit === 'm' ? 'active' : ''}" data-unit="m" type="button">m</button>
            </div>
          </div>
          <div class="input-pair">
            <div class="field">
              <label>${this.state.craft.shape === 'torus' ? 'Outer Ø' : this.state.craft.shape === 'sphere' ? 'Diameter' : 'Length'} (${this.dimUnit})</label>
              <input id="as-in-len" type="number" step="any" min="0.001" value="${lenVal}" />
            </div>
            <div class="field">
              <label>${this.state.craft.shape === 'torus' ? 'Tube Ø' : 'Diameter / Width'} (${this.dimUnit})</label>
              <input id="as-in-dia" type="number" step="any" min="0.001" value="${diaVal}" />
            </div>
          </div>
        </div>

        <div>
          <div class="section-label">Attitude</div>
          <div class="segmented">
            ${(['prograde', 'broadside', 'endon'] as AttitudeMode[])
              .map(
                (a) =>
                  `<button class="seg-btn ${this.state.craft.attitude === a ? 'active' : ''}" data-att="${a}" type="button">${a === 'endon' ? 'End-On' : a.charAt(0).toUpperCase() + a.slice(1)}</button>`,
              )
              .join('')}
          </div>
        </div>

        ${
          this.state.craft.shape === 'cylinder'
            ? `<div class="control-row">
                <label>O'Neill Reflection Mirrors</label>
                <button class="mini-btn ${this.state.craft.mirrors ? 'active' : ''}" id="as-toggle-mirrors" type="button">
                  ${this.state.craft.mirrors ? 'ON' : 'OFF'}
                </button>
              </div>`
            : ''
        }
      `;

      body.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
        b.addEventListener('click', () => {
          const p = CRAFT_PRESETS.find((x) => x.id === b.dataset.preset);
          if (p) this.dimUnit = p.craft.lengthKm < 1 ? 'm' : 'km';
          this.cb.onSelectPreset(b.dataset.preset!);
        });
      });

      body.querySelectorAll<HTMLButtonElement>('[data-shape]').forEach((b) => {
        b.addEventListener('click', () => {
          this.cb.onUpdateCraft({ presetId: 'custom', shape: b.dataset.shape as CraftShape });
          this.renderDrawerContent();
        });
      });

      body.querySelectorAll<HTMLButtonElement>('[data-unit]').forEach((b) => {
        b.addEventListener('click', () => {
          this.dimUnit = b.dataset.unit as 'km' | 'm';
          this.renderDrawerContent();
        });
      });

      const lenInput = body.querySelector<HTMLInputElement>('#as-in-len')!;
      const diaInput = body.querySelector<HTMLInputElement>('#as-in-dia')!;
      lenInput.addEventListener('change', () => {
        const v = Number(lenInput.value);
        if (Number.isFinite(v) && v > 0) {
          const km = this.dimUnit === 'km' ? v : v / 1000;
          this.cb.onUpdateCraft({ presetId: 'custom', name: 'Custom Craft', lengthKm: Math.max(0.002, Math.min(200, km)) });
        }
      });
      diaInput.addEventListener('change', () => {
        const v = Number(diaInput.value);
        if (Number.isFinite(v) && v > 0) {
          const km = this.dimUnit === 'km' ? v : v / 1000;
          this.cb.onUpdateCraft({ presetId: 'custom', name: 'Custom Craft', diameterKm: Math.max(0.001, Math.min(100, km)) });
        }
      });

      body.querySelectorAll<HTMLButtonElement>('[data-att]').forEach((b) => {
        b.addEventListener('click', () => {
          this.cb.onUpdateCraft({ attitude: b.dataset.att as AttitudeMode });
          this.renderDrawerContent();
        });
      });

      const mirrorBtn = body.querySelector<HTMLButtonElement>('#as-toggle-mirrors');
      mirrorBtn?.addEventListener('click', () => {
        this.cb.onUpdateCraft({ mirrors: !this.state.craft.mirrors });
        this.renderDrawerContent();
      });
    } else if (tab === 'orbit') {
      const altChips = [200, 400, 500, 1000, 2000, 35786];
      body.innerHTML = `
        <div>
          <div class="control-row">
            <label>Perigee / Orbit Altitude</label>
            <span class="control-val" id="as-val-alt">${formatDistanceKm(this.state.orbit.altitudeKm)}</span>
          </div>
          <input class="range-full" id="as-rng-alt" type="range" min="0" max="1000" value="${altToSlider(this.state.orbit.altitudeKm)}" />
          <div class="quick-alt-chips" style="margin-top:6px">
            ${altChips
              .map(
                (a) =>
                  `<button class="chip-btn ${Math.abs(this.state.orbit.altitudeKm - a) < 5 ? 'active' : ''}" data-alt="${a}" type="button">${a === 35786 ? 'GEO' : `${a} km`}</button>`,
              )
              .join('')}
          </div>
        </div>

        <div>
          <div class="control-row">
            <label>Peak Elevation</label>
            <span class="control-val" id="as-val-peak">${Math.round(this.state.orbit.peakElevationDeg)}°</span>
          </div>
          <input class="range-full" id="as-rng-peak" type="range" min="15" max="90" value="${Math.round(this.state.orbit.peakElevationDeg)}" />
        </div>

        <div>
          <div class="section-label">Trajectory Type</div>
          <div class="segmented">
            <button class="seg-btn ${this.state.orbit.orbitType === 'circular' ? 'active' : ''}" data-otype="circular" type="button">Circular Orbit</button>
            <button class="seg-btn ${this.state.orbit.orbitType === 'flyby' ? 'active' : ''}" data-otype="flyby" type="button">Hyperbolic Swing-By</button>
          </div>
        </div>

        <div>
          <div class="section-label">Spacecraft Lighting</div>
          <div class="segmented">
            ${(['sunlit', 'twilight', 'shadow'] as LightingMode[])
              .map(
                (m) =>
                  `<button class="seg-btn ${this.state.lightingMode === m ? 'active' : ''}" data-light="${m}" type="button">${m.charAt(0).toUpperCase() + m.slice(1)}</button>`,
              )
              .join('')}
          </div>
        </div>

        <div class="note-box">
          Curved-Earth slant range is calculated exactly using R<sub>⊕</sub> = 6,371 km. At 500 km altitude,
          the craft sits <strong>2,573 km</strong> away on the horizon and swells to <strong>500 km</strong> directly overhead.
        </div>
      `;

      const altRng = body.querySelector<HTMLInputElement>('#as-rng-alt')!;
      const altVal = body.querySelector<HTMLSpanElement>('#as-val-alt')!;
      altRng.addEventListener('input', () => {
        const km = sliderToAlt(Number(altRng.value));
        altVal.textContent = formatDistanceKm(km);
        this.cb.onUpdateOrbit({ altitudeKm: km });
      });

      body.querySelectorAll<HTMLButtonElement>('[data-alt]').forEach((b) => {
        b.addEventListener('click', () => {
          const km = Number(b.dataset.alt);
          this.cb.onUpdateOrbit({ altitudeKm: km });
          this.renderDrawerContent();
        });
      });

      const peakRng = body.querySelector<HTMLInputElement>('#as-rng-peak')!;
      const peakVal = body.querySelector<HTMLSpanElement>('#as-val-peak')!;
      peakRng.addEventListener('input', () => {
        const deg = Number(peakRng.value);
        peakVal.textContent = `${deg}°`;
        this.cb.onUpdateOrbit({ peakElevationDeg: deg });
      });

      body.querySelectorAll<HTMLButtonElement>('[data-otype]').forEach((b) => {
        b.addEventListener('click', () => {
          this.cb.onUpdateOrbit({ orbitType: b.dataset.otype as 'circular' | 'flyby' });
          this.renderDrawerContent();
        });
      });

      body.querySelectorAll<HTMLButtonElement>('[data-light]').forEach((b) => {
        b.addEventListener('click', () => {
          this.cb.onSetLighting(b.dataset.light as LightingMode);
          this.renderDrawerContent();
        });
      });
    } else {
      body.innerHTML = `
        <div>
          <div class="section-label">AR Camera Lens Calibration (35mm equiv.)</div>
          <div class="segmented" style="margin-bottom:8px">
            ${[24, 26, 28]
              .map(
                (mm) =>
                  `<button class="seg-btn ${!this.state.camera.useManualArFov && this.state.camera.arFocalLengthMm === mm ? 'active' : ''}" data-mm="${mm}" type="button">${mm}mm</button>`,
              )
              .join('')}
            <button class="seg-btn ${this.state.camera.useManualArFov ? 'active' : ''}" id="as-mm-manual" type="button">Manual</button>
          </div>
          <div class="control-row">
            <label>Manual AR Vertical FOV</label>
            <span class="control-val" id="as-val-arfov">${this.state.camera.manualArFovDeg.toFixed(1)}°</span>
          </div>
          <input class="range-full" id="as-rng-arfov" type="range" min="35" max="90" step="0.5" value="${this.state.camera.manualArFovDeg}" />
        </div>

        <div>
          <div class="control-row">
            <label>AR Sky Track Rotation</label>
            <span class="control-val" id="as-val-az">${Math.round(this.state.orbit.azimuthOffsetDeg)}°</span>
          </div>
          <input class="range-full" id="as-rng-az" type="range" min="-180" max="180" value="${Math.round(this.state.orbit.azimuthOffsetDeg)}" />
        </div>

        <div>
          <div class="section-label">Binocular Magnification</div>
          <div class="segmented">
            ${ZOOM_LEVELS.map(
              (z) =>
                `<button class="seg-btn ${this.state.camera.zoomFactor === z ? 'active' : ''}" data-zoom="${z}" type="button">${z}×</button>`,
            ).join('')}
          </div>
        </div>

        <button class="action-btn" id="as-btn-recenter" type="button">Recenter View on Spacecraft</button>

        <div class="note-box">
          <strong>Phone AR Tip:</strong> Smartphone browsers require <strong>HTTPS</strong> for Gyroscope and Rear Camera access.
          Run <code>npm run dev:https</code> to test live AR over local Wi-Fi. Toggle the <strong>Moon Ruler</strong> in AR to verify FOV matches the real Moon!
        </div>
      `;

      body.querySelectorAll<HTMLButtonElement>('[data-mm]').forEach((b) => {
        b.addEventListener('click', () => {
          this.cb.onUpdateCamera({ useManualArFov: false, arFocalLengthMm: Number(b.dataset.mm) });
          this.renderDrawerContent();
        });
      });
      body.querySelector<HTMLButtonElement>('#as-mm-manual')!.addEventListener('click', () => {
        this.cb.onUpdateCamera({ useManualArFov: true });
        this.renderDrawerContent();
      });
      const fovRng = body.querySelector<HTMLInputElement>('#as-rng-arfov')!;
      const fovVal = body.querySelector<HTMLSpanElement>('#as-val-arfov')!;
      fovRng.addEventListener('input', () => {
        const deg = Number(fovRng.value);
        fovVal.textContent = `${deg.toFixed(1)}°`;
        this.cb.onUpdateCamera({ useManualArFov: true, manualArFovDeg: deg });
      });

      const azRng = body.querySelector<HTMLInputElement>('#as-rng-az')!;
      const azVal = body.querySelector<HTMLSpanElement>('#as-val-az')!;
      azRng.addEventListener('input', () => {
        const deg = Number(azRng.value);
        azVal.textContent = `${deg}°`;
        this.cb.onUpdateOrbit({ azimuthOffsetDeg: deg });
      });

      body.querySelectorAll<HTMLButtonElement>('[data-zoom]').forEach((b) => {
        b.addEventListener('click', () => {
          this.cb.onSetZoom(Number(b.dataset.zoom));
          this.renderDrawerContent();
        });
      });

      body.querySelector<HTMLButtonElement>('#as-btn-recenter')!.addEventListener('click', () => {
        this.cb.onRecenter();
        this.cb.onDrawerOpenChange(false);
      });
    }
  }
}

export { getSmartLandmarksForSize };
