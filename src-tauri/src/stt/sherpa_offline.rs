// Sherpa-ONNX offline (batch) STT provider.
//
// Handles models CueTrace can't decode in-process (today SenseVoice) through
// sherpa-onnx's offline program. Parakeet CTC is decoded natively in
// ort_streaming/ctc.rs. Audio chunks are accumulated, written to a temp WAV
// file, and run through the `sherpa-onnx-offline` program on each batch.
//
// This is inherently higher-latency than streaming (3–5s chunk delay) but
// supports the full range of sherpa-onnx non-streaming model architectures.

use async_trait::async_trait;
use std::io::Write as IoWrite;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
use std::sync::Arc;
use tauri::AppHandle;
use tokio::sync::mpsc;

use crate::audio::AudioChunk;
use crate::stt::provider::{STTProvider, STTProviderType, TranscriptResult};

/// How many seconds of audio to accumulate before running offline recognition.
const BATCH_SECONDS: f32 = 3.0;

/// Sample rate expected by sherpa-onnx models.
const SAMPLE_RATE: u32 = 16_000;

/// Model architecture type (determines CLI flags).
#[derive(Debug, Clone, Copy)]
pub enum OfflineModelType {
    /// SenseVoice: `--sense-voice-model=...`
    SenseVoice,
    /// NeMo CTC through the offline program: `--nemo-ctc-model=...`; Parakeet no
    /// longer uses this (ort_streaming/ctc.rs).
    NemoCtc,
}

/// Messages from feed_audio to the batch processing thread.
enum AudioMessage {
    Samples(Vec<i16>),
    Stop,
}

/// Sherpa-ONNX offline (batch) STT provider.
pub struct SherpaOfflineSTT {
    /// Path to the sherpa-onnx offline program.
    binary_path: PathBuf,
    /// Path to model.onnx or model.int8.onnx.
    model_path: PathBuf,
    /// Path to tokens.txt.
    tokens_path: PathBuf,
    /// Model architecture type.
    model_type: OfflineModelType,
    /// Provider type for identification.
    provider_type: STTProviderType,
    /// Recognition language code.
    language: String,
    /// Whether the stream is currently active.
    is_streaming: bool,
    /// Shared stop flag.
    stop_flag: Arc<AtomicBool>,
    /// Channel for sending audio to the batch processing thread.
    audio_tx: Option<std::sync::mpsc::Sender<AudioMessage>>,
    /// Handle to the batch processing thread.
    batch_thread: Option<std::thread::JoinHandle<()>>,
    /// Segment counter for unique IDs (shared with batch thread).
    segment_counter: Arc<AtomicU64>,
    /// Tauri app handle for debug events.
    app_handle: Option<AppHandle>,
}

impl SherpaOfflineSTT {
    pub fn new(
        binary_path: PathBuf,
        model_path: PathBuf,
        tokens_path: PathBuf,
        model_type: OfflineModelType,
        provider_type: STTProviderType,
    ) -> Self {
        Self {
            binary_path,
            model_path,
            tokens_path,
            model_type,
            provider_type,
            language: "en".to_string(),
            is_streaming: false,
            stop_flag: Arc::new(AtomicBool::new(false)),
            audio_tx: None,
            batch_thread: None,
            segment_counter: Arc::new(AtomicU64::new(0)),
            app_handle: None,
        }
    }

    pub fn set_language(&mut self, lang: &str) {
        self.language = lang.to_string();
    }

    pub fn set_app_handle(&mut self, handle: AppHandle) {
        self.app_handle = Some(handle);
    }
}

#[async_trait]
impl STTProvider for SherpaOfflineSTT {
    fn provider_name(&self) -> &str {
        match self.model_type {
            OfflineModelType::SenseVoice => "Sherpa-ONNX Offline (SenseVoice)",
            OfflineModelType::NemoCtc => "Sherpa-ONNX Offline (Parakeet TDT)",
        }
    }

    fn provider_type(&self) -> STTProviderType {
        self.provider_type.clone()
    }

