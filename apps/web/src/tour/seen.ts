const SEEN = "redline.tour";

/** Whether this browser has had the tour. One that refuses storage gets it on every visit. */
export function hadTour(): boolean {
  try {
    return localStorage.getItem(SEEN) !== null;
  } catch {
    return false;
  }
}

export function keepTour(): void {
  try {
    localStorage.setItem(SEEN, "1");
  } catch {
    // The tour comes back next time.
  }
}
