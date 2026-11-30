// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_sign_in;
mod ats_apply;
mod ats_attempts;
mod ats_boards;
mod ats_files;
mod ats_form_scripts;
mod ats_model;
mod ats_smartrecruiters;
mod ats_steps;
mod ats_target;
mod automation_worker;
mod connector_session;
mod desktop_notify;
mod device_settings;
mod hh_apply;
mod hh_apply_scripts;
#[cfg(test)]
mod hh_jsdom_harness;
mod hh_questionnaire;
mod hh_raise;
mod hh_resume_copy;
mod hh_resume_copy_scripts;
mod hh_resume_edit;
mod hh_resume_edit_scripts;
mod hh_resume_experience;
mod hh_resume_experience_scripts;
mod linkedin_easy_apply;
mod linkedin_form_capture;
mod linkedin_read_guard;
mod native_answer;
mod network_probe;
mod recording;
mod recording_clock;
#[cfg(target_os = "macos")]
mod recording_macos;
#[cfg(target_os = "macos")]
mod recording_macos_mic;
mod recording_upload;
mod session_token_store;
mod sidecar_lifecycle;
mod tunnel_manager;
mod window_theme;
#[cfg(windows)]
mod windows_print;

use automation_worker::{execute_candidate_action_safely, LocalActionRequest, LocalActionResult};
use connector_session::{
    bind_candidate_account, clear_linkedin_pool_profile, close_managed_session_window,
    close_orphaned_session_windows, close_session_window, inspect_session_page,
    inspect_session_page_for, is_managed_session_window_open, is_session_window_open,
    open_session_window, park_session_window, read_linkedin_pool_session_cookies,
    read_session_page, reset_session_window, resize_session_window, resize_session_window_for,
    should_route_through_tunnel, show_session_window, CandidateSessionAccount, PoolSessionCookie,
    SessionInspectionReport, SessionLayout, SessionPageReport, SessionWindowReport,
    SessionWindowRequest,
};
use network_probe::{evaluate_network_environment, NetworkEnvironmentStatus};
use serde::{Deserialize, Serialize};
use sidecar_lifecycle::sweep_leftover_runtimes;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, Url, WindowEvent};
use tauri_plugin_fs::FsExt;
use tunnel_manager::{TunnelConfig, TunnelManager, TunnelStatusReport};

pub struct AppState {
    pub tunnel: Arc<TunnelManager>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DesktopInfo {
    pub app_name: String,
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub is_desktop_companion: bool,
}

#[tauri::command]
async fn probe_network_status(
    custom_linkedin_url: Option<String>,
    custom_hh_url: Option<String>,
) -> NetworkEnvironmentStatus {
    evaluate_network_environment(
        custom_linkedin_url.as_deref(),
        custom_hh_url.as_deref(),
        Some(4),
    )
    .await
}

#[tauri::command]
async fn get_tunnel_status(state: State<'_, AppState>) -> Result<TunnelStatusReport, String> {
    Ok(state.tunnel.get_status().await)
}

#[tauri::command]
async fn start_tunnel(
    config: TunnelConfig,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<TunnelStatusReport, String> {
    state.tunnel.start(&app, config).await
}

#[tauri::command]
async fn stop_tunnel(state: State<'_, AppState>) -> Result<TunnelStatusReport, String> {
    state.tunnel.stop().await
}

/// Opens a third-party link (vacancy board, source page) in the candidate's
/// default browser (B266). A WebView swallows `target="_blank"`, and only
/// http(s) may ever reach the OS: vacancy URLs come from external boards.
#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = external_web_url(&url)?;
    #[allow(deprecated)]
    tauri_plugin_shell::ShellExt::shell(&app)
        .open(parsed.as_str(), None)
        .map_err(|error| format!("open_external_url: {error}"))
}

fn external_web_url(raw: &str) -> Result<Url, String> {
    let parsed = Url::parse(raw).map_err(|_| "open_external_url: not a URL".to_string())?;
    match parsed.scheme() {
        "https" | "http" => Ok(parsed),
        _ => Err("open_external_url: only http(s) links open outside the app".to_string()),
    }
}

#[tauri::command]
async fn execute_local_action(request: LocalActionRequest) -> Result<LocalActionResult, String> {
    execute_candidate_action_safely(request).await
}

/// B704: a response to an hh.ru vacancy in the candidate's own hh.ru window, after the
/// candidate confirmed it on the response screen.
#[tauri::command]
async fn run_hh_apply(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_apply::HhApplyRequest,
) -> Result<hh_apply::HhApplyReport, String> {
    // Only the cabinet window may ask; a page opened in the hh.ru window never can.
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_apply::run_hh_apply(&app, request).await
}

/// B641: confirmed answers in the LinkedIn Easy Apply form in the candidate's own
/// LinkedIn window; the candidate presses «Submit application» there.
#[tauri::command]
async fn run_linkedin_easy_apply(
    app: AppHandle,
    webview: tauri::Webview,
    request: linkedin_easy_apply::EasyApplyRequest,
) -> Result<linkedin_easy_apply::EasyApplyReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    linkedin_easy_apply::run_easy_apply(&app, request).await
}

