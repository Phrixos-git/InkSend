#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;
    use std::thread;

    // Only the header is needed to exercise the local size checks.
    fn png_header(width: u32, height: u32) -> Vec<u8> {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        png.extend(width.to_be_bytes());
        png.extend(height.to_be_bytes());
        png
    }

    #[test]
    fn checks_dimensions_and_encoded_body_size() {
        for (width, height) in [(224, 224), (1920, 1200), (4000, 20), (20, 4000)] {
            assert!(request_body(&png_header(width, height)).is_ok());
        }
        for (width, height) in [(223, 224), (1920, 1201), (4001, 20), (20, 4001), (0, 224)] {
            assert_eq!(
                request_body(&png_header(width, height)).unwrap_err(),
                IMAGE_LIMIT
            );
        }
        assert!(request_body(b"not PNG").is_err());

        let mut png = png_header(224, 224);
        png.resize(3 * 1024 * 1024 - 1024, 0);
        assert!(request_body(&png).is_ok());
        png.resize(3 * 1024 * 1024, 0);
        assert_eq!(request_body(&png).unwrap_err(), IMAGE_LIMIT);
    }

    #[tokio::test]
    async fn does_not_send_without_a_key() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        listener.set_nonblocking(true).unwrap();
        let error = recognize_at(&url, None, &png_header(224, 224))
            .await
            .unwrap_err();
        assert_eq!(error, NO_KEY);
        assert_eq!(
            listener.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }

    #[tokio::test]
    async fn sends_one_png_and_returns_the_original_text() {
        let reply = r#"{"choices":[{"message":{"content":"今日\n123"}}]}"#;
        let (url, server) = stub("200 OK", "", reply);
        let png = png_header(224, 224);
        let result = recognize_at(&url, Some("test-key".into()), &png)
            .await
            .unwrap();
        let (headers, body) = server.join().unwrap();
        assert!(headers.starts_with("post /v1/chat/completions http/1.1\r\n"));
        assert!(headers.contains("authorization: bearer test-key\r\n"));
        let body: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(body["model"], "sarashina3.2v-nano-thinking");
        let parts = body["messages"][0]["content"].as_array().unwrap();
        assert_eq!(parts.len(), 2);
        assert_eq!(parts[0]["type"], "text");
        assert_eq!(parts[1]["type"], "image_url");
        let data_url = parts[1]["image_url"]["url"].as_str().unwrap();
        let data = data_url.strip_prefix("data:image/png;base64,").unwrap();
        assert_eq!(STANDARD.decode(data).unwrap(), png);
        assert_eq!(result, "今日\n123");
    }

    #[tokio::test]
    async fn reports_safe_errors_for_auth_rate_limits_redirects_and_empty_replies() {
        for (status, headers, body, message) in [
            ("401 Unauthorized", "", "private", "API キー"),
            (
                "429 Too Many Requests",
                "Retry-After: 17\r\n",
                "private",
                "17 秒",
            ),
            (
                "302 Found",
                "Location: http://127.0.0.1:1\r\n",
                "private",
                "302",
            ),
            ("200 OK", "", "private", "応答を読み取れませんでした"),
            (
                "200 OK",
                "",
                r#"{"choices":[{"message":{"content":" "}}]}"#,
                "文字を読み取れませんでした",
            ),
        ] {
            let (url, server) = stub(status, headers, body);
            let error = recognize_at(&url, Some("test-key".into()), &png_header(224, 224))
                .await
                .unwrap_err();
            server.join().unwrap();
            assert!(error.contains(message), "{error}");
            assert!(!error.contains("private"));
            assert!(!error.contains("test-key"));
        }
    }

    fn stub(
        status: &str,
        headers: &str,
        body: &str,
    ) -> (String, thread::JoinHandle<(String, String)>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!(
            "http://{}/v1/chat/completions",
            listener.local_addr().unwrap()
        );
        let response = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\n{headers}Connection: close\r\n\r\n{body}",
            body.len()
        );
        let server = thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                    break;
                }
                headers.push_str(&line.to_ascii_lowercase());
            }
            let length = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut body = vec![0; length];
            reader.read_exact(&mut body).unwrap();
            socket.write_all(response.as_bytes()).unwrap();
            (headers, String::from_utf8(body).unwrap())
        });
        (url, server)
    }
}
use base64::{engine::general_purpose::STANDARD, Engine as _};
use reqwest::{header::RETRY_AFTER, StatusCode};
use std::time::Duration;

