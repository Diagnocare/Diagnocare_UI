import { loadLandmarker } from './face-capture.component';

/**
 * The real self-hosted face landmark model, run in the test browser: if face_landmarker.task cannot be
 * served or loaded, or stops producing eye-blink scores, these tests fail.
 */
describe('Face landmark model (real MediaPipe, self-hosted assets)', () => {
  let originalTimeout: number;
  beforeAll(() => { originalTimeout = jasmine.DEFAULT_TIMEOUT_INTERVAL; jasmine.DEFAULT_TIMEOUT_INTERVAL = 60000; });
  afterAll(() => { jasmine.DEFAULT_TIMEOUT_INTERVAL = originalTimeout; });

  function image(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  it('loads and scores open eyes as open in a real photo', async () => {
    const landmarker = await loadLandmarker();
    await landmarker.setOptions({ runningMode: 'IMAGE' });
    const photo = await image('/test-faces/obama.jpg');

    const shapes = landmarker.detect(photo).faceBlendshapes[0]?.categories ?? [];
    const left = shapes.find(c => c.categoryName === 'eyeBlinkLeft');
    const right = shapes.find(c => c.categoryName === 'eyeBlinkRight');

    expect(left).toBeDefined();
    expect(right).toBeDefined();
    expect(Math.min(left!.score, right!.score)).toBeLessThan(0.3);
    await landmarker.setOptions({ runningMode: 'VIDEO' });
  });
});