    async fn start_stream(
        &mut self,
        result_tx: mpsc::Sender<TranscriptResult>,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if self.is_streaming {
            return Err("Stream already active".into());
        }

        if !self.binary_path.exists() {
            return Err(format!(
                "sherpa-onnx-offline binary not found at: {}",
                self.binary_path.display()
            )
            .into());
        }

        self.stop_flag.store(false, AtomicOrdering::SeqCst);

        let (audio_tx, audio_rx) = std::sync::mpsc::channel::<AudioMessage>();
        self.audio_tx = Some(audio_tx);

        let binary_path = self.binary_path.clone();
        let model_path = self.model_path.clone();
        let tokens_path = self.tokens_path.clone();
        let model_type = self.model_type;
        let language = self.language.clone();
        let stop_flag = Arc::clone(&self.stop_flag);
        let segment_counter = Arc::clone(&self.segment_counter);
        let app_handle = self.app_handle.clone();

        // Working directory for DLL resolution
        let working_dir = binary_path
            .parent()
            .unwrap_or(&binary_path)
            .to_path_buf();

        let batch_thread = std::thread::spawn(move || {
            let batch_samples = (BATCH_SECONDS * SAMPLE_RATE as f32) as usize;
            let mut buffer: Vec<i16> = Vec::with_capacity(batch_samples);
            let mut segment_id = segment_counter.load(AtomicOrdering::Relaxed);

            loop {
                if stop_flag.load(AtomicOrdering::SeqCst) {
                    break;
                }

                // Receive audio samples
                match audio_rx.recv_timeout(std::time::Duration::from_millis(100)) {
                    Ok(AudioMessage::Samples(samples)) => {
                        buffer.extend_from_slice(&samples);
                    }
                    Ok(AudioMessage::Stop) => break,
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                    Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                }

                // Process when we have enough audio
                if buffer.len() >= batch_samples {
                    let chunk = std::mem::take(&mut buffer);

                    // Write temp WAV file
                    let temp_dir = std::env::temp_dir();
                    let wav_path = temp_dir.join(format!(
                        "nexq_offline_stt_{}.wav",
                        std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_millis()
                    ));

                    if let Err(e) = write_wav(&wav_path, &chunk, SAMPLE_RATE) {
                        log::error!("SherpaOfflineSTT: Failed to write temp WAV: {}", e);
                        continue;
                    }

                    // Verify model file exists before calling sidecar
                    if !model_path.exists() {
                        log::error!("SherpaOfflineSTT: Model file not found: {}", model_path.display());
                        if let Some(ref handle) = app_handle {
                            crate::stt::emit_stt_debug(handle, "error", "sherpa_offline",
                                &format!("Model file missing: {}", model_path.display()));
                        }
                        let _ = std::fs::remove_file(&wav_path);
                        continue;
                    }

                    let args = offline_args(model_type, &model_path, &tokens_path, &language, &wav_path);

                    log::debug!("SherpaOfflineSTT: cmd={} args={:?}", binary_path.display(), args);

                    // Run sherpa-onnx-offline
                    match std::process::Command::new(&binary_path)
                        .args(&args)
                        .current_dir(&working_dir)
                        .stdout(std::process::Stdio::piped())
                        .stderr(std::process::Stdio::piped())
                        .output()
                    {
                        Ok(output) => {
                            let stderr = String::from_utf8_lossy(&output.stderr);
                            let stdout = String::from_utf8_lossy(&output.stdout);

                            let text = parse_offline_text(&stderr, &stdout);

                            if !text.is_empty() {
                                let timestamp_ms = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .unwrap_or_default()
                                    .as_millis() as u64;

                                let result = TranscriptResult {
                                    text: text.clone(),
                                    is_final: true,
                                    confidence: 1.0,
                                    timestamp_ms,
                                    speaker: None,
                                    language: Some(language.clone()),
                                    segment_id: Some(segment_id.to_string()),
                                    duration_ms: None,
                                    speaker_tag: None,
                                    turn: None,
                                };

                                if let Err(e) = result_tx.blocking_send(result) {
                                    log::error!(
                                        "SherpaOfflineSTT: Failed to send result: {}",
                                        e
                                    );
                                    break;
                                }

                                if let Some(ref handle) = app_handle {
                                    crate::stt::emit_stt_debug(
                                        handle,
                                        "info",
                                        "sherpa_offline",
                                        &format!("Recognized: {}", text),
                                    );
                                }

                                segment_id += 1;
                                segment_counter.store(segment_id, AtomicOrdering::Relaxed);
                            } else if output.status.success() {
                                // Sidecar succeeded but no recognized text found — log full output for debugging
                                let raw_stderr: String = stderr.chars().take(500).collect();
                                let raw_stdout: String = stdout.chars().take(500).collect();
                                log::warn!(
                                    "SherpaOfflineSTT: No text found in output. stderr=[{}] stdout=[{}]",
                                    raw_stderr, raw_stdout
                                );
                                if let Some(ref handle) = app_handle {
                                    let snippet = if !raw_stderr.is_empty() { &raw_stderr } else { &raw_stdout };
                                    crate::stt::emit_stt_debug(
                                        handle,
                                        "warn",
                                        "sherpa_offline",
                                        &format!("No text in output: {}", snippet.chars().take(300).collect::<String>()),
                                    );
                                }
                            }

                            if !output.status.success() {
                                let err = String::from_utf8_lossy(&output.stderr);
                                log::warn!(
                                    "SherpaOfflineSTT: Process exited with {}: {}",
                                    output.status,
                                    err.chars().take(200).collect::<String>()
                                );
                                if let Some(ref handle) = app_handle {
                                    crate::stt::emit_stt_debug(
                                        handle,
                                        "error",
                                        "sherpa_offline",
                                        &format!("Sidecar failed ({}): {}",
                                            output.status,
                                            err.chars().take(150).collect::<String>()),
                                    );
                                }
                            }
                        }
                        Err(e) => {
                            log::error!(
                                "SherpaOfflineSTT: Failed to run binary: {}",
                                e
                            );
                            if let Some(ref handle) = app_handle {
                                crate::stt::emit_stt_debug(
                                    handle,
                                    "error",
                                    "sherpa_offline",
                                    &format!("Failed to run offline recognizer: {}", e),
                                );
                            }
                        }
                    }

                    // Clean up temp WAV
                    let _ = std::fs::remove_file(&wav_path);
                }
            }

            // Process any remaining audio in the buffer
            if !buffer.is_empty() && !stop_flag.load(AtomicOrdering::SeqCst) {
                let wav_path = std::env::temp_dir().join("nexq_offline_stt_final.wav");
                if write_wav(&wav_path, &buffer, SAMPLE_RATE).is_ok() && model_path.exists() {
                    let args = offline_args(model_type, &model_path, &tokens_path, &language, &wav_path);

                    log::debug!("SherpaOfflineSTT: final cmd={} args={:?}", binary_path.display(), args);

                    if let Ok(output) = std::process::Command::new(&binary_path)
                        .args(&args)
                        .current_dir(&working_dir)
                        .stdout(std::process::Stdio::piped())
                        .stderr(std::process::Stdio::piped())
                        .output()
                    {
                        let stderr = String::from_utf8_lossy(&output.stderr);
                        let stdout = String::from_utf8_lossy(&output.stdout);
                        let text = parse_offline_text(&stderr, &stdout);
                        if !text.is_empty() {
                            let _ = result_tx.blocking_send(TranscriptResult {
                                text,
                                is_final: true,
                                confidence: 1.0,
                                timestamp_ms: std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .unwrap_or_default()
                                    .as_millis()
                                    as u64,
                                speaker: None,
                                language: Some(language.clone()),
                                segment_id: Some(segment_id.to_string()),
                                duration_ms: None,
                                speaker_tag: None,
                                turn: None,
                            });
                        }
                    }
                    let _ = std::fs::remove_file(&wav_path);
                }
            }

            log::info!("SherpaOfflineSTT: batch processing thread exiting");
        });

        self.batch_thread = Some(batch_thread);
        self.is_streaming = true;

        Ok(())
    }

