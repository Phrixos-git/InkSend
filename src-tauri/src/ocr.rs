//! Text recognition jobs: one cancellable job at a time.

use std::future::Future;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::task::AbortHandle;

/// Error returned by a job that was cancelled.
pub const CANCELLED: &str = "中止しました";

/// The running job.
#[derive(Default)]
pub struct Ocr {
    job: Mutex<Option<(u64, AbortHandle)>>,
    next: AtomicU64,
}

impl Ocr {
    /// Run `work` as the current job, cancelling any job already running.
    pub async fn run<F>(&self, work: F) -> Result<String, String>
    where
        F: Future<Output = Result<String, String>> + Send + 'static,
    {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let handle = tokio::spawn(work);
        if let Some((_, old)) = self
            .job
            .lock()
            .unwrap()
            .replace((id, handle.abort_handle()))
        {
            old.abort();
        }
        let joined = handle.await;
        let mut job = self.job.lock().unwrap();
        if job.as_ref().is_some_and(|(current, _)| *current == id) {
            *job = None;
        }
        match joined {
            Ok(result) => result,
            Err(error) if error.is_cancelled() => Err(CANCELLED.to_string()),
            Err(error) => Err(error.to_string()),
        }
    }

    pub fn cancel(&self) {
        if let Some((_, job)) = self.job.lock().unwrap().take() {
            job.abort();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    #[tokio::test]
    async fn returns_the_job_result() {
        let ocr = Ocr::default();
        assert_eq!(ocr.run(async { Ok("abc".to_string()) }).await, Ok("abc".to_string()));
        assert!(ocr.job.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn cancel_stops_the_job() {
        let ocr = Arc::new(Ocr::default());
        let running = {
            let ocr = ocr.clone();
            tokio::spawn(async move {
                ocr.run(async {
                    tokio::time::sleep(Duration::from_secs(60)).await;
                    Ok(String::new())
                })
                .await
            })
        };
        while ocr.job.lock().unwrap().is_none() {
            tokio::task::yield_now().await;
        }
        ocr.cancel();
        assert_eq!(running.await.unwrap(), Err(CANCELLED.to_string()));
    }
}
