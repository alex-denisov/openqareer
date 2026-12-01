//! B678 slice 4: a reworded place of work applied to one hh.ru resume, after
//! the candidate pressed «Применить» and confirmed it.
//!
//! hh.ru keeps places of work in the profile and ticks them per resume. The
//! original place is copied into a new one with the new text, ticked for this
//! resume only; this resume's tick of the original is removed and its text is
//! never changed. Any step that does not find what it expects stops the run
//! before a save, and only what hh.ru shows on a fresh page counts as applied.

use crate::connector_session::{
    append_connector_diagnostic, eval_json, is_transient_eval_error, session_window_label,
    write_markup_sketch, HH_EXP_MARKUP_FILE,
};
use crate::hh_apply::{on_hh, RunningGuard};
use crate::hh_resume_edit::{
    field_text, open_editor, pause_ms, plain_line, wait_before_next_edit, HhResumeEditReport,
};
use crate::hh_resume_experience_scripts::{
    add_script, existing_place_script, fill_script, form_state_notes, form_state_script,
    item_save_script, locate_script, new_place_ticks_script, page_save_script, read_back_script,
    read_original_script, reload_script, untick_script, PlaceFields, PlaceKey,
};
use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;
use tauri::{AppHandle, Manager};

const NAME_MAX_CHARS: usize = 200;
const WAS_MAX_CHARS: usize = 10_000;
const TEXT_MAX_CHARS: usize = 4_000;
const STEP_POLL: Duration = Duration::from_millis(500);
const STEP_WAIT: Duration = Duration::from_secs(10);
const FILL_WAIT: Duration = Duration::from_secs(30);
const SAVE_WAIT: Duration = Duration::from_secs(20);
const SCOPE: &str = "hh-exp";
/// Masked sketch of the page a step stopped on (B787).
const PAGE_SKETCH_SCRIPT: &str = include_str!("hh_page_sketch.js");

/// One code-only line per step; ids and page text never reach the log.
fn note(app: &AppHandle, event: &str, code: &str) {
    let _ = append_connector_diagnostic(app, SCOPE, event, Some(code));
}

/// A failed step leaves the masked page next to the log, overwritten each time.
async fn dump_page(app: &AppHandle) {
    let Some(window) = session_window_label("hh").and_then(|label| app.get_webview(label)) else {
        return;
    };
    if let Ok(raw) = eval_json(&window, PAGE_SKETCH_SCRIPT).await {
        let sketch: String = serde_json::from_str(&raw).unwrap_or(raw);
        if write_markup_sketch(app, HH_EXP_MARKUP_FILE, &sketch).is_err() {
            note(app, "dump", "invalid");
        }
    }
}

/// hh.ru kept the place form open: its state goes to the log and the page sketch
/// is kept, before the list is reloaded and the form is lost.
async fn describe_form(app: &AppHandle, window: &tauri::Webview) {
    let state = eval_json(window, &form_state_script())
        .await
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
    match state {
        Some(state) => form_state_notes(&state)
            .into_iter()
            .for_each(|(event, code)| note(app, event, &code)),
        None => note(app, "form_state", "unknown"),
    }
    dump_page(app).await;
}

