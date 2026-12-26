interface Tween {
  from: number;
  to: number;
  value: number;
  startedAt: number;
  ms: number;
}

/** Eases drawn values towards the scene. With `calm` set, every value arrives at once. */
export class Tweens {
  calm = false;
  private readonly all = new Map<string, Tween>();

  to(key: string, target: number, ms: number, now: number, delay = 0): number {
    const tween = this.all.get(key) ?? this.settle(key, target);
    if (tween.to !== target) {
      tween.from = tween.value;
      tween.to = target;
      tween.startedAt = now + delay;
      tween.ms = ms;
    }
    const progress = this.calm ? 1 : Math.max(0, Math.min(1, (now - tween.startedAt) / tween.ms));
    tween.value = tween.from + (tween.to - tween.from) * (1 - (1 - progress) ** 4);
    return tween.value;
  }

  /** No easing: the value is there in this frame. */
  snap(key: string, value: number): number {
    this.settle(key, value);
    return value;
  }

  private settle(key: string, value: number): Tween {
    const tween = { from: value, to: value, value, startedAt: 0, ms: 1 };
    this.all.set(key, tween);
    return tween;
  }
}
