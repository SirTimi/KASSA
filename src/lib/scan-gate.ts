// Rules for continuous barcode scanning with the camera.

/** How long a code must be out of the camera's view before showing it again counts as a new scan. */
export const SAME_CODE_GAP_MS = 1500;

/** A 12-digit UPC-A is sometimes read as a 13-digit EAN with a leading zero; treat both as one barcode. */
export function scanKey(code: string): string {
  const value = code.trim().toLowerCase();
  return /^0[0-9]{12}$/.test(value) ? value.slice(1) : value;
}

/**
 * The camera reports a barcode several times a second for as long as it is in
 * view. The gate lets a code through once, then ignores it until it has been
 * out of view for `gapMs`; showing the item again after that is a deliberate
 * second scan. Each code is tracked on its own, so two barcodes in view
 * together are each counted once.
 */
export function createScanGate(gapMs: number = SAME_CODE_GAP_MS) {
  const lastSeen = new Map<string, number>();
  return {
    accept(code: string, now: number): boolean {
      const key = scanKey(code);
      if (!key) return false;
      const seen = lastSeen.get(key);
      lastSeen.set(key, now);
      if (lastSeen.size > 50) {
        for (const [other, at] of lastSeen) if (now - at > gapMs * 4) lastSeen.delete(other);
      }
      return seen === undefined || now - seen > gapMs;
    },
    /** Lets the code through on its next sighting. */
    forget(code: string): void { lastSeen.delete(scanKey(code)); },
  };
}

let audio: AudioContext | null = null;
/** A short beep and vibration when an item is added; a double buzz when it is not. Never throws. */
export function scanFeedback(added: boolean): void {
  try { navigator.vibrate?.(added ? 60 : [70, 90, 70]); } catch { /* Not supported on this device. */ }
  if (!added) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = 1320;
    volume.gain.setValueAtTime(0.15, audio.currentTime);
    volume.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.12);
    tone.connect(volume).connect(audio.destination);
    tone.start();
    tone.stop(audio.currentTime + 0.12);
  } catch { /* Sound is optional. */ }
}