/// B787: the employer's application form in a hidden window. Only the cabinet
/// window may ask; a page inside the form window never can.
fn cabinet_only(webview: &tauri::Webview) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    Ok(())
}

#[tauri::command]
async fn ats_form_open(
    app: AppHandle,
    webview: tauri::Webview,
    request: ats_model::OpenRequest,
) -> Result<ats_model::FormReport, String> {
    cabinet_only(&webview)?;
    ats_apply::open_form(&app, request).await
}

/// The open form as it is now. Nothing is filled or sent.
#[tauri::command]
async fn ats_form_read(
    app: AppHandle,
    webview: tauri::Webview,
    vacancy_id: String,
) -> Result<ats_model::FormReport, String> {
    cabinet_only(&webview)?;
    ats_apply::read_form(&app, &vacancy_id).await
}

/// Options of one list of the form. Nothing is picked or sent.
#[tauri::command]
async fn ats_form_options(
    app: AppHandle,
    webview: tauri::Webview,
    request: ats_steps::OptionsRequest,
) -> Result<serde_json::Value, String> {
    cabinet_only(&webview)?;
    ats_steps::read_options(&app, request).await
}

/// Moves a multi-step form to its next page for confirmed values; never sends it.
#[tauri::command]
async fn ats_form_next(
    app: AppHandle,
    webview: tauri::Webview,
    request: ats_steps::NextRequest,
) -> Result<ats_steps::StepReport, String> {
    cabinet_only(&webview)?;
    ats_steps::next_step(&app, request).await
}

#[tauri::command]
async fn ats_form_fill(
    app: AppHandle,
    webview: tauri::Webview,
    request: ats_model::FillRequest,
) -> Result<ats_model::FillReport, String> {
    cabinet_only(&webview)?;
    ats_apply::fill_form(&app, request).await
}

/// Presses the form's submit button once, after the candidate's confirmation.
#[tauri::command]
async fn ats_form_submit(
    app: AppHandle,
    webview: tauri::Webview,
    request: ats_model::SubmitRequest,
) -> Result<ats_model::Receipt, String> {
    cabinet_only(&webview)?;
    ats_apply::submit_form(&app, request).await
}

/// Sends the code the candidate typed in the cabinet through the open form.
#[tauri::command]
async fn ats_form_code(
    app: AppHandle,
    webview: tauri::Webview,
    request: ats_model::CodeRequest,
) -> Result<ats_model::Receipt, String> {
    cabinet_only(&webview)?;
    ats_apply::submit_code(&app, request).await
}

#[tauri::command]
async fn ats_form_outcome(
    app: AppHandle,
    webview: tauri::Webview,
    vacancy_id: String,
) -> Result<ats_model::Receipt, String> {
    cabinet_only(&webview)?;
    ats_apply::read_form_outcome(&app, &vacancy_id).await
}

#[tauri::command]
async fn ats_form_attempt(
    app: AppHandle,
    webview: tauri::Webview,
    vacancy_id: String,
) -> Result<Option<ats_attempts::Attempt>, String> {
    cabinet_only(&webview)?;
    ats_apply::read_attempt(&app, &vacancy_id)
}

/// Lets the candidate send again after they confirm that nothing left.
#[tauri::command]
async fn ats_form_release(
    app: AppHandle,
    webview: tauri::Webview,
    request: ats_model::ReleaseRequest,
) -> Result<(), String> {
    cabinet_only(&webview)?;
    ats_apply::release_attempt(&app, request)
}

