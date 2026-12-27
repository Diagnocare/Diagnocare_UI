import { TestBed } from '@angular/core/testing';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { GpsAttendanceService, MissingCheckOut } from 'src/app/services/attendanceServices/gps-attendance.service';
import { MissingCheckOutMineComponent } from './missing-check-out-mine.component';
import { MissingCheckOutReviewComponent } from './missing-check-out-review.component';

const base: MissingCheckOut = {
  missingCheckOutId: 1, userId: 7, fullName: 'Asha Verma', attendanceDate: '14-09-2026', checkInTime: '09:05',
  status: 1, statusLabel: 'Action needed', applyBy: '21-09-2026 23:59', applySecondsLeft: 3 * 86400 + 4 * 3600, canApply: true,
};

function setup<T>(component: new (...a: any[]) => T, items: MissingCheckOut[]) {
  const svc = jasmine.createSpyObj<GpsAttendanceService>('svc', [
    'myMissingCheckOuts', 'submitMissingCheckOut', 'missingCheckOuts', 'approveMissingCheckOut', 'rejectMissingCheckOut',
  ]);
  svc.myMissingCheckOuts.and.returnValue(of(items));
  svc.missingCheckOuts.and.returnValue(of({ items, totalCount: items.length }));
  svc.submitMissingCheckOut.and.returnValue(of({ success: true, message: 'Sent.' }));
  svc.approveMissingCheckOut.and.returnValue(of({ success: true, message: 'Approved.' }));
  svc.rejectMissingCheckOut.and.returnValue(of({ success: true, message: 'Rejected.' }));
  const toastr = jasmine.createSpyObj('toastr', ['success', 'warning']);
  TestBed.configureTestingModule({
    providers: [{ provide: GpsAttendanceService, useValue: svc }, { provide: ToastrService, useValue: toastr }],
  });
  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  return { fixture, c: fixture.componentInstance, svc, toastr, el: fixture.nativeElement as HTMLElement };
}

describe('MissingCheckOutMineComponent', () => {

  it('shows nothing when there are no missing check-outs', () => {
    const { el, fixture } = setup(MissingCheckOutMineComponent, []);
    expect(el.querySelector('.mco')).toBeNull();
    fixture.destroy();
  });

  it('shows the day, the deadline and a countdown from the server clock', () => {
    const { el, c, fixture } = setup(MissingCheckOutMineComponent, [base]);
    expect(el.textContent).toContain('14-09-2026');
    expect(el.textContent).toContain('21-09-2026 23:59');
    expect(el.textContent).toContain('half day');
    expect(c.countdown(base.applySecondsLeft)).toBe('3d 4h left');
    expect(c.countdown(90 * 60)).toBe('1h 30m left');
    fixture.destroy();
  });

  it('sends the time and optional reason, then reloads', () => {
    const { c, svc, toastr, fixture } = setup(MissingCheckOutMineComponent, [base]);
    c.startApply(base);
    c.time = '18:10';
    c.reason = '  ';
    c.submit(base);
    expect(svc.submitMissingCheckOut).toHaveBeenCalledWith(1, '18:10', undefined);
    expect(toastr.success).toHaveBeenCalled();
    expect(svc.myMissingCheckOuts).toHaveBeenCalledTimes(2);
    fixture.destroy();
  });

  it('lists pending and decided days separately', () => {
    const pending = { ...base, missingCheckOutId: 2, status: 2, statusLabel: 'Pending', canApply: false, applySecondsLeft: undefined,
      requestedCheckOutTime: '18:00', decideBy: '28-09-2026 23:59', decideSecondsLeft: 3600 };
    const rejected = { ...base, missingCheckOutId: 3, status: 5, statusLabel: 'Rejected', canApply: false, applySecondsLeft: undefined };
    const { c, fixture } = setup(MissingCheckOutMineComponent, [base, pending, rejected]);
    expect(c.open.map(m => m.missingCheckOutId)).toEqual([1]);
    expect(c.pending.map(m => m.missingCheckOutId)).toEqual([2]);
    expect(c.history.map(m => m.missingCheckOutId)).toEqual([3]);
    fixture.destroy();
  });
});

describe('MissingCheckOutReviewComponent', () => {
  const pending = { ...base, status: 2, statusLabel: 'Pending', canApply: false, requestedCheckOutTime: '18:00',
    decideBy: '28-09-2026 23:59', decideSecondsLeft: 5 * 3600 };

  it('loads pending requests first by default', () => {
    const { svc } = setup(MissingCheckOutReviewComponent, [pending]);
    expect(svc.missingCheckOuts).toHaveBeenCalledWith(2);
  });

  it('requires a reason to reject', () => {
    const { c, svc, toastr } = setup(MissingCheckOutReviewComponent, [pending]);
    c.decide(pending, false);
    expect(svc.rejectMissingCheckOut).not.toHaveBeenCalled();
    expect(toastr.warning).toHaveBeenCalled();

    c.notes[1] = 'Left at 15:00 per the register';
    c.decide(pending, false);
    expect(svc.rejectMissingCheckOut).toHaveBeenCalledWith(1, 'Left at 15:00 per the register');
  });

  it('approves without a note and tells the parent', () => {
    const { c, svc } = setup(MissingCheckOutReviewComponent, [pending]);
    const changed = spyOn(c.changed, 'emit');
    c.decide(pending, true);
    expect(svc.approveMissingCheckOut).toHaveBeenCalledWith(1, undefined);
    expect(changed).toHaveBeenCalled();
  });

  it('marks a request under a day from auto-approval as urgent', () => {
    const { c } = setup(MissingCheckOutReviewComponent, [pending]);
    expect(c.isUrgent(pending)).toBeTrue();
    expect(c.isUrgent({ ...pending, decideSecondsLeft: 3 * 86400 })).toBeFalse();
  });
});