    async fn feed_audio(
        &mut self,
        chunk: AudioChunk,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        if let Some(ref tx) = self.audio_tx {
            let _ = tx.send(AudioMessage::Samples(chunk.pcm_data));
        }
        Ok(())
    }

    async fn test_connection(&self) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
        Ok(self.binary_path.exists())
    }

    async fn stop_stream(&mut self) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        self.stop_flag.store(true, AtomicOrdering::SeqCst);

        if let Some(tx) = self.audio_tx.take() {
            let _ = tx.send(AudioMessage::Stop);
        }

        if let Some(thread) = self.batch_thread.take() {
            let _ = thread.join();
        }

        self.is_streaming = false;
        Ok(())
    }

    fn set_language(&mut self, lang: &str) {
        self.language = lang.to_string();
    }
}

/// Write PCM i16 samples to a WAV file (mono, 16-bit, given sample rate).
/// The command-line arguments that make the offline program recognize `wav_path`. Always
/// `--key=value`: sherpa-onnx refuses `--key value`, and splits at the first `=` only, so
/// a path may hold any character.
pub fn offline_args(model_type: OfflineModelType, model_path: &std::path::Path, tokens_path: &std::path::Path, language: &str, wav_path: &std::path::Path) -> Vec<String> {
    let model_flag = match model_type {
        OfflineModelType::SenseVoice => "--sense-voice-model",
        OfflineModelType::NemoCtc => "--nemo-ctc-model",
    };
    let mut args: Vec<String> = vec![
        format!("{model_flag}={}", model_path.to_string_lossy()),
        format!("--tokens={}", tokens_path.to_string_lossy()),
        "--num-threads=4".to_string(),
        "--provider=cpu".to_string(),
    ];
    // SenseVoice-specific: set language and enable ITN
    if matches!(model_type, OfflineModelType::SenseVoice) {
        let sv_lang = match language.split('-').next().unwrap_or("en") {
            "zh" => "zh",
            "ja" => "ja",
            "ko" => "ko",
            "yue" => "yue",
            _ => "en",
        };
        args.push(format!("--sense-voice-language={sv_lang}"));
        args.push("--sense-voice-use-itn=true".to_string());
    }
    args.push(wav_path.to_string_lossy().to_string());
    args
}

