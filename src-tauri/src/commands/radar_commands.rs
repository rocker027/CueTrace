//! IPC of the Q&A radar (TKT-48): read the documents the user picked, ask the
//! on-device model one question, stop a lookup. Nothing here keeps anything:
//! documents and answers live in the webview for the meeting only.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};

use tauri::{command, State};

use crate::ai_runs::{AiPurpose, AiRunError, AiRunRequest, ModelSelection};
use crate::llm::provider::CancelToken;
use crate::radar::{self, RadarAnswerRequest, RadarDocumentText};
use crate::state::AppState;
use crate::user_error::UserError;

/// Lookups in flight by request id, so `radar_cancel` can stop one.
static IN_FLIGHT: LazyLock<Mutex<HashMap<String, Arc<CancelToken>>>> = LazyLock::new(Default::default);

/// Reads the picked Markdown and text files. A file that can't be read says
/// why in its entry; the others still come back.
#[command]
pub async fn radar_read_documents(paths: Vec<String>) -> Result<Vec<RadarDocumentText>, UserError> {
    if paths.len() > radar::MAX_DOCUMENTS {
        return Err(UserError::new("radar.tooManyDocuments").with("max", radar::MAX_DOCUMENTS as u64));
    }
    tauri::async_runtime::spawn_blocking(move || paths.iter().map(|p| radar::read_document(p)).collect())
        .await
        .map_err(UserError::internal)
}

/// The live provider and model, which the radar may use only when it runs on this machine.
fn active_selection(state: &AppState) -> Option<ModelSelection> {
    let router = state.llm.as_ref()?.lock().ok()?;
    let provider = router.active_provider_type()?.as_str().to_string();
    Some(ModelSelection::new(&provider, router.active_model(), None))
}

/// The on-device model's raw reply to one radar question. Refused, never
/// sent elsewhere, when the active model is not on this machine.
#[command]
pub async fn radar_answer(request: RadarAnswerRequest, state: State<'_, AppState>) -> Result<String, UserError> {
    let runs = state.ai_runs.clone().ok_or_else(UserError::not_ready)?;
    let selection = active_selection(&state).ok_or_else(|| UserError::new("radar.noModel"))?;
    if !runs.on_device(&selection) {
        return Err(UserError::new("radar.notOnDevice"));
    }
    if selection.model.trim().is_empty() {
        return Err(UserError::new("radar.noModel"));
    }
    let nonce = crate::prompt_data::new_nonce();
    let (system, user) = radar::build_prompt(&request, &nonce);
    let mut run = AiRunRequest::new(AiPurpose::Radar, selection, &system, &user);
    run.max_output = radar::MAX_ANSWER_TOKENS;
    run.temperature = Some(0.1);
    IN_FLIGHT.lock().map_err(|_| UserError::busy())?.insert(request.request_id.clone(), run.cancel.clone());
    let outcome = runs.run(run, None).await;
    if let Ok(mut in_flight) = IN_FLIGHT.lock() {
        in_flight.remove(&request.request_id);
    }
    match outcome {
        Ok(reply) => Ok(reply.text),
        Err(AiRunError::Cancelled) => Err(UserError::new("radar.cancelled")),
        Err(e) => Err(e.user_error()),
    }
}

/// Stops a lookup (timed out, looked up again or skipped). Unknown ids are fine.
#[command]
pub async fn radar_cancel(request_id: String) -> Result<(), UserError> {
    let token = IN_FLIGHT.lock().map_err(|_| UserError::busy())?.remove(&request_id);
    if let Some(token) = token {
        token.cancel();
    }
    Ok(())
}