/// Removes the cookies and files of employer forms when the candidate leaves.
#[tauri::command]
async fn ats_form_erase(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    cabinet_only(&webview)?;
    ats_apply::erase_bound_form_store(&app).await
}

/// Shows the form window; the cabinet calls it only for the candidate's press.
#[tauri::command]
async fn ats_form_show(
    app: AppHandle,
    webview: tauri::Webview,
    vacancy_id: String,
) -> Result<bool, String> {
    cabinet_only(&webview)?;
    ats_apply::show_form_window(&app, &vacancy_id).await
}

#[tauri::command]
async fn ats_form_close(app: AppHandle, webview: tauri::Webview) -> Result<(), String> {
    cabinet_only(&webview)?;
    ats_apply::close_form_window(&app);
    Ok(())
}

/// B708: reads whether the candidate finished the response in the open hh.ru window.
#[tauri::command]
async fn read_hh_apply_window(
    app: AppHandle,
    webview: tauri::Webview,
    vacancy_id: String,
) -> Result<String, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_apply::read_hh_apply_window(&app, &vacancy_id).await
}

/// B678: one section of the candidate's hh.ru resume changed in their own hh.ru window, after
/// the candidate pressed «Применить» and confirmed it.
#[tauri::command]
async fn run_hh_resume_edit(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_resume_edit::HhResumeEditRequest,
) -> Result<hh_resume_edit::HhResumeEditReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_resume_edit::run_hh_resume_edit(&app, request).await
}

/// B678 slice 4: a reworded place of work put into one hh.ru resume as a new place ticked
/// only for it, after the candidate pressed «Применить» and confirmed it.
#[tauri::command]
async fn run_hh_experience_edit(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_resume_experience::HhExperienceEditRequest,
) -> Result<hh_resume_edit::HhResumeEditReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_resume_experience::run_hh_experience_edit(&app, request).await
}

/// B787: a copy of the candidate's hh.ru resume, after they asked for one for this vacancy.
#[tauri::command]
async fn run_hh_resume_copy(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_resume_copy::HhCopyRequest,
) -> Result<hh_resume_copy::HhCopyReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_resume_copy::run_hh_resume_copy(&app, request).await
}

/// B787: that copy hidden from everyone, confirmed by a reloaded hh.ru page.
#[tauri::command]
async fn run_hh_resume_hide(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_resume_copy::HhCopyActionRequest,
) -> Result<hh_resume_copy::HhCopyReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_resume_copy::run_hh_resume_hide(&app, request).await
}

/// B787: the hidden draft copy published through hh.ru's wizard, still hidden afterwards.
#[tauri::command]
async fn run_hh_resume_publish(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_resume_copy::HhCopyActionRequest,
) -> Result<hh_resume_copy::HhCopyReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_resume_copy::run_hh_resume_publish(&app, request).await
}

/// B787: the copy taken away when it could not be hidden.
#[tauri::command]
async fn run_hh_resume_delete_copy(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_resume_copy::HhCopyActionRequest,
) -> Result<hh_resume_copy::HhCopyReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_resume_copy::run_hh_resume_delete_copy(&app, request).await
}

