export interface FrameClock {
  time: number
  target: number
  lastTarget: number
  lastTargetWallTime: number
  rate: number
}

export function createFrameClock(time: number, wallTime = 0): FrameClock {
  return { time, target: time, lastTarget: time, lastTargetWallTime: wallTime, rate: 1 }
}

/** A late foreground frame still represents wall time spent watching the replay. */
export function advanceReplayTime(elapsed: number, wallDeltaMs: number, speed: number, duration: number): number {
  return Math.min(duration, elapsed + Math.max(0, wallDeltaMs) * speed / 1000)
}

/** Smoothly follows fixed simulation snapshots at their observed playback rate. */
export function advanceFrameClock(clock: FrameClock, target: number, wallTime: number, delta: number): number {
  if(target===clock.lastTarget&&clock.lastTargetWallTime===0){clock.lastTargetWallTime=wallTime;clock.target=target;return clock.time}
  if (target !== clock.lastTarget) {
    const elapsed = wallTime - clock.lastTargetWallTime
    const simulated = target - clock.lastTarget
    if (elapsed > 0 && simulated > 0) clock.rate = simulated / elapsed
    clock.lastTarget = target
    clock.lastTargetWallTime = wallTime
  }
  clock.target = target
  // After a long render stall the next update may contain many snapshots.
  // Stay within one 20 Hz tick so damage and exits don't outrun the jets.
  clock.time = Math.max(clock.time, target - .05, Math.min(target, clock.time + Math.max(0, delta) * clock.rate))
  return clock.time
}