/// Logs the outcome of a step; a failure also leaves the page sketch.
async fn traced<T>(app: &AppHandle, event: &str, result: Result<T, String>) -> Result<T, String> {
    match &result {
        Ok(_) => note(app, event, "ok"),
        Err(code) => {
            note(app, event, code);
            dump_page(app).await;
        }
    }
    result
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HhExperienceEditRequest {
    pub resume_id: String,
    /// The place as the resume shows it: employer, position and its current text.
    pub employer: String,
    pub position: String,
    pub was: String,
    /// The reworded text of the place.
    pub text: String,
}

pub fn validate_request(request: &HhExperienceEditRequest) -> Result<(), String> {
    let resume = &request.resume_id;
    if resume.is_empty() || resume.len() > 64 || !resume.chars().all(|c| c.is_ascii_alphanumeric())
    {
        return Err("resume_id_invalid".into());
    }
    let bounded = |value: &str, max: usize| {
        let trimmed = value.trim();
        !trimmed.is_empty() && trimmed.chars().count() <= max
    };
    let valid = plain_line(&request.employer, NAME_MAX_CHARS)
        && plain_line(&request.position, NAME_MAX_CHARS)
        && bounded(&request.was, WAS_MAX_CHARS)
        && bounded(&request.text, TEXT_MAX_CHARS)
        && field_text(&request.text) != field_text(&request.was);
    if valid {
        Ok(())
    } else {
        Err("edit_invalid".into())
    }
}

/// This resume's list of places: each card ticked or not for this resume only.
pub fn list_url(resume_id: &str) -> String {
    format!("https://hh.ru/profile/edit/experience?resumeFrom={resume_id}")
}

fn place_of(request: &HhExperienceEditRequest) -> PlaceKey {
    PlaceKey {
        employer: request.employer.trim().to_string(),
        position: request.position.trim().to_string(),
        was: request.was.trim().to_string(),
    }
}

/// Polls a script until it answers something other than `waiting`; `Err` is
/// `timeout` or `script_error`.
async fn poll(window: &tauri::Webview, script: &str, limit: Duration) -> Result<Value, String> {
    let deadline = tokio::time::Instant::now() + limit;
    loop {
        match eval_json(window, script).await {
            Ok(raw) => {
                let value: Value =
                    serde_json::from_str(&raw).map_err(|_| "script_error".to_string())?;
                if value["code"] != "waiting" {
                    return Ok(value);
                }
            }
            Err(error) if !is_transient_eval_error(&error) => return Err("script_error".into()),
            Err(_) => {}
        }
        if tokio::time::Instant::now() >= deadline {
            return Err("timeout".into());
        }
        tokio::time::sleep(STEP_POLL).await;
    }
}

/// One step that must answer `done`, taken at a person's pace and only while the
/// window is still on hh.ru; a timeout becomes `on_timeout`, any other answer is
/// the failure code itself.
async fn step(
    window: &tauri::Webview,
    script: &str,
    limit: Duration,
    done: &str,
    on_timeout: &str,
) -> Result<Value, String> {
    tokio::time::sleep(Duration::from_millis(pause_ms())).await;
    if !on_hh(window) {
        return Err("target_redirect_rejected".into());
    }
    match poll(window, script, limit).await {
        Ok(value) if value["code"] == done => Ok(value),
        Ok(value) => Err(value["code"].as_str().unwrap_or("script_error").to_string()),
        Err(code) if code == "timeout" => Err(on_timeout.to_string()),
        Err(code) => Err(code),
    }
}

/// The original must be ticked for this resume and untickable, or nothing is done.
pub fn located_failure(found: &Value) -> Option<&'static str> {
    if found["locked"] == true {
        Some("original_locked")
    } else if found["checked"] != true {
        Some("place_not_in_resume")
    } else {
        None
    }
}

/// After the new place was saved, a failure leaves it next to the original in
/// this resume: the candidate is told so, and is not offered a retry that would
/// add a second copy.
pub const NEW_PLACE_LEFT: &str = "new_place_left";

/// Only the new place ticked and the original unticked, as hh.ru shows it, is applied.
pub fn read_back_report(read: Result<Value, String>) -> HhResumeEditReport {
    match read {
        Ok(value) if value["code"] == "read" => {
            match (value["added"] == true, value["originalTicked"] == true) {
                (true, false) if value["endKept"] == false => {
                    HhResumeEditReport::failed("end_date_lost")
                }
                (true, false) => HhResumeEditReport::applied(),
                (true, true) => HhResumeEditReport::failed(NEW_PLACE_LEFT),
                _ => HhResumeEditReport::failed("not_kept"),
            }
        }
        _ => HhResumeEditReport::failed("saved_unconfirmed"),
    }
}