/// B699: raises the candidate's hh.ru resume in their own hh.ru window; only the cabinet may ask.
#[tauri::command]
async fn run_hh_raise(
    app: AppHandle,
    webview: tauri::Webview,
    request: hh_raise::HhRaiseRequest,
) -> Result<hh_raise::HhRaiseReport, String> {
    if webview.label() != "main" {
        return Err("forbidden_caller".into());
    }
    hh_raise::run_hh_raise(&app, request).await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NativeHttpRequest {
    pub url: String,
    pub method: String,
    pub headers: Option<std::collections::HashMap<String, String>>,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NativeHttpResponse {
    pub status: u16,
    pub ok: bool,
    pub headers: std::collections::HashMap<String, String>,
    pub body: String,
    /// A file answer (PDF, DOCX, image): text would lose its bytes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_base64: Option<String>,
}

#[tauri::command]
async fn desktop_native_fetch(
    request: NativeHttpRequest,
    state: State<'_, AppState>,
) -> Result<NativeHttpResponse, String> {
    let mut builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(20));

    // Routing through a proxy port nothing listens on turns every LinkedIn call
    // into a connect error, so ask the tunnel whether it is really up (B149).
    if should_route_through_tunnel(&request.url, state.tunnel.is_running().await) {
        let status = state.tunnel.get_status().await;
        let endpoint = format!("http://{}", status.local_http_endpoint);
        if let Ok(proxy) = reqwest::Proxy::all(&endpoint) {
            builder = builder.proxy(proxy);
        }
    }

    let client = builder
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {}", e))?;

    let method = match request.method.to_uppercase().as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PUT" => reqwest::Method::PUT,
        "PATCH" => reqwest::Method::PATCH,
        "DELETE" => reqwest::Method::DELETE,
        "HEAD" => reqwest::Method::HEAD,
        "OPTIONS" => reqwest::Method::OPTIONS,
        _ => reqwest::Method::GET,
    };

    let mut req = client.request(method, &request.url);

    req = req
        .header("User-Agent", "OpenQareerDesktop/1.0.0 (macOS; Tauri)")
        .header("Origin", "https://openqareer.com")
        .header("Referer", "https://openqareer.com/");

    if let Some(headers) = request.headers {
        for (k, v) in headers {
            if !k.is_empty() {
                req = req.header(k, v);
            }
        }
    }

    if let Some(body) = request.body {
        req = req.body(body);
    }

    let res = req
        .send()
        .await
        .map_err(|e| format!("Network error: {}", e))?;

    let status = res.status().as_u16();
    let ok = res.status().is_success();

    let mut response_headers = std::collections::HashMap::new();
    for (name, val) in res.headers().iter() {
        if let Ok(v_str) = val.to_str() {
            response_headers.insert(name.as_str().to_lowercase(), v_str.to_string());
        }
    }

    let (body, body_base64) = native_answer::read(res).await?;

    Ok(NativeHttpResponse {
        status,
        ok,
        headers: response_headers,
        body,
        body_base64,
    })
}

#[tauri::command]
async fn print_resume(app: AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "print_resume: main webview unavailable".to_string())?;
        let (sender, receiver) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |webview| unsafe {
                let view: &objc2_web_kit::WKWebView = &*webview.inner().cast();
                let print_info = objc2_app_kit::NSPrintInfo::sharedPrintInfo();
                let operation = view.printOperationWithPrintInfo(&print_info);
                let _ = sender.send(operation.runOperation());
            })
            .map_err(|error| format!("print_resume: {error}"))?;
        return receiver
            .await
            .map_err(|_| "print_resume: native print operation did not finish".to_string());
    }
    #[cfg(windows)]
    {
        windows_print::print_resume(&app).await
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app;
        Err("print_resume: native printing is unavailable on this platform".to_string())
    }
}

#[tauri::command]
async fn save_resume_pdf(app: AppHandle, path: String) -> Result<bool, String> {
    if !std::path::Path::new(&path).is_absolute() || !path.to_ascii_lowercase().ends_with(".pdf") {
        return Err("save_resume_pdf: choose an absolute PDF file path".to_string());
    }
    if !app.fs_scope().is_allowed(&path) {
        return Err("save_resume_pdf: choose the destination in the save dialog".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| "save_resume_pdf: main webview unavailable".to_string())?;
        let (sender, receiver) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |webview| unsafe {
                let view: &objc2_web_kit::WKWebView = &*webview.inner().cast();
                let print_info = objc2_app_kit::NSPrintInfo::sharedPrintInfo();
                let native_view: &objc2_app_kit::NSView = &*(view as *const _ as *const _);
                let destination = objc2_foundation::NSString::from_str(&path);
                let operation = objc2_app_kit::NSPrintOperation::PDFOperationWithView_insideRect_toPath_printInfo(
                    native_view,
                    native_view.bounds(),
                    &destination,
                    &print_info,
                );
                let _ = sender.send(operation.runOperation());
            })
            .map_err(|error| format!("save_resume_pdf: {error}"))?;
        return receiver
            .await
            .map_err(|_| "save_resume_pdf: PDF operation did not finish".to_string());
    }
    #[cfg(windows)]
    {
        windows_print::save_resume_pdf(&app, path).await
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app;
        Err("save_resume_pdf: native PDF export is unavailable on this platform".to_string())
    }
}

