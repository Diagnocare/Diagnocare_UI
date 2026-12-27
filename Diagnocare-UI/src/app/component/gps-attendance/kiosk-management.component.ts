import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ToastrService } from 'ngx-toastr';
import { Observable } from 'rxjs';

import {
  GpsAttendanceService, GpsLocation, Kiosk, KioskHistoryItem, KioskLink,
} from 'src/app/services/attendanceServices/gps-attendance.service';

const STATUS: Record<number, string> = { 1: 'Active', 2: 'Inactive', 3: 'Revoked' };

/**
 * Administrators create kiosk links (/kiosk/{token}), copy or open them, switch them on and off,
 * revoke or regenerate them, assign them to a work location (whose geofence they use), release
 * the device binding and review each kiosk's recent attendance.
 */
@Component({
  selector: 'app-kiosk-management',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
  <section class="km">
    <header class="km-head">
      <div>
        <h2>Kiosk attendance links</h2>
        <p>A kiosk link opens a full-screen check-in page on a shared tablet or PC. It is the only way to check in and out: the camera
          recognises the employee's face (no ID to type), checks a blink, and the device's GPS must be inside the assigned location. The first browser to open a link is bound to it.</p>
      </div>
    </header>

    <form class="km-card km-new" (ngSubmit)="create()">
      <h3>Generate kiosk link</h3>
      <label>Kiosk name <input name="name" [(ngModel)]="newName" maxlength="100" required placeholder="e.g. Reception tablet"></label>
      <label>Location
        <select name="loc" [(ngModel)]="newLocationId" required>
          <option [ngValue]="0" disabled>Choose…</option>
          <option *ngFor="let l of activeLocations" [ngValue]="l.locationId">{{ l.name }} ({{ l.radiusMetres }} m)</option>
        </select>
      </label>
      <label>Valid for (days) <input name="days" type="number" min="1" max="365" [(ngModel)]="newDays"></label>
      <button type="submit" class="km-primary" [disabled]="busy || !newName.trim() || !newLocationId">Generate link</button>
    </form>

    <div class="km-link" *ngIf="shownLink" role="status">
      <strong>{{ shownLink.title }}</strong>
      <code>{{ shownLink.url }}</code>
      <div class="km-row">
        <button type="button" (click)="copy(shownLink.url)">Copy</button>
        <a [href]="shownLink.url" target="_blank" rel="noopener noreferrer">Open</a>
        <button type="button" class="km-link-btn" (click)="shownLink = undefined">Hide</button>
      </div>
      <small>Treat this link like a password: anyone with it can open the kiosk until it is bound to a device.</small>
    </div>

    <p *ngIf="!kiosks.length && !busy" class="km-empty">No kiosks yet.</p>

    <article class="km-card" *ngFor="let k of kiosks" [class.km-off]="k.status !== 1">
      <header class="km-row km-between">
        <div>
          <h3>{{ k.name }}</h3>
          <span class="km-pill" [attr.data-s]="k.status">{{ statusLabel(k.status) }}</span>
          <span class="km-pill" *ngIf="k.deviceBound">Device bound</span>
        </div>
        <div class="km-row">
          <ng-container *ngIf="k.status !== 3">
            <button type="button" *ngIf="k.hasLink" (click)="showLink(k)">Copy / open link</button>
            <span class="km-pill" *ngIf="!k.hasLink">No link yet: press Regenerate</span>
            <button type="button" (click)="toggle(k)">{{ k.status === 1 ? 'Deactivate' : 'Activate' }}</button>
            <button type="button" (click)="regenerate(k)">Regenerate</button>
            <button type="button" *ngIf="k.deviceBound" (click)="unbind(k)">Release device</button>
            <button type="button" class="km-danger" (click)="revoke(k)">Revoke</button>
          </ng-container>
          <button type="button" *ngIf="k.status === 3" (click)="regenerate(k)">Issue new link</button>
        </div>
      </header>

      <dl class="km-grid">
        <div><dt>Location</dt><dd>
          <ng-container *ngIf="editId !== k.kioskId">{{ k.locationName || '—' }} · {{ k.radiusMetres }} m
            <button type="button" class="km-link-btn" *ngIf="k.status !== 3" (click)="startEdit(k)">Change</button>
          </ng-container>
          <span *ngIf="editId === k.kioskId" class="km-edit">
            <input [(ngModel)]="editName" maxlength="100" aria-label="Kiosk name">
            <select [(ngModel)]="editLocationId" aria-label="Location">
              <option *ngFor="let l of activeLocations" [ngValue]="l.locationId">{{ l.name }}</option>
            </select>
            <input type="number" min="10" max="5000" [(ngModel)]="editRadius" aria-label="Geofence radius in metres"> m
            <button type="button" (click)="saveEdit(k)" [disabled]="busy">Save</button>
            <button type="button" class="km-link-btn" (click)="editId = 0">Cancel</button>
          </span>
        </dd></div>
        <div><dt>Last active</dt><dd>{{ k.lastActiveAt ? (k.lastActiveAt | date:'medium') : 'Never' }}</dd></div>
        <div><dt>Device</dt><dd>{{ k.deviceInfo || 'Not opened yet' }}</dd></div>
        <div><dt>Last verified position</dt><dd>
          <ng-container *ngIf="k.lastLocationAt; else none">
            {{ k.lastLatitude | number:'1.5-5' }}, {{ k.lastLongitude | number:'1.5-5' }} (±{{ k.lastAccuracyMetres | number:'1.0-0' }} m)
            · {{ k.lastLocationAt | date:'short' }}
          </ng-container>
          <ng-template #none>—</ng-template>
        </dd></div>
        <div><dt>Expires</dt><dd>{{ k.expiresAt | date:'mediumDate' }}</dd></div>
        <div *ngIf="k.revokedReason"><dt>Reason</dt><dd>{{ k.revokedReason }}</dd></div>
      </dl>

      <button type="button" class="km-link-btn" (click)="toggleHistory(k)">
        {{ historyId === k.kioskId ? 'Hide attendance history' : 'Show attendance history' }}
      </button>
      <table class="km-table" *ngIf="historyId === k.kioskId">
        <thead><tr><th>Time</th><th>Employee</th><th>Action</th><th>Result</th></tr></thead>
        <tbody>
          <tr *ngFor="let h of history">
            <td>{{ h.at | date:'short' }}</td>
            <td>{{ h.employeeName || ('#' + h.userId) }}</td>
            <td>{{ h.action }}</td>
            <td [class.ok]="h.success" [class.bad]="!h.success">{{ h.success ? 'Recorded' : (h.failureReason || 'Refused') }}</td>
          </tr>
          <tr *ngIf="!history.length"><td colspan="4">No attempts yet.</td></tr>
        </tbody>
      </table>
    </article>
  </section>
  `,
  styles: [`
    .km{max-width:1100px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:14px}
    .km-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
    .km-head h2{margin:0 0 4px}.km-head p{margin:0;color:#556;max-width:720px}
    .km-card{border:1px solid #d9dee5;border-radius:12px;padding:14px;background:#fff}
    .km-off{background:#f7f8fa}
    .km-new{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
    .km-new h3{width:100%;margin:0}
    label{display:flex;flex-direction:column;gap:4px;font-size:.88rem}
    input,select{font-size:15px;padding:8px;border:1px solid #c6ccd4;border-radius:8px}
    button,.km-link a{min-height:38px;padding:0 12px;border-radius:8px;border:1px solid #c6ccd4;background:#fff;cursor:pointer}
    button[disabled]{opacity:.5}
    .km-primary{background:#1a7f4b;color:#fff;border-color:#1a7f4b}
    .km-danger{color:#a12a1b;border-color:#e3a59d}
    .km-link-btn{border:0;background:none;color:#1a5fb4;text-decoration:underline;min-height:30px;padding:0 4px}
    .km-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
    .km-between{justify-content:space-between}
    .km-card h3{display:inline;margin:0 8px 0 0;font-size:1.05rem}
    .km-pill{font-size:.75rem;padding:2px 9px;border-radius:999px;background:#eef2f7;margin-right:4px}
    .km-pill[data-s="1"]{background:#dff5e6}.km-pill[data-s="2"]{background:#fdf1d8}.km-pill[data-s="3"]{background:#fde4e4}
    .km-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px 16px;margin:12px 0 6px}
    dt{font-size:.74rem;color:#667}dd{margin:0}
    .km-edit{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
    .km-edit input[type=number]{width:90px}
    .km-link{padding:12px;border-radius:10px;background:#eef4fd;display:flex;flex-direction:column;gap:8px}
    .km-link code{word-break:break-all;font-size:.85rem}
    .km-link a{display:inline-flex;align-items:center;text-decoration:none;color:inherit}
    .km-table{width:100%;border-collapse:collapse;font-size:.88rem;margin-top:8px}
    .km-table th,.km-table td{text-align:left;padding:6px;border-bottom:1px solid #eee}
    td.ok{color:#0d5c35}td.bad{color:#8c1d12}
    .km-empty{color:#667}
  `],
})
export class KioskManagementComponent implements OnInit {
  kiosks: Kiosk[] = [];
  locations: GpsLocation[] = [];
  busy = false;

  newName = '';
  newLocationId = 0;
  newDays = 365;

  shownLink?: { title: string; url: string };

  editId = 0;
  editName = '';
  editLocationId = 0;
  editRadius = 0;

  historyId = 0;
  history: KioskHistoryItem[] = [];

  constructor(private svc: GpsAttendanceService, private toastr: ToastrService) {}

  ngOnInit(): void { this.load(); }

  get activeLocations(): GpsLocation[] { return this.locations.filter(l => l.isActive); }

  statusLabel(s: number): string { return STATUS[s] ?? 'Unknown'; }

  load(): void {
    this.busy = true;
    this.svc.kioskList().subscribe({
      next: k => { this.kiosks = k; this.busy = false; },
      error: e => { this.busy = false; this.fail(e, 'Kiosks could not be loaded.'); },
    });
    this.svc.locations().subscribe({ next: l => (this.locations = l), error: () => {} });
  }

  create(): void {
    if (this.busy || !this.newName.trim() || !this.newLocationId) return;
    this.run(this.svc.kioskCreate(this.newName.trim(), this.newLocationId, this.newDays), (link: KioskLink) => {
      this.display(link, `Kiosk “${this.newName.trim()}” created`);
      this.newName = ''; this.newLocationId = 0;
    });
  }

  showLink(k: Kiosk): void {
    this.run(this.svc.kioskLink(k.kioskId), (link: KioskLink) => this.display(link, `Link for “${k.name}”`), false);
  }

  regenerate(k: Kiosk): void {
    if (!confirm(`Issue a new link for “${k.name}”? The current link stops working immediately and the device must open the new one.`)) return;
    this.run(this.svc.kioskRegenerate(k.kioskId), (link: KioskLink) => this.display(link, `New link for “${k.name}”`));
  }

  toggle(k: Kiosk): void {
    this.run(this.svc.kioskSetActive(k.kioskId, k.status !== 1), () =>
      this.toastr.success(k.status === 1 ? 'Kiosk deactivated.' : 'Kiosk activated.'));
  }

  revoke(k: Kiosk): void {
    const reason = prompt(`Revoke “${k.name}”? The link stops working immediately and cannot be restored. Reason:`);
    if (reason === null) return;
    this.run(this.svc.kioskRevoke(k.kioskId, reason.trim()), () => {
      this.toastr.success('Kiosk revoked.');
      if (this.shownLink?.title.includes(k.name)) this.shownLink = undefined;
    });
  }

  unbind(k: Kiosk): void {
    if (!confirm(`Release “${k.name}” from its current device? The next browser that opens the link will be bound to it.`)) return;
    this.run(this.svc.kioskUnbind(k.kioskId), () => this.toastr.success('Device released.'));
  }

  startEdit(k: Kiosk): void {
    this.editId = k.kioskId; this.editName = k.name;
    this.editLocationId = k.locationId ?? 0; this.editRadius = k.radiusMetres;
  }

  /** Name and location are the kiosk's; the radius belongs to the location and changes it for everyone there. */
  saveEdit(k: Kiosk): void {
    const loc = this.locations.find(l => l.locationId === this.editLocationId);
    if (!loc || !this.editName.trim()) return;
    this.busy = true;
    this.svc.kioskUpdate(k.kioskId, this.editName.trim(), loc.locationId).subscribe({
      next: () => {
        if (this.editRadius && this.editRadius !== loc.radiusMetres) {
          this.svc.saveLocation({ ...loc, radiusMetres: this.editRadius }).subscribe({
            next: r => { r.success ? this.toastr.success('Kiosk and location radius saved.') : this.toastr.warning(r.message); this.after(); },
            error: e => { this.fail(e, 'The radius could not be saved.'); this.after(); },
          });
        } else { this.toastr.success('Kiosk saved.'); this.after(); }
      },
      error: e => { this.busy = false; this.fail(e, 'The kiosk could not be saved.'); },
    });
  }

  toggleHistory(k: Kiosk): void {
    if (this.historyId === k.kioskId) { this.historyId = 0; return; }
    this.historyId = k.kioskId; this.history = [];
    this.svc.kioskHistory(k.kioskId).subscribe({ next: h => (this.history = h), error: e => this.fail(e, 'History could not be loaded.') });
  }

  copy(url: string): void {
    navigator.clipboard?.writeText(url).then(
      () => this.toastr.success('Link copied.'),
      () => this.toastr.warning('Copy failed — select the link and copy it manually.'));
  }

  private display(link: KioskLink, title: string): void {
    this.shownLink = { title, url: window.location.origin + link.path };
  }

  private after(): void { this.busy = false; this.editId = 0; this.load(); }

  private run<T>(call: Observable<T>, done: (r: T) => void, reload = true): void {
    this.busy = true;
    call.subscribe({
      next: r => { this.busy = false; done(r); if (reload) this.load(); },
      error: e => { this.busy = false; this.fail(e, 'The action failed.'); },
    });
  }

  private fail(e: any, fallback: string): void {
    this.toastr.warning(e?.error?.message ?? e?.error?.title ?? fallback);
  }
}
