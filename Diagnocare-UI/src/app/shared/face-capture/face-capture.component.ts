import {
  ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, NgZone, OnDestroy, OnInit, Output, ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FaceDetector, FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

/** Where the self-hosted detector lives (see src/assets/face). Relative, so a sub-path deployment works. */
const WASM_PATH = 'assets/face/wasm';
const MODEL_PATH = 'assets/face/blaze_face_short_range.tflite';
/** Face landmarks with eye-blink scores, used only to notice the blink as it happens. */
const LANDMARK_MODEL_PATH = 'assets/face/face_landmarker.task';

/** Longest side of a frame sent to the server. */
const MAX_SIDE = 640;
const JPEG_QUALITY = 0.72;

/** The one instruction the person is given. */
export const BLINK_INSTRUCTION = 'Please blink your eyes to complete face verification.';
export const BLINK_SEEN = 'Blink detected ✓ Verifying…';
export const BLINK_MISSED = 'We couldn’t detect a blink. Please try again.';

/** Frames are sampled this often while waiting for the blink; a blink lasts 100–400 ms. */
const SAMPLE_INTERVAL_MS = 100;
/** How long to wait for a blink before offering a retry. */
const BLINK_TIMEOUT_MS = 7000;
/** Frames kept from before the eyes closed, and taken after they reopen. */
const FRAMES_BEFORE_BLINK = 5;
const FRAMES_AFTER_BLINK = 3;
/** The server reads at most this many frames (Attendance:FaceMaxFrames). */
const MAX_FRAMES_SENT = 20;
/** Without the landmark model: a fixed recording, and the server alone looks for the blink. */
const FALLBACK_FRAMES = 20;
const FALLBACK_INTERVAL_MS = 150;

/** Blink score (0 open … 1 shut) thresholds, with a gap between them so noise does not count as a blink. */
const EYES_OPEN_BELOW = 0.3;
const EYES_SHUT_ABOVE = 0.5;

/** The face must stay acceptable for this long before a burst starts, so it is not triggered by a glance. */
const STABLE_MS = 700;

/** Detection runs about 10 times a second; more only burns battery. */
const DETECT_INTERVAL_MS = 100;

const TOO_DARK = 55;
const TOO_BRIGHT = 225;

export type FaceCaptureMode = 'verify' | 'enrol';

/** What the person is told, and whether it is a problem. Shown by the indicator and read by screen readers. */
export interface FaceStatus { text: string; level: 'info' | 'ok' | 'warn' | 'error'; }

/** Plain-language reasons the camera could not be started. */
export function cameraProblem(err: unknown): string {
  switch ((err as { name?: string })?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera permission denied. Allow the camera for this site in the browser settings, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
    case 'NotReadableError':
      return 'Camera unavailable. Connect a camera, close other apps that use it, then try again.';
    default:
      return 'Camera unavailable. Try again.';
  }
}

export interface FaceBox { x: number; y: number; w: number; h: number; }

/**
 * Is there exactly one face, big enough, roughly centred and lit? Boxes are fractions of the frame.
 * Brightness is only measured once the geometry is right (it costs a canvas read).
 */
export function judgeFace(faces: FaceBox[], mode: FaceCaptureMode, luma: () => number): { ok: boolean; status: FaceStatus } {
  if (faces.length === 0)
    return { ok: false, status: { text: 'No face detected — please position your face inside the frame.', level: 'warn' } };
  if (faces.length > 1)
    return { ok: false, status: { text: 'Multiple faces detected — only one person should be visible.', level: 'error' } };

  const f = faces[0];
  const minWidth = mode === 'enrol' ? 0.24 : 0.2;
  if (f.w < minWidth)
    return { ok: false, status: { text: 'Move closer to the camera.', level: 'warn' } };
  if (f.w > 0.8)
    return { ok: false, status: { text: 'Move back a little.', level: 'warn' } };

  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  if (Math.abs(cx - 0.5) > 0.2 || Math.abs(cy - 0.5) > 0.22)
    return { ok: false, status: { text: 'Centre your face inside the oval.', level: 'warn' } };

  const l = luma();
  if (l < TOO_DARK)
    return { ok: false, status: { text: 'Too dark — face a light or move somewhere brighter.', level: 'warn' } };
  if (l > TOO_BRIGHT)
    return { ok: false, status: { text: 'Too bright — move away from the light behind or in front of you.', level: 'warn' } };

  return { ok: true, status: { text: mode === 'verify' ? 'Face detected — hold still…' : 'Face detected — ready to capture.', level: 'ok' } };
}

/** One detector for the whole app: loading it is the slow part. A failed load is not cached, so Retry works. */
let detectorPromise: Promise<FaceDetector> | null = null;

async function createDetector(delegate: 'GPU' | 'CPU'): Promise<FaceDetector> {
  const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
  return FaceDetector.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: 'VIDEO',
    minDetectionConfidence: 0.5,
  });
}

