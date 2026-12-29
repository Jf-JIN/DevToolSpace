use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use tokio::sync::Notify;

/// Shared across independent workflow runs; lowering the limit lets existing work finish.
pub struct Limit {
    limit: AtomicUsize,
    used: AtomicUsize,
    changed: Notify,
}
pub struct Permit(Arc<Limit>);
impl Drop for Permit {
    fn drop(&mut self) {
        self.0.used.fetch_sub(1, Ordering::SeqCst);
        self.0.changed.notify_waiters();
    }
}
impl Limit {
    pub fn new(limit: usize) -> Arc<Self> {
        Arc::new(Self {
            limit: AtomicUsize::new(limit.clamp(1, 32)),
            used: AtomicUsize::new(0),
            changed: Notify::new(),
        })
    }
    pub fn set(&self, limit: usize) {
        self.limit.store(limit.clamp(1, 32), Ordering::SeqCst);
        self.changed.notify_waiters();
    }
    pub async fn acquire(self: &Arc<Self>) -> Permit {
        loop {
            let changed = self.changed.notified();
            tokio::pin!(changed);
            changed.as_mut().enable();
            let used = self.used.load(Ordering::SeqCst);
            if used < self.limit.load(Ordering::SeqCst) {
                if self
                    .used
                    .compare_exchange(used, used + 1, Ordering::SeqCst, Ordering::SeqCst)
                    .is_ok()
                {
                    return Permit(self.clone());
                }
                continue;
            }
            changed.await;
        }
    }
}
