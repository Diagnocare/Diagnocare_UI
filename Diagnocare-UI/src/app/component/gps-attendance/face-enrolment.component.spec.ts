import { TestBed } from '@angular/core/testing';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { GpsAttendanceService } from 'src/app/services/attendanceServices/gps-attendance.service';
import { FaceEnrolPanelComponent } from 'src/app/shared/face-capture/face-enrol-panel.component';
import { FaceEnrolmentComponent } from './face-enrolment.component';

describe('FaceEnrolmentComponent', () => {
  function create(available: boolean) {
    const svc = jasmine.createSpyObj<GpsAttendanceService>('svc', ['faceEnrolments', 'enrolFace', 'removeFace', 'faceAttempts']);
    svc.faceEnrolments.and.returnValue(of({
      available, staff: [{ userId: 7, fullName: 'Asha Verma', isEnrolled: false }],
    }));
    svc.enrolFace.and.returnValue(of({ success: true, message: 'Face enrolled.' }));
    TestBed.configureTestingModule({
      providers: [
        { provide: GpsAttendanceService, useValue: svc },
        { provide: ToastrService, useValue: jasmine.createSpyObj('toastr', ['success', 'warning']) },
      ],
    });
    const fixture = TestBed.createComponent(FaceEnrolmentComponent);
    fixture.detectChanges();
    return { fixture, svc };
  }

  it('cannot enrol while face verification is not set up', () => {
    const { fixture } = create(false);
    const element: HTMLElement = fixture.nativeElement;

    expect(element.textContent).toContain('unavailable');
    expect(element.querySelector<HTMLButtonElement>('button')!.disabled).toBeTrue();
  });

  const photos = ['p1', 'p2', 'p3', 'p4', 'p5'].map(p => 'data:image/jpeg;base64,' + p);

  it('sends every pose photo and the consent for the chosen employee, then reloads', () => {
    const { fixture, svc } = create(true);
    const component = fixture.componentInstance;
    component.target = component.staff[0];
    const panel = jasmine.createSpyObj<FaceEnrolPanelComponent>('panel', ['reset']);

    component.enrol({ images: photos, consentGiven: true }, panel);

    expect(svc.enrolFace).toHaveBeenCalledOnceWith(7, photos, true);
    expect(component.target).toBeUndefined();
    expect(svc.faceEnrolments).toHaveBeenCalledTimes(2);
  });

  it('keeps the employee selected and restarts the poses when the server refuses (e.g. duplicate face)', () => {
    const { fixture, svc } = create(true);
    const component = fixture.componentInstance;
    component.target = component.staff[0];
    svc.enrolFace.and.returnValue(of({ success: false, message: 'This face is already registered to another employee.' }));
    const panel = jasmine.createSpyObj<FaceEnrolPanelComponent>('panel', ['reset']);

    component.enrol({ images: photos, consentGiven: true }, panel);

    expect(component.target).toBeDefined();
    expect(panel.reset).toHaveBeenCalled();
  });
});
