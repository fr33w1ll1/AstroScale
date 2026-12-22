import * as THREE from 'three';

const DEG_TO_RAD = Math.PI / 180;

export type GyroStatus = 'ok' | 'denied' | 'unsupported' | 'no-signal';

interface DeviceOrientationEventWithPermission extends DeviceOrientationEvent {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

/**
 * Gimbal-lock-free camera orientation controller combining:
 * - DeviceOrientationEvent quaternion mapping (works cleanly straight up at 90° zenith)
 * - Smooth touch-drag / mouse-drag look-around
 * - Pinch / mouse-wheel zoom cycling callback
 * - Smooth animated slew-to-target (for "recenter on craft")
 */
export class OrientationController {
  readonly quaternion = new THREE.Quaternion();

  private yawRad = Math.PI; // Start looking South/West; immediately slewed to craft on boot
  private pitchRad = Math.PI * 0.48; // Start near zenith
  private gyroEnabled = false;
  private hasGyroEvent = false;
  private gyroQuat = new THREE.Quaternion();
  private smoothQuat = new THREE.Quaternion();

  // Temporary objects for allocation-free DeviceOrientation -> Three.js quaternion conversion
  private euler = new THREE.Euler();
  private q0 = new THREE.Quaternion();
  private q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X
  private zee = new THREE.Vector3(0, 0, 1);

  // Drag / pinch state
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastDragX = 0;
  private lastDragY = 0;
  private lastPinchDist = 0;
  private getCurrentFovDeg: () => number;
  private onWheelZoom?: (delta: number) => void;
  private onPinchZoom?: (ratio: number) => void;

  // Smooth slew animation
  private slewTargetQuat: THREE.Quaternion | null = null;
  private slewTargetYaw = 0;
  private slewTargetPitch = 0;

  private boundTarget: HTMLElement;
  private onPointerDownBound: (e: PointerEvent) => void;
  private onPointerMoveBound: (e: PointerEvent) => void;
  private onPointerUpBound: (e: PointerEvent) => void;
  private onWheelBound: (e: WheelEvent) => void;
  private onDeviceOrientationBound: (e: DeviceOrientationEvent) => void;

  constructor(
    target: HTMLElement,
    getCurrentFovDeg: () => number,
    onPinchZoom?: (ratio: number) => void,
    onWheelZoom?: (delta: number) => void,
  ) {
    this.boundTarget = target;
    this.getCurrentFovDeg = getCurrentFovDeg;
    this.onPinchZoom = onPinchZoom;
    this.onWheelZoom = onWheelZoom;

    this.onPointerDownBound = this.onPointerDown.bind(this);
    this.onPointerMoveBound = this.onPointerMove.bind(this);
    this.onPointerUpBound = this.onPointerUp.bind(this);
    this.onWheelBound = this.onWheel.bind(this);
    this.onDeviceOrientationBound = this.onDeviceOrientation.bind(this);

    target.addEventListener('pointerdown', this.onPointerDownBound);
    window.addEventListener('pointermove', this.onPointerMoveBound);
    window.addEventListener('pointerup', this.onPointerUpBound);
    window.addEventListener('pointercancel', this.onPointerUpBound);
    target.addEventListener('wheel', this.onWheelBound, { passive: false });

    this.updateDragQuaternion();
    this.smoothQuat.copy(this.quaternion);
  }

  private getScreenOrientationRad(): number {
    const angle =
      typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.angle === 'number'
        ? screen.orientation.angle
        : (window as unknown as { orientation?: number }).orientation ?? 0;
    return angle * DEG_TO_RAD;
  }

  private onDeviceOrientation(e: DeviceOrientationEvent): void {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    this.hasGyroEvent = true;

    const alpha = e.alpha * DEG_TO_RAD; // Z
    const beta = e.beta * DEG_TO_RAD; // X'
    const gamma = e.gamma * DEG_TO_RAD; // Y''
    const orient = this.getScreenOrientationRad();

    // Standard W3C DeviceOrientation -> Three.js camera quaternion (no zenith gimbal lock)
    this.euler.set(beta, alpha, -gamma, 'YXZ');
    this.gyroQuat.setFromEuler(this.euler);
    this.gyroQuat.multiply(this.q1);
    this.gyroQuat.multiply(this.q0.setFromAxisAngle(this.zee, -orient));
  }

  async enableGyro(): Promise<GyroStatus> {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return 'unsupported';
    }
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
    if (typeof ctor.requestPermission === 'function') {
      try {
        const res = await ctor.requestPermission();
        if (res !== 'granted') return 'denied';
      } catch {
        return 'denied';
      }
    }

    this.hasGyroEvent = false;
    this.gyroEnabled = true;
    this.slewTargetQuat = null;
    window.addEventListener('deviceorientation', this.onDeviceOrientationBound);
    return 'ok';
  }

