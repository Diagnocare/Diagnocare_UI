import { Component, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ToastrService } from 'ngx-toastr';

import {
  GpsAttendanceService, GpsToday, GpsException, FaceSelfStatus,
} from 'src/app/services/attendanceServices/gps-attendance.service';
import { FaceEnrolPanelComponent, FaceEnrolSubmission } from 'src/app/shared/face-capture/face-enrol-panel.component';
import { gpsProblem } from './attendance-ui.helpers';

/** Exception type the API requires GPS coordinates for (AttendanceExceptionType.AlternativeLocation). */
const ALTERNATIVE_LOCATION = 3;

/**
 * The employee's own attendance for today. It does not record attendance: check-in and
 * check-out happen only at a kiosk (face recognition + blink). The personal-device punch was
 * removed in the API as well, so there is no route for it.
 *
 * What is here: today's status and times, registering one's own face (the kiosk recognises
 * only registered faces), and an exception request for when the kiosk could not be used,
 * which an administrator approves before anything is recorded.
 */
@Component({
  selector: 'app-attendance-today',
  standalone: true,
  imports: [CommonModule, FormsModule, FaceEnrolPanelComponent],
  template: `
  <section class="gca" *ngIf="today">
    <header class="gca-head">
      <div>
        <h3>Today · {{ today.dayName }} {{ today.date }}</h3>
        <small *ngIf="today.shiftName">Shift {{ today.shiftName }} {{ today.shiftStart }}–{{ today.shiftEnd }}</small>
      </div>
      <span class="gca-pill">{{ today.displayStatusLabel }}</span>
    </header>

    <div class="gca-times">
      <div><label>Check in</label><strong>{{ today.checkInAt || '—' }}</strong></div>
      <div><label>Check out</label><strong>{{ today.checkOutAt || '—' }}</strong></div>
      <div><label>Worked</label><strong>{{ worked(today.workedMinutes) }}</strong></div>
      <div *ngIf="today.lateMinutes > 0"><label>Late</label><strong>{{ today.lateMinutes }} min</strong></div>
    </div>

    <p class="gca-blocked" *ngIf="today.blockedReason">{{ today.blockedReason }}</p>

    <p class="gca-kiosk" *ngIf="today.canCheckIn || today.canCheckOut">
      <strong>{{ today.canCheckIn ? 'Check in' : 'Check out' }} at the attendance kiosk.</strong>
      Look at the kiosk camera and blink when asked. Attendance cannot be marked from your own phone or computer.
    </p>

    <!-- Face registration: the kiosk recognises only registered faces -->
    <div class="gca-note" *ngIf="face && face.onRoster === false && !today.blockedReason">{{ face.unavailableReason }}</div>
    <div class="gca-note bad" *ngIf="face && face.onRoster !== false && !face.available">
      Face recognition is not available on the server right now{{ face.unavailableReason ? ': ' + face.unavailableReason : '' }}.
    </div>
    <div class="gca-note" *ngIf="face?.available && face?.onRoster !== false && !face?.enrolled && !enrolling">
      <strong>Register your face first.</strong> The kiosk can only recognise you once your face is registered.
      <button type="button" class="btn-in gca-inline" (click)="enrolling = true">Register my face</button>
    </div>
    <div class="gca-enrol" *ngIf="enrolling">
      <app-face-enrol-panel #enrolPanel [busy]="busy" (submitted)="enrol($event)" (cancelled)="enrolling = false"></app-face-enrol-panel>
    </div>

    <!-- Exception request: the kiosk could not be used -->
    <div class="gca-ex" *ngIf="showException">
      <h4>Ask an administrator to record it</h4>
      <p>Use this only if you could not use the kiosk. Nothing is recorded until an administrator approves.</p>
      <div class="gca-row" *ngIf="today.locations.length > 1">
        <label for="gca-loc">Location</label>
        <select id="gca-loc" [(ngModel)]="locationId">
          <option *ngFor="let l of today.locations" [ngValue]="l.locationId">{{ l.name }}</option>
        </select>
      </div>
      <div class="gca-row">
        <label for="gca-type">What happened?</label>
        <select id="gca-type" [(ngModel)]="exType">
          <option [ngValue]="1">The kiosk could not get its location</option>
          <option [ngValue]="2">No network connection</option>
          <option [ngValue]="3">I am at a different work location (shares your location)</option>
          <option [ngValue]="4">Something else (e.g. the kiosk did not recognise me)</option>
        </select>
      </div>
      <div class="gca-row">
        <label for="gca-reason">Reason (required)</label>
        <textarea id="gca-reason" rows="3" maxlength="500" [(ngModel)]="exReason"></textarea>
      </div>
      <button type="button" class="btn-in" (click)="sendException()" [disabled]="busy || exReason.trim().length < 10">
        Send request
      </button>
      <button type="button" class="btn-link" (click)="showException = false">Cancel</button>
    </div>
    <button type="button" class="btn-link" *ngIf="!showException && (today.canCheckIn || today.canCheckOut)"
            (click)="openException()">Couldn't use the kiosk? Ask an administrator</button>

    <div class="gca-foot" *ngIf="face?.enrolled">
      <small>Face registered{{ face?.enrolledAt ? ' on ' + (face?.enrolledAt | date:'mediumDate') : '' }}.</small>
      <button type="button" class="btn-link" *ngIf="!face?.deletionRequestedAt" (click)="requestDeletion()">Ask to delete my face data</button>
      <small *ngIf="face?.deletionRequestedAt">Deletion requested {{ face?.deletionRequestedAt | date:'medium' }} — waiting for an administrator.</small>
    </div>

    <div class="gca-list" *ngIf="exceptions.length">
      <h4>My requests</h4>
      <ul>
        <li *ngFor="let e of exceptions">
          <span>{{ e.attendanceDate }} · {{ e.actionLabel }} · {{ e.exceptionTypeLabel }}</span>
          <span class="gca-pill" [class.approved]="e.status === 2" [class.rejected]="e.status === 3">{{ e.statusLabel }}</span>
          <small *ngIf="e.reviewNote">“{{ e.reviewNote }}”</small>
          <button type="button" class="btn-link" *ngIf="e.status === 1" (click)="cancel(e)">Cancel</button>
        </li>
      </ul>
    </div>
  </section>
  <p *ngIf="!today && loadError">{{ loadError }}</p>
  `,
  styles: [`
    .gca{max-width:640px;margin:0 auto;padding:16px;border:1px solid #d9dee5;border-radius:14px;background:#fff}
    .gca-head{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}
    .gca-head h3{margin:0;font-size:1.05rem}
    .gca-pill{font-size:.78rem;padding:2px 10px;border-radius:999px;background:#eef2f7}
    .gca-pill.approved{background:#dff5e6}.gca-pill.rejected{background:#fde4e4}
    .gca-times{display:grid;grid-template-columns:repeat(auto-fit,minmax(90px,1fr));gap:8px;margin:14px 0}
    .gca-times label{display:block;font-size:.72rem;color:#667}
    .gca-kiosk{padding:12px;border-radius:10px;background:#eef4fd;margin:10px 0}
    .gca-row{display:flex;flex-direction:column;gap:4px;margin:10px 0}
    .gca-row select,.gca-row textarea{font-size:16px;padding:10px;border:1px solid #c6ccd4;border-radius:8px}
    button{font-size:1rem;min-height:48px;border-radius:10px;border:0;cursor:pointer}
    .btn-in{background:#1a7f4b;color:#fff}
    button[disabled]{opacity:.5;cursor:not-allowed}
    .btn-link{background:none;color:#1a5fb4;min-height:36px;text-decoration:underline}
    .gca-inline{display:block;margin-top:8px;padding:0 18px}
    .gca-note{padding:12px;border-radius:10px;background:#eef4fd;margin:10px 0}
    .gca-note.bad{background:#fde4e4}
    .gca-enrol{margin:10px 0}
    .gca-blocked{color:#8a5a00}
    .gca-ex{margin-top:14px;padding:12px;border:1px dashed #c6ccd4;border-radius:10px}
    .gca-foot{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px;color:#556}
    .gca-list ul{list-style:none;padding:0}.gca-list li{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid #eee}
  `],
})
export class AttendanceTodayComponent implements OnInit {
  @ViewChild('enrolPanel') enrolPanel?: FaceEnrolPanelComponent;

