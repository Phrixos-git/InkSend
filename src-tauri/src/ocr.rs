//! Text recognition jobs: one cancellable job at a time, and the NDLOCR-Lite
//! Python worker (see "NDLOCR-Lite" in docs/architecture.md).

use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::task::AbortHandle;

/// Error returned by a job that was cancelled.
pub const CANCELLED: &str = "中止しました";
const NO_UV: &str = "uv が見つかりません。NDLOCR-Lite を使うには uv を入れてください";
const WORKER_DIED: &str = "NDLOCR-Lite が途中で終了しました。詳しくは ndl.log を見てください";
const FAILED: &str = "NDLOCR-Lite を動かせませんでした";

/// The running job and the resident NDLOCR-Lite worker.
#[derive(Default)]
pub struct Ocr {
    job: Mutex<Option<(u64, AbortHandle)>>,
    next: AtomicU64,
    worker: Mutex<Option<Worker>>,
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

    fn take_worker(&self) -> Option<Worker> {
        self.worker.lock().unwrap().take()
    }

    fn put_worker(&self, worker: Worker) {
        *self.worker.lock().unwrap() = Some(worker);
    }

    /// Stop the resident worker, if any.
    pub fn stop_ndl(&self) {
        self.take_worker();
    }
}

/// Where the worker files live and where to keep its venv and log.
#[derive(Clone)]
pub struct NdlPaths {
    pub project: PathBuf,
    pub data: PathBuf,
}

/// Read `png` with NDLOCR-Lite. A resident worker is taken out of `ocr` while
/// in use and put back afterwards; if the job is aborted it is dropped, which
/// kills the process.
pub async fn read_ndl(
    ocr: &Ocr,
    paths: &NdlPaths,
    png: &[u8],
    resident: bool,
) -> Result<String, String> {
    let image = TempPng::write(png).await?;
    if !resident {
        ocr.stop_ndl();
        return Worker::spawn(paths).await?.read(&image.0).await;
    }
    let mut worker = match ocr.take_worker() {
        Some(worker) => worker,
        None => Worker::spawn(paths).await?,
    };
    let result = worker.read(&image.0).await;
    if worker.alive() {
        ocr.put_worker(worker);
    }
    result
}

/// A temporary PNG file, removed when dropped.
struct TempPng(PathBuf);

impl TempPng {
    async fn write(png: &[u8]) -> Result<Self, String> {
        // Make the guard first so an abort during the write still removes the file.
        let file = Self(std::env::temp_dir().join(format!("inksend-ocr-{}.png", uuid::Uuid::new_v4())));
        tokio::fs::write(&file.0, png)
            .await
            .map_err(|error| format!("{FAILED}: {error}"))?;
        Ok(file)
    }
}

impl Drop for TempPng {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

struct Worker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Worker {
    async fn spawn(paths: &NdlPaths) -> Result<Self, String> {
        std::fs::create_dir_all(&paths.data).map_err(|error| format!("{FAILED}: {error}"))?;
        let log = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(paths.data.join("ndl.log"))
            .map_err(|error| format!("{FAILED}: {error}"))?;
        let mut child = Command::new("uv")
            .args(["run", "--frozen", "--quiet", "--project"])
            .arg(&paths.project)
            .arg(paths.project.join("worker.py"))
            .env("UV_PROJECT_ENVIRONMENT", paths.data.join("ndl-venv"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log)
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| match error.kind() {
                std::io::ErrorKind::NotFound => NO_UV.to_string(),
                _ => format!("{FAILED}: {error}"),
            })?;
        let stdin = child.stdin.take().ok_or_else(|| FAILED.to_string())?;
        let stdout = BufReader::new(child.stdout.take().ok_or_else(|| FAILED.to_string())?);
        Ok(Self { child, stdin, stdout })
    }

    async fn read(&mut self, image: &Path) -> Result<String, String> {
        let request = format!("{}\n", image.display());
        let mut line = String::new();
        let sent = self.stdin.write_all(request.as_bytes()).await.is_ok()
            && self.stdin.flush().await.is_ok();
        if !sent || self.stdout.read_line(&mut line).await.unwrap_or(0) == 0 {
            return Err(WORKER_DIED.to_string());
        }
        parse_reply(&line)
    }

    fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

/// Turn one worker reply line into the text or an error.
fn parse_reply(line: &str) -> Result<String, String> {
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|_| WORKER_DIED.to_string())?;
    if let Some(text) = value.get("text").and_then(|text| text.as_str()) {
        return Ok(text.to_string());
    }
    match value.get("error").and_then(|error| error.as_str()) {
        Some(error) => Err(error.to_string()),
        None => Err(WORKER_DIED.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn parses_text_and_error_replies() {
        assert_eq!(parse_reply("{\"text\": \"今日\"}\n"), Ok("今日".to_string()));
        assert_eq!(parse_reply("{\"error\": \"だめ\"}"), Err("だめ".to_string()));
        assert_eq!(parse_reply("garbage"), Err(WORKER_DIED.to_string()));
        assert_eq!(parse_reply("{}"), Err(WORKER_DIED.to_string()));
    }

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

    /// Runs the real worker through uv (downloads on first use).
    /// `INKSEND_NDL_IMAGE=<png> cargo test -- --ignored ndl_reads`
    #[tokio::test]
    #[ignore]
    async fn ndl_reads_an_image_resident_and_oneshot() {
        let png = std::fs::read(std::env::var("INKSEND_NDL_IMAGE").unwrap()).unwrap();
        let paths = NdlPaths {
            project: Path::new(env!("CARGO_MANIFEST_DIR")).join("ndl"),
            data: std::env::temp_dir().join("inksend-ndl-test"),
        };
        let ocr = Ocr::default();
        let first = read_ndl(&ocr, &paths, &png, true).await.unwrap();
        assert!(!first.trim().is_empty());
        assert!(ocr.worker.lock().unwrap().is_some());
        assert_eq!(read_ndl(&ocr, &paths, &png, true).await, Ok(first.clone()));
        assert_eq!(read_ndl(&ocr, &paths, &png, false).await, Ok(first));
        assert!(ocr.worker.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn missing_worker_output_is_reported() {
        let dir = std::env::temp_dir().join(format!("inksend-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let mut child = Command::new("true")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let mut worker = Worker {
            stdin: child.stdin.take().unwrap(),
            stdout: BufReader::new(child.stdout.take().unwrap()),
            child,
        };
        assert_eq!(worker.read(&dir.join("a.png")).await, Err(WORKER_DIED.to_string()));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
