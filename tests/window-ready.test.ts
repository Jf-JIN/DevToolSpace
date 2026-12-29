import assert from 'node:assert/strict';
import test from 'node:test';
import { afterWindowLayout, type WindowLayoutScheduler } from '../src/utils/window-ready.ts';

function clock() {
  const frames = new Set<() => void>(), timers = new Set<() => void>();
  const scheduler: WindowLayoutScheduler = {
    frame(callback) { frames.add(callback); return () => { frames.delete(callback); }; },
    timer(callback) { timers.add(callback); return () => { timers.delete(callback); }; },
  };
  const flush = (queue: Set<() => void>) => {
    const callbacks = [...queue]; queue.clear(); callbacks.forEach(callback => callback());
  };
  return { scheduler, frames, timers, frame: () => flush(frames), deadline: () => flush(timers) };
}

test('a hidden WebView with no animation frames still reveals the committed page', () => {
  const c = clock(); let shown = 0;
  afterWindowLayout(() => { shown++; }, c.scheduler);
  c.deadline();
  assert.equal(shown, 1);
  assert.equal(c.frames.size, 0);
  c.frame(); c.deadline();
  assert.equal(shown, 1);
});

test('normal layout reveals after two frames and cancels its fallback', () => {
  const c = clock(); let shown = 0;
  afterWindowLayout(() => { shown++; }, c.scheduler);
  c.frame(); assert.equal(shown, 0);
  c.frame(); assert.equal(shown, 1);
  assert.equal(c.timers.size, 0);
  c.deadline(); assert.equal(shown, 1);
});

test('frames suspended after the first callback do not prevent revealing', () => {
  const c = clock(); let shown = 0;
  afterWindowLayout(() => { shown++; }, c.scheduler);
  c.frame();
  const lateFrame = [...c.frames][0];
  c.deadline(); lateFrame();
  assert.equal(shown, 1);
});

test('unmounting cancels reveal even if a stale scheduled callback later runs', () => {
  const c = clock(); let shown = 0;
  const cancel = afterWindowLayout(() => { shown++; }, c.scheduler);
  const lateTimer = [...c.timers][0], lateFrame = [...c.frames][0];
  cancel(); lateTimer(); lateFrame();
  assert.equal(shown, 0);
  assert.equal(c.frames.size + c.timers.size, 0);
});

test('StrictMode-style setup cleanup setup only reveals the current mount', () => {
  const c = clock(); const shown: string[] = [];
  const cancel = afterWindowLayout(() => { shown.push('old'); }, c.scheduler);
  cancel();
  afterWindowLayout(() => { shown.push('current'); }, c.scheduler);
  c.deadline(); c.frame();
  assert.deepEqual(shown, ['current']);
});