const URL: &str = "https://api.sarashina.ai/v1/chat/completions";
const MODEL: &str = "sarashina3.2v-nano-thinking";
const PROMPT: &str = "画像内の文字を見たままテキストに起こしてください。改行を保ち、翻訳・要約・補足・コードブロックは加えず、読み取れた文字だけを返してください。";
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;
const NO_KEY: &str = "設定の「Sarashina」で API キーを登録してください";
const IMAGE_LIMIT: &str =
    "画像のサイズが Sarashina の条件を満たしていません。選択範囲を変えて再試行してください";

fn request_body(png: &[u8]) -> Result<String, String> {
    let header = png
        .get(..24)
        .filter(|header| header.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR"))
        .ok_or("Sarashina に送る PNG 画像を読み取れませんでした")?;
    let width = u32::from_be_bytes(header[16..20].try_into().unwrap()) as u64;
    let height = u32::from_be_bytes(header[20..24].try_into().unwrap()) as u64;
    if !(50_176..=2_304_000).contains(&(width * height))
        || width > 200 * height
        || height > 200 * width
        || png.len() > MAX_BODY_BYTES / 4 * 3
    {
        return Err(IMAGE_LIMIT.into());
    }
    let body = serde_json::json!({
        "model": MODEL,
        "messages": [{
            "role": "user",
            "content": [
                { "type": "text", "text": PROMPT },
                { "type": "image_url", "image_url": { "url": format!("data:image/png;base64,{}", STANDARD.encode(png)) } }
            ]
        }],
    }).to_string();
    if body.len() > MAX_BODY_BYTES {
        return Err(IMAGE_LIMIT.into());
    }
    Ok(body)
}

pub async fn recognize(key: Option<String>, png: &[u8]) -> Result<String, String> {
    recognize_at(URL, key, png).await
}

// The separate URL parameter lets tests exercise HTTP with a loopback server.
// Production callers can only use the fixed URL through `recognize`.
async fn recognize_at(url: &str, key: Option<String>, png: &[u8]) -> Result<String, String> {
    let key = key.filter(|key| !key.is_empty()).ok_or(NO_KEY)?;
    let body = request_body(png)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Sarashina との通信を開始できませんでした")?;
    let response = client
        .post(url)
        .bearer_auth(key)
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "Sarashina と通信できませんでした。接続を確認して再試行してください")?;
    let status = response.status();
    match status {
        StatusCode::UNAUTHORIZED => {
            return Err("設定の「Sarashina」で API キーを確認してください".into())
        }
        StatusCode::FORBIDDEN => {
            return Err(
                "Sarashina にアクセスできません。API キーと利用条件を確認してください".into(),
            )
        }
        StatusCode::PAYLOAD_TOO_LARGE => return Err(IMAGE_LIMIT.into()),
        StatusCode::TOO_MANY_REQUESTS => {
            let seconds = response
                .headers()
                .get(RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<u64>().ok());
            return Err(match seconds {
                Some(seconds) => format!(
                    "Sarashina の利用上限に達しました。{seconds} 秒待って再試行してください"
                ),
                None => "Sarashina の利用上限に達しました。しばらく待って再試行してください".into(),
            });
        }
        _ if !status.is_success() => {
            return Err(format!(
                "Sarashina がエラーを返しました（{}）。再試行してください",
                status.as_u16()
            ));
        }
        _ => {}
    }
    let invalid_reply = "Sarashina の応答を読み取れませんでした";
    let text = response.text().await.map_err(|_| invalid_reply)?;
    let content = crate::llm::extract_content(&text).map_err(|_| invalid_reply)?;
    if content.trim().is_empty() {
        return Err("文字を読み取れませんでした".into());
    }
    Ok(content)
}
