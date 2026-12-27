import { loadDetector } from './face-capture.component';

/**
 * The real self-hosted MediaPipe model, run in the test browser. This is what used to be missing:
 * if the WASM runtime or the .tflite model cannot be served or loaded, these tests fail.
 * The photo is a test-only asset (src/testing/faces), not shipped with the app.
 */
describe('Face detector model (real MediaPipe, self-hosted assets)', () => {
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

  function canvasOf(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = width; c.height = height;
    draw(c.getContext('2d')!);
    return c;
  }

  it('loads and finds exactly one face in a real photo', async () => {
    const detector = await loadDetector();
    await detector.setOptions({ runningMode: 'IMAGE' });
    const photo = await image('/test-faces/obama.jpg');

    const result = detector.detect(photo);

    expect(result.detections.length).toBe(1);
    expect(result.detections[0].categories[0].score).toBeGreaterThan(0.6);
    await detector.setOptions({ runningMode: 'VIDEO' });
  });

  it('finds no face in an empty frame', async () => {
    const detector = await loadDetector();
    await detector.setOptions({ runningMode: 'IMAGE' });
    const blank = canvasOf(640, 480, ctx => { ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, 640, 480); });

    expect(detector.detect(blank).detections.length).toBe(0);
    await detector.setOptions({ runningMode: 'VIDEO' });
  });

  it('finds two faces when two people are in the frame', async () => {
    const detector = await loadDetector();
    await detector.setOptions({ runningMode: 'IMAGE' });
    const photo = await image('/test-faces/obama.jpg');
    const w = 640, h = Math.round(photo.height * (320 / photo.width));
    const pair = canvasOf(w, h, ctx => {
      ctx.drawImage(photo, 0, 0, 320, h);
      ctx.drawImage(photo, 320, 0, 320, h);
    });

    expect(detector.detect(pair).detections.length).toBe(2);
    await detector.setOptions({ runningMode: 'VIDEO' });
  });
});