  today?: GpsToday;
  face?: FaceSelfStatus;
  exceptions: GpsException[] = [];
  loadError = '';

  locationId = 0;
  busy = false;
  enrolling = false;

  showException = false;
  exType = 1;
  exReason = '';
  private exAction: 1 | 2 = 1;

  constructor(private svc: GpsAttendanceService, private toastr: ToastrService) {}

  ngOnInit(): void { this.reload(); }

  worked(min?: number): string { return min == null ? '—' : `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, '0')}m`; }

  private reload(): void {
    this.svc.getToday().subscribe({
      next: t => {
        this.today = t;
        if (!this.locationId) {
          this.locationId = (t.locations.find(l => l.isPrimary) ?? t.locations[0])?.locationId ?? 0;
        }
      },
      error: () => { this.loadError = 'Could not load today’s attendance.'; },
    });
    this.svc.faceStatus().subscribe({ next: f => (this.face = f), error: () => {} });
    this.svc.myExceptions().subscribe({ next: e => (this.exceptions = e), error: () => {} });
  }

  // ── Self enrolment and deletion ─────────────────────────────────────────────
  enrol(s: FaceEnrolSubmission): void {
    this.busy = true;
    this.svc.enrolOwnFace(s.images, s.consentGiven).subscribe({
      next: r => {
        this.busy = false;
        if (r.success) { this.toastr.success(r.message); this.enrolling = false; this.reload(); }
        else { this.toastr.warning(r.message); this.enrolPanel?.reset(); }
      },
      error: err => {
        this.busy = false;
        this.toastr.warning(err?.error?.message ?? 'Your face could not be saved. Try again.');
        this.enrolPanel?.reset();
      },
    });
  }

