import { Component, HostListener, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';

import {
  FaceChallenge, FaceIdentifyRequest, FacePunchResult, GpsAttendanceService, KioskInfo,
} from 'src/app/services/attendanceServices/gps-attendance.service';
import {
  BLINK_INSTRUCTION, BLINK_SEEN, FaceCaptureComponent, FaceStatus,
} from 'src/app/shared/face-capture/face-capture.component';
import { gpsProblem, newIdempotencyKey } from './attendance-ui.helpers';

/** Seconds before a screen moves on by itself. */
export const RESET_AFTER = { idleCamera: 90, success: 6, failure: 15 };
/** How often the kiosk asks the server whether its link is still valid. No GPS is read for this. */
const HEARTBEAT_SECONDS = 120;
/** The challenge is renewed in place while the camera waits, so it is never stale when a blink comes. */
const CHALLENGE_REFRESH_SECONDS = 60;
/** The location pass is renewed this long before it expires, and only while nobody is mid-check. */
const PASS_RENEW_EARLY_SECONDS = 60;
const PASS_RENEW_RETRY_SECONDS = 15;

export const KIOSK_INSTRUCTION = 'Position your face in front of the camera and blink.';
export const NOT_RECOGNISED = 'Face not recognized. Please contact your administrator.';

/** API FaceAttemptDecision.Review: only a supervisor can take this further. */
const REVIEW = 2;
/** Failure reasons worth another try: no usable face or not recognised (27), no blink (28). */
const RETRYABLE = [13, 27, 28, 32];
/** Used when the server does not say how long the confirmation stays up. */
const DEFAULT_CONFIRM_SECONDS = 15;
/** API KioskAttendanceStatus.CheckedIn. */
const CHECKED_IN = 2;
/** API AttendanceFailureReason.LocationCheckRequired: the pass expired or is not valid. */
const LOCATION_CHECK_REQUIRED = 31;

type Step = 'loading' | 'locating' | 'location' | 'locked' | 'standby' | 'camera' | 'busy' | 'confirm' | 'result';
type LocationProblem = 'denied' | 'outside' | 'unavailable';

interface Outcome {
  ok: boolean;
  message: string;
  name?: string;
  userId?: number;
  position?: string;
  /** 1 = check in, 2 = check out. */
  action?: number;
  recordedAt?: string;
  lateMinutes?: number;
  retry?: boolean;
  /** Nobody was recognised: show the other ways to have attendance recorded. */
  unknown?: boolean;
  /** The answer to the first send never arrived: send the same punch (same key) again. */
  resend?: boolean;
}

/** A recognised employee being asked to confirm. Nothing has been recorded. */
interface Confirmation {
  token: string;
  name: string;
  userId?: number;
  position?: string;
  /** 1 = check in, 2 = check out. */
  action: number;
  checkedIn: boolean;
  checkInAt?: string;
}

/**
 * Kiosk attendance reached through an administrator-generated link, /kiosk/{token}.
 *
 *  1. On load the kiosk reads GPS once and the server checks it against the kiosk's own location.
 *     The server answers with a signed, short-lived location pass, held in memory only.
 *  2. The camera then starts by itself. The person looks at it and blinks; the frames go to the
 *     server with the pass, never with fresh coordinates, so no GPS is read during detection,
 *     the blink or recognition.
 *  3. The server validates the pass (signature, this kiosk, this location, expiry), re-checks its
 *     fix against the location as it is now, recognises the face, checks the blink, and records
 *     the check-in or check-out. The browser decides nothing.
 *
 *  - The pass is renewed in the background shortly before it expires, only when nobody is in the
 *    middle of a check. A denied permission is never asked for again without the Retry button.
 *  - The token is read from the URL only and sent in a header; it is never written to storage.
 */
@Component({
  selector: 'app-face-kiosk',
  standalone: true,
  imports: [CommonModule, FaceCaptureComponent],
  template: `
  <main class="fk" (click)="wake()">
    <header class="fk-top" *ngIf="info">
      <div>
        <strong>{{ info.name }}</strong>
        <small *ngIf="info.locationName">{{ info.locationName }}</small>
      </div>
      <div class="fk-gps" [attr.data-s]="gpsState" role="status">
        <span class="dot" aria-hidden="true"></span>{{ gpsText }}
      </div>
      <time>{{ now | date:'EEE d MMM · HH:mm' }}</time>
      <button type="button" class="fk-fs" *ngIf="canFullscreen && !isFullscreen" (click)="fullscreen(); $event.stopPropagation()">Full screen</button>
    </header>

    <ng-container [ngSwitch]="step">
      <section *ngSwitchCase="'loading'" role="status">
        <span class="spin" aria-hidden="true"></span>
        <h1>Starting kiosk…</h1>
      </section>

      <section *ngSwitchCase="'locating'" role="status">
        <span class="spin" aria-hidden="true"></span>
        <h1>Checking location…</h1>
        <p class="fk-note">This is done once. Allow location access if the browser asks.</p>
      </section>

      <section *ngSwitchCase="'location'" class="fk-bad" role="alert">
        <p class="fk-mark" aria-hidden="true">⌖</p>
        <h1>{{ locationTitle }}</h1>
        <p class="fk-message">{{ locationMessage }}</p>
        <p class="fk-alt" *ngIf="locationProblem === 'denied'">
          Open the browser's site settings (the icon next to the address), set <strong>Location</strong> to
          <strong>Allow</strong>, then press Retry.
        </p>
        <div class="fk-actions"><button type="button" class="fk-go" (click)="locate()">Retry</button></div>
      </section>

      <section *ngSwitchCase="'locked'" class="fk-bad" role="alert">
        <p class="fk-mark" aria-hidden="true">!</p>
        <h1>Kiosk unavailable</h1>
        <p class="fk-message">{{ lockReason }}</p>
        <div class="fk-actions"><button type="button" (click)="boot()">Try again</button></div>
      </section>

      <section *ngSwitchCase="'standby'" class="fk-home">
        <time class="fk-clock">{{ now | date:'HH:mm' }}</time>
        <p class="fk-date">{{ now | date:'EEEE, d MMMM' }}</p>
        <button type="button" class="fk-start" (click)="openCamera(); $event.stopPropagation()">
          <span class="fk-face" aria-hidden="true"></span>
          Mark Attendance
        </button>
        <p class="fk-note">Tap anywhere to start the camera. No employee ID needed.</p>
      </section>

      <section *ngSwitchCase="'camera'" class="fk-wide">
        <h1>{{ instruction }}</h1>
        <ol class="fk-steps" aria-label="Progress">
          <li *ngFor="let s of stages; let i = index"
              [class.done]="stage > i" [class.now]="stage === i">
            <span aria-hidden="true">{{ stage > i ? '✓' : i + 1 }}</span>{{ s }}
          </li>
        </ol>
        <app-face-capture *ngIf="challenge" mode="verify"
                          (framesReady)="send($event)" (failed)="cameraFailed($event)"
                          (statusChange)="onFaceStatus($event)"></app-face-capture>
        <p class="fk-note">Your face is used only to record attendance.</p>
      </section>

      <section *ngSwitchCase="'confirm'" class="fk-confirm" role="alertdialog" aria-labelledby="fk-confirm-title">
        <div class="fk-avatar" aria-hidden="true">{{ initials }}</div>
        <h1 id="fk-confirm-title">Welcome, {{ confirmation?.name }}!</h1>
        <p class="fk-who">
          <span>Employee ID {{ confirmation?.userId }}</span>
          <span *ngIf="confirmation?.position">{{ confirmation?.position }}</span>
        </p>
        <p class="fk-badge fk-status">
          Current status: {{ confirmation?.checkedIn ? 'Checked in' : 'Not checked in' }}
          <ng-container *ngIf="confirmation?.checkedIn && confirmation?.checkInAt"> · since {{ confirmation?.checkInAt }}</ng-container>
        </p>
        <p class="fk-message">
          {{ confirmation?.action === 2
              ? 'You are currently checked in. Do you want to check out?'
              : 'Face verified. Do you want to check in?' }}
        </p>
        <div class="fk-choices">
          <button type="button" class="fk-yes" (click)="confirmYes(); $event.stopPropagation()">
            {{ confirmation?.action === 2 ? 'YES, CHECK OUT' : 'YES, CHECK IN' }}
          </button>
          <button type="button" class="fk-no" (click)="confirmNo(); $event.stopPropagation()">NO, CANCEL</button>
        </div>
        <p class="fk-note" aria-live="off">Nothing is recorded unless you press Yes. Returning to the start in {{ confirmLeft }} s.</p>
      </section>

      <section *ngSwitchCase="'busy'" role="status">
        <span class="spin" aria-hidden="true"></span>
        <h1>{{ busyText }}</h1>
      </section>

      <section *ngSwitchCase="'result'" [class.fk-ok]="outcome?.ok" [class.fk-bad]="!outcome?.ok" role="status">
        <p class="fk-mark" aria-hidden="true">{{ outcome?.ok ? '✓' : '!' }}</p>
        <ng-container *ngIf="outcome?.name">
          <h1>{{ outcome?.ok ? (outcome?.action === 2 ? 'Goodbye, ' : 'Welcome, ') : '' }}{{ outcome?.name }}</h1>
          <p class="fk-who">
            <span>Employee ID {{ outcome?.userId }}</span>
            <span *ngIf="outcome?.position">{{ outcome?.position }}</span>
          </p>
        </ng-container>
        <p class="fk-badge" *ngIf="outcome?.ok">
          {{ outcome?.action === 2 ? 'Checked out' : 'Checked in' }} · {{ outcome?.recordedAt }}
        </p>
        <p class="fk-message">{{ outcome?.message }}</p>
        <p *ngIf="outcome?.lateMinutes">{{ outcome?.lateMinutes }} minute(s) late</p>
        <p class="fk-alt" *ngIf="outcome?.unknown">
          Not enrolled yet, or still not recognised? Your administrator can record your attendance
          for you: on the Attendance page you can register your face, or ask an administrator to record today.
        </p>
        <div class="fk-actions">
          <button type="button" class="fk-go" *ngIf="outcome?.retry" (click)="retry(); $event.stopPropagation()">Try again</button>
          <button type="button" class="fk-go" *ngIf="outcome?.resend" (click)="resend(); $event.stopPropagation()">Send again</button>
          <button type="button" (click)="next(); $event.stopPropagation()">Done</button>
        </div>
      </section>
    </ng-container>
  </main>`,
  styles: [`
    :host{display:block}
    .fk{min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;
        background:radial-gradient(circle at 50% 0%,#1d3557 0%,#0f1b2d 60%);color:#fff;text-align:center;padding:72px 16px 16px;position:relative;user-select:none}
    .fk-top{position:absolute;top:0;left:0;right:0;display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between;
            padding:10px 16px;background:rgba(255,255,255,.06);text-align:left;font-size:.95rem}
    .fk-top small{display:block;color:#b8c4d6}
    .fk-gps{display:flex;align-items:center;gap:8px}
    .dot{width:12px;height:12px;border-radius:50%;background:#8896a8}
    [data-s=ok] .dot{background:#35d07f}[data-s=bad] .dot{background:#ff6b5b}[data-s=pending] .dot{background:#f5b83d;animation:pulse 1s infinite}
    @keyframes pulse{50%{opacity:.35}}
    .fk-fs{font-size:.9rem;min-height:36px;padding:0 12px;background:transparent;color:#fff;border:1px solid rgba(255,255,255,.4)}
    section{width:100%;max-width:480px}
    section.fk-wide{max-width:680px}
    h1{font-size:1.7rem;margin:0 0 14px;line-height:1.25}
    .fk-clock{display:block;font:700 4.5rem/1 ui-sans-serif,system-ui,sans-serif;letter-spacing:.02em}
    .fk-date{color:#b8c4d6;font-size:1.2rem;margin:6px 0 32px}
    .fk-start{display:flex;flex-direction:column;align-items:center;gap:14px;width:100%;min-height:200px;font-size:1.9rem;font-weight:700;
              background:#1a7f4b;color:#fff;border-radius:24px;box-shadow:0 12px 32px rgba(0,0,0,.35)}
    .fk-start:active{transform:scale(.98)}
    .fk-face{width:72px;height:88px;border:5px solid rgba(255,255,255,.9);border-radius:50%;position:relative}
    .fk-face::before,.fk-face::after{content:'';position:absolute;top:34%;width:10px;height:10px;border-radius:50%;background:#fff}
    .fk-face::before{left:22%}.fk-face::after{right:22%}
    .fk-note{color:#b8c4d6;font-size:1rem;margin-top:16px}
    .fk-steps{display:flex;justify-content:center;gap:8px;list-style:none;padding:0;margin:0 0 14px;flex-wrap:wrap}
    .fk-steps li{display:flex;align-items:center;gap:8px;padding:6px 14px 6px 6px;border-radius:999px;background:rgba(255,255,255,.08);color:#b8c4d6;font-size:1rem}
    .fk-steps li span{width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.15);font-weight:700}
    .fk-steps li.now{color:#fff;background:rgba(53,208,127,.18)}
    .fk-steps li.now span{background:#f5b83d;color:#0f1b2d}
    .fk-steps li.done{color:#fff}
    .fk-steps li.done span{background:#35d07f;color:#0f1b2d}
    button{font-size:1.4rem;min-height:64px;border-radius:12px;border:0;background:#fff;color:#0f1b2d;cursor:pointer;touch-action:manipulation}
    .fk-go{background:#1a7f4b;color:#fff}
    .fk-actions{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:10px;margin-top:20px}
    .fk-mark{font-size:4rem;line-height:1;margin:0 auto 12px;width:96px;height:96px;border-radius:50%;
             display:flex;align-items:center;justify-content:center}
    .fk-ok .fk-mark{background:#1a7f4b;animation:pop .35s ease-out}.fk-bad .fk-mark{background:#b3541e}
    @keyframes pop{from{transform:scale(.6);opacity:0}}
    .fk-confirm{max-width:640px}
    .fk-avatar{width:104px;height:104px;border-radius:50%;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;
               background:#2c4a73;font-size:2.6rem;font-weight:700;letter-spacing:.04em}
    .fk-status{background:rgba(245,184,61,.2);color:#ffd98a}
    .fk-choices{display:grid;gap:14px;margin-top:22px}
    .fk-choices button{min-height:96px;font-size:1.9rem;font-weight:700;border-radius:18px;width:100%}
    .fk-yes{background:#1a7f4b;color:#fff}
    .fk-no{background:#fff;color:#0f1b2d}
    .fk-who{display:flex;justify-content:center;flex-wrap:wrap;gap:6px 16px;color:#b8c4d6;font-size:1.1rem;margin:-6px 0 12px}
    .fk-badge{display:inline-block;padding:8px 18px;border-radius:999px;background:rgba(53,208,127,.2);color:#8ff0bd;font-size:1.3rem;font-weight:700;margin:0 0 8px}
    .fk-message{font-size:1.25rem}
    .fk-alt{color:#b8c4d6;font-size:1rem;background:rgba(255,255,255,.06);border-radius:12px;padding:12px 14px}
    .spin{display:inline-block;width:48px;height:48px;border-radius:50%;border:5px solid rgba(255,255,255,.25);border-top-color:#fff;animation:rot .9s linear infinite;margin-bottom:12px}
    @keyframes rot{to{transform:rotate(360deg)}}
    app-face-capture{display:block;color:#0f1b2d}
    @media (max-height:600px){.fk-clock{font-size:3rem}.fk-start{min-height:140px}}
    @media (prefers-reduced-motion: reduce){.spin,[data-s=pending] .dot,.fk-ok .fk-mark{animation:none}}
  `],
})
export class FaceKioskComponent implements OnInit, OnDestroy {
  readonly instruction = KIOSK_INSTRUCTION;
  readonly stages = ['Face detected', 'Blink', 'Recognising'];

  /** In memory only — the URL is its sole source. */
  private token = '';
  info?: KioskInfo;
  step: Step = 'loading';
  lockReason = '';
  busyText = 'Please wait…';

  locationProblem?: LocationProblem;
  locationTitle = '';
  locationMessage = '';

  challenge?: FaceChallenge;
  /** 0 finding the face, 1 waiting for the blink, 2 blink seen and recognising. */
  stage = 0;
  outcome?: Outcome;
  confirmation?: Confirmation;
  confirmLeft = DEFAULT_CONFIRM_SECONDS;
  private confirmTimer?: ReturnType<typeof setInterval>;
  /** The confirm request in flight or lost: sent again unchanged (same token), so it records once. */
  private pendingConfirm?: { confirmationToken: string };

  gpsState: 'ok' | 'bad' | 'pending' | 'idle' = 'idle';
  gpsText = 'Location not checked';
  now = new Date();
  readonly canFullscreen = typeof document !== 'undefined' && !!document.documentElement.requestFullscreen;
  isFullscreen = false;

  /** The server-signed result of the one location check, and when the kiosk stops using it. Memory only. */
  private pass?: string;
  private passExpiresAt = 0;
  private renewing = false;

  private pending?: FaceIdentifyRequest;
  private timer?: ReturnType<typeof setTimeout>;
  private renewTimer?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private challengeTimer?: ReturnType<typeof setInterval>;
  private clock?: ReturnType<typeof setInterval>;

  constructor(private svc: GpsAttendanceService, private route: ActivatedRoute) {}

  ngOnInit(): void {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    this.clock = setInterval(() => (this.now = new Date()), 15000);
    this.boot();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
    clearInterval(this.confirmTimer);
    clearTimeout(this.renewTimer);
    clearInterval(this.heartbeat);
    clearInterval(this.challengeTimer);
    clearInterval(this.clock);
  }

  @HostListener('document:fullscreenchange')
  onFullscreen(): void { this.isFullscreen = !!document.fullscreenElement; }

  fullscreen(): void { document.documentElement.requestFullscreen?.().catch(() => {}); }

  /** A tap anywhere, or Enter / Space, on the standby screen starts the camera again. */
  @HostListener('window:keydown', ['$event'])
  key(event: KeyboardEvent): void {
    if (this.step === 'standby' && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); this.openCamera(); }
  }

  wake(): void { if (this.step === 'standby') this.openCamera(); }

  // ── Start-up and the periodic check that the link is still valid ─────────────
  boot(): void {
    clearInterval(this.heartbeat);
    if (!/^dcatt_[A-Za-z0-9_-]{20,}$/.test(this.token)) {
      this.lock('This kiosk link is not valid. Ask an administrator for a new link.');
      return;
    }
    this.step = 'loading';
    this.svc.kioskInfo(this.token).subscribe({
      next: info => {
        this.info = info;
        if (!info.faceAvailable) {
          this.lock(`Face verification is not available on the server${info.faceUnavailableReason ? ': ' + info.faceUnavailableReason : ''}.`);
          return;
        }
        this.heartbeat = setInterval(() => this.beat(), HEARTBEAT_SECONDS * 1000);
        if (this.hasPass()) this.openCamera(); else void this.locate();
      },
      error: err => this.lock(this.describe(err)),
    });
  }

  /** Revocation, deactivation and expiry of the link take effect even when nobody is using the screen. */
  private beat(): void {
    if (this.step === 'locked') return;
    this.svc.kioskInfo(this.token).subscribe({
      next: info => (this.info = info),
      error: err => { if (err?.status === 401 || err?.status === 403) { clearInterval(this.heartbeat); this.lock(this.describe(err)); } },
    });
  }

  // ── Location: read once, then the signed pass stands in for it ─────────────
  hasPass(): boolean { return !!this.pass && Date.now() < this.passExpiresAt; }

  /** The one GPS reading of a session (and of each renewal). Called on load, by Retry, and before expiry. */
  async locate(): Promise<void> {
    this.clearPass();
    this.step = 'locating';
    if (await this.checkLocation()) this.openCamera();
  }

  /**
   * Reads GPS once and asks the server to check it. On success keeps the pass; on failure shows the
   * location screen (permission, outside the area, or unavailable) and does not ask again by itself.
   */
  private async checkLocation(): Promise<boolean> {
    this.gpsState = 'pending'; this.gpsText = 'Checking location…';
    let pos: GeolocationPosition;
    try {
      pos = await this.svc.getPosition();
    } catch (err: any) {
      const denied = err?.code === 1;
      this.locationFailed(denied ? 'denied' : 'unavailable',
        denied ? 'Location access is needed' : 'Location could not be determined',
        denied ? 'Attendance needs this device\'s location. Enable location access for this site.' : gpsProblem(err));
      return false;
    }
    const c = pos.coords;
    return new Promise(resolve => {
      this.svc.kioskLocationCheck(this.token, { latitude: c.latitude, longitude: c.longitude, accuracyMetres: c.accuracy }).subscribe({
        next: r => {
          if (r.verified && r.locationPass) {
            this.pass = r.locationPass;
            // A little before the server's expiry, so a pass is never sent at the last second.
            this.passExpiresAt = Date.now() + Math.max(30, (r.passExpiresInSeconds ?? 600) - 15) * 1000;
            this.gpsState = 'ok';
            this.gpsText = 'Location verified' + (r.distanceMetres != null ? ` · ${Math.round(r.distanceMetres)} m` : '');
            this.scheduleRenewal();
            resolve(true);
            return;
          }
          if (r.verified) {
            // Inside the geofence, but no signed pass came back, so no punch could be accepted.
            // Happens when the API is older than this page or its biometric key is not set.
            this.locationFailed('unavailable', 'Location verified, but the kiosk cannot continue',
              'The server did not return a location pass. Please ask your administrator to update or restart the attendance server.');
          } else {
            this.locationFailed('outside', 'Attendance is not allowed here', r.message);
          }
          resolve(false);
        },
        error: err => {
          if (err?.status === 401 || err?.status === 403) this.lock(this.describe(err));
          else this.locationFailed('unavailable', 'Location could not be checked', this.describe(err));
          resolve(false);
        },
      });
    });
  }

  private locationFailed(problem: LocationProblem, title: string, message: string): void {
    this.clearPass();
    this.gpsState = 'bad';
    this.gpsText = title;
    this.locationProblem = problem;
    this.locationTitle = title;
    this.locationMessage = message;
    if (this.step === 'locked') return;
    this.stopCamera();
    clearTimeout(this.timer);
    this.step = 'location';
  }

  private clearPass(): void {
    this.pass = undefined;
    this.passExpiresAt = 0;
    clearTimeout(this.renewTimer);
  }

  private scheduleRenewal(delayMs = this.passExpiresAt - Date.now() - PASS_RENEW_EARLY_SECONDS * 1000): void {
    clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => void this.renew(), Math.max(1000, delayMs));
  }

  /** Renews the pass in the background, but never while someone is in the middle of a check. */
  private async renew(): Promise<void> {
    if (this.renewing || this.step === 'locked' || this.step === 'location' || this.step === 'locating') return;
    if (this.step === 'busy' || this.step === 'confirm' || (this.step === 'camera' && this.stage > 0)) {
      this.scheduleRenewal(PASS_RENEW_RETRY_SECONDS * 1000);
      return;
    }
    this.renewing = true;
    try { await this.checkLocation(); } finally { this.renewing = false; }
  }

  // ── Face ────────────────────────────────────────────────────────────────
  /** Starts the camera with a fresh liveness challenge. The location is not read again. */
  openCamera(): void {
    if (this.step === 'locked') return;
    if (!this.hasPass()) { void this.locate(); return; }
    this.wait('Starting camera…');
    this.svc.kioskChallenge(this.token).subscribe({
      next: c => {
        this.challenge = c;
        this.stage = 0;
        this.step = 'camera';
        this.idleAfter(RESET_AFTER.idleCamera);
        // Renewed in place: the camera keeps running and a blink is never met by a stale challenge.
        clearInterval(this.challengeTimer);
        this.challengeTimer = setInterval(() => this.refreshChallenge(), CHALLENGE_REFRESH_SECONDS * 1000);
      },
      error: err => this.handleError(err),
    });
  }

  private refreshChallenge(): void {
    if (this.step !== 'camera' || this.stage > 0) return;
    this.svc.kioskChallenge(this.token).subscribe({
      next: c => { if (this.step === 'camera' && this.challenge) this.challenge = c; },
      error: err => { if (err?.status === 401 || err?.status === 403) this.lock(this.describe(err)); },
    });
  }

  onFaceStatus(s: FaceStatus): void {
    if (s.text === BLINK_SEEN || s.text.startsWith('Verifying')) this.stage = 2;
    else if (s.text === BLINK_INSTRUCTION) this.stage = 1;
    else if (s.level !== 'ok') this.stage = 0;
    // Someone is in front of the camera: keep it on. An empty frame lets it go to standby.
    if (!s.text.startsWith('No face')) this.idleAfter(RESET_AFTER.idleCamera);
  }

  cameraFailed(reason: string): void {
    this.show({ ok: false, message: reason, retry: true });
  }

  /** The frames are in: send them with the location pass. No GPS reading here. */
  async send(frames: string[]): Promise<void> {
    if (!this.challenge) return;
    const challenge = this.challenge.challenge;
    this.stopCamera();
    if (!this.hasPass()) {
      // Only if the pass ran out during this very check: one reading, then carry on.
      this.wait('Checking location…');
      if (!(await this.checkLocation())) return;
    }
    this.pending = { frames, challenge, idempotencyKey: newIdempotencyKey(), locationPass: this.pass! };
    this.resend();
  }

  resend(): void {
    if (this.pendingConfirm) { void this.sendConfirm(); return; }
    if (!this.pending) return;
    this.wait('Recognising your face…');
    this.svc.kioskIdentify(this.token, this.pending).subscribe({
      next: result => this.showPunch(result),
      error: err => {
        if (err?.status === 401 || err?.status === 403) { this.lock(this.describe(err)); return; }
        this.show({
          ok: false, message: this.describe(err),
          // No answer: the punch may or may not be recorded. The same key again finds out without recording twice.
          resend: err?.status === 0 || err?.status >= 500,
        });
      },
    });
  }

  retry(): void {
    this.pending = undefined;
    this.openCamera();
  }

  /** After a result: straight back to the camera for the next person. */
  next(): void {
    if (this.step === 'locked' || this.step === 'location') return;
    this.outcome = undefined;
    this.pending = undefined;
    this.pendingConfirm = undefined;
    this.openCamera();
  }

  private showPunch(result: FacePunchResult): void {
    this.pending = undefined;
    if (result.failureReason === LOCATION_CHECK_REQUIRED) {
      // The server no longer accepts the pass (expired, or the kiosk was moved): check once more.
      void this.locate();
      return;
    }
    if (result.requiresConfirmation && result.confirmationToken && result.fullName) {
      this.askToConfirm(result);
      return;
    }
    this.show({
      ok: result.success,
      name: result.fullName,
      userId: result.userId,
      position: result.position,
      action: result.action,
      recordedAt: result.recordedAt,
      message: result.success ? 'Attendance recorded successfully.' : result.message,
      lateMinutes: result.success && result.action === 1 ? result.lateMinutes : 0,
      retry: !result.success && result.decision !== REVIEW && RETRYABLE.includes(result.failureReason),
      unknown: !result.success && result.userId == null && result.message === NOT_RECOGNISED,
    });
  }

  get initials(): string {
    return (this.confirmation?.name ?? '').split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase();
  }

  // ── Confirmation: face matching only identifies; the employee decides ───────
  private askToConfirm(result: FacePunchResult): void {
    clearTimeout(this.timer);
    this.stopCamera();
    this.confirmation = {
      token: result.confirmationToken!,
      name: result.fullName!,
      userId: result.userId,
      position: result.position,
      action: result.action ?? 1,
      checkedIn: result.currentStatus === CHECKED_IN,
      checkInAt: result.checkInAt,
    };
    this.confirmLeft = result.confirmTimeoutSeconds ?? DEFAULT_CONFIRM_SECONDS;
    this.step = 'confirm';
    clearInterval(this.confirmTimer);
    this.confirmTimer = setInterval(() => {
      if (--this.confirmLeft <= 0) this.dismissConfirmation(true);
    }, 1000);
  }

  /** "No", or no answer in time: back to the ready screen, with nothing recorded. */
  confirmNo(): void { this.dismissConfirmation(false); }

  private dismissConfirmation(timedOut: boolean): void {
    clearInterval(this.confirmTimer);
    const c = this.confirmation;
    this.confirmation = undefined;
    this.pendingConfirm = undefined;
    this.pending = undefined;
    if (this.step !== 'confirm') return;
    // Audit only; a failure to log changes nothing for the employee.
    if (c) this.svc.kioskCancel(this.token, { confirmationToken: c.token, timedOut }).subscribe({ error: () => {} });
    this.step = 'standby';
  }

  /** "Yes": the only thing that records attendance. A second tap is ignored (the screen is busy). */
  confirmYes(): void {
    const c = this.confirmation;
    if (!c || this.step !== 'confirm') return;
    clearInterval(this.confirmTimer);
    this.pendingConfirm = { confirmationToken: c.token };
    void this.sendConfirm();
  }

  private async sendConfirm(): Promise<void> {
    if (!this.pendingConfirm) return;
    this.wait('Recording your attendance…');
    if (!this.hasPass() && !(await this.checkLocation())) return;
    this.svc.kioskConfirm(this.token, { ...this.pendingConfirm, locationPass: this.pass! }).subscribe({
      next: result => {
        this.pendingConfirm = undefined;
        this.confirmation = undefined;
        this.showPunch({ ...result, requiresConfirmation: false });
      },
      error: err => {
        if (err?.status === 401 || err?.status === 403) { this.lock(this.describe(err)); return; }
        // No answer: it may or may not have been recorded. Sending the same confirmation again
        // finds out and never records twice.
        const lost = err?.status === 0 || err?.status >= 500;
        if (!lost) this.pendingConfirm = undefined;
        this.show({ ok: false, message: lost
          ? 'The answer did not arrive, so it is not known whether this was recorded. Press Send again.'
          : this.describe(err), resend: lost });
      },
    });
  }

  private show(outcome: Outcome): void {
    this.outcome = outcome;
    this.stopCamera();
    this.step = 'result';
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.next(), (outcome.ok ? RESET_AFTER.success : RESET_AFTER.failure) * 1000);
  }

  private handleError(err: { status?: number }): void {
    if (err?.status === 401 || err?.status === 403) this.lock(this.describe(err));
    else this.show({ ok: false, message: this.describe(err), retry: true });
  }

  private stopCamera(): void {
    clearInterval(this.challengeTimer);
    this.challenge = undefined;
  }

  private lock(reason: string): void {
    clearTimeout(this.timer);
    clearInterval(this.confirmTimer);
    this.stopCamera();
    this.lockReason = reason;
    this.step = 'locked';
  }

  /** No timer while a request is out, so its answer cannot land on the next employee's screen. */
  private wait(text: string): void {
    clearTimeout(this.timer);
    this.busyText = text;
    this.step = 'busy';
  }

  /** With nobody in front of it the camera turns off; the location pass is kept. */
  private idleAfter(seconds: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.step !== 'camera' || this.stage > 0) return;
      this.stopCamera();
      this.step = 'standby';
    }, seconds * 1000);
  }

  private describe(err: { status?: number }): string {
    switch (err?.status) {
      case 401: return 'This kiosk link has expired, been revoked, deactivated, or is in use on another device. Please see your administrator.';
      case 403: return 'This kiosk is not allowed to record attendance. Please see your administrator.';
      case 413: return 'The photos were too large to send. Try again.';
      case 429: return 'Too many attempts. Wait a minute and try again.';
      default: return 'Cannot reach the server. Nothing was recorded. Please try again.';
    }
  }
}