/**
 * Where a blink happened in a run of eye scores: eyes seen open, then shut, then open again.
 * Returns the index of the first shut frame and of the frame they reopened on, or null.
 */
export function findBlink(scores: number[]): { shut: number; reopened: number } | null {
  const open = scores.findIndex(v => v < EYES_OPEN_BELOW);
  if (open < 0) return null;
  const shut = scores.findIndex((v, i) => i > open && v > EYES_SHUT_ABOVE);
  if (shut < 0) return null;
  const reopened = scores.findIndex((v, i) => i > shut && v < EYES_OPEN_BELOW);
  return reopened < 0 ? null : { shut, reopened };
}

let landmarkerPromise: Promise<FaceLandmarker> | null = null;

async function createLandmarker(delegate: 'GPU' | 'CPU'): Promise<FaceLandmarker> {
  const vision = await FilesetResolver.forVisionTasks(WASM_PATH);
  return FaceLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: LANDMARK_MODEL_PATH, delegate },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
  });
}

/** Like the detector, loaded once and not cached on failure. */
export function loadLandmarker(): Promise<FaceLandmarker> {
  if (!landmarkerPromise) {
    landmarkerPromise = createLandmarker('GPU')
      .catch(() => createLandmarker('CPU'))
      .catch(err => { landmarkerPromise = null; throw err; });
  }
  return landmarkerPromise;
}

export function loadDetector(): Promise<FaceDetector> {
  if (!detectorPromise) {
    detectorPromise = createDetector('GPU')
      .catch(() => createDetector('CPU'))   // some phones and VMs have no usable GPU delegate
      .catch(err => { detectorPromise = null; throw err; });
  }
  return detectorPromise;
}

/**
 * Camera preview with live face detection, a frame overlay and two jobs:
 *
 *  - mode "verify": once a single, well-placed, well-lit face has been steady, ask the person to blink,
 *    notice the blink as it happens (face landmark eye scores), confirm it on screen and send the frames
 *    around it. The server checks the blink and the identity again on those frames; what this component
 *    sees only decides when to send, never whether the check passes. If the landmark model cannot load,
 *    a fixed recording is sent instead and the server alone looks for the blink.
 *  - mode "enrol": a Capture button, enabled only while a single, well-placed face is in the frame.
 *
 * It starts nothing until the detector model has loaded AND the video is delivering frames, runs exactly
 * one detection loop, and releases the camera when it finishes or is destroyed.
 */