  disableGyro(): void {
    this.gyroEnabled = false;
    window.removeEventListener('deviceorientation', this.onDeviceOrientationBound);
    // Sync drag yaw/pitch from current quaternion so disabling gyro doesn't snap violently
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    this.pitchRad = Math.asin(Math.max(-1, Math.min(1, forward.y)));
    this.yawRad = Math.atan2(-forward.x, -forward.z);
    this.updateDragQuaternion();
  }

  isGyroActive(): boolean {
    return this.gyroEnabled;
  }

  hasGyroSignal(): boolean {
    return this.hasGyroEvent;
  }

  lookAtDirection(dir: { x: number; y: number; z: number }, instant = false): void {
    const v = new THREE.Vector3(dir.x, dir.y, dir.z).normalize();
    const targetPitch = Math.max(-0.26, Math.min(Math.PI * 0.499, Math.asin(Math.max(-1, Math.min(1, v.y)))));
    const targetYaw = Math.atan2(-v.x, -v.z);

    if (instant) {
      this.yawRad = targetYaw;
      this.pitchRad = targetPitch;
      this.slewTargetQuat = null;
      this.updateDragQuaternion();
      this.smoothQuat.copy(this.quaternion);
      return;
    }

    // Shortest-path yaw delta
    let dYaw = targetYaw - this.yawRad;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    this.slewTargetYaw = this.yawRad + dYaw;
    this.slewTargetPitch = targetPitch;

    const e = new THREE.Euler(targetPitch, this.slewTargetYaw, 0, 'YXZ');
    this.slewTargetQuat = new THREE.Quaternion().setFromEuler(e);
  }

  private updateDragQuaternion(): void {
    const e = new THREE.Euler(this.pitchRad, this.yawRad, 0, 'YXZ');
    this.quaternion.setFromEuler(e);
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.slewTargetQuat = null;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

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
      if (this.lastPinchDist > 8 && dist > 8 && this.onPinchZoom) {
        this.onPinchZoom(dist / this.lastPinchDist);
      }
      this.lastPinchDist = dist;
      return;
    }

    if (this.gyroEnabled && this.hasGyroEvent) return;

    const dx = e.clientX - this.lastDragX;
    const dy = e.clientY - this.lastDragY;
    this.lastDragX = e.clientX;
    this.lastDragY = e.clientY;

    // Scale drag sensitivity proportionally to current vertical FOV so zoomed-in panning feels natural
    const fovRad = this.getCurrentFovDeg() * DEG_TO_RAD;
    const height = Math.max(300, this.boundTarget.clientHeight || window.innerHeight);
    const radPerPx = fovRad / height;

    this.yawRad += dx * radPerPx * 0.9;
    this.pitchRad = Math.max(
      -0.25,
      Math.min(Math.PI * 0.499, this.pitchRad + dy * radPerPx * 0.9),
    );
    this.updateDragQuaternion();
  }

  private onPointerUp(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size === 1) {
      const [pt] = Array.from(this.activePointers.values());
      this.lastDragX = pt.x;
      this.lastDragY = pt.y;
    }
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.onWheelZoom) {
      this.onWheelZoom(e.deltaY);
    }
  }

  update(dtSec: number): THREE.Quaternion {
    if (this.gyroEnabled && this.hasGyroEvent) {
      const alpha = 1 - Math.exp(-16 * dtSec);
      this.smoothQuat.slerp(this.gyroQuat, alpha);
      this.quaternion.copy(this.smoothQuat);
      return this.quaternion;
    }

    if (this.slewTargetQuat) {
      const alpha = 1 - Math.exp(-8 * dtSec);
      this.yawRad += (this.slewTargetYaw - this.yawRad) * alpha;
      this.pitchRad += (this.slewTargetPitch - this.pitchRad) * alpha;
      this.updateDragQuaternion();
      this.smoothQuat.copy(this.quaternion);

      if (Math.abs(this.slewTargetYaw - this.yawRad) < 0.002 && Math.abs(this.slewTargetPitch - this.pitchRad) < 0.002) {
        this.yawRad = this.slewTargetYaw;
        this.pitchRad = this.slewTargetPitch;
        this.updateDragQuaternion();
        this.slewTargetQuat = null;
      }
      return this.quaternion;
    }

    this.smoothQuat.copy(this.quaternion);
    return this.quaternion;
  }

  dispose(): void {
    this.disableGyro();
    this.boundTarget.removeEventListener('pointerdown', this.onPointerDownBound);
    window.removeEventListener('pointermove', this.onPointerMoveBound);
    window.removeEventListener('pointerup', this.onPointerUpBound);
    window.removeEventListener('pointercancel', this.onPointerUpBound);
    this.boundTarget.removeEventListener('wheel', this.onWheelBound);
  }
}
