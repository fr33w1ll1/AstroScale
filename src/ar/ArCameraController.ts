export type ArStatus = 'ok' | 'unsupported' | 'denied' | 'insecure';

/**
 * Manages the rear-camera getUserMedia video feed behind the transparent
 * Three.js WebGL canvas for true-angular-scale AR sky viewing.
 */
export class ArCameraController {
  private video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private active = false;

  constructor(video: HTMLVideoElement) {
    this.video = video;
    this.video.playsInline = true;
    this.video.muted = true;
    this.video.autoplay = true;
  }

  async start(): Promise<ArStatus> {
    if (this.active && this.stream) return 'ok';

    if (
      typeof window !== 'undefined' &&
      !window.isSecureContext &&
      location.hostname !== 'localhost' &&
      location.hostname !== '127.0.0.1'
    ) {
      return 'insecure';
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return 'unsupported';
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play().catch(() => {});
      this.video.classList.add('active');
      this.active = true;
      return 'ok';
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        return 'denied';
      }
      return 'unsupported';
    }
  }

  stop(): void {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.video.classList.remove('active');
    this.active = false;
  }

  isActive(): boolean {
    return this.active;
  }
}
