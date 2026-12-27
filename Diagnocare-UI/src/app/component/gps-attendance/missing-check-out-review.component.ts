import { Component, EventEmitter, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ToastrService } from 'ngx-toastr';

import {
  GpsAttendanceService, MissingCheckOut, MissingCheckOutStatus,
} from 'src/app/services/attendanceServices/gps-attendance.service';

/**
 * Approvers' queue of missing check-out requests (Admin and Super Admin; the API enforces it
 * with the AttendanceCorrection policy and refuses self-approval). Pending first, with the
 * time left before the request is approved automatically.
 */
@Component({
  selector: 'app-missing-check-out-review',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <section>
    <p class="hint">Employees who checked in but did not check out apply here with the time they left.
      A request nobody decides within 7 days is approved automatically; a rejection is final.
      A day nobody applies for within 7 days is counted as a half day.</p>
    <label>Show
      <select [(ngModel)]="status" (change)="load()">
        <option [ngValue]="2">Pending</option>
        <option [ngValue]="1">Waiting for the employee</option>
        <option [ngValue]="3">Approved</option>
        <option [ngValue]="4">Auto Approved</option>
        <option [ngValue]="5">Rejected</option>
        <option [ngValue]="6">Half Day (not applied)</option>
        <option [ngValue]="0">All</option>
      </select>
    </label>
    <p *ngIf="!items.length">Nothing here.</p>

    <article class="card" *ngFor="let m of items" [class.urgent]="isUrgent(m)">
      <header>
        <b>{{ m.fullName }}</b> · {{ m.attendanceDate }} · in {{ m.checkInTime }}
        <ng-container *ngIf="m.requestedCheckOutTime"> · asks for out {{ m.requestedCheckOutTime }}</ng-container>
        <span class="pill" [ngClass]="'s' + m.status">{{ m.statusLabel }}</span>
      </header>
      <p *ngIf="m.reason">{{ m.reason }}</p>
      <small *ngIf="m.status === S.Pending">Sent {{ m.submittedAt }} · auto-approves after {{ m.decideBy }} ({{ countdown(m.decideSecondsLeft) }})</small>
      <small *ngIf="m.status === S.AwaitingRequest">Employee can apply until {{ m.applyBy }}</small>
      <p *ngIf="m.decidedAt"><small>
        {{ m.statusLabel }} {{ m.decidedByName ? 'by ' + m.decidedByName : '' }} {{ m.decidedAt }}{{ m.decisionNote ? ' — ' + m.decisionNote : '' }}
        <ng-container *ngIf="m.previousStatus && m.newStatus"> · {{ m.previousStatus }} → {{ m.newStatus }}</ng-container>
      </small></p>
      <div *ngIf="m.status === S.Pending" class="actions">
        <input type="text" placeholder="Note (required to reject)" [(ngModel)]="notes[m.missingCheckOutId]">
        <button class="ok" (click)="decide(m, true)" [disabled]="busy">Approve</button>
        <button class="no" (click)="decide(m, false)" [disabled]="busy">Reject</button>
      </div>
    </article>
  </section>`,
  styles: [`
    .hint{color:#556;font-size:.88rem;margin:0 0 10px}
    .card{border:1px solid #d9dee5;border-radius:10px;padding:10px;margin:10px 0;background:#fff}
    .card.urgent{border-color:#c0392b}
    .pill{font-size:.75rem;background:#eef2f7;border-radius:999px;padding:1px 8px;margin-left:6px}
    .pill.s2{background:#fff3cd}.pill.s3,.pill.s4{background:#d8f3e3}.pill.s5{background:#fde2e1}.pill.s6{background:#ffe5cc}
    .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px}.actions input{flex:1;min-width:200px;padding:6px}
    .ok{background:#1a7f4b;color:#fff}.no{background:#b3261e;color:#fff}
    button{padding:7px 12px;border-radius:8px;border:1px solid #c6ccd4;cursor:pointer}
    select,input{padding:7px;border:1px solid #c6ccd4;border-radius:6px}
  `],
})
export class MissingCheckOutReviewComponent implements OnInit {
  /** Emitted after a decision, so the parent can refresh its badge. */
  @Output() changed = new EventEmitter<void>();

  readonly S = MissingCheckOutStatus;
  status = 2;
  items: MissingCheckOut[] = [];
  notes: Record<number, string> = {};
  busy = false;

  constructor(private svc: GpsAttendanceService, private toastr: ToastrService) {}

  ngOnInit(): void { this.load(); }

  load(): void {
    this.svc.missingCheckOuts(this.status || undefined).subscribe(r => (this.items = r.items));
  }

  decide(m: MissingCheckOut, approve: boolean): void {
    const note = (this.notes[m.missingCheckOutId] ?? '').trim();
    if (!approve && note.length < 5) { this.toastr.warning('Enter a reason to reject.'); return; }

    this.busy = true;
    const call = approve
      ? this.svc.approveMissingCheckOut(m.missingCheckOutId, note || undefined)
      : this.svc.rejectMissingCheckOut(m.missingCheckOutId, note);
    call.subscribe({
      next: r => {
        this.busy = false;
        r.success ? this.toastr.success(r.message) : this.toastr.warning(r.message);
        this.load();
        this.changed.emit();
      },
      error: err => { this.busy = false; this.toastr.warning(err?.error?.message ?? 'Could not save the decision.'); },
    });
  }

  /** Under a day before it is approved automatically. */
  isUrgent(m: MissingCheckOut): boolean {
    return m.status === MissingCheckOutStatus.Pending && (m.decideSecondsLeft ?? Infinity) < 86400;
  }

  countdown(s?: number): string {
    if (s == null) return '';
    if (s <= 0) return 'due now';
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    return d > 0 ? `${d}d ${h}h left` : h > 0 ? `${h}h ${m}m left` : `${Math.max(1, m)}m left`;
  }
}
