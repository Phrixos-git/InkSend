//! Talking to an OpenAI-compatible chat completion endpoint (llama.cpp and friends).

use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(120);

/// How much of an error response body is worth showing the user.
const ERROR_BODY_CHARS: usize = 300;

/// The chat completions URL for a server base `url`.
///
/// A trailing slash is dropped, and a base that already names `/v1` is not
/// versioned twice.
pub fn endpoint(url: &str) -> String {
    let base = url.trim().trim_end_matches('/');
    if base.ends_with("/v1") {
        return format!("{base}/chat/completions");
    }
    format!("{base}/v1/chat/completions")
}

/// The first `max` characters of `text`, without cutting a multi-byte character.
fn head(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// Read `choices[0].message.content` out of a chat completion response.
pub fn extract_content(json: &str) -> Result<String, String> {
    let value: serde_json::Value = serde_json::from_str(json)
        .map_err(|error| format!("応答を解析できませんでした: {error}"))?;

    match value["choices"][0]["message"]["content"].as_str() {
        Some(text) => Ok(text.to_string()),
        None => Err("応答に文字がありません".to_string()),
    }
}

/// POST `body` to the chat completions URL of `url` and return the message content.
///
/// `key` is sent as a bearer token when there is one.
pub async fn chat(url: &str, key: Option<String>, body: String) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(TIMEOUT)
        .build()
        .map_err(|error| format!("通信の設定ができませんでした: {error}"))?;

    let mut request = client
        .post(endpoint(url))
        .header("content-type", "application/json");
    if let Some(key) = key.filter(|key| !key.is_empty()) {
        request = request.bearer_auth(key);
    }

    let response = request
        .body(body)
        .send()
        .await
        .map_err(|error| format!("サーバーにつながりません: {error}"))?;

    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("サーバーにつながりません: {error}"))?;

    if !status.is_success() {
        return Err(format!(
            "サーバーがエラーを返しました ({status}): {}",
            head(&text, ERROR_BODY_CHARS)
        ));
    }
    extract_content(&text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_appends_the_version_and_path() {
        assert_eq!(
            endpoint("http://127.0.0.1:8080"),
            "http://127.0.0.1:8080/v1/chat/completions"
        );
    }

    #[test]
    fn endpoint_ignores_trailing_slashes_and_spaces() {
        assert_eq!(
            endpoint("  https://example.jp/api/  "),
            "https://example.jp/api/v1/chat/completions"
        );
    }

    #[test]
    fn endpoint_does_not_version_a_base_that_already_has_v1() {
        assert_eq!(
            endpoint("https://example.jp/v1/"),
            "https://example.jp/v1/chat/completions"
        );
    }

    #[test]
    fn endpoint_keeps_v1_in_the_middle_of_a_path() {
        assert_eq!(
            endpoint("https://proxy.example/v1beta"),
            "https://proxy.example/v1beta/v1/chat/completions"
        );
    }

    #[test]
    fn extract_content_reads_the_first_choice() {
        let json = r#"{"choices":[{"message":{"content":"第一"}},{"message":{"content":"第二"}}]}"#;
        assert_eq!(extract_content(json).unwrap(), "第一");
    }

    #[test]
    fn extract_content_keeps_empty_and_multiline_text() {
        assert_eq!(
            extract_content(r#"{"choices":[{"message":{"content":"123\n改行"}}]}"#).unwrap(),
            "123\n改行"
        );
        assert_eq!(
            extract_content(r#"{"choices":[{"message":{"content":""}}]}"#).unwrap(),
            ""
        );
    }

    #[test]
    fn extract_content_rejects_responses_without_text() {
        let missing_content = r#"{"choices":[{"message":{"role":"assistant"}}]}"#;
        let null_content = r#"{"choices":[{"message":{"content":null}}]}"#;
        let no_choices = r#"{"error":{"message":"model not found"}}"#;
        let empty_choices = r#"{"choices":[]}"#;
        let numeric_content = r#"{"choices":[{"message":{"content":42}}]}"#;

        for json in [
            missing_content,
            null_content,
            no_choices,
            empty_choices,
            numeric_content,
        ] {
            assert_eq!(
                extract_content(json).unwrap_err(),
                "応答に文字がありません",
                "{json} should have no text"
            );
        }

        let broken = extract_content("not json").unwrap_err();
        assert!(broken.starts_with("応答を解析できませんでした"), "{broken}");
    }
}
