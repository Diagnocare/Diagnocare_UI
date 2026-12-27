import { TestBed } from '@angular/core/testing';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { GpsAttendanceService } from 'src/app/services/attendanceServices/gps-attendance.service';
import { AttendanceTodayComponent } from './attendance-today.component';

describe('AttendanceTodayComponent', () => {
  const today = {
    date: '14-09-2026', dayName: 'Monday', displayStatusLabel: 'Not marked', lateMinutes: 0,
    canCheckIn: true, canCheckOut: false, hasCheckedIn: false, hasCheckedOut: false, fullName: 'Asha Verma',
    locations: [{ locationId: 3, name: 'Main lab', isPrimary: true, locationType: 1, latitude: 0, longitude: 0, radiusMetres: 150 }],
  };

  function create(enrolled = true) {
    const svc = jasmine.createSpyObj<GpsAttendanceService>('svc',
      ['getToday', 'faceStatus', 'myExceptions', 'getPosition', 'createException', 'enrolOwnFace', 'requestOwnFaceDeletion', 'cancelException']);
    svc.getToday.and.returnValue(of(today));
    svc.faceStatus.and.returnValue(of({ available: true, enrolled, minPhotos: 3 }));
    svc.myExceptions.and.returnValue(of([]));
    svc.createException.and.returnValue(of({ success: true, message: 'Sent.' }));
    svc.getPosition.and.returnValue(Promise.resolve({ coords: { latitude: 12.9, longitude: 77.5, accuracy: 20 } } as GeolocationPosition));
    TestBed.configureTestingModule({
      providers: [
        { provide: GpsAttendanceService, useValue: svc },
        { provide: ToastrService, useValue: jasmine.createSpyObj('toastr', ['success', 'warning']) },
      ],
    });
    const fixture = TestBed.createComponent(AttendanceTodayComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, svc, el: fixture.nativeElement as HTMLElement };
  }

  it('has no check-in or check-out button and sends people to the kiosk', () => {
    const { el } = create();
    const buttons = Array.from(el.querySelectorAll('button')).map(b => b.textContent!.trim());
    expect(buttons).not.toContain('Check in');
    expect(buttons).not.toContain('Check out');
    expect(el.textContent).toContain('Check in at the attendance kiosk');
    expect(el.textContent).toContain('cannot be marked from your own phone or computer');
  });

  it('never asks for this device\'s location just to show the day', () => {
    const { svc } = create();
    expect(svc.getPosition).not.toHaveBeenCalled();
  });

  it('asks an unregistered employee to register their face for the kiosk', () => {
    const { el } = create(false);
    expect(el.textContent).toContain('Register your face first');
  });

  it('sends an exception request without location unless it is a different-location request', async () => {
    const { component, svc } = create();
    component.openException();
    component.exType = 2;
    component.exReason = 'The kiosk had no network this morning';
    await component.sendException();
    expect(svc.getPosition).not.toHaveBeenCalled();
    expect(svc.createException.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ action: 1, locationId: 3, latitude: null }));
  });

  it('includes the location for a different-location request', async () => {
    const { component, svc } = create();
    component.openException();
    component.exType = 3;
    component.exReason = 'Working at the branch collection centre today';
    await component.sendException();
    expect(svc.getPosition).toHaveBeenCalled();
    expect(svc.createException.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ exceptionType: 3, latitude: 12.9 }));
  });
});