@Component({
  selector: 'app-face-capture',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="fc" [class.fc-ok]="status.level === 'ok'" [class.fc-warn]="status.level === 'warn'"
         [class.fc-err]="status.level === 'error'">
      <div class="fc-stage" [style.aspect-ratio]="aspect">
        <video #video playsinline muted autoplay></video>

        <!-- Oval guide plus the detected face box -->
        <div class="fc-guide" aria-hidden="true"></div>
        <div class="fc-box" *ngIf="box" aria-hidden="true"
             [style.left.%]="box.x" [style.top.%]="box.y" [style.width.%]="box.w" [style.height.%]="box.h"></div>

        <div class="fc-cover" *ngIf="busy">
          <span class="fc-spin" aria-hidden="true"></span>
          <span>{{ busyText }}</span>
        </div>

        <div class="fc-countdown" *ngIf="phase === 'capturing'" [class.fc-seen]="blinkSeen">
          <strong>{{ blinkSeen ? 'Blink detected ✓' : instruction }}</strong>
          <div class="fc-bar"><span [style.width.%]="progress"></span></div>
        </div>
      </div>

      <p class="fc-status" role="status" aria-live="polite">{{ status.text }}</p>

      <div class="fc-retry" *ngIf="phase === 'missed'">
        <button type="button" class="fc-primary" (click)="tryBlinkAgain()">Try again</button>
      </div>

      <div class="fc-error" role="alert" *ngIf="error">
        <p>{{ error }}</p>
        <button type="button" (click)="retry()">Try again</button>
      </div>

      <label class="fc-pick" *ngIf="cameras.length > 1 && !error">
        Camera
        <select [ngModel]="deviceId" (ngModelChange)="startCamera($event)" name="camera">
          <option *ngFor="let c of cameras; let i = index" [ngValue]="c.deviceId">{{ c.label || 'Camera ' + (i + 1) }}</option>
        </select>
      </label>

      <div class="fc-actions" *ngIf="mode === 'enrol' && !error">
        <button type="button" class="fc-primary" (click)="takePhoto()" [disabled]="!canTakePhoto">{{ captureLabel }}</button>
      </div>
    </div>
  `,
  styles: [`
    .fc{display:flex;flex-direction:column;gap:10px;width:100%;max-width:640px;margin:0 auto}
    .fc-stage{position:relative;width:100%;background:#0b0f14;border-radius:14px;overflow:hidden;border:3px solid #c6ccd4;transition:border-color .2s}
    .fc-ok .fc-stage{border-color:#1a7f4b}
    .fc-warn .fc-stage{border-color:#d98e04}
    .fc-err .fc-stage{border-color:#c0392b}
    video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transform:scaleX(-1)}
    .fc-guide{position:absolute;left:50%;top:50%;width:46%;height:78%;transform:translate(-50%,-50%);border:3px dashed rgba(255,255,255,.75);border-radius:50%;pointer-events:none}
    .fc-box{position:absolute;border:3px solid #35d07f;border-radius:10px;pointer-events:none;transition:all .08s linear}
    .fc-warn .fc-box{border-color:#f5b83d}
    .fc-cover{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:rgba(11,15,20,.78);color:#fff;font-size:1.05rem;text-align:center;padding:16px}
    .fc-spin{width:38px;height:38px;border-radius:50%;border:4px solid rgba(255,255,255,.3);border-top-color:#fff;animation:fc-rot .9s linear infinite}
    @keyframes fc-rot{to{transform:rotate(360deg)}}
    .fc-countdown{position:absolute;left:0;right:0;bottom:0;padding:12px 14px;background:linear-gradient(transparent,rgba(0,0,0,.8));color:#fff;text-align:center;font-size:1.15rem}
    .fc-bar{height:6px;background:rgba(255,255,255,.3);border-radius:4px;margin-top:8px;overflow:hidden}
    .fc-bar span{display:block;height:100%;background:#35d07f;transition:width .15s linear}
    .fc-seen{background:linear-gradient(transparent,rgba(13,92,53,.92));font-size:1.35rem}
    .fc-seen .fc-bar{display:none}
    .fc-status{margin:0;padding:10px 12px;border-radius:10px;background:#eef1f5;font-size:1.02rem;text-align:center}
    .fc-ok .fc-status{background:#e1f5ea;color:#0d5c35}
    .fc-warn .fc-status{background:#fdf1d8;color:#7a5200}
    .fc-err .fc-status{background:#fde4e4;color:#8c1d12}
    .fc-error{padding:12px;border-radius:10px;background:#fde4e4;color:#8c1d12}
    .fc-error p{margin:0 0 8px}
    .fc-pick{display:flex;flex-direction:column;gap:4px;font-size:.9rem}
    select{font-size:16px;padding:10px;border:1px solid #c6ccd4;border-radius:8px}
    button{font-size:1rem;min-height:48px;border-radius:10px;border:1px solid #c6ccd4;background:#fff;cursor:pointer;padding:0 18px}
    .fc-primary{background:#1a7f4b;border-color:#1a7f4b;color:#fff;width:100%}
    button[disabled]{opacity:.5;cursor:not-allowed}
    @media (prefers-reduced-motion: reduce){.fc-spin{animation:none}.fc-box{transition:none}}
  `],
})
export class FaceCaptureComponent implements OnInit, OnDestroy {
  @Input() mode: FaceCaptureMode = 'verify';
  /** Verify: start the burst by itself once the face has been steady. */
  @Input() autoStart = true;
  /** Enrol: label on the capture button, e.g. "Capture straight-on photo". */
  @Input() captureLabel = 'Capture photo';

  /** The frames (data URIs) around the blink. */
  @Output() framesReady = new EventEmitter<string[]>();
  /** One enrolment photo (data URI). */
  @Output() photoReady = new EventEmitter<string>();
  /** The camera or the face model could not be started. */
  @Output() failed = new EventEmitter<string>();
  /** Live status, for a parent's own indicators. */
  @Output() statusChange = new EventEmitter<FaceStatus>();

  @ViewChild('video', { static: true }) private videoRef!: ElementRef<HTMLVideoElement>;

  phase: 'loading' | 'camera' | 'detecting' | 'capturing' | 'missed' | 'done' | 'error' = 'loading';
  /** The blink was seen; shown until the frames are sent. */
  blinkSeen = false;
  status: FaceStatus = { text: 'Loading face detection…', level: 'info' };
  error = '';
  box: { x: number; y: number; w: number; h: number } | null = null;
  progress = 0;
  aspect = '4 / 3';
  cameras: MediaDeviceInfo[] = [];
  deviceId = '';
  canTakePhoto = false;

  private detector?: FaceDetector;
  private landmarker?: FaceLandmarker;
  private stream?: MediaStream;
  private destroyed = false;
  /** Bumped on every (re)start; a stale async continuation sees a different value and stops. */
  private generation = 0;
  private rafId = 0;
  private lastDetect = 0;
  private lastLuma = 128;
  private lastLumaAt = 0;
  private stableSince = 0;
  private lastVideoTime = -1;
  private sample?: HTMLCanvasElement;

  constructor(private zone: NgZone, private cdr: ChangeDetectorRef) {}

  get busy(): boolean { return this.phase === 'loading' || this.phase === 'camera'; }
  get busyText(): string { return this.phase === 'loading' ? 'Loading face detection…' : 'Waiting for camera…'; }
  readonly instruction = BLINK_INSTRUCTION;

  ngOnInit(): void { void this.start(); }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.generation++;
    this.stopLoop();
    this.releaseCamera();
  }

  retry(): void { void this.start(); }

  // ── Start-up: model first, then camera, then (and only then) detection ───

  private async start(): Promise<void> {
    const gen = ++this.generation;
    this.error = '';
    this.setPhase('loading', 'Loading face detection…', 'info');

    try {
      this.detector = await loadDetector();
    } catch {
      if (this.isStale(gen)) return;
      this.fail('Face detection model failed to load. Check your connection and try again.');
      return;
    }
    if (this.isStale(gen)) return;

    // Loads alongside the camera; until (or unless) it is ready, the fixed recording is used.
    if (this.mode === 'verify' && !this.landmarker)
      loadLandmarker().then(l => this.landmarker = l, () => { /* fallback: server-only blink check */ });

    await this.startCamera(this.deviceId, gen);
  }

  async startCamera(deviceId = '', gen = this.generation): Promise<void> {
    this.stopLoop();
    this.releaseCamera();
    this.setPhase('camera', 'Waiting for camera…', 'info');

    if (!navigator.mediaDevices?.getUserMedia) {
      // Browsers hide the camera API completely on plain http.
      this.fail('Camera unavailable: this page needs a secure (https) connection.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });

      // Closed or restarted while the permission prompt was up: the camera light must not stay on.
      if (this.isStale(gen)) { stream.getTracks().forEach(t => t.stop()); return; }

      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      this.deviceId = track.getSettings().deviceId ?? deviceId;
      track.addEventListener('ended', () => {
        if (this.stream !== stream || this.destroyed) return;
        this.zone.run(() => this.fail('Camera unavailable: it was disconnected. Reconnect it and try again.'));
      });

      const video = this.videoRef.nativeElement;
      video.muted = true;               // an unmuted video may be refused autoplay
      video.srcObject = stream;
      await video.play();
      if (this.isStale(gen)) return;

      // "Camera ready" means frames are really arriving, not just that permission was given.
      await this.waitForFrames(video, gen);
      if (this.isStale(gen)) return;

      this.aspect = `${video.videoWidth} / ${video.videoHeight}`;
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.cameras = devices.filter(d => d.kind === 'videoinput' && d.deviceId);

      this.setPhase('detecting', 'Detecting face…', 'info');
      this.runLoop(gen);
    } catch (err) {
      if (this.isStale(gen)) return;
      this.releaseCamera();
      this.fail(cameraProblem(err));
    }
  }

  private waitForFrames(video: HTMLVideoElement, gen: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const began = performance.now();
      const check = () => {
        if (this.isStale(gen)) { resolve(); return; }
        if (video.videoWidth > 0 && video.readyState >= 2) { resolve(); return; }
        if (performance.now() - began > 10000) { reject({ name: 'NotReadableError' }); return; }
        setTimeout(check, 50);
      };
      check();
    });
  }

  // ── The one detection loop ───────────────────────────────────────────────

  private runLoop(gen: number): void {
    // Detection runs outside Angular's zone: 10 change-detection passes a second would be wasted.
    this.zone.runOutsideAngular(() => {
      const tick = (now: number) => {
        if (this.isStale(gen) || this.phase === 'done' || this.phase === 'error') return;
        if (this.phase === 'missed') { this.rafId = requestAnimationFrame(tick); return; }
        this.rafId = requestAnimationFrame(tick);
        if (now - this.lastDetect < DETECT_INTERVAL_MS) return;
        this.lastDetect = now;
        this.detectOnce(now);
      };
      this.rafId = requestAnimationFrame(tick);
    });
  }

  private stopLoop(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  private detectOnce(now: number): void {
    const video = this.videoRef.nativeElement;
    // Only a new frame is worth detecting on; the same frame twice would just repeat an answer.
    if (!this.detector || video.readyState < 2 || !video.videoWidth || video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = video.currentTime;

    let faces: { x: number; y: number; w: number; h: number }[] = [];
    try {
      const result = this.detector.detectForVideo(video, now);
      faces = result.detections
        .filter(d => !!d.boundingBox)
        .map(d => ({
          x: d.boundingBox!.originX / video.videoWidth,
          y: d.boundingBox!.originY / video.videoHeight,
          w: d.boundingBox!.width / video.videoWidth,
          h: d.boundingBox!.height / video.videoHeight,
        }));
    } catch {
      return; // a single bad frame is not an error
    }

    // While recording the burst the person is moving on purpose, so the placement rules are relaxed.
    if (this.phase === 'capturing') { this.render(faces[0] ?? null, null); return; }

    const verdict = judgeFace(faces, this.mode, () => this.brightness(video, now));
    this.render(faces.length === 1 ? faces[0] : null, verdict);

    if (verdict.ok) {
      this.stableSince ||= now;
      if (this.mode === 'verify' && this.autoStart && now - this.stableSince >= STABLE_MS) void this.recordBurst();
    } else {
      this.stableSince = 0;
    }
  }

  /** Mean brightness of the middle of the picture, sampled a couple of times a second. */
  private brightness(video: HTMLVideoElement, now: number): number {
    if (now - this.lastLumaAt < 500) return this.lastLuma;
    this.lastLumaAt = now;
    this.sample ??= Object.assign(document.createElement('canvas'), { width: 48, height: 36 });
    const ctx = this.sample.getContext('2d', { willReadFrequently: true });
    if (!ctx) return this.lastLuma;
    ctx.drawImage(video, video.videoWidth * 0.25, video.videoHeight * 0.15, video.videoWidth * 0.5, video.videoHeight * 0.7, 0, 0, 48, 36);
    const px = ctx.getImageData(0, 0, 48, 36).data;
    let total = 0;
    for (let i = 0; i < px.length; i += 4) total += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    this.lastLuma = total / (px.length / 4);
    return this.lastLuma;
  }

  private render(face: { x: number; y: number; w: number; h: number } | null, verdict: { ok: boolean; status: FaceStatus } | null): void {
    this.zone.run(() => {
      // The video is mirrored, so the box is mirrored with it.
      this.box = face ? { x: (1 - face.x - face.w) * 100, y: face.y * 100, w: face.w * 100, h: face.h * 100 } : null;
      if (verdict) {
        this.canTakePhoto = verdict.ok;
        this.setStatus(verdict.status);
      }
      this.cdr.markForCheck();
    });
  }

  // ── Verify: wait for the blink ───────────────────────────────────────────

  private async recordBurst(): Promise<void> {
    if (this.phase !== 'detecting') return;       // never two recordings at once
    const gen = this.generation;
    this.phase = 'capturing';
    this.blinkSeen = false;
    this.progress = 0;
    this.setStatus({ text: this.instruction, level: 'ok' });
    this.zone.run(() => this.cdr.markForCheck());

    const frames = this.landmarker ? await this.watchForBlink(gen) : await this.fixedRecording(gen);
    if (this.isStale(gen)) return;

    if (!frames) {
      this.zone.run(() => {
        this.phase = 'missed';
        this.stableSince = 0;
        this.setStatus({ text: BLINK_MISSED, level: 'warn' });
        this.cdr.markForCheck();
      });
      return;
    }

    this.stopLoop();
    this.releaseCamera();
    this.zone.run(() => {
      this.phase = 'done';
      this.box = null;
      this.setStatus({ text: 'Verifying identity…', level: 'info' });
      this.framesReady.emit(frames);
    });
  }

  /** After a missed blink: look for the face again, then ask once more. The camera stays on. */
  tryBlinkAgain(): void {
    if (this.phase !== 'missed') return;
    this.stableSince = 0;
    this.setPhase('detecting', 'Detecting face…', 'info');
  }

  /**
   * Samples a frame and its eye scores every SAMPLE_INTERVAL_MS until a blink is seen or time runs out.
   * Each score comes from the same video frame that is kept, so the frames sent show what was seen.
   */
  private async watchForBlink(gen: number): Promise<string[] | null> {
    const video = this.videoRef.nativeElement;
    const shots: string[] = [];
    const scores: number[] = [];
    const began = performance.now();

    while (performance.now() - began < BLINK_TIMEOUT_MS) {
      if (this.isStale(gen)) return null;
      const score = this.eyeScore(video);
      const shot = this.grab(video);
      if (shot && score !== null) { shots.push(shot); scores.push(score); }

      const blink = findBlink(scores);
      if (blink) {
        this.zone.run(() => {
          this.blinkSeen = true;
          this.progress = 100;
          this.setStatus({ text: BLINK_SEEN, level: 'ok' });
          this.cdr.markForCheck();
        });
        // A few frames with the eyes open again, so the recording plainly ends after the blink.
        for (let i = 0; i < FRAMES_AFTER_BLINK; i++) {
          await new Promise(r => setTimeout(r, SAMPLE_INTERVAL_MS));
          if (this.isStale(gen)) return null;
          const after = this.grab(video);
          if (after) shots.push(after);
        }
        const start = Math.max(0, blink.shut - FRAMES_BEFORE_BLINK);
        return shots.slice(start, start + MAX_FRAMES_SENT);
      }

      this.zone.run(() => {
        this.progress = Math.min(100, ((performance.now() - began) / BLINK_TIMEOUT_MS) * 100);
        this.cdr.markForCheck();
      });
      await new Promise(r => setTimeout(r, SAMPLE_INTERVAL_MS));
    }
    return null;
  }

  /** How shut both eyes are, 0 (open) to 1 (shut), or null when no face was found in this frame. */
  private eyeScore(video: HTMLVideoElement): number | null {
    try {
      const result = this.landmarker!.detectForVideo(video, performance.now());
      const shapes = result.faceBlendshapes?.[0]?.categories;
      if (!shapes) return null;
      const left = shapes.find(c => c.categoryName === 'eyeBlinkLeft')?.score;
      const right = shapes.find(c => c.categoryName === 'eyeBlinkRight')?.score;
      return left === undefined || right === undefined ? null : Math.min(left, right);
    } catch {
      return null;
    }
  }

  /** No landmark model: record a fixed stretch and let the server look for the blink. */
  private async fixedRecording(gen: number): Promise<string[] | null> {
    const video = this.videoRef.nativeElement;
    const frames: string[] = [];
    for (let i = 0; i < FALLBACK_FRAMES; i++) {
      if (this.isStale(gen)) return null;
      const shot = this.grab(video);
      if (shot) frames.push(shot);
      this.zone.run(() => { this.progress = ((i + 1) / FALLBACK_FRAMES) * 100; this.cdr.markForCheck(); });
      await new Promise(r => setTimeout(r, FALLBACK_INTERVAL_MS));
    }
    return frames;
  }

  // ── Enrol: one photo ─────────────────────────────────────────────────────

  takePhoto(): void {
    const shot = this.grab(this.videoRef.nativeElement);
    if (shot) this.photoReady.emit(shot);
  }

  /** The current frame as a JPEG data URI, scaled so a burst stays small. */
  private grab(video: HTMLVideoElement): string | null {
    if (!video.videoWidth) return null;
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);   // not mirrored: the server wants the real picture
    return canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private isStale(gen: number): boolean { return this.destroyed || gen !== this.generation; }

  private setPhase(phase: FaceCaptureComponent['phase'], text: string, level: FaceStatus['level']): void {
    this.phase = phase;
    this.setStatus({ text, level });
    this.cdr.markForCheck();
  }

  private setStatus(status: FaceStatus): void {
    if (status.text === this.status.text && status.level === this.status.level) return;
    this.status = status;
    this.statusChange.emit(status);
  }

  private fail(message: string): void {
    this.stopLoop();
    this.releaseCamera();
    this.phase = 'error';
    this.error = message;
    this.setStatus({ text: message, level: 'error' });
    this.failed.emit(message);
    this.cdr.markForCheck();
  }

  private releaseCamera(): void {
    this.stream?.getTracks().forEach(t => t.stop());
    this.stream = undefined;
    if (this.videoRef) this.videoRef.nativeElement.srcObject = null;
    this.canTakePhoto = false;
  }
}
