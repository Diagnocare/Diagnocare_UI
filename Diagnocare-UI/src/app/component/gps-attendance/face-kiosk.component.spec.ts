import { discardPeriodicTasks, fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { of, throwError } from 'rxjs';

import { GpsAttendanceService, kioskInstallationId } from 'src/app/services/attendanceServices/gps-attendance.service';
import { BLINK_INSTRUCTION, BLINK_SEEN } from 'src/app/shared/face-capture/face-capture.component';
import { FaceKioskComponent, NOT_RECOGNISED, RESET_AFTER } from './face-kiosk.component';

const TOKEN = 'dcatt_' + 'a'.repeat(43);

describe('FaceKioskComponent', () => {
  const success = {
    success: true, decision: 1, failureReason: 0, message: 'Checked in at 09:00.',
    fullName: 'Asha V.', userId: 7, position: 'Phlebotomist', action: 1, recordedAt: '09:00', lateMinutes: 0,
  };
  const verified = { verified: true, distanceMetres: 20, radiusMetres: 150, message: 'Location verified.', locationPass: 'kloc1.pass', passExpiresInSeconds: 900 };
  const position = { coords: { latitude: 12.97, longitude: 77.59, accuracy: 12 }, timestamp: Date.now() } as GeolocationPosition;
  const frames = ['data:image/jpeg;base64,a', 'data:image/jpeg;base64,b'];

  // Component logic only: the camera step is never rendered, so no real camera is opened.
  function create(token = TOKEN) {
    const svc = jasmine.createSpyObj<GpsAttendanceService>('svc',
      ['kioskInfo', 'kioskLocationCheck', 'kioskChallenge', 'kioskIdentify', 'kioskConfirm', 'kioskCancel', 'getPosition']);
    svc.kioskConfirm.and.returnValue(of(success));
    svc.kioskCancel.and.returnValue(of(undefined));
    svc.kioskInfo.and.returnValue(of({ name: 'Reception', locationName: 'Main lab', radiusMetres: 150, maxAccuracyMetres: 100, faceAvailable: true }));
    svc.kioskLocationCheck.and.returnValue(of(verified));
    svc.kioskChallenge.and.returnValue(of({ challenge: 'c1', type: 'Blink', expiresInSeconds: 90 }));
    svc.kioskIdentify.and.returnValue(of(success));
    svc.getPosition.and.returnValue(Promise.resolve(position));
    TestBed.configureTestingModule({
      providers: [
        { provide: GpsAttendanceService, useValue: svc },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token }) } } },
      ],
    });
    const fixture = TestBed.createComponent(FaceKioskComponent);
    fixture.componentInstance.ngOnInit();
    return { fixture, component: fixture.componentInstance, svc };
  }

  function done(component: FaceKioskComponent): void {
    discardPeriodicTasks();
    component.ngOnDestroy();
  }

  it('refuses a malformed link without calling the server', fakeAsync(() => {
    const { component, svc } = create('not-a-token');
    expect(component.step).toBe('locked');
    expect(svc.kioskInfo).not.toHaveBeenCalled();
    expect(svc.getPosition).not.toHaveBeenCalled();
    component.ngOnDestroy();
  }));

  it('locks the screen when the link is revoked or bound elsewhere (401)', fakeAsync(() => {
    const { component, svc } = create();
    svc.kioskInfo.and.returnValue(throwError(() => ({ status: 401 })));
    component.boot();
    expect(component.step).toBe('locked');
    expect(component.lockReason).toContain('revoked');
    done(component);
  }));

  it('locks the screen when face verification is not available on the server', fakeAsync(() => {
    const { component, svc } = create();
    svc.kioskInfo.and.returnValue(of({ name: 'R', radiusMetres: 150, maxAccuracyMetres: 100, faceAvailable: false, faceUnavailableReason: 'models missing' }));
    component.boot();
    expect(component.step).toBe('locked');
    expect(component.lockReason).toContain('models missing');
    done(component);
  }));

  it('checks the location once on load, then starts the camera by itself', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();

    expect(svc.getPosition).toHaveBeenCalledTimes(1);
    expect(svc.kioskLocationCheck).toHaveBeenCalledTimes(1);
    expect(component.gpsState).toBe('ok');
    expect(component.step).toBe('camera');
    expect(component.instruction).toBe('Position your face in front of the camera and blink.');
    done(component);
  }));

  it('reads no GPS during detection, blink, recognition or the next person, and sends the pass', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();

    component.onFaceStatus({ text: BLINK_INSTRUCTION, level: 'ok' });
    component.onFaceStatus({ text: BLINK_SEEN, level: 'ok' });
    void component.send(frames);
    flushMicrotasks();

    const sent = svc.kioskIdentify.calls.mostRecent().args[1];
    expect(sent).toEqual(jasmine.objectContaining({ frames, challenge: 'c1', locationPass: 'kloc1.pass' }));
    expect(Object.keys(sent)).not.toContain('latitude');
    expect(Object.keys(sent)).not.toContain('userId');
    expect(component.outcome).toEqual(jasmine.objectContaining({
      ok: true, name: 'Asha V.', userId: 7, position: 'Phlebotomist', action: 1, recordedAt: '09:00',
    }));

    // Back to the camera for the next person — still no new GPS reading.
    tick(RESET_AFTER.success * 1000);
    expect(component.step).toBe('camera');
    void component.send(frames);
    flushMicrotasks();
    expect(svc.kioskIdentify).toHaveBeenCalledTimes(2);
    expect(svc.getPosition).toHaveBeenCalledTimes(1);
    expect(svc.kioskLocationCheck).toHaveBeenCalledTimes(1);
    done(component);
  }));

  it('the heartbeat checks the link but never the GPS', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    component.onFaceStatus({ text: 'Face detected — hold still…', level: 'ok' });
    tick(2 * 60 * 1000);
    expect(svc.kioskInfo).toHaveBeenCalledTimes(2);
    expect(svc.getPosition).toHaveBeenCalledTimes(1);
    done(component);
  }));

  it('renews the challenge in place while the camera waits, without restarting it', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    svc.kioskChallenge.and.returnValue(of({ challenge: 'c2', type: 'Blink', expiresInSeconds: 90 }));
    component.onFaceStatus({ text: 'Face detected — hold still…', level: 'ok' });
    tick(60 * 1000);
    expect(component.step).toBe('camera');
    expect(component.challenge?.challenge).toBe('c2');
    done(component);
  }));

  it('goes to standby with nobody in front of the camera, and a tap restarts it without GPS', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    component.onFaceStatus({ text: 'No face detected — please position your face inside the frame.', level: 'warn' });
    tick(RESET_AFTER.idleCamera * 1000);
    expect(component.step).toBe('standby');
    expect(component.challenge).toBeUndefined();

    component.wake();
    expect(component.step).toBe('camera');
    expect(svc.getPosition).toHaveBeenCalledTimes(1);
    done(component);
  }));

  it('renews the location in the background shortly before the pass expires', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    component.onFaceStatus({ text: 'No face detected', level: 'warn' });
    tick((900 - 15 - 60) * 1000);
    flushMicrotasks();
    expect(svc.getPosition).toHaveBeenCalledTimes(2);
    expect(component.step).not.toBe('location');
    done(component);
  }));

  it('does not renew while someone is mid-check; it waits until they are done', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    component.onFaceStatus({ text: BLINK_INSTRUCTION, level: 'ok' });
    tick((900 - 15 - 60) * 1000);
    flushMicrotasks();
    expect(svc.getPosition).toHaveBeenCalledTimes(1);
    done(component);
  }));

  it('a denied permission asks to enable location, and asks the browser again only on Retry', fakeAsync(() => {
    const { component, svc } = create();
    svc.getPosition.and.returnValue(Promise.reject({ code: 1 }));
    component.boot();
    flushMicrotasks();

    expect(component.step).toBe('location');
    expect(component.locationProblem).toBe('denied');
    expect(component.locationMessage).toContain('Enable location access');
    const reads = svc.getPosition.calls.count();
    tick(10 * 60 * 1000);
    expect(svc.getPosition.calls.count()).toBe(reads);

    svc.getPosition.and.returnValue(Promise.resolve(position));
    void component.locate();
    flushMicrotasks();
    expect(component.step).toBe('camera');
    done(component);
  }));

  it('outside the geofence: no camera and no attendance', fakeAsync(() => {
    const { component, svc } = create();
    svc.kioskLocationCheck.and.returnValue(of({ verified: false, distanceMetres: 1200, radiusMetres: 150, message: 'This device is 1200 m from Main lab.' }));
    component.boot();
    flushMicrotasks();

    expect(component.step).toBe('location');
    expect(component.locationProblem).toBe('outside');
    expect(component.locationMessage).toContain('1200 m');
    expect(component.challenge).toBeUndefined();
    expect(svc.kioskIdentify).not.toHaveBeenCalled();
    done(component);
  }));

  it('a verified location without a pass explains that the server must be updated', fakeAsync(() => {
    const { component, svc } = create();
    svc.kioskLocationCheck.and.returnValue(of({ verified: true, distanceMetres: 4, radiusMetres: 100, message: 'Location verified.' }));
    component.boot();
    flushMicrotasks();
    expect(component.step).toBe('location');
    expect(component.locationTitle).toContain('cannot continue');
    expect(component.locationMessage).toContain('did not return a location pass');
    done(component);
  }));

  it('location unavailable offers Retry', fakeAsync(() => {
    const { component, svc } = create();
    svc.getPosition.and.returnValue(Promise.reject({ code: 3 }));
    component.boot();
    flushMicrotasks();
    expect(component.step).toBe('location');
    expect(component.locationProblem).toBe('unavailable');
    done(component);
  }));

  it('when the server no longer accepts the pass, the kiosk checks the location once more', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    svc.kioskIdentify.and.returnValue(of({ success: false, failureReason: 31, message: 'The location check has expired.', lateMinutes: 0 }));
    void component.send(frames);
    flushMicrotasks();
    expect(svc.getPosition).toHaveBeenCalledTimes(2);
    expect(component.step).toBe('camera');
    done(component);
  }));

  it('an unknown face is told to contact the administrator and shown the alternatives', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    svc.kioskIdentify.and.returnValue(of({ success: false, decision: 0, failureReason: 27, message: NOT_RECOGNISED, lateMinutes: 0 }));
    void component.send(frames);
    flushMicrotasks();

    expect(component.outcome?.message).toBe('Face not recognized. Please contact your administrator.');
    expect(component.outcome?.unknown).toBeTrue();
    expect(component.outcome?.name).toBeUndefined();
    expect(component.outcome?.retry).toBeTrue();
    done(component);
  }));

  it('resends the same burst under the same key after a lost answer', fakeAsync(() => {
    const { component, svc } = create();
    flushMicrotasks();
    svc.kioskIdentify.and.returnValue(throwError(() => ({ status: 0 })));
    void component.send(frames);
    flushMicrotasks();
    expect(component.outcome?.resend).toBeTrue();

    const firstKey = svc.kioskIdentify.calls.mostRecent().args[1].idempotencyKey;
    svc.kioskIdentify.and.returnValue(of(success));
    component.resend();
    expect(svc.kioskIdentify.calls.mostRecent().args[1].idempotencyKey).toBe(firstKey);
    expect(component.outcome?.ok).toBeTrue();
    done(component);
  }));

  describe('confirmation', () => {
    const asked = {
      success: false, decision: 1, failureReason: 0, message: 'You are already checked in.', fullName: 'Asha V.', userId: 7,
      action: 2, requiresConfirmation: true, confirmationToken: 'kconf1.tok', confirmTimeoutSeconds: 15,
      currentStatus: 2, checkInAt: '09:00', lateMinutes: 0,
    };

    function recognised() {
      const ctx = create();
      flushMicrotasks();
      ctx.svc.kioskIdentify.and.returnValue(of(asked));
      void ctx.component.send(frames);
      flushMicrotasks();
      return ctx;
    }

    it('recognition alone shows the confirmation and records nothing', fakeAsync(() => {
      const { component, svc } = recognised();
      expect(component.step).toBe('confirm');
      expect(component.confirmation?.checkedIn).toBeTrue();
      expect(svc.kioskConfirm).not.toHaveBeenCalled();
      done(component);
    }));

    it('Yes sends the confirmation token with the location pass and shows the result', fakeAsync(() => {
      const { component, svc } = recognised();
      svc.kioskConfirm.and.returnValue(of({ ...success, action: 2, recordedAt: '17:00' }));
      component.confirmYes();
      flushMicrotasks();
      expect(svc.kioskConfirm).toHaveBeenCalledOnceWith(TOKEN, { confirmationToken: 'kconf1.tok', locationPass: 'kloc1.pass' });
      expect(component.outcome?.ok).toBeTrue();
      done(component);
    }));

    it('No returns to standby, tells the server, and never confirms', fakeAsync(() => {
      const { component, svc } = recognised();
      component.confirmNo();
      expect(component.step).toBe('standby');
      expect(svc.kioskCancel).toHaveBeenCalledOnceWith(TOKEN, { confirmationToken: 'kconf1.tok', timedOut: false });
      expect(svc.kioskConfirm).not.toHaveBeenCalled();
      done(component);
    }));

    it('no answer in time dismisses it without confirming', fakeAsync(() => {
      const { component, svc } = recognised();
      tick(15 * 1000);
      expect(component.step).toBe('standby');
      expect(svc.kioskCancel).toHaveBeenCalledOnceWith(TOKEN, { confirmationToken: 'kconf1.tok', timedOut: true });
      expect(svc.kioskConfirm).not.toHaveBeenCalled();
      done(component);
    }));

    it('a lost answer resends the same confirmation', fakeAsync(() => {
      const { component, svc } = recognised();
      svc.kioskConfirm.and.returnValue(throwError(() => ({ status: 0 })));
      component.confirmYes();
      flushMicrotasks();
      expect(component.outcome?.resend).toBeTrue();
      svc.kioskConfirm.and.returnValue(of(success));
      component.resend();
      flushMicrotasks();
      expect(svc.kioskConfirm.calls.allArgs().map(a => a[1].confirmationToken)).toEqual(['kconf1.tok', 'kconf1.tok']);
      expect(component.outcome?.ok).toBeTrue();
      done(component);
    }));
  });

  it('keeps one installation id per browser', () => {
    const a = kioskInstallationId();
    expect(a.length).toBeGreaterThanOrEqual(16);
    expect(kioskInstallationId()).toBe(a);
  });
});
