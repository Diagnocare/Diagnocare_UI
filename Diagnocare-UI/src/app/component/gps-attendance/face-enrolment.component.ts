import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ToastrService } from 'ngx-toastr';

import {
  FaceAttempt, FaceEnrolmentStaff, GpsAttendanceService,
} from 'src/app/services/attendanceServices/gps-attendance.service';
import { FaceEnrolPanelComponent, FaceEnrolSubmission } from 'src/app/shared/face-capture/face-enrol-panel.component';

/**
 * Administrators enrol (multi-angle, with recorded consent) or remove staff faces, act on deletion
 * requests, and review face verification attempts. Only enrolment status is shown — never a template.
 */
@Component({
  selector: 'app-face-enrolment',
  standalone: true,
  imports: [CommonModule, FormsModule, FaceEnrolPanelComponent],
  template: `
    <p class="fe-error" *ngIf="loadError" role="alert">{{ loadError }}</p>

    <div class="fe-banner fe-banner-warn" *ngIf="loaded && !available" role="status">
      <strong>Face verification is unavailable</strong>
      <span>The face recognition models could not be loaded on the server, so faces cannot be enrolled or checked.
        Check the API log for the reason.</span>
    </div>
    <div class="fe-banner" *ngIf="available">
      Enrol an employee only after they have agreed to it. Five guided photos are taken; none are kept — only an
      encrypted template. A face already registered to another employee is refused.
    </div>

    <div class="fe-capture" *ngIf="target">
      <div class="fe-capture-head">
        <span class="fe-avatar">{{ initials(target.fullName) }}</span>
        <div><strong>Enrol {{ target.fullName }}</strong><small>ID {{ target.userId }}</small></div>
      </div>
      <app-face-enrol-panel #panel [subjectName]="target.fullName" [busy]="busy"
        consentText="The employee has been told how their face data is used and has agreed to it."
        (submitted)="enrol($event, panel)" (cancelled)="target = undefined"></app-face-enrol-panel>
    </div>

    <div class="fe-bar" *ngIf="staff.length">
      <input type="search" placeholder="Search name or ID" aria-label="Search employees"
             [value]="search" (input)="search = $any($event.target).value">
      <span class="fe-count">
        <b>{{ enrolledCount }}</b> of {{ staff.length }} enrolled
        <ng-container *ngIf="deletionCount"> · <b class="fe-warn">{{ deletionCount }}</b> deletion request(s)</ng-container>
      </span>
    </div>

    <p *ngIf="loaded && !staff.length">No active employees.</p>
    <p *ngIf="staff.length && !visible.length">No employee matches "{{ search }}".</p>

    <div class="fe-list" *ngIf="visible.length">
      <div class="fe-row" *ngFor="let s of visible">
        <span class="fe-avatar">{{ initials(s.fullName) }}</span>
        <div class="fe-who">
          <strong>{{ s.fullName }}</strong>
          <small>ID {{ s.userId }}</small>
        </div>
        <span class="fe-badge" [class.fe-on]="s.isEnrolled">
          {{ s.isEnrolled ? 'Enrolled ' + (s.enrolledAt | date:'dd-MM-yyyy') : 'Not enrolled' }}
        </span>
        <span class="fe-badge" *ngIf="s.isEnrolled && s.consentGiven === false">No consent on record</span>
        <span class="fe-badge fe-del" *ngIf="s.deletionRequestedAt">Deletion requested {{ s.deletionRequestedAt | date:'dd-MM-yyyy' }}</span>
        <div class="fe-actions">
          <button type="button" class="fe-primary" (click)="target = s" [disabled]="!available || busy"
                  [attr.title]="available ? null : 'Face verification is not set up on the server yet'">
            {{ s.isEnrolled ? 'Enrol again' : 'Enrol' }}
          </button>
          <button type="button" *ngIf="s.isEnrolled" (click)="remove(s)" [disabled]="busy">
            {{ s.deletionRequestedAt ? 'Delete (requested)' : 'Remove' }}
          </button>
        </div>
      </div>
    </div>

    <section class="fe-attempts">
      <h4>Face verification attempts</h4>
      <div class="fe-bar">
        <label>From <input type="date" [(ngModel)]="from"></label>
        <label>To <input type="date" [(ngModel)]="to"></label>
        <label class="fe-inline"><input type="checkbox" [(ngModel)]="failedOnly"> Failed / review only</label>
        <button type="button" (click)="loadAttempts()">Show</button>
      </div>
      <table *ngIf="attempts.length" class="fe-table">
        <thead><tr><th>Time</th><th>Employee</th><th>Action</th><th>Result</th><th>Match</th><th>Liveness</th><th>Score</th><th>Where</th></tr></thead>
        <tbody>
          <tr *ngFor="let a of attempts">
            <td>{{ a.capturedAt | date:'short' }}</td>
            <td>{{ a.employeeName || ('#' + a.userId) }}</td>
            <td>{{ a.action }}</td>
            <td [class.fe-ok]="a.decision === 'Verified'" [class.fe-bad]="a.decision !== 'Verified'">
              {{ a.decision }}<small *ngIf="a.failureReason"> · {{ a.failureReason }}</small></td>
            <td>{{ a.match }}</td>
            <td>{{ a.liveness }}</td>
            <td>{{ a.matchScore != null ? (a.matchScore | number:'1.2-2') : '—' }}</td>
            <td>{{ a.deviceId ? 'Kiosk #' + a.deviceId : 'Own device' }}</td>
          </tr>
        </tbody>
      </table>
      <p *ngIf="attemptsLoaded && !attempts.length">No attempts in this period.</p>
    </section>
  `,
  styles: [`
    .fe-error{color:#b3261e}
    .fe-banner{display:flex;flex-direction:column;gap:2px;padding:10px 14px;margin:0 0 12px;border-radius:10px;
      background:#eef3fa;color:#27425f;font-size:.9rem}
    .fe-banner-warn{background:#fff4de;color:#7a4b00;border:1px solid #f0d9a8}
    .fe-capture{max-width:480px;margin:0 0 14px;padding:12px;border:1px solid #d6dce4;border-radius:12px;background:#fff}
    .fe-capture-head{display:flex;align-items:center;gap:10px;margin-bottom:8px}
    .fe-capture-head div,.fe-who{display:flex;flex-direction:column;min-width:0}
    small{color:#6b7480}
    .fe-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 10px;flex-wrap:wrap}
    .fe-bar input{flex:1 1 220px;max-width:340px;min-height:40px;padding:6px 12px;border:1px solid #c6ccd4;border-radius:8px}
    .fe-count{color:#4b5560;font-size:.9rem}
    .fe-list{border:1px solid #e3e7ec;border-radius:12px;overflow:hidden;background:#fff}
    .fe-row{display:flex;align-items:center;gap:12px;padding:10px 14px;border-bottom:1px solid #eef1f4;flex-wrap:wrap}
    .fe-row:last-child{border-bottom:0}
    .fe-who{flex:1 1 160px}
    .fe-avatar{flex:none;width:38px;height:38px;border-radius:50%;background:#e4ecf7;color:#27425f;
      display:inline-flex;align-items:center;justify-content:center;font-weight:600;font-size:.85rem}
    .fe-badge{padding:3px 10px;border-radius:999px;font-size:.8rem;background:#f1f3f5;color:#5a636e;white-space:nowrap}
    .fe-badge.fe-on{background:#e3f5e8;color:#1b6b34}
    .fe-actions{display:flex;gap:6px}
    button{min-height:40px;padding:7px 14px;border-radius:8px;border:1px solid #c6ccd4;background:#fff;cursor:pointer}
    button.fe-primary{background:#1f5fae;border-color:#1f5fae;color:#fff}
    button[disabled]{opacity:.5;cursor:not-allowed}
    .fe-capture{max-width:680px}
    .fe-del{background:#fde4e4;color:#8c1d12}.fe-warn{color:#8c1d12}
    .fe-attempts{margin-top:18px}
    .fe-attempts label{display:flex;align-items:center;gap:6px;font-size:.88rem}
    .fe-attempts input[type=date]{min-height:38px;padding:4px 8px;border:1px solid #c6ccd4;border-radius:8px}
    .fe-table{width:100%;border-collapse:collapse;font-size:.86rem;background:#fff}
    .fe-table th,.fe-table td{text-align:left;padding:6px 8px;border-bottom:1px solid #eef1f4}
    td.fe-ok{color:#1b6b34}td.fe-bad{color:#8c1d12}
  `],
})
export class FaceEnrolmentComponent implements OnInit {
  staff: FaceEnrolmentStaff[] = [];
  available = false;
  loaded = false;
  busy = false;
  loadError = '';
  search = '';
  target?: FaceEnrolmentStaff;

