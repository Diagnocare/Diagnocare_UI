import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ToastrService } from 'ngx-toastr';

import {
  GpsAttendanceService, MissingCheckOut, MissingCheckOutStatus,
} from 'src/app/services/attendanceServices/gps-attendance.service';

/**
 * The employee's missing check-outs: past days they checked in to and never checked out of.
 * Shows nothing at all when there are none.
 *
 * Rules (enforced by the API, explained here): apply with the time you left within 7 calendar
 * days of the day, or it is counted as a half day. An approver then has 7 days to decide,
 * after which it is approved as filed. A rejection is final.
 */
@Component({
  selector: 'app-missing-check-out-mine',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <section class="mco" *ngIf="items.length" aria-labelledby="mco-title">
    <h3 id="mco-title">Missing check-outs</h3>

    <!-- Days waiting for the employee -->
    <article class="mco-card due" *ngFor="let m of open" role="alert">
      <header>
        <b>{{ m.attendanceDate }}</b> · checked in at {{ m.checkInTime }}, no check-out recorded
        <span class="left" [class.urgent]="(left(m.applySecondsLeft) ?? 0) < 86400">{{ countdown(m.applySecondsLeft) }}</span>
      </header>
      <p>Apply with the time you left by <b>{{ m.applyBy }}</b>, or the day will be counted as a <b>half day</b>.</p>

      <form class="mco-form" *ngIf="applying === m.missingCheckOutId; else applyBtn" (ngSubmit)="submit(m)">
        <label>Check-out time
          <input type="time" name="time" required [(ngModel)]="time" [min]="m.checkInTime">
        </label>
        <label>Reason <small>(optional)</small>
          <textarea name="reason" rows="2" maxlength="500" [(ngModel)]="reason" placeholder="e.g. Forgot to check out at the kiosk"></textarea>
        </label>
        <div class="row">
          <button type="submit" class="ok" [disabled]="busy || !time">Send for approval</button>
          <button type="button" (click)="applying = null" [disabled]="busy">Cancel</button>
        </div>
      </form>
      <ng-template #applyBtn>
        <button type="button" class="ok" (click)="startApply(m)">Apply</button>
      </ng-template>
    </article>

    <!-- Waiting for an approver -->
    <ng-container *ngIf="pending.length">
      <h4>Pending approval</h4>
      <article class="mco-card" *ngFor="let m of pending">
        <header><b>{{ m.attendanceDate }}</b> · {{ m.checkInTime }} – {{ m.requestedCheckOutTime }}
          <span class="pill s2">Pending</span></header>
        <small>Sent {{ m.submittedAt }}. Approved automatically after {{ m.decideBy }} if nobody decides
          ({{ countdown(m.decideSecondsLeft) }}).</small>
      </article>
    </ng-container>

    <!-- Decided -->
    <details *ngIf="history.length">
      <summary>History ({{ history.length }})</summary>
      <table>
        <thead><tr><th>Date</th><th>Check-in</th><th>Check-out</th><th>Status</th><th>Decision</th></tr></thead>
        <tbody>
          <tr *ngFor="let m of history">
            <td>{{ m.attendanceDate }}</td>
            <td>{{ m.checkInTime }}</td>
            <td>{{ m.newCheckOutTime ?? m.requestedCheckOutTime ?? '—' }}</td>
            <td><span class="pill" [ngClass]="'s' + m.status">{{ m.statusLabel }}</span></td>
            <td><small>{{ m.decidedByName }} {{ m.decidedAt }}{{ m.decisionNote ? ' — ' + m.decisionNote : '' }}</small></td>
          </tr>
        </tbody>
      </table>
    </details>
  </section>`,
  styles: [`
    .mco{max-width:1100px;margin:0 0 16px}
    .mco h3{margin:0 0 8px;font-size:1.1rem}.mco h4{margin:14px 0 4px;font-size:.95rem}
    .mco-card{border:1px solid #d9dee5;border-radius:10px;padding:10px 12px;margin:8px 0;background:#fff}
    .mco-card.due{border-color:#e0a800;background:#fff8e1}
    .mco-card header{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    .mco-card p{margin:6px 0}
    .left{margin-left:auto;font-weight:600;color:#8a5a00}.left.urgent{color:#b3261e}
    .mco-form{display:grid;gap:8px;max-width:420px;margin-top:6px}
    .mco-form label{display:flex;flex-direction:column;gap:3px}
    .row{display:flex;gap:8px}
    input,textarea{padding:7px;border:1px solid #c6ccd4;border-radius:6px;font:inherit}
    button{padding:7px 12px;border-radius:8px;border:1px solid #c6ccd4;cursor:pointer;background:#fff}
    button[disabled]{opacity:.6;cursor:default}
    .ok{background:#1a7f4b;color:#fff;border-color:#1a7f4b}
    table{border-collapse:collapse;width:100%;margin:8px 0;font-size:.9rem}
    th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e3e7ec}
    .pill{font-size:.75rem;background:#eef2f7;border-radius:999px;padding:1px 8px}
    .pill.s2{background:#fff3cd}.pill.s3,.pill.s4{background:#d8f3e3}.pill.s5{background:#fde2e1}.pill.s6{background:#ffe5cc}
    summary{cursor:pointer;margin-top:10px}
  `],
})
export class MissingCheckOutMineComponent implements OnInit, OnDestroy {
  items: MissingCheckOut[] = [];
  applying: number | null = null;
  time = '';
  reason = '';
  busy = false;

  /** When the list was loaded, so the server's seconds-left can be counted down locally. */
  private loadedAt = Date.now();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private svc: GpsAttendanceService, private toastr: ToastrService) {}

  ngOnInit(): void {
    this.load();
    // Re-render the countdowns once a minute.
    this.timer = setInterval(() => (this.items = [...this.items]), 60_000);
  }

  ngOnDestroy(): void { if (this.timer) clearInterval(this.timer); }

  get open(): MissingCheckOut[] { return this.items.filter(m => m.canApply && (this.left(m.applySecondsLeft) ?? 0) > 0); }
  get pending(): MissingCheckOut[] { return this.items.filter(m => m.status === MissingCheckOutStatus.Pending); }
  get history(): MissingCheckOut[] {
    return this.items.filter(m => m.status !== MissingCheckOutStatus.Pending && !this.open.includes(m));
  }

  load(): void {
    this.svc.myMissingCheckOuts().subscribe({
      next: list => { this.items = list; this.loadedAt = Date.now(); },
      error: () => (this.items = []),   // a side panel: never block the page over it
    });
  }

  startApply(m: MissingCheckOut): void {
    this.applying = m.missingCheckOutId;
    this.time = '';
    this.reason = '';
  }

  submit(m: MissingCheckOut): void {
    if (!this.time) return;
    this.busy = true;
    this.svc.submitMissingCheckOut(m.missingCheckOutId, this.time, this.reason.trim() || undefined).subscribe({
      next: r => {
        this.busy = false;
        if (r.success) { this.toastr.success(r.message); this.applying = null; this.load(); }
        else this.toastr.warning(r.message);
      },
      error: err => { this.busy = false; this.toastr.warning(err?.error?.message ?? 'Could not send your request.'); },
    });
  }

  /** Seconds left now, from the server's value at load time. */
  left(serverSeconds?: number): number | undefined {
    if (serverSeconds == null) return undefined;
    return Math.max(0, serverSeconds - Math.floor((Date.now() - this.loadedAt) / 1000));
  }

  countdown(serverSeconds?: number): string {
    const s = this.left(serverSeconds);
    if (s == null) return '';
    if (s <= 0) return 'time is up';
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h left`;
    if (h > 0) return `${h}h ${m}m left`;
    return `${Math.max(1, m)}m left`;
  }
}
