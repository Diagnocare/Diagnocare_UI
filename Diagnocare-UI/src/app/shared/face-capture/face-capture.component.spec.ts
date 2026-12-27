import { TestBed } from '@angular/core/testing';

import {
  BLINK_INSTRUCTION, BLINK_MISSED, cameraProblem, FaceBox, FaceCaptureComponent, findBlink, judgeFace,
} from './face-capture.component';

describe('judgeFace (client-side quality gate)', () => {
  const centred: FaceBox = { x: 0.35, y: 0.25, w: 0.3, h: 0.45 };
  const normalLight = () => 120;

  it('reports no face with the required wording', () => {
    const v = judgeFace([], 'verify', normalLight);
    expect(v.ok).toBeFalse();
    expect(v.status.text).toBe('No face detected — please position your face inside the frame.');
  });

  it('refuses more than one face', () => {
    const v = judgeFace([centred, { x: 0.05, y: 0.1, w: 0.2, h: 0.3 }], 'verify', normalLight);
    expect(v.ok).toBeFalse();
    expect(v.status.text).toBe('Multiple faces detected — only one person should be visible.');
    expect(v.status.level).toBe('error');
  });

  it('asks to come closer when the face is small', () => {
    expect(judgeFace([{ x: 0.45, y: 0.4, w: 0.1, h: 0.15 }], 'verify', normalLight).status.text).toContain('closer');
  });

  it('asks to centre an off-centre face', () => {
    expect(judgeFace([{ x: 0.0, y: 0.3, w: 0.25, h: 0.35 }], 'verify', normalLight).status.text).toContain('Centre');
  });

  it('flags poor lighting both ways', () => {
    expect(judgeFace([centred], 'verify', () => 20).status.text).toContain('Too dark');
    expect(judgeFace([centred], 'verify', () => 250).status.text).toContain('Too bright');
  });

  it('does not measure brightness until the geometry is right', () => {
    const luma = jasmine.createSpy('luma').and.returnValue(120);
    judgeFace([], 'verify', luma);
    expect(luma).not.toHaveBeenCalled();
  });

  it('accepts one centred, well-lit face; enrolment is stricter on size', () => {
    expect(judgeFace([centred], 'verify', normalLight).ok).toBeTrue();
    const smallish: FaceBox = { x: 0.39, y: 0.3, w: 0.22, h: 0.33 };
    expect(judgeFace([smallish], 'verify', normalLight).ok).toBeTrue();
    expect(judgeFace([smallish], 'enrol', normalLight).ok).toBeFalse();
  });
});

describe('cameraProblem', () => {
  it('maps permission and hardware errors to the required messages', () => {
    expect(cameraProblem({ name: 'NotAllowedError' })).toContain('Camera permission denied');
    expect(cameraProblem({ name: 'NotFoundError' })).toContain('Camera unavailable');
    expect(cameraProblem({ name: 'NotReadableError' })).toContain('Camera unavailable');
  });
});

describe('FaceCaptureComponent camera start-up', () => {
  // ngOnInit (which loads the model) is not run: only the camera step is exercised.
  function create() {
    const fixture = TestBed.createComponent(FaceCaptureComponent);
    const component = fixture.componentInstance;
    const failed: string[] = [];
    component.failed.subscribe(m => failed.push(m));
    return { component, failed };
  }

  it('reports a denied camera permission and does not start detection', async () => {
    spyOn(navigator.mediaDevices, 'getUserMedia').and.returnValue(Promise.reject({ name: 'NotAllowedError' }));
    const { component, failed } = create();

    await component.startCamera();

    expect(component.phase).toBe('error');
    expect(failed[0]).toContain('Camera permission denied');
  });

  it('reports a missing camera', async () => {
    spyOn(navigator.mediaDevices, 'getUserMedia').and.returnValue(Promise.reject({ name: 'NotFoundError' }));
    const { component, failed } = create();

    await component.startCamera();

    expect(failed[0]).toContain('Camera unavailable');
  });

  it('stops a stream that arrives after the component was closed', async () => {
    const stop = jasmine.createSpy('stop');
    let resolve!: (s: MediaStream) => void;
    spyOn(navigator.mediaDevices, 'getUserMedia').and.returnValue(new Promise<MediaStream>(r => (resolve = r)));
    const { component } = create();

    const starting = component.startCamera();
    component.ngOnDestroy();
    resolve({ getTracks: () => [{ stop }], getVideoTracks: () => [] } as unknown as MediaStream);
    await starting;

    expect(stop).toHaveBeenCalled();
  });
});

describe('findBlink', () => {
  it('finds eyes open, then shut, then open again', () => {
    expect(findBlink([0.05, 0.1, 0.7, 0.9, 0.1])).toEqual({ shut: 2, reopened: 4 });
  });

  it('needs the eyes to reopen', () => {
    expect(findBlink([0.05, 0.1, 0.8, 0.9])).toBeNull();
  });

  it('needs the eyes seen open before they shut', () => {
    expect(findBlink([0.9, 0.9, 0.1])).toBeNull();
  });

  it('ignores a half-close that is not a blink', () => {
    expect(findBlink([0.05, 0.4, 0.45, 0.1])).toBeNull();
  });

  it('works on an empty run', () => {
    expect(findBlink([])).toBeNull();
  });
});

describe('blink wording', () => {
  it('uses one simple instruction and a simple retry message', () => {
    expect(BLINK_INSTRUCTION).toBe('Please blink your eyes to complete face verification.');
    expect(BLINK_MISSED).toContain('Please try again');
  });
});