  attempts: FaceAttempt[] = [];
  attemptsLoaded = false;
  from = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  to = new Date().toISOString().slice(0, 10);
  failedOnly = true;

  constructor(private svc: GpsAttendanceService, private toastr: ToastrService) {}

  ngOnInit(): void { this.load(); }

  get enrolledCount(): number { return this.staff.filter(s => s.isEnrolled).length; }

  get deletionCount(): number { return this.staff.filter(s => !!s.deletionRequestedAt).length; }

  get visible(): FaceEnrolmentStaff[] {
    const q = this.search.trim().toLowerCase();
    return q
      ? this.staff.filter(s => s.fullName.toLowerCase().includes(q) || String(s.userId).includes(q))
      : this.staff;
  }

  initials(name: string): string {
    const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  load(): void {
    this.svc.faceEnrolments().subscribe({
      next: list => { this.staff = list.staff; this.available = list.available; this.loaded = true; this.loadError = ''; },
      error: () => { this.loadError = 'Could not load face enrolments.'; },
    });
  }

  enrol(sub: FaceEnrolSubmission, panel: FaceEnrolPanelComponent): void {
    const person = this.target;
    if (!person || this.busy) return;
    this.busy = true;
    this.svc.enrolFace(person.userId, sub.images, sub.consentGiven).subscribe({
      next: r => {
        this.busy = false;
        if (r.success) { this.toastr.success(r.message); this.target = undefined; this.load(); }
        else { this.toastr.warning(r.message); panel.reset(); }
      },
      error: err => { this.busy = false; this.toastr.warning(err?.error?.message ?? 'Could not enrol the face.'); panel.reset(); },
    });
  }

  loadAttempts(): void {
    this.svc.faceAttempts(this.from, this.to, this.failedOnly).subscribe({
      next: a => { this.attempts = a; this.attemptsLoaded = true; },
      error: err => this.toastr.warning(err?.error?.message ?? 'Could not load attempts.'),
    });
  }

  remove(person: FaceEnrolmentStaff): void {
    if (!confirm(`Delete the face template of ${person.fullName}? It is erased and cannot be restored; they must enrol again to use face attendance.`)) return;
    this.run(this.svc.removeFace(person.userId), 'Could not remove the face.');
  }

  private run(call: ReturnType<GpsAttendanceService['removeFace']>, fallback: string): void {
    this.busy = true;
    call.subscribe({
      next: r => { this.busy = false; this.toastr.success(r.message); this.load(); },
      error: err => { this.busy = false; this.toastr.warning(err?.error?.message ?? fallback); },
    });
  }
}
