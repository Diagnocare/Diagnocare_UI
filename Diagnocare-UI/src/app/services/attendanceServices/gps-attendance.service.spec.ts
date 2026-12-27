import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { GpsAttendanceService } from './gps-attendance.service';

describe('GpsAttendanceService.getPosition', () => {
  let svc: GpsAttendanceService;
  let onFix: (p: GeolocationPosition) => void;
  let onError: (e: GeolocationPositionError) => void;

  const fix = (accuracy: number) => ({ coords: { latitude: 28.6, longitude: 77.2, accuracy } } as GeolocationPosition);
  const error = (code: number) => ({ code, PERMISSION_DENIED: 1, message: 'x' } as GeolocationPositionError);

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    svc = TestBed.inject(GpsAttendanceService);
    spyOn(navigator.geolocation, 'watchPosition').and.callFake((ok: any, bad: any) => { onFix = ok; onError = bad; return 42; });
    spyOn(navigator.geolocation, 'clearWatch');
  });

  it('resolves at once with a precise fix', async () => {
    const p = svc.getPosition();
    onFix(fix(12));
    expect((await p).coords.accuracy).toBe(12);
    expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(42);
  });

  it('waits for GPS to refine a coarse first fix and keeps the best one', fakeAsync(() => {
    let got: GeolocationPosition | undefined;
    svc.getPosition(5000, 30).then(p => got = p);
    onFix(fix(151));
    onFix(fix(60));
    onFix(fix(90));
    tick(4999);
    expect(got).toBeUndefined();
    tick(1);
    expect(got!.coords.accuracy).toBe(60);
  }));

  it('stops early when a fix becomes good enough', fakeAsync(() => {
    let got: GeolocationPosition | undefined;
    svc.getPosition(5000, 30).then(p => got = p);
    onFix(fix(151));
    tick(1000);
    onFix(fix(20));
    tick();
    expect(got!.coords.accuracy).toBe(20);
  }));

  it('rejects when permission is denied', async () => {
    const p = svc.getPosition();
    onError(error(1));
    await expectAsync(p).toBeRejected();
  });

  it('keeps the coarse fix it already has when a later reading fails', fakeAsync(() => {
    let got: GeolocationPosition | undefined;
    svc.getPosition(5000, 30).then(p => got = p);
    onFix(fix(151));
    onError(error(3));
    tick(5000);
    expect(got!.coords.accuracy).toBe(151);
  }));
});
