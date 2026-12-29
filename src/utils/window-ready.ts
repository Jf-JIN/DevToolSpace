export interface WindowLayoutScheduler {
  frame(callback: () => void): () => void;
  timer(callback: () => void, delay: number): () => void;
}

const browserScheduler: WindowLayoutScheduler = {
  frame(callback) {
    if (typeof requestAnimationFrame !== 'function') return () => {};
    const id = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(id);
  },
  timer(callback, delay) {
    const id = setTimeout(callback, delay);
    return () => clearTimeout(id);
  },
};

/** Run after React commits the themed page. Hidden WebViews may suspend animation
 * frames, so revealing their native window must have an independent deadline. */
export function afterWindowLayout(callback: () => void, scheduler = browserScheduler): () => void {
  let active = true;
  let cancelFrame = () => {};
  let cancelTimer = () => {};
  const finish = () => {
    if (!active) return;
    active = false;
    cancelFrame();
    cancelTimer();
    callback();
  };
  cancelTimer = scheduler.timer(finish, 200);
  cancelFrame = scheduler.frame(() => {
    if (active) cancelFrame = scheduler.frame(finish);
  });
  return () => {
    active = false;
    cancelFrame();
    cancelTimer();
  };
}