/// The recognized text in what the offline program printed: a JSON object with a `text`
/// field (stdout in v2.0.4, stderr in v1.12.0) or a plain `text: ...` line.
pub fn parse_offline_text(stderr: &str, stdout: &str) -> String {
    stderr.lines().chain(stdout.lines()).filter_map(text_in_line).find(|text| !text.is_empty()).unwrap_or_default()
}

fn text_in_line(line: &str) -> Option<String> {
    let line = line.trim();
    if line.starts_with('{') {
        let json: serde_json::Value = serde_json::from_str(line).ok()?;
        return Some(json.get("text")?.as_str()?.trim().to_string());
    }
    let text = line.strip_prefix("text:").or_else(|| line.strip_prefix("text :"))?;
    Some(text.trim().to_string())
}


fn write_wav(path: &std::path::Path, samples: &[i16], sample_rate: u32) -> std::io::Result<()> {
    let mut file = std::fs::File::create(path)?;

    let data_size = (samples.len() * 2) as u32;
    let file_size = 36 + data_size;

    // RIFF header
    file.write_all(b"RIFF")?;
    file.write_all(&file_size.to_le_bytes())?;
    file.write_all(b"WAVE")?;

    // fmt chunk
    file.write_all(b"fmt ")?;
    file.write_all(&16u32.to_le_bytes())?; // chunk size
    file.write_all(&1u16.to_le_bytes())?; // PCM format
    file.write_all(&1u16.to_le_bytes())?; // mono
    file.write_all(&sample_rate.to_le_bytes())?; // sample rate
    file.write_all(&(sample_rate * 2).to_le_bytes())?; // byte rate
    file.write_all(&2u16.to_le_bytes())?; // block align
    file.write_all(&16u16.to_le_bytes())?; // bits per sample

    // data chunk
    file.write_all(b"data")?;
    file.write_all(&data_size.to_le_bytes())?;

    // Write samples as little-endian i16
    for &sample in samples {
        file.write_all(&sample.to_le_bytes())?;
    }

    Ok(())
}

/// The sherpa-onnx offline program's file name on this platform.
pub const OFFLINE_BINARY: &str = if cfg!(windows) { "sherpa-onnx-offline.exe" } else { "sherpa-onnx-offline" };

/// Why a SenseVoice model can't start, for the Dev Log. CueTrace doesn't
/// download the program those models run through.
pub fn missing_binary_message(models_base_dir: &std::path::Path) -> String {
    format!(
        "This model runs through the sherpa-onnx offline program ({OFFLINE_BINARY}), which CueTrace doesn't download. \
         Use Parakeet TDT 0.6B v3, which runs inside CueTrace, or place {OFFLINE_BINARY} in {}",
        models_base_dir.join("sherpa_onnx").join("sherpa-onnx-v<version>").join("bin").display()
    )
}