/// The list as hh.ru serves it after a reload, never the DOM this run changed.
async fn read_back(
    app: &AppHandle,
    url: &str,
    place: &PlaceKey,
    text: &str,
    end_year: Option<&str>,
) -> Result<Value, String> {
    let window = open_clean(app, url)
        .await?
        .ok_or("target_redirect_rejected")?;
    poll(&window, &read_back_script(place, text, end_year), SAVE_WAIT).await
}

/// Opens the experience list freshly loaded from hh.ru, whatever the window showed.
pub(crate) async fn open_clean(
    app: &AppHandle,
    url: &str,
) -> Result<Option<tauri::Webview>, String> {
    let window = open_editor(app, url).await?;
    if !on_hh(&window) {
        return Ok(None);
    }
    eval_json(&window, &reload_script()).await?;
    tokio::time::sleep(STEP_POLL).await;
    Ok(Some(window))
}

/// Up to and including the save of the new place: nothing reaches hh.ru before
/// the new place is filled and ticked for this resume only.
async fn add_place(
    app: &AppHandle,
    window: &tauri::Webview,
    url: &str,
    request: &HhExperienceEditRequest,
    place: &PlaceKey,
) -> Result<(PlaceFields, Added), String> {
    let found = step(
        window,
        &locate_script(place),
        STEP_WAIT,
        "located",
        "editor_missing",
    )
    .await;
    let found = traced(app, "locate", found).await?;
    // An original no longer ticked here may be a retry after the new place was
    // saved: that is decided once the place's fields are known.
    let unticked_here = match located_failure(&found) {
        Some("place_not_in_resume") => true,
        Some(code) => return traced(app, "locate_state", Err(code.to_string())).await,
        None => false,
    };
    let read = step(
        window,
        &read_original_script(place),
        STEP_WAIT,
        "read",
        "form_missing",
    )
    .await;
    let read = traced(app, "read_original", read).await?;
    let fields: Result<PlaceFields, String> =
        serde_json::from_value(read["fields"].clone()).map_err(|_| "form_missing".to_string());
    let fields = traced(app, "fields", fields).await?;
    // The original's form is left unsaved: the list is loaded afresh.
    let back = open_clean(app, url)
        .await
        .and_then(|w| w.ok_or_else(|| "target_redirect_rejected".to_string()));
    let window = traced(app, "reopen", back).await?;
    let text = field_text(&request.text);
    // A place with these fields and this text already on hh.ru (an earlier run
    // saved it) is reused: ticked here later, never added a second time.
    let existing = step(
        &window,
        &existing_place_script(&fields, &text, false),
        STEP_WAIT,
        "present",
        "existing_unknown",
    )
    .await;
    match existing {
        Ok(_) => {
            note(app, "existing", "present");
            return Ok((fields, Added::Existing));
        }
        Err(code) if code == "absent" => note(app, "existing", "absent"),
        Err(code) => return traced(app, "existing", Err(code)).await,
    }
    if unticked_here {
        return traced(app, "locate_state", Err("place_not_in_resume".to_string())).await;
    }
    let added = step(
        &window,
        &add_script(),
        STEP_WAIT,
        "form_open",
        "add_unavailable",
    )
    .await;
    traced(app, "add", added).await?;
    let fill = fill_script(&fields, &text, &request.resume_id);
    let filled = step(&window, &fill, FILL_WAIT, "filled", "fill_incomplete").await;
    traced(app, "fill", filled).await?;
    let saved = step(
        &window,
        &item_save_script(&request.resume_id),
        SAVE_WAIT,
        "item_saved",
        "no_confirmation",
    )
    .await;
    if saved.is_ok() {
        traced(app, "item_save", saved).await?;
        return Ok((fields, Added::New));
    }
    // No confirmation: hh.ru may still have saved the place. The list is read
    // afresh before the run counts it as a failure.
    note(app, "item_save", "no_confirmation");
    describe_form(app, &window).await;
    let again = open_clean(app, url)
        .await
        .and_then(|w| w.ok_or_else(|| "target_redirect_rejected".to_string()));
    let window = traced(app, "recheck_open", again).await?;
    let found = step(
        &window,
        &existing_place_script(&fields, &text, false),
        STEP_WAIT,
        "present",
        "no_confirmation",
    )
    .await;
    // Only the log line: the page sketch keeps the form hh.ru would not save.
    if found.is_err() {
        note(app, "recheck", "no_confirmation");
        return Err("no_confirmation".into());
    }
    note(app, "recheck", "ok");
    Ok((fields, Added::Existing))
}