  requestDeletion(): void {
    if (!confirm('Ask an administrator to delete your face data? The kiosk will not recognise you until you register again.')) return;
    this.svc.requestOwnFaceDeletion().subscribe({
      next: r => { r.success ? this.toastr.success(r.message) : this.toastr.warning(r.message); this.reload(); },
      error: err => this.toastr.warning(err?.error?.message ?? 'The request could not be sent.'),
    });
  }

  // ── Exception request ─────────────────────────────────────────────────────
  openException(): void {
    this.exAction = this.today?.canCheckOut && !this.today?.canCheckIn ? 2 : 1;
    this.showException = true;
  }

  async sendException(): Promise<void> {
    if (this.busy) return;
    this.busy = true;

    // Only "different work location" needs where the employee is; the API refuses it without.
    let coords: GeolocationCoordinates | undefined;
    if (this.exType === ALTERNATIVE_LOCATION) {
      try {
        coords = (await this.svc.getPosition()).coords;
      } catch (err: any) {
        this.busy = false;
        this.toastr.warning(gpsProblem(err) + ' Your location is needed for a different-location request.');
        return;
      }
    }

    this.svc.createException({
      exceptionType: this.exType,
      action: this.exAction,
      locationId: this.locationId,
      reason: this.exReason.trim(),
      latitude: coords?.latitude ?? null,
      longitude: coords?.longitude ?? null,
      accuracyMetres: coords?.accuracy ?? null,
    }).subscribe({
      next: r => {
        this.busy = false;
        if (r.success) { this.toastr.success(r.message); this.showException = false; this.exReason = ''; this.reload(); }
        else this.toastr.warning(r.message);
      },
      error: err => {
        this.busy = false;
        this.toastr.warning(err?.error?.message ?? 'The request could not be sent. Try again when you are online.');
      },
    });
  }

  cancel(e: GpsException): void {
    this.svc.cancelException(e.exceptionId).subscribe({ next: () => this.reload(), error: () => {} });
  }
}