/// Find the sherpa-onnx offline program in the sherpa_onnx models directory:
/// `sherpa-onnx-v*/bin/` + [`OFFLINE_BINARY`] under the models base dir.
pub fn find_offline_binary(models_base_dir: &std::path::Path) -> Option<PathBuf> {
    let sherpa_dir = models_base_dir.join("sherpa_onnx");
    if !sherpa_dir.is_dir() {
        return None;
    }

    if let Ok(entries) = std::fs::read_dir(&sherpa_dir) {
        for entry in entries.filter_map(|e| e.ok()) {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("sherpa-onnx-v") && entry.path().is_dir() {
                let binary = entry.path().join("bin").join(OFFLINE_BINARY);
                if binary.exists() {
                    return Some(binary);
                }
            }
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_offline_program_under_its_platform_name() {
        let models = std::env::temp_dir().join(format!("nexq-sherpa-offline-{}", std::process::id()));
        let bin = models.join("sherpa_onnx").join("sherpa-onnx-v1.12.0").join("bin");
        let _ = std::fs::remove_dir_all(&models);
        std::fs::create_dir_all(&bin).unwrap();
        assert_eq!(find_offline_binary(&models), None);
        std::fs::write(bin.join(OFFLINE_BINARY), b"").unwrap();
        assert_eq!(find_offline_binary(&models), Some(bin.join(OFFLINE_BINARY)));
        assert_eq!(OFFLINE_BINARY.ends_with(".exe"), cfg!(windows));
        assert!(missing_binary_message(&models).contains("Parakeet TDT 0.6B v3"));
        let _ = std::fs::remove_dir_all(&models);
    }

    const MODEL: &str = "/Library/Application Support/m/model.int8.onnx";
    const TOKENS: &str = "/Library/Application Support/m/tokens.txt";

    fn args_for(model_type: OfflineModelType, language: &str) -> Vec<String> {
        offline_args(model_type, MODEL.as_ref(), TOKENS.as_ref(), language, "/tmp/piece.wav".as_ref())
    }

    #[test]
    fn sense_voice_options_are_each_one_key_value_argument() {
        assert_eq!(
            args_for(OfflineModelType::SenseVoice, "zh-CN"),
            [
                "--sense-voice-model=/Library/Application Support/m/model.int8.onnx",
                "--tokens=/Library/Application Support/m/tokens.txt",
                "--num-threads=4",
                "--provider=cpu",
                "--sense-voice-language=zh",
                "--sense-voice-use-itn=true",
                "/tmp/piece.wav",
            ]
        );
    }

    #[test]
    fn nemo_ctc_options_are_each_one_key_value_argument() {
        assert_eq!(
            args_for(OfflineModelType::NemoCtc, "en-US"),
            [
                "--nemo-ctc-model=/Library/Application Support/m/model.int8.onnx",
                "--tokens=/Library/Application Support/m/tokens.txt",
                "--num-threads=4",
                "--provider=cpu",
                "/tmp/piece.wav",
            ]
        );
    }

    /// What sherpa-onnx-offline v2.0.4 printed for the model's own `test_wavs/zh.wav`.
    const V2_JSON: &str = r#"{"lang": "<|zh|>", "lang_probs": [], "emotion": "<|NEUTRAL|>", "event": "<|Speech|>", "text": "开饭时间早上9点至下午5点。", "timestamps": [0.72, 0.96, 1.26, 1.50, 1.92, 2.10, 2.58, 2.82, 3.30, 3.90, 4.26, 4.62, 4.80, 5.52], "durations": [], "tokens":["开", "饭", "时", "间", "早", "上", "9", "点", "至", "下", "午", "5", "点", "。"], "ys_log_probs": [], "words": []}"#;

    #[test]
    fn json_text_is_read_from_stdout() {
        let stderr = "OfflineRecognizerConfig(model_config=OfflineModelConfig(...))\nCreating recognizer ...\nStarted\nDone!\n\n/tmp/piece.wav\n----\nnum threads: 4\n";
        assert_eq!(parse_offline_text(stderr, &format!("{V2_JSON}\n")), "开饭时间早上9点至下午5点。");
    }

    #[test]
    fn json_text_is_read_from_stderr() {
        let stderr = format!("Started\nDone!\n\n/tmp/piece.wav\n{V2_JSON}\n----\nnum threads: 4\n");
        assert_eq!(parse_offline_text(&stderr, ""), "开饭时间早上9点至下午5点。");
    }

    #[test]
    fn json_escapes_in_the_text_are_decoded() {
        assert_eq!(parse_offline_text("", r#"{"text": " say \"hi\" ", "tokens":["text: no"]}"#), r#"say "hi""#);
    }

    #[test]
    fn plain_text_lines_are_still_read_from_both_streams() {
        assert_eq!(parse_offline_text("piece.wav\n  text: hello there \n", ""), "hello there");
        assert_eq!(parse_offline_text("", "text : from stdout"), "from stdout");
    }

    #[test]
    fn output_without_recognized_text_gives_nothing() {
        assert_eq!(parse_offline_text("", r#"{"lang": "", "text": "", "tokens":[]}"#), "");
        assert_eq!(parse_offline_text("{not json", r#"{"tokens":[]}"#), "");
        assert_eq!(parse_offline_text("Invalid option --sense-voice-model (option format is --x=y).", ""), "");
    }
}