/// Opens the platform's own sign-in page in a window this application owns.
/// `window.open` is a silent no-op inside the Tauri webview, which is why the
/// previous flow claimed a window was open while nothing appeared (B149).
#[tauri::command]
async fn open_connector_session(
    app: AppHandle,
    request: SessionWindowRequest,
    state: State<'_, AppState>,
) -> Result<SessionWindowReport, String> {
    let proxy = if should_route_through_tunnel(&request.url, state.tunnel.is_running().await) {
        let status = state.tunnel.get_status().await;
        Url::parse(&format!("http://{}", status.local_http_endpoint)).ok()
    } else {
        None
    };
    Ok(open_session_window(&app, &request, proxy).await)
}

/// The session token as the app last saved it (B327): WebKit may lose its copy
/// on quit, this one is written synchronously.
#[tauri::command]
fn read_session_token(app: AppHandle) -> Option<String> {
    let dir = app.path().app_data_dir().ok()?;
    session_token_store::read_token(&dir)
}

#[tauri::command]
fn write_session_token(token: Option<String>, app: AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "session_token_dir_failed".to_string())?;
    session_token_store::write_token(&dir, token.as_deref())
}

/// Exports LinkedIn cookies only from the explicitly named managed pool profile.
#[tauri::command]
fn export_pool_session(
    session_key: String,
    app: AppHandle,
) -> Result<Vec<PoolSessionCookie>, String> {
    read_linkedin_pool_session_cookies(&app, &session_key)
}

/// Removes the selected managed LinkedIn profile from this device after the
/// server has accepted its encrypted copy or the admin revoked the session.
#[tauri::command]
async fn clear_pool_session_profile(session_key: String, app: AppHandle) -> Result<(), String> {
    clear_linkedin_pool_profile(&app, &session_key).await
}

/// Whether the platform's window is still on screen.
#[tauri::command]
fn is_connector_session_open(
    app: AppHandle,
    platform: String,
    session_key: Option<String>,
) -> bool {
    if session_key.is_some() {
        is_managed_session_window_open(&app, &platform, session_key.as_deref())
    } else {
        is_session_window_open(&app, &platform)
    }
}

#[tauri::command]
fn show_connector_session(app: AppHandle, platform: String) -> bool {
    show_session_window(&app, &platform)
}

#[tauri::command]
fn close_connector_session(app: AppHandle, platform: String, session_key: Option<String>) -> bool {
    if session_key.is_some() {
        close_managed_session_window(&app, &platform, session_key.as_deref())
    } else {
        close_session_window(&app, &platform)
    }
}

/// Binds the candidate's sign-in windows to the signed-in OpenQareer account
/// (a SHA-256 hex digest), or unbinds them on sign-out (INC-039).
#[tauri::command]
fn bind_connector_account(app: AppHandle, account_key: Option<String>) -> Result<bool, String> {
    let bound = bind_candidate_account(&app, account_key)?;
    if bound {
        linkedin_form_capture::start_if_flagged(&app);
    }
    Ok(bound)
}

#[tauri::command]
async fn reset_connector_session(app: AppHandle, platform: String) -> bool {
    reset_session_window(&app, &platform).await
}

#[tauri::command]
fn resize_connector_session(
    app: AppHandle,
    platform: String,
    layout: SessionLayout,
    session_key: Option<String>,
) -> bool {
    if session_key.is_some() {
        resize_session_window_for(&app, &platform, session_key.as_deref(), layout)
    } else {
        resize_session_window(&app, &platform, layout)
    }
}

#[tauri::command]
fn park_connector_session(app: AppHandle, platform: String) -> bool {
    park_session_window(&app, &platform)
}

/// Reads a page inside the candidate's own signed-in session window.
#[tauri::command]
async fn read_connector_session_page(
    app: AppHandle,
    request: SessionWindowRequest,
) -> Result<SessionPageReport, String> {
    read_session_page(&app, &request).await
}

/// Keeps a sanitized LinkedIn page on this machine for parser tuning (B448).
#[tauri::command]
async fn save_connector_capture_dump(app: AppHandle, kind: String) -> Result<String, String> {
    connector_session::save_session_capture_dump(&app, &kind).await
}

/// One code-only line in the local connector diagnostics log (B448).
#[tauri::command]
fn log_connector_diagnostic(
    app: AppHandle,
    scope: String,
    event: String,
    detail: Option<String>,
) -> Result<(), String> {
    connector_session::append_connector_diagnostic(&app, &scope, &event, detail.as_deref())
}