/// Whether this run saved the new place or found it already on hh.ru.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Added {
    New,
    Existing,
}

pub async fn run_hh_experience_edit(
    app: &AppHandle,
    request: HhExperienceEditRequest,
) -> Result<HhResumeEditReport, String> {
    validate_request(&request)?;
    let Some(_running) = RunningGuard::take() else {
        return Ok(HhResumeEditReport::failed("hh_busy"));
    };
    tokio::time::sleep(wait_before_next_edit()).await;
    let url = list_url(&request.resume_id);
    let place = place_of(&request);
    note(app, "start", "ok");
    let Some(window) = open_clean(app, &url).await? else {
        note(app, "open", "target_redirect_rejected");
        return Ok(HhResumeEditReport::failed("target_redirect_rejected"));
    };
    let (fields, added) = match add_place(app, &window, &url, &request, &place).await {
        Ok(found) => found,
        Err(code) => return Ok(HhResumeEditReport::failed(&code)),
    };
    let text = field_text(&request.text);
    // hh.ru must have ticked the new place for this resume only, or nothing more is done.
    if added == Added::New {
        if let Err(code) = new_place_only_here(app, &url, &place, &text, &request.resume_id).await {
            return Ok(HhResumeEditReport::failed(&code));
        }
    }
    let reuse = (added == Added::Existing).then(|| existing_place_script(&fields, &text, true));
    // The new place is on hh.ru: a failure from here says so, not the step's code.
    if finish(app, &url, &place, reuse.as_deref()).await.is_err() {
        return Ok(HhResumeEditReport::failed(NEW_PLACE_LEFT));
    }
    let end_year = (!fields.now).then_some(fields.end_year.as_str());
    let report = read_back_report(read_back(app, &url, &place, &text, end_year).await);
    let code = report.failure_code.clone().unwrap_or_else(|| "ok".into());
    note(app, "read_back", &code);
    if report.failure_code.is_some() {
        dump_page(app).await;
    }
    Ok(report)
}

/// After the new place: this resume's tick of the original goes, then the page is saved.
/// A missing page save or no confirmation is left to the read back.
/// Opens the saved new place's own form (nothing is saved there) and checks its ticks.
async fn new_place_only_here(
    app: &AppHandle,
    url: &str,
    place: &PlaceKey,
    text: &str,
    resume_id: &str,
) -> Result<(), String> {
    let opened = open_clean(app, url)
        .await
        .and_then(|w| w.ok_or_else(|| "target_redirect_rejected".to_string()));
    let window = traced(app, "reopen_new", opened).await?;
    let script = new_place_ticks_script(place, text, resume_id);
    let checked = step(
        &window,
        &script,
        STEP_WAIT,
        "only_here",
        "new_place_ticks_unknown",
    )
    .await
    .map(|_| ());
    traced(app, "new_place_ticks", checked).await
}

