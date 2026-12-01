import type * as Phaser from 'phaser';
import type { LiveView } from '../core/LiveTypes';
import { clamp01 } from '../../math';
/** The impact shake: at most this many world px, gone in this many seconds. */
const SHAKE_PX = 4,
  SHAKE_SECONDS = 0.2;
export class CameraManager {
  private x = 640;
  private zoom = 1;
  /** Punch-in from the latest impact cue; decays over ~0.25 s. */
  private punch = 0;
  /** The latest impact's shake: its strength and seconds since the cue. */
  private shake = 0;
  private shakeAge = SHAKE_SECONDS;
  constructor(private camera: Phaser.Cameras.Scene2D.Camera) {}
  /** `xs` are the presented (step-interpolated) character positions, so the
   * camera and the characters move in the same continuous time. */
  update(view: LiveView, xs: number[], dt: number) {
    const min = Math.min(...xs),
      max = Math.max(...xs);
    let center = 640,
      zoom = 1;
    if (view.camera === 'running') {
      center = Math.max(
        640,
        Math.min(view.worldWidth - 640, (min + max) / 2 + 260),
      );
      zoom = 1;
    }
    if (view.camera === 'dual') {
      center = 640;
      zoom = Math.max(1, Math.min(1.13, 1070 / (max - min + 500)));
    }
    const ease = 1 - Math.exp(-dt * 4);
    this.x += (center - this.x) * ease;
    this.zoom += (zoom - this.zoom) * ease;
    this.punch *= Math.exp(-dt * 11);
    this.shakeAge = Math.min(SHAKE_SECONDS, this.shakeAge + dt);
    // The shake moves the world only: it is an offset of the camera's centre,
    // which the scroll-locked HUD boards ignore, and it is held inside the
    // margin the zoom opens so the backdrop's edges never enter the frame.
    const z = this.zoom * (1 + 0.045 * this.punch),
      u = this.shakeAge / SHAKE_SECONDS,
      swing = this.shake * (1 - u) ** 2,
      halfW = 640 / z,
      halfH = 360 / z,
      within = (v: number, low: number, high: number) =>
        Math.max(low, Math.min(Math.max(low, high), v));
    this.camera
      .setZoom(z)
      .centerOn(
        within(
          this.x + SHAKE_PX * swing * Math.sin(u * Math.PI * 5),
          halfW,
          view.worldWidth - halfW,
        ),
        within(
          360 + 0.6 * SHAKE_PX * swing * Math.sin(u * Math.PI * 7),
          halfH,
          720 - halfH,
        ),
      );
  }
  /** Impact: a small decaying shake of the world (a few px) and a quick
   * punch-in. Presentation only; callers skip it for reduced motion. */
  cue(intensity = 0.2) {
    const i = clamp01(intensity);
    if (i >= this.shake * (1 - this.shakeAge / SHAKE_SECONDS) ** 2) {
      this.shake = i;
      this.shakeAge = 0;
    }
    this.punch = Math.max(this.punch, i);
  }
}