/// B787: masked hh.ru experience markup next to the diagnostics log; never sent anywhere.
#[tauri::command]
fn write_hh_resume_markup(app: AppHandle, sketch: String) -> Result<(), String> {
    connector_session::write_hh_resume_markup(&app, &sketch)
}

/// B787: the candidate's hh.ru resume list next to the diagnostics log; never sent anywhere.
#[tauri::command]
fn write_hh_resumes_list(app: AppHandle, report: String) -> Result<(), String> {
    connector_session::write_hh_resumes_list(&app, &report)
}

/// Inspects the current page without redirecting an in-progress login flow.
#[tauri::command]
async fn inspect_connector_session_page(
    app: AppHandle,
    platform: String,
    session_key: Option<String>,
) -> Result<SessionInspectionReport, String> {
    if session_key.is_some() {
        inspect_session_page_for(&app, &platform, session_key.as_deref()).await
    } else {
        inspect_session_page(&app, &platform).await
    }
}

#[tauri::command]
fn get_desktop_environment_info() -> DesktopInfo {
    DesktopInfo {
        app_name: "OpenQareer Desktop".to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        is_desktop_companion: true,
    }
}

/// Закрытие главного окна не завершает приложение: фоновая работа идёт дальше.
/// Со значком окно прячется и возвращается из него; без значка на Windows и Linux
/// окно сворачивается на панель задач — спрятанное было бы не вернуть.
fn hide_closed_main_window(window: &tauri::Window) {
    let keep_on_taskbar =
        !cfg!(target_os = "macos") && !device_settings::tray_icon_enabled(window.app_handle());
    let _ = if keep_on_taskbar {
        window.minimize()
    } else {
        window.hide()
    };
}

fn is_tunnel_cleanup_event(event: &tauri::RunEvent) -> bool {
    matches!(
        event,
        tauri::RunEvent::Exit | tauri::RunEvent::ExitRequested { .. }
    )
}

/// Signals that must take the tunnel down with the application.
///
/// None of these produce a `RunEvent`, so without this the sidecar outlives an
/// installer replacing the running `.app`, a `killall`, or a logout that times
/// out — leaving a proxy listening on a route the candidate thinks is closed
/// (PRB-011). `SIGKILL` cannot be caught here; the startup sweep covers it.
#[cfg(unix)]
fn install_signal_shutdown(app: &tauri::App) {
    use tokio::signal::unix::{signal, SignalKind};

    let handle = app.handle().clone();
    tauri::async_runtime::spawn(async move {
        let listen = |kind: SignalKind| {
            signal(kind).inspect_err(|error| {
                eprintln!("tunnel_signal_handler_unavailable: {error}");
            })
        };
        let (Ok(mut term), Ok(mut interrupt), Ok(mut hangup)) = (
            listen(SignalKind::terminate()),
            listen(SignalKind::interrupt()),
            listen(SignalKind::hangup()),
        ) else {
            return;
        };
        tokio::select! {
            _ = term.recv() => {},
            _ = interrupt.recv() => {},
            _ = hangup.recv() => {},
        }
        let tunnel = handle.state::<AppState>().tunnel.clone();
        let _ = tunnel.stop().await;
        handle.exit(0);
    });
}