/// Ticks a place found already on hh.ru (`reuse`), unticks the original, then
/// saves the page — all on one freshly loaded list.
async fn finish(
    app: &AppHandle,
    url: &str,
    place: &PlaceKey,
    reuse: Option<&str>,
) -> Result<(), String> {
    let opened = open_clean(app, url)
        .await
        .and_then(|w| w.ok_or_else(|| "target_redirect_rejected".to_string()));
    let window = traced(app, "reopen_list", opened).await?;
    if let Some(script) = reuse {
        let ticked = step(&window, script, STEP_WAIT, "ticked", "existing_not_ticked").await;
        traced(app, "tick_existing", ticked).await?;
    }
    let unticked = step(
        &window,
        &untick_script(place),
        STEP_WAIT,
        "unticked",
        "original_still_ticked",
    )
    .await;
    traced(app, "untick", unticked).await?;
    let saved = match poll(&window, &page_save_script(), SAVE_WAIT).await {
        Ok(value) if value["code"] == "saved" || value["code"] == "no_page_save" => Ok(()),
        Err(code) if code == "timeout" => Ok(()),
        Ok(value) => Err(value["code"].as_str().unwrap_or("script_error").to_string()),
        Err(code) => Err(code),
    };
    traced(app, "page_save", saved).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::connector_session::is_allowed_session_url;
    use serde_json::json;

    fn request() -> HhExperienceEditRequest {
        HhExperienceEditRequest {
            resume_id: "abc123".into(),
            employer: "ООО «Ромашка»".into(),
            position: "Руководитель отдела продаж".into(),
            was: "Руководил отделом".into(),
            text: "Вырастил выручку на 40 %\nВыстроил воронку".into(),
        }
    }

    #[test]
    fn accepts_one_bounded_place_with_new_text() {
        assert!(validate_request(&request()).is_ok());
        let cases: [fn(&mut HhExperienceEditRequest); 8] = [
            |r| r.resume_id = "a/../b".into(),
            |r| r.employer = String::new(),
            |r| r.employer = "две\nстроки".into(),
            |r| r.position = "я".repeat(NAME_MAX_CHARS + 1),
            |r| r.was = "  ".into(),
            |r| r.text = String::new(),
            |r| r.text = "я".repeat(TEXT_MAX_CHARS + 1),
            |r| r.text = " Руководил отделом\r\n".into(),
        ];
        for change in cases {
            let mut bad = request();
            change(&mut bad);
            assert!(validate_request(&bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn opens_only_the_hh_experience_editor() {
        let url = list_url("abc123");
        assert_eq!(
            url,
            "https://hh.ru/profile/edit/experience?resumeFrom=abc123"
        );
        assert!(is_allowed_session_url("hh", &url));
    }

    #[test]
    fn acts_only_on_an_original_ticked_here_and_untickable() {
        assert_eq!(
            located_failure(&json!({"checked": true, "locked": false})),
            None
        );
        assert_eq!(
            located_failure(&json!({"checked": true, "locked": true})),
            Some("original_locked")
        );
        assert_eq!(
            located_failure(&json!({"checked": false, "locked": false})),
            Some("place_not_in_resume")
        );
    }

    #[test]
    fn counts_as_applied_only_the_new_place_ticked_and_the_original_not() {
        let read = |added: bool, original: bool| {
            Ok(json!({"code": "read", "added": added, "originalTicked": original}))
        };
        assert_eq!(
            read_back_report(read(true, false)),
            HhResumeEditReport::applied()
        );
        assert_eq!(
            read_back_report(Ok(
                json!({"code": "read", "added": true, "originalTicked": false, "endKept": false})
            )),
            HhResumeEditReport::failed("end_date_lost")
        );
        assert_eq!(
            read_back_report(read(true, true)),
            HhResumeEditReport::failed(NEW_PLACE_LEFT)
        );
        assert_eq!(
            read_back_report(read(false, false)),
            HhResumeEditReport::failed("not_kept")
        );
        assert_eq!(
            read_back_report(Err("captcha".into())),
            HhResumeEditReport::failed("saved_unconfirmed")
        );
        assert_eq!(
            read_back_report(Ok(json!({"code": "captcha"}))),
            HhResumeEditReport::failed("saved_unconfirmed")
        );
    }
}
