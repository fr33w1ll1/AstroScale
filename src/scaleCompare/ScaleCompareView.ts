import { LANDMARKS } from '../data/presets';
import { formatMeters } from '../physics/orbit';
import type { CraftConfig, LandmarkDef, ScaleOrientation } from '../types';

const MIN_PX_PER_METER = 0.004;
const MAX_PX_PER_METER = 320;

interface PlacedLandmark {
  def: LandmarkDef;
  xCenterM: number;
  widthM: number;
  heightM: number;
}

/**
 * Interactive 1:1 linear-scale 2D ground comparison canvas.
 * Draws the active spacecraft beside Human, Saturn V, Starship + Booster,
 * Great Pyramid of Giza, Eiffel Tower, Uluru, and Mount Everest at
 * mathematically exact relative meter dimensions.
 */
export class ScaleCompareView {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;

  private width = 1;
  private height = 1;
  private dpr = 1;

  // Camera state in world meters
  private centerXM = 0;
  private bottomYM = -40; // slightly below ground line so labels breathe
  private pxPerMeter = 0.025;

  // Interaction state
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastDragX = 0;
  private lastDragY = 0;
  private lastPinchDist = 0;
  private lastPlacedLandmarks: PlacedLandmark[] = [];
  private currentCraft: CraftConfig | null = null;
  private currentOrientation: ScaleOrientation = 'horizontal';
  private currentSelectedIds: string[] = [];

  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onWheelBound: (e: WheelEvent) => void;
  private onTapPin?: (landmarkId: string) => void;
  private pointerDownPos = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement, onTapPin?: (landmarkId: string) => void) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.onTapPin = onTapPin;

    this.onPointerDownBound = this.onPointerDown.bind(this);
    this.onPointerMoveBound = this.onPointerMove.bind(this);
    this.onPointerUpBound = this.onPointerUp.bind(this);
    this.onWheelBound = this.onWheel.bind(this);

    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
  }

  resize(width: number, height: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  private getCraftDimensionsM(craft: CraftConfig, orientation: ScaleOrientation): {
    widthM: number;
    heightM: number;
    hoverM: number;
  } {
    const lengthM = Math.max(1, craft.lengthKm * 1000);
    const diameterM = Math.max(1, craft.diameterKm * 1000);

    if (craft.shape === 'sphere') {
      const d = Math.max(lengthM, diameterM);
      return { widthM: d, heightM: d, hoverM: d * 0.04 };
    }
    if (craft.shape === 'torus') {
      return { widthM: lengthM, heightM: lengthM, hoverM: lengthM * 0.05 };
    }
    if (orientation === 'vertical') {
      return { widthM: diameterM, heightM: lengthM, hoverM: 0 };
    }
    return { widthM: lengthM, heightM: diameterM, hoverM: diameterM * 0.14 };
  }

  private layoutLandmarks(craftW: number, selectedIds: string[]): PlacedLandmark[] {
    const ordered = LANDMARKS.filter((l) => selectedIds.includes(l.id));
    // Place smallest closest to craft origin on the right, largest farther out so tiny pins don't overlap mountains
    const placed: PlacedLandmark[] = [];
    const baseGap = Math.max(craftW * 0.08, 12);
    let cursorX = craftW * 0.5 + baseGap;

    for (const def of ordered) {
      // Ensure wide mountains never crush adjacent rockets visually
      const halfW = def.widthM * 0.5;
      const center = cursorX + halfW;
      placed.push({
        def,
        xCenterM: center,
        widthM: def.widthM,
        heightM: def.heightM,
      });
      const stepGap = Math.max(baseGap * 0.75, def.widthM * 0.16, 10);
      cursorX = center + halfW + stepGap;
    }

    return placed;
  }

  fitCraft(craft: CraftConfig, orientation: ScaleOrientation, selectedIds: string[]): void {
    const { widthM, heightM, hoverM } = this.getCraftDimensionsM(craft, orientation);
    const craftTopM = heightM + hoverM;

    const placed = this.layoutLandmarks(widthM, selectedIds);
    // Include landmarks that are at least 4% of craft size in initial framing (so e.g. Everest shows beside O'Neill!)
    let minX = -widthM * 0.58;
    let maxX = widthM * 0.58;
    let maxY = craftTopM * 1.18;

    for (const p of placed) {
      if (p.heightM >= Math.max(widthM, craftTopM) * 0.04 || placed.length <= 2) {
        maxX = Math.max(maxX, p.xCenterM + p.widthM * 0.56);
        maxY = Math.max(maxY, p.heightM * 1.15);
      }
    }

    const totalW = Math.max(20, maxX - minX);
    const totalH = Math.max(10, maxY);

    const usableW = Math.max(120, this.width * 0.86);
    const usableH = Math.max(160, this.height * 0.58);

    this.pxPerMeter = Math.max(
      MIN_PX_PER_METER,
      Math.min(MAX_PX_PER_METER, Math.min(usableW / totalW, usableH / totalH)),
    );
    this.centerXM = (minX + maxX) * 0.5;
    this.bottomYM = -totalH * 0.22;
    this.lastPlacedLandmarks = placed;
  }

  focusLandmark(landmarkId: string, craft: CraftConfig, orientation: ScaleOrientation, selectedIds: string[]): void {
    const { widthM } = this.getCraftDimensionsM(craft, orientation);
    const placed = this.layoutLandmarks(widthM, selectedIds);
    const target = placed.find((p) => p.def.id === landmarkId);
    if (!target) return;

    const targetSpan = Math.max(target.heightM * 2.2, target.widthM * 1.5, 4);
    const usableH = Math.max(160, this.height * 0.54);
    this.pxPerMeter = Math.max(MIN_PX_PER_METER, Math.min(MAX_PX_PER_METER, usableH / targetSpan));
    this.centerXM = target.xCenterM;
    this.bottomYM = -target.heightM * 0.28;
  }

  private worldToScreenX(xM: number): number {
    return this.width * 0.5 + (xM - this.centerXM) * this.pxPerMeter;
  }

  private worldToScreenY(yM: number): number {
    const groundOffsetPx = this.height * 0.72;
    return groundOffsetPx - (yM - this.bottomYM) * this.pxPerMeter;
  }

  private screenToWorldX(sx: number): number {
    return this.centerXM + (sx - this.width * 0.5) / this.pxPerMeter;
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.pointerDownPos = { x: e.clientX, y: e.clientY };

    if (this.activePointers.size === 1) {
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    } else if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.activePointers.has(e.pointerId)) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) * 0.5;
      if (this.lastPinchDist > 8 && dist > 8) {
        this.zoomAround(midX, dist / this.lastPinchDist);
      }
      this.lastPinchDist = dist;
      return;
    }

    const dx = e.clientX - this.lastDragX;
    const dy = e.clientY - this.lastDragY;
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;

    this.centerXM -= dx / this.pxPerMeter;
    this.bottomYM += dy / this.pxPerMeter;
  }

  private onPointerUp(e: PointerEvent): void {
    const wasSingle = this.activePointers.size === 1;
    this.activePointers.delete(e.pointerId);

    if (wasSingle && this.currentCraft && this.onTapPin) {
      const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (moved < 8) {
        // Check if user tapped a tiny landmark callout pin
        const rect = this.canvas.getBoundingClientRect();
        const tx = e.clientX - rect.left;
        const ty = e.clientY - rect.top;
        const groundY = this.worldToScreenY(0);
        for (let i = 0; i < this.lastPlacedLandmarks.length; i++) {
          const p = this.lastPlacedLandmarks[i];
          const px = this.worldToScreenX(p.xCenterM);
          const hPx = p.heightM * this.pxPerMeter;
          if (hPx < 14 && Math.abs(tx - px) < 42 && Math.abs(ty - (groundY + 26 + (i % 2) * 18)) < 18) {
            this.focusLandmark(p.def.id, this.currentCraft, this.currentOrientation, this.currentSelectedIds);
            this.onTapPin(p.def.id);
            break;
          }
        }
      }
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    this.zoomAround(sx, factor);
  }

  private zoomAround(screenX: number, factor: number): void {
    const worldXBefore = this.screenToWorldX(screenX);
    this.pxPerMeter = Math.max(MIN_PX_PER_METER, Math.min(MAX_PX_PER_METER, this.pxPerMeter * factor));
    const worldXAfter = this.screenToWorldX(screenX);
    this.centerXM += worldXBefore - worldXAfter;
  }

  private chooseNiceStepMeters(targetPx = 90): number {
    const rawM = targetPx / this.pxPerMeter;
    const mag = Math.pow(10, Math.floor(Math.log10(Math.max(0.01, rawM))));
    const norm = rawM / mag;
    if (norm < 1.5) return 1 * mag;
    if (norm < 3.5) return 2 * mag;
    if (norm < 7.5) return 5 * mag;
    return 10 * mag;
  }

  private drawBackgroundAndGrid(ctx: CanvasRenderingContext2D): void {
    const bg = ctx.createLinearGradient(0, 0, 0, this.height);
    bg.addColorStop(0, '#071122');
    bg.addColorStop(0.68, '#10223d');
    bg.addColorStop(1, '#09111d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    const groundY = this.worldToScreenY(0);
    const stepM = this.chooseNiceStepMeters(95);

    // Subtle horizontal height grid lines above ground
    ctx.save();
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textBaseline = 'bottom';

    const maxWorldY = this.bottomYM + (groundY + 40) / this.pxPerMeter;
    for (let yM = stepM; yM < maxWorldY && yM < 200000; yM += stepM) {
      const sy = this.worldToScreenY(yM);
      if (sy < -10 || sy > this.height) continue;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(this.width, sy);
      ctx.stroke();

      ctx.fillStyle = 'rgba(186, 230, 253, 0.55)';
      ctx.fillText(formatMeters(yM), 12, sy - 3);
    }
    ctx.restore();

    // Ground slab
    if (groundY < this.height) {
      const gGrad = ctx.createLinearGradient(0, groundY, 0, this.height);
      gGrad.addColorStop(0, '#1e293b');
      gGrad.addColorStop(1, '#080c14');
      ctx.fillStyle = gGrad;
      ctx.fillRect(0, Math.max(0, groundY), this.width, this.height - Math.max(0, groundY));

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, groundY);
      ctx.lineTo(this.width, groundY);
      ctx.stroke();
    }
  }

  private drawCraft(
    ctx: CanvasRenderingContext2D,
    craft: CraftConfig,
    orientation: ScaleOrientation,
  ): { widthM: number; heightM: number; hoverM: number } {
    const dims = this.getCraftDimensionsM(craft, orientation);
    const leftX = this.worldToScreenX(-dims.widthM * 0.5);
    const rightX = this.worldToScreenX(dims.widthM * 0.5);
    const topY = this.worldToScreenY(dims.hoverM + dims.heightM);
    const botY = this.worldToScreenY(dims.hoverM);
    const wPx = Math.max(1.5, rightX - leftX);
    const hPx = Math.max(1.5, botY - topY);
    const cx = (leftX + rightX) * 0.5;
    const cy = (topY + botY) * 0.5;

    ctx.save();

    if (craft.shape === 'cylinder') {
      const isVert = orientation === 'vertical';
      const bodyGrad = isVert
        ? ctx.createLinearGradient(leftX, topY, rightX, topY)
        : ctx.createLinearGradient(leftX, topY, leftX, botY);
      bodyGrad.addColorStop(0, '#94a3b8');
      bodyGrad.addColorStop(0.28, '#f1f5f9');
      bodyGrad.addColorStop(0.68, '#cbd5e1');
      bodyGrad.addColorStop(1, '#64748b');

      const r = Math.min(wPx, hPx) * 0.25;
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.roundRect(leftX, topY, wPx, hPx, r);
      ctx.fill();

      // Giant O'Neill window valley stripes when big enough to read cleanly
      if (Math.min(wPx, hPx) >= 8) {
        ctx.fillStyle = 'rgba(29, 98, 168, 0.72)';
        if (!isVert) {
          ctx.fillRect(leftX + wPx * 0.1, topY + hPx * 0.18, wPx * 0.8, hPx * 0.18);
          ctx.fillRect(leftX + wPx * 0.1, topY + hPx * 0.62, wPx * 0.8, hPx * 0.18);
        } else {
          ctx.fillRect(leftX + wPx * 0.18, topY + hPx * 0.1, wPx * 0.18, hPx * 0.8);
          ctx.fillRect(leftX + wPx * 0.62, topY + hPx * 0.1, wPx * 0.18, hPx * 0.8);
        }
      }

      // Optional mirror wing silhouettes
      if (craft.mirrors && Math.max(wPx, hPx) >= 18) {
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.65)';
        ctx.lineWidth = Math.max(1, Math.min(wPx, hPx) * 0.04);
        ctx.fillStyle = 'rgba(186, 230, 253, 0.18)';
        if (!isVert) {
          ctx.beginPath();
          ctx.moveTo(leftX + wPx * 0.08, topY);
          ctx.lineTo(leftX - wPx * 0.06, topY - hPx * 0.36);
          ctx.lineTo(rightX - wPx * 0.12, topY - hPx * 0.16);
          ctx.lineTo(rightX - wPx * 0.08, topY);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(rightX, topY + hPx * 0.08);
          ctx.lineTo(rightX + wPx * 0.38, topY - hPx * 0.04);
          ctx.lineTo(rightX + wPx * 0.16, botY - hPx * 0.12);
          ctx.lineTo(rightX, botY - hPx * 0.08);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.78)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(leftX, topY, wPx, hPx, r);
      ctx.stroke();
    } else if (craft.shape === 'torus') {
      const outerR = Math.max(2, Math.min(wPx, hPx) * 0.5);
      const tubeThick = Math.max(1.5, Math.min(outerR * 0.42, craft.diameterKm * 1000 * this.pxPerMeter));
      const midR = Math.max(1, outerR - tubeThick * 0.5);

      ctx.strokeStyle = '#dbe4ef';
      ctx.lineWidth = tubeThick;
      ctx.beginPath();
      ctx.arc(cx, cy, midR, 0, Math.PI * 2);
      ctx.stroke();

      // Spokes
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.lineWidth = Math.max(1, tubeThick * 0.25);
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * midR, cy + Math.sin(a) * midR);
        ctx.stroke();
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(cx, cy, Math.max(2, tubeThick * 0.7), 0, Math.PI * 2);
      ctx.fill();
    } else if (craft.shape === 'truss') {
      // Backbone + twin copper solar array wings
      const isVert = orientation === 'vertical';
      ctx.fillStyle = '#cbd5e1';
      if (!isVert) {
        ctx.fillRect(leftX, cy - Math.max(1, hPx * 0.06), wPx, Math.max(2, hPx * 0.12));
        ctx.fillStyle = '#b45309';
        for (const frac of [-0.4, -0.26, 0.26, 0.4]) {
          const wx = cx + wPx * frac;
          ctx.fillRect(wx - wPx * 0.045, topY, Math.max(1.5, wPx * 0.09), hPx * 0.43);
          ctx.fillRect(wx - wPx * 0.045, cy + hPx * 0.07, Math.max(1.5, wPx * 0.09), hPx * 0.43);
        }
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(cx - wPx * 0.04, cy - hPx * 0.26, Math.max(2, wPx * 0.08), hPx * 0.52);
      } else {
        ctx.fillRect(cx - Math.max(1, wPx * 0.06), topY, Math.max(2, wPx * 0.12), hPx);
        ctx.fillStyle = '#b45309';
        for (const frac of [-0.4, -0.26, 0.26, 0.4]) {
          const wy = cy + hPx * frac;
          ctx.fillRect(leftX, wy - hPx * 0.045, wPx * 0.43, Math.max(1.5, hPx * 0.09));
          ctx.fillRect(cx + wPx * 0.07, wy - hPx * 0.045, wPx * 0.43, Math.max(1.5, hPx * 0.09));
        }
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(cx - wPx * 0.26, cy - hPx * 0.04, wPx * 0.52, Math.max(2, hPx * 0.08));
      }
    } else {
      const r = Math.max(2, Math.min(wPx, hPx) * 0.5);
      const sGrad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r);
      sGrad.addColorStop(0, '#f8fafc');
      sGrad.addColorStop(0.7, '#94a3b8');
      sGrad.addColorStop(1, '#334155');
      ctx.fillStyle = sGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // Craft dimension label above craft (clearing optional horizontal mirror wing)
    const mirrorClearancePx =
      craft.shape === 'cylinder' && craft.mirrors && orientation === 'horizontal'
        ? Math.max(0, hPx * 0.38)
        : 0;
    const labelBaseY = Math.max(46, topY - mirrorClearancePx - 8);
    ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(craft.name, cx, labelBaseY - 14);
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(
      `${formatMeters(craft.lengthKm * 1000)} × ${formatMeters(craft.diameterKm * 1000)}`,
      cx,
      labelBaseY,
    );

    // Subtle ground clearance ticks if hovering
    if (dims.hoverM > 0) {
      const gY = this.worldToScreenY(0);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(leftX, botY);
      ctx.lineTo(leftX, gY);
      ctx.moveTo(rightX, botY);
      ctx.lineTo(rightX, gY);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();
    return dims;
  }

  private drawLandmark(ctx: CanvasRenderingContext2D, p: PlacedLandmark, index: number): void {
    const groundY = this.worldToScreenY(0);
    const cx = this.worldToScreenX(p.xCenterM);
    const hPx = p.heightM * this.pxPerMeter;
    const wPx = p.widthM * this.pxPerMeter;

    // Cull far offscreen
    if (cx + Math.max(wPx, 80) < -40 || cx - Math.max(wPx, 80) > this.width + 40) return;

    ctx.save();

    if (hPx < 3) {
      // Exact ground tick + interactive callout pin so users know where tiny landmarks sit
      ctx.fillStyle = p.def.color;
      ctx.beginPath();
      ctx.arc(cx, groundY, 2.5, 0, Math.PI * 2);
      ctx.fill();

      const pinY = groundY + 24 + (index % 2) * 20;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.48)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, groundY + 2);
      ctx.lineTo(cx, pinY - 8);
      ctx.stroke();

      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(`${p.def.shortName} · ${p.def.subtitle}`, cx, pinY);
      ctx.restore();
      return;
    }

    const topY = groundY - hPx;
    const leftX = cx - wPx * 0.5;
    const rightX = cx + wPx * 0.5;

    switch (p.def.id) {
      case 'human': {
        const s = hPx;
        ctx.fillStyle = '#38bdf8';
        // Head
        ctx.beginPath();
        ctx.arc(cx, groundY - s * 0.89, Math.max(1, s * 0.09), 0, Math.PI * 2);
        ctx.fill();
        // Torso
        ctx.fillRect(cx - s * 0.11, groundY - s * 0.78, Math.max(1.5, s * 0.22), s * 0.34);
        // Legs
        ctx.fillRect(cx - s * 0.095, groundY - s * 0.44, Math.max(1, s * 0.08), s * 0.44);
        ctx.fillRect(cx + s * 0.015, groundY - s * 0.44, Math.max(1, s * 0.08), s * 0.44);
        // Arms
        ctx.fillRect(cx - s * 0.18, groundY - s * 0.76, Math.max(1, s * 0.06), s * 0.3);
        ctx.fillRect(cx + s * 0.12, groundY - s * 0.76, Math.max(1, s * 0.06), s * 0.3);
        break;
      }
      case 'saturn-v': {
        const bw = Math.max(2, wPx);
        // Stage 1 (white w/ black roll pattern)
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(cx - bw * 0.5, groundY - hPx * 0.39, bw, hPx * 0.39);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx - bw * 0.5, groundY - hPx * 0.38, bw, hPx * 0.07);
        ctx.fillRect(cx - bw * 0.5, groundY - hPx * 0.16, bw * 0.5, hPx * 0.11);
        // Stage 2
        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(cx - bw * 0.46, groundY - hPx * 0.65, bw * 0.92, hPx * 0.26);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx - bw * 0.46, groundY - hPx * 0.43, bw * 0.92, hPx * 0.03);
        // Stage 3 + Apollo CSM
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(cx - bw * 0.33, groundY - hPx * 0.87, bw * 0.66, hPx * 0.22);
        // Tapered fairing & launch escape tower
        ctx.beginPath();
        ctx.moveTo(cx - bw * 0.24, groundY - hPx * 0.87);
        ctx.lineTo(cx, topY);
        ctx.lineTo(cx + bw * 0.24, groundY - hPx * 0.87);
        ctx.closePath();
        ctx.fill();
        // Base fins
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.moveTo(cx - bw * 0.5, groundY - hPx * 0.08);
        ctx.lineTo(cx - bw * 0.92, groundY);
        ctx.lineTo(cx - bw * 0.5, groundY);
        ctx.moveTo(cx + bw * 0.5, groundY - hPx * 0.08);
        ctx.lineTo(cx + bw * 0.92, groundY);
        ctx.lineTo(cx + bw * 0.5, groundY);
        ctx.fill();
        break;
      }
      case 'starship-stack': {
        const bw = Math.max(2, wPx);
        // Super Heavy Booster (steel)
        const bGrad = ctx.createLinearGradient(cx - bw * 0.5, 0, cx + bw * 0.5, 0);
        bGrad.addColorStop(0, '#64748b');
        bGrad.addColorStop(0.45, '#e2e8f0');
        bGrad.addColorStop(1, '#475569');
        ctx.fillStyle = bGrad;
        ctx.fillRect(cx - bw * 0.5, groundY - hPx * 0.58, bw, hPx * 0.58);
        // Black hot-stage interstage ring
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx - bw * 0.5, groundY - hPx * 0.6, bw, Math.max(1, hPx * 0.02));
        // Starship upper stage + nosecone
        ctx.fillStyle = bGrad;
        ctx.fillRect(cx - bw * 0.5, groundY - hPx * 0.88, bw, hPx * 0.28);
        ctx.beginPath();
        ctx.moveTo(cx - bw * 0.5, groundY - hPx * 0.88);
        ctx.quadraticCurveTo(cx - bw * 0.45, topY + hPx * 0.03, cx, topY);
        ctx.quadraticCurveTo(cx + bw * 0.45, topY + hPx * 0.03, cx + bw * 0.5, groundY - hPx * 0.88);
        ctx.closePath();
        ctx.fill();
        // Aft flaps
        ctx.fillStyle = '#1e293b';
        ctx.beginPath();
        ctx.moveTo(cx - bw * 0.5, groundY - hPx * 0.72);
        ctx.lineTo(cx - bw * 0.9, groundY - hPx * 0.62);
        ctx.lineTo(cx - bw * 0.5, groundY - hPx * 0.6);
        ctx.moveTo(cx + bw * 0.5, groundY - hPx * 0.72);
        ctx.lineTo(cx + bw * 0.9, groundY - hPx * 0.62);
        ctx.lineTo(cx + bw * 0.5, groundY - hPx * 0.6);
        ctx.fill();
        break;
      }
      case 'pyramid': {
        // Great Pyramid sunlit & shadow faces
        ctx.fillStyle = '#d4a644';
        ctx.beginPath();
        ctx.moveTo(leftX, groundY);
        ctx.lineTo(cx, topY);
        ctx.lineTo(cx + wPx * 0.14, groundY);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#9c7322';
        ctx.beginPath();
        ctx.moveTo(cx, topY);
        ctx.lineTo(rightX, groundY);
        ctx.lineTo(cx + wPx * 0.14, groundY);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'eiffel': {
        ctx.fillStyle = '#c27a34';
        ctx.strokeStyle = '#d99a54';
        ctx.lineWidth = Math.max(1, wPx * 0.025);
        // Main graceful curving tower silhouette
        ctx.beginPath();
        ctx.moveTo(leftX, groundY);
        ctx.quadraticCurveTo(cx - wPx * 0.14, groundY - hPx * 0.45, cx - wPx * 0.03, topY + hPx * 0.08);
        ctx.lineTo(cx - wPx * 0.015, topY);
        ctx.lineTo(cx + wPx * 0.015, topY);
        ctx.lineTo(cx + wPx * 0.03, topY + hPx * 0.08);
        ctx.quadraticCurveTo(cx + wPx * 0.14, groundY - hPx * 0.45, rightX, groundY);
        ctx.closePath();
        ctx.fill();
        // Cutout arch
        if (wPx >= 12) {
          ctx.fillStyle = '#0d1b30';
          ctx.beginPath();
          ctx.arc(cx, groundY, wPx * 0.24, Math.PI, 0, false);
          ctx.closePath();
          ctx.fill();
        }
        break;
      }
      case 'uluru': {
        const uGrad = ctx.createLinearGradient(0, topY, 0, groundY);
        uGrad.addColorStop(0, '#c2410c');
        uGrad.addColorStop(0.55, '#9a3412');
        uGrad.addColorStop(1, '#6b2510');
        ctx.fillStyle = uGrad;
        ctx.beginPath();
        ctx.moveTo(leftX, groundY);
        ctx.lineTo(leftX + wPx * 0.08, topY + hPx * 0.18);
        ctx.quadraticCurveTo(leftX + wPx * 0.2, topY, cx - wPx * 0.2, topY + hPx * 0.02);
        ctx.lineTo(cx + wPx * 0.28, topY + hPx * 0.05);
        ctx.quadraticCurveTo(rightX - wPx * 0.1, topY + hPx * 0.08, rightX - wPx * 0.04, topY + hPx * 0.35);
        ctx.lineTo(rightX, groundY);
        ctx.closePath();
        ctx.fill();
        break;
      }
      case 'everest': {
        const mGrad = ctx.createLinearGradient(0, topY, 0, groundY);
        mGrad.addColorStop(0, '#f1f5f9');
        mGrad.addColorStop(0.28, '#cbd5e1');
        mGrad.addColorStop(0.65, '#475569');
        mGrad.addColorStop(1, '#1e293b');
        ctx.fillStyle = mGrad;
        ctx.beginPath();
        ctx.moveTo(leftX, groundY);
        ctx.lineTo(leftX + wPx * 0.22, groundY - hPx * 0.42);
        ctx.lineTo(leftX + wPx * 0.34, groundY - hPx * 0.56);
        ctx.lineTo(cx - wPx * 0.04, groundY - hPx * 0.92);
        ctx.lineTo(cx, topY);
        ctx.lineTo(cx + wPx * 0.08, groundY - hPx * 0.85);
        ctx.lineTo(cx + wPx * 0.2, groundY - hPx * 0.62);
        ctx.lineTo(rightX - wPx * 0.24, groundY - hPx * 0.46);
        ctx.lineTo(rightX, groundY);
        ctx.closePath();
        ctx.fill();

        // Dark ridge shadow face for depth
        ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
        ctx.beginPath();
        ctx.moveTo(cx, topY);
        ctx.lineTo(cx + wPx * 0.08, groundY - hPx * 0.85);
        ctx.lineTo(cx + wPx * 0.2, groundY - hPx * 0.62);
        ctx.lineTo(rightX - wPx * 0.24, groundY - hPx * 0.46);
        ctx.lineTo(rightX, groundY);
        ctx.lineTo(cx + wPx * 0.05, groundY);
        ctx.closePath();
        ctx.fill();
        break;
      }
    }

    // Label directly above tall landmarks, below ground if medium
    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    if (hPx >= 26) {
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(p.def.shortName, cx, Math.max(20, topY - 14));
      ctx.fillStyle = 'rgba(203, 213, 225, 0.82)';
      ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      ctx.fillText(p.def.subtitle, cx, Math.max(32, topY - 3));
    } else {
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(`${p.def.shortName}`, cx, groundY + 6 + (index % 2) * 14);
    }

    ctx.restore();
  }

  private drawScaleBar(ctx: CanvasRenderingContext2D): void {
    const barM = this.chooseNiceStepMeters(100);
    const barPx = barM * this.pxPerMeter;
    const x = 14;
    const y = this.height - 134;

    ctx.save();
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y - 5);
    ctx.lineTo(x, y);
    ctx.lineTo(x + barPx, y);
    ctx.lineTo(x + barPx, y - 5);
    ctx.stroke();

    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#e0f2fe';
    ctx.fillText(formatMeters(barM), x, y - 7);
    ctx.restore();
  }

  render(craft: CraftConfig, orientation: ScaleOrientation, selectedIds: string[]): void {
    this.currentCraft = craft;
    this.currentOrientation = orientation;
    this.currentSelectedIds = selectedIds;

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    this.drawBackgroundAndGrid(ctx);
    const dims = this.drawCraft(ctx, craft, orientation);
    const placed = this.layoutLandmarks(dims.widthM, selectedIds);
    this.lastPlacedLandmarks = placed;

    // Draw largest nature landmarks first so crisp rockets/towers stay readable
    const backOrder = [...placed].sort((a, b) => b.widthM - a.widthM);
    for (let i = 0; i < backOrder.length; i++) {
      this.drawLandmark(ctx, backOrder[i], i);
    }

    this.drawScaleBar(ctx);
    ctx.restore();
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
  }
}
