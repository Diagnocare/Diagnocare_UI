import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';

import { TokenService } from 'src/app/core/interceptors/token.service';
import { AttendanceComponent } from '../attendance/attendance.component';
import { RequestsListComponent } from '../attendance-request/requests-list/requests-list.component';
import { GpsAttendanceAdminComponent } from '../gps-attendance/gps-attendance-admin.component';
import { KioskManagementComponent } from '../gps-attendance/kiosk-management.component';
import { MissingCheckOutMineComponent } from '../gps-attendance/missing-check-out-mine.component';
import { MyAttendanceComponent } from '../my-attendance/my-attendance.component';
import { AttendanceTab, visibleAttendanceTabs } from './attendance-access';

/**
 * Attendance Management: one page for check-in and own attendance, requests, the all-staff
 * register, face + GPS administration and kiosk links.
 *
 * It only arranges the existing components; each keeps its own logic and API calls. A section the
 * user may not open is neither shown nor created (so it never calls the API), and its code is
 * loaded only when its tab is opened. The selected tab lives in `?tab=` so links and the browser's
 * back button work, and the old addresses (/attendance, /gps-attendance, …) redirect here.
 */
@Component({
  selector: 'app-attendance-management',
  standalone: true,
  imports: [MissingCheckOutMineComponent, MyAttendanceComponent, RequestsListComponent, AttendanceComponent, GpsAttendanceAdminComponent, KioskManagementComponent],
  template: `
  <div class="am">
    <h1 class="am-title">Attendance</h1>
    @if (tabs.length > 1) {
      <nav class="am-tabs" role="tablist" aria-label="Attendance sections">
        @for (t of tabs; track t) {
          <button type="button" role="tab" [id]="'am-tab-' + t" [attr.aria-selected]="tab === t"
                  [class.on]="tab === t" (click)="open(t)">{{ label(t) }}</button>
        }
      </nav>
    }

    <section role="tabpanel" [attr.aria-labelledby]="'am-tab-' + tab">
      @switch (tab) {
        @case ('mine')     { @defer { <app-missing-check-out-mine /><app-my-attendance /> }          @placeholder { <p class="am-wait">Loading…</p> } }
        @case ('requests') { @defer { <app-requests-list /> }          @placeholder { <p class="am-wait">Loading…</p> } }
        @case ('register') { @defer { <app-attendance /> }             @placeholder { <p class="am-wait">Loading…</p> } }
        @case ('admin')    { @defer { <app-gps-attendance-admin /> }   @placeholder { <p class="am-wait">Loading…</p> } }
        @case ('kiosks')   { @defer { <app-kiosk-management /> }       @placeholder { <p class="am-wait">Loading…</p> } }
        @default           { <p class="am-wait">You do not have access to attendance.</p> }
      }
    </section>
  </div>`,
  styles: [`
    .am{padding:16px 16px 0}
    .am-title{font-size:1.4rem;margin:0 0 10px}
    .am-tabs{display:flex;gap:6px;flex-wrap:wrap;border-bottom:1px solid #dfe3e8;margin-bottom:4px}
    .am-tabs button{padding:9px 16px;border:0;border-bottom:3px solid transparent;background:none;cursor:pointer;font-weight:500;color:#44505c}
    .am-tabs button.on{border-bottom-color:#1a5fb4;color:#1a5fb4}
    .am-tabs button:focus-visible{outline:2px solid #1a5fb4;outline-offset:2px}
    .am-wait{padding:16px;color:#5f6b76}
  `],
})
export class AttendanceManagementComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly token = inject(TokenService);
  private readonly destroyRef = inject(DestroyRef);

  readonly tabs: AttendanceTab[] = visibleAttendanceTabs(this.token.getUserRoles());
  tab: AttendanceTab | null = this.tabs[0] ?? null;
  private readonly isReviewer = this.token.isSuperAdmin();

  ngOnInit(): void {
    // Follows ?tab= so links inside the page (e.g. "Kiosk links" from the admin section) switch tabs.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const wanted = q.get('tab') as AttendanceTab | null;
      // An unknown tab, or one this user may not open, falls back to their first section.
      this.tab = wanted && this.tabs.includes(wanted) ? wanted : (this.tabs[0] ?? null);
    });
  }

  open(t: AttendanceTab): void {
    if (t === this.tab) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t }, replaceUrl: true });
  }

  label(t: AttendanceTab): string {
    switch (t) {
      case 'mine':     return 'My attendance';
      case 'requests': return this.isReviewer ? 'Requests' : 'My requests';
      case 'register': return 'Attendance register';
      case 'admin':    return 'Face & GPS admin';
      case 'kiosks':   return 'Kiosk links';
    }
  }
}