fn main() {
    let tunnel = TunnelManager::new();
    let app_state = AppState { tunnel };

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // B722: «Запуск при входе в систему» в n06 — LaunchAgent на macOS, ключ Run на Windows.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(device_settings::DeviceSettingsState::default())
        .setup(|app| {
            window_theme::open_main_window(app.handle())?;
            desktop_notify::configure_tray(app)?;
            recording::purge_leftovers(app.handle());
            device_settings::load_on_startup(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, WindowEvent::CloseRequested { .. }) {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    hide_closed_main_window(window);
                }
            }
            // The form window's close button hides it: the code step must outlive it.
            if window.label() == ats_apply::FORM_WINDOW_LABEL {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        // A reload of our own page destroys the interface that owned the
        // platform sign-in window, but not the window: it stayed on screen with
        // no control left that could close it (owner report, 2026-08-26).
        .on_page_load(|webview, _payload| {
            close_orphaned_session_windows(&webview.app_handle().clone(), webview.label());
        })
        .manage(app_state)
        .manage(CandidateSessionAccount::default())
        .manage(ats_apply::AtsFormState::default())
        .manage(connector_session::SessionWindowsOnScreen::default())
        .manage(linkedin_read_guard::LinkedInReadGuardState::default())
        .manage(recording::RecordingState::default())
        .invoke_handler(tauri::generate_handler![
            open_external_url,
            probe_network_status,
            get_tunnel_status,
            start_tunnel,
            stop_tunnel,
            execute_local_action,
            run_hh_apply,
            run_linkedin_easy_apply,
            read_hh_apply_window,
            ats_form_open,
            ats_form_read,
            ats_form_fill,
            ats_form_options,
            ats_form_next,
            ats_form_submit,
            ats_form_code,
            ats_form_outcome,
            ats_form_release,
            ats_form_attempt,
            ats_form_erase,
            ats_form_show,
            ats_form_close,
            run_hh_resume_edit,
            run_hh_experience_edit,
            run_hh_resume_copy,
            run_hh_resume_hide,
            run_hh_resume_publish,
            run_hh_resume_delete_copy,
            run_hh_raise,
            desktop_native_fetch,
            print_resume,
            save_resume_pdf,
            bind_connector_account,
            open_connector_session,
            export_pool_session,
            clear_pool_session_profile,
            is_connector_session_open,
            show_connector_session,
            close_connector_session,
            reset_connector_session,
            resize_connector_session,
            park_connector_session,
            read_connector_session_page,
            save_connector_capture_dump,
            log_connector_diagnostic,
            write_hh_resume_markup,
            write_hh_resumes_list,
            inspect_connector_session_page,
            get_desktop_environment_info,
            read_session_token,
            write_session_token,
            desktop_notify::get_desktop_notification_state,
            desktop_notify::save_desktop_notification_state,
            desktop_notify::update_desktop_notification_menu_state,
            desktop_notify::log_desktop_notification_failure,
            desktop_notify::get_desktop_notification_permission_state,
            desktop_notify::request_desktop_notification_permission,
            desktop_notify::show_desktop_notification,
            desktop_notify::focus_main_window,
            app_sign_in::desktop_open_sign_in,
            device_settings::get_device_settings,
            device_settings::save_device_settings,
            window_theme::save_window_theme,
            recording::recording_permissions,
            recording::recording_request_permissions,
            recording::recording_start,
            recording::recording_stop,
        ])
        .build(tauri::generate_context!())
        .expect("error while building OpenQareer desktop application");

    #[cfg(unix)]
    install_signal_shutdown(&app);

    // Whatever the previous instance could not clean up after an uncatchable
    // kill: an orphaned sing-box still serving a route, and its runtime config
    // holding the SSH private key (PRB-011).
    if let Ok(dir) = app.path().app_config_dir() {
        tauri::async_runtime::block_on(async move {
            for action in sweep_leftover_runtimes(&dir).await {
                eprintln!("tunnel_startup_sweep: {action}");
            }
        });
    }

    app.run(|app_handle, event| {
        // B755: браузер вернул вход по адресу openqareer://signed-in — передаём главному окну.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = &event {
            app_sign_in::deliver_opened_urls(app_handle, urls.iter().map(|url| url.as_str()));
            return;
        }
        // Dock: без значка в строке меню спрятанное окно возвращает только он.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            desktop_notify::show_main_window(app_handle);
            return;
        }
        if !is_tunnel_cleanup_event(&event) {
            return;
        }
        recording::abandon_on_exit(app_handle);
        let tunnel = app_handle.state::<AppState>().tunnel.clone();
        tauri::async_runtime::block_on(async move {
            let _ = tunnel.stop().await;
        });
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn external_links_are_web_only() {
        assert!(super::external_web_url("https://jobs.example.com/1").is_ok());
        assert!(super::external_web_url("http://jobs.example.com/1").is_ok());
        for bad in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "smb://h/s",
            "vscode://x",
            "nope",
        ] {
            assert!(
                super::external_web_url(bad).is_err(),
                "{bad} must be refused"
            );
        }
    }

    use super::*;

    #[test]
    fn application_exit_is_a_tunnel_cleanup_event() {
        assert!(is_tunnel_cleanup_event(&tauri::RunEvent::Exit));
    }
}
