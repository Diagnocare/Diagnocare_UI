/** Plain-language text for a browser geolocation failure (GeolocationPositionError codes). */
export function gpsProblem(err: { code?: number } | null | undefined): string {
  switch (err?.code) {
    case 1: return 'Location permission denied. Allow location for this site in the browser settings.';
    case 2: return 'Your location is unavailable. Turn on location services and move near a window.';
    case 3: return 'Getting your location took too long. Move near a window and try again.';
    default: return 'This browser cannot read your location.';
  }
}

/** One key per punch, so a retried request after a network drop cannot record twice. */
export function newIdempotencyKey(): string {
  // randomUUID needs a secure context (HTTPS) — which camera and GPS access need anyway.
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x: number) => x.toString(16).padStart(2, '0')).join('');
}
