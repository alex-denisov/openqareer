//! The experience scripts run here in jsdom against hh.ru's per-resume list of
//! places and the place form, reduced to what the scripts touch (live walk on
//! 30.11.2026). The page's own behaviour (opening a place, adding one, saving,
//! leaving for the resume) is played by small click handlers; a reload is a
//! script that forgets the run's page state.

use super::*;
use crate::hh_jsdom_harness::{clicks, codes, run};
use serde_json::{json, Value};

const HASH: &str = "abc123";
const PATH: &str = "/profile/edit/experience?resumeFrom=abc123";
const WAS: &str = "Руководил отделом продаж из 12 человек, выстроил воронку";
const NOW: &str = "Вырастил выручку на 40 %\nВыстроил воронку B2B";
/// What `open_clean` leaves: a fresh list page with no state of this run.
const RELOADED: &str = "(function(){window.__oqExp=undefined;window.__oqStale=0;\
history.pushState({},'','/profile/edit/experience?resumeFrom=abc123');\
document.getElementById('form').innerHTML='';return {code:'reloaded'};})()";

fn card(id: &str, position: &str, text: &str, checked: bool) -> String {
    format!(
        r#"<div data-qa="resume-profile-experience-checkable-item" id="{id}">
<input type="checkbox" readonly data-qa="resume-profile-experience-checkable-item-checkbox"{}>
<div data-qa="position-title">{position}</div><div data-qa="position-period-subtitle">3 года</div>
<div data-qa="position-description">{text}</div>
<button data-qa="resume-profile-experience-checkable-item-edit">edit</button></div>"#,
        if checked { " checked" } else { "" }
    )
}

fn group(company: &str, cards: &str) -> String {
    format!(
        r#"<div class="group"><div data-qa="company-name-title">{company}</div>
<div data-qa="company-period-subtitle">5 лет</div>{cards}</div>"#
    )
}

fn list(extra: &str) -> String {
    format!(
        r#"<div id="list">{}{}{extra}</div><div id="form"></div>
<button data-qa="list-add">Добавить новый</button>
<button data-qa="profile-layout-cancel-button">Закрыть</button>
<button data-qa="profile-layout-save-button">Сохранить и продолжить</button>"#,
        group(
            "ООО «Ромашка»",
            &card("c0", "Руководитель отдела продаж", WAS, true)
        ),
        group("Лютик", &card("c1", "Менеджер", "Другое место", false)),
    )
}

/// The place form and the page's reactions to clicks.
const PAGE: &str = r#"
const F = 'resume-profile-experience-specific-';
const E = 'resume-editor-experience-';
const sel = (side, m) => `<div data-qa="${E}${side}-month-input"><div role="combobox" data-qa="magritte-select-activator"><div>Месяц</div>${m || ''}</div></div>`;
const form = (v, ticks) => `<div id="place">
<input data-qa="${F}company-input-0 ${F}company-input" value="${v.company}">
<input data-qa="${F}position-input-0 ${F}position-input" value="${v.position}">
${sel('start', v.sm)}<input data-qa="${E}start-year-input" value="${v.sy}">
${sel('end', v.em)}<input data-qa="${E}end-year-input" value="${v.ey}">
<input type="checkbox" data-qa="${E}present-checkbox"${v.now ? ' checked' : ''}>
<textarea id="description" data-qa="${E}description-input"></textarea>
<div id="ticks">${ticks}</div><div id="options"></div></div>`;
const tick = (hash, on) => `<input type="checkbox" data-qa="profile-resumes-list-checkbox-${hash}"${on ? ' checked' : ''}>`;
const full = { company: 'ООО «Ромашка»', position: 'Руководитель отдела продаж', sm: 'Март', sy: '2019', em: 'Май', ey: '2023', now: false };
const empty = { company: '', position: '', sm: '', sy: '', em: '', ey: '', now: true };
const MONTHS = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];
window.__ticks = tick('abc123', true);
window.__folded = tick('def456', false);
const formBox = () => document.getElementById('form');
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-qa]');
  const qa = el && el.getAttribute('data-qa');
  if (qa === 'resume-profile-experience-checkable-item-edit') {
    history.pushState({}, '', '/profile/edit/experience/1967');
    const isNew = el.closest('#c2');
    formBox().innerHTML = form(full, isNew ? (window.__newTicks || tick('abc123', true) + tick('def456', false))
      : tick('abc123', true) + tick('def456', true));
  }
  if (qa === 'list-add') formBox().innerHTML = form(empty,
    window.__ticks + '<button data-qa="profile-resumes-list-expand-button">ещё 1</button>');
  if (qa === 'profile-resumes-list-expand-button') { el.remove(); document.getElementById('ticks').insertAdjacentHTML('beforeend', window.__folded); }
  if (qa === 'magritte-select-activator') {
    window.__open = el.parentElement;
    document.getElementById('options').innerHTML = MONTHS.map((m, i) =>
      `<div data-qa="magritte-select-option-${String(i + 1).padStart(2, '0')}">${m}</div>`).join('');
  }
  if (qa && qa.startsWith('magritte-select-option-')) {
    window.__open.querySelector('[data-qa="magritte-select-activator"]').innerHTML = '<div>Месяц</div>' + el.textContent;
    document.getElementById('options').innerHTML = '';
  }
  if (qa === 'resume-profile-experience-checkable-item-checkbox') window.__untickedByClick = 1;
  if (qa === 'profile-layout-save-button') {
    const area = document.getElementById('description');
    if (area) {
      document.getElementById('list').insertAdjacentHTML('beforeend',
        `<div class="group"><div data-qa="company-name-title">ООО «Ромашка»</div>
<div data-qa="resume-profile-experience-checkable-item" id="c2"><input type="checkbox" readonly data-qa="resume-profile-experience-checkable-item-checkbox" checked>
<div data-qa="position-title">Руководитель отдела продаж</div><div data-qa="position-period-subtitle">${window.__period || 'Март 2019 — Май 2023'}</div>
<div data-qa="position-description">${area.value}</div><button data-qa="resume-profile-experience-checkable-item-edit">edit</button></div></div>`);
    } else if (window.__untickedByClick) {
      document.querySelector('#c0 input').checked = false;
    }
    if (area && window.__stayOnList) formBox().innerHTML = '';
    else history.pushState({}, '', '/resume/abc123');
  }
}, true);
"#;

fn place() -> PlaceKey {
    PlaceKey {
        employer: "Ромашка".into(),
        position: "Руководитель отдела продаж".into(),
        was: WAS.into(),
    }
}

fn fields() -> PlaceFields {
    PlaceFields {
        company: "ООО «Ромашка»".into(),
        position: "Руководитель отдела продаж".into(),
        start_month: "Март".into(),
        start_year: "2019".into(),
        end_month: "Май".into(),
        end_year: "2023".into(),
        now: false,
    }
}

fn polled(script: String, times: usize) -> Vec<String> {
    std::iter::repeat_n(script, times).collect()
}

fn last_code(out: &Value) -> String {
    codes(out).last().cloned().unwrap_or_default()
}

fn count(out: &Value, qa: &str) -> usize {
    clicks(out).iter().filter(|c| *c == qa).count()
}

fn no_resume_tick_clicked(out: &Value) {
    let clicked = clicks(out);
    assert!(
        !clicked
            .iter()
            .any(|c| c.starts_with("profile-resumes-list-checkbox")),
        "a resume tick was touched: {clicked:?}"
    );
}

/// Polls `script` until it answers something other than `waiting`, as the app does.
fn until_done(scripts: &mut Vec<String>, script: String, times: usize) {
    scripts.extend(polled(script, times));
}

#[test]
fn finds_the_original_place_by_its_company_header() {
    let Some(out) = run(&list(""), PATH, PAGE, &[locate_script(&place())]) else {
        return;
    };
    assert_eq!(
        out["results"][0],
        json!({"code": "located", "checked": true, "locked": false})
    );
    let twin = group(
        "Ромашка",
        &card("c9", "Руководитель отдела продаж", WAS, true),
    );
    let Some(out) = run(&list(&twin), PATH, PAGE, &[locate_script(&place())]) else {
        return;
    };
    assert_eq!(codes(&out), ["place_ambiguous"]);
    let mut missing = place();
    missing.employer = "Лютик".into();
    let Some(out) = run(&list(""), PATH, PAGE, &[locate_script(&missing)]) else {
        return;
    };
    assert_eq!(codes(&out), ["place_not_found"]);
}

#[test]
fn copies_the_original_into_a_new_place_ticked_only_here_and_unticks_the_original() {
    let mut scripts = Vec::new();
    until_done(&mut scripts, read_original_script(&place()), 2);
    scripts.push(RELOADED.to_string());
    until_done(&mut scripts, add_script(), 2);
    until_done(&mut scripts, fill_script(&fields(), NOW, HASH), 12);
    until_done(&mut scripts, item_save_script(HASH), 2);
    scripts.push(RELOADED.to_string());
    until_done(&mut scripts, untick_script(&place()), 2);
    until_done(&mut scripts, page_save_script(), 2);
    scripts.push(RELOADED.to_string());
    scripts.push(read_back_script(&place(), NOW, Some("2023")));
    let Some(out) = run(&list(""), PATH, PAGE, &scripts) else {
        return;
    };
    let got = codes(&out);
    assert_eq!(got[1], "read", "{got:?}");
    assert_eq!(
        serde_json::from_value::<PlaceFields>(out["results"][1]["fields"].clone()).ok(),
        Some(fields())
    );
    assert_eq!(got[4], "form_open", "{got:?}");
    assert!(got[5..17].contains(&"filled".to_string()), "{got:?}");
    assert_eq!(got[18], "item_saved", "{got:?}");
    assert_eq!(got[21], "unticked", "{got:?}");
    assert_eq!(got[23], "saved", "{got:?}");
    assert_eq!(
        out["results"][25],
        json!({"code": "read", "added": true, "originalTicked": false, "endKept": true})
    );
    assert_eq!(count(&out, "profile-layout-save-button"), 2);
    assert_eq!(
        count(&out, "resume-profile-experience-checkable-item-checkbox"),
        1
    );
    assert_eq!(count(&out, "magritte-select-option-03"), 1);
    assert_eq!(count(&out, "magritte-select-option-05"), 1);
    no_resume_tick_clicked(&out);
    assert!(!clicks(&out).iter().any(|c| c.contains("delete")));
}

#[test]
fn stops_before_saving_when_another_resume_is_ticked() {
    let setup = format!("{PAGE}window.__folded = tick('def456', true);");
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 12));
    scripts.push(item_save_script(HASH));
    let Some(out) = run(&list(""), PATH, &setup, &scripts) else {
        return;
    };
    assert_eq!(last_code(&out), "other_resumes_ticked");
    assert_eq!(count(&out, "profile-layout-save-button"), 0);
    no_resume_tick_clicked(&out);
}

#[test]
fn stops_when_this_resume_is_not_ticked() {
    let setup = format!("{PAGE}window.__ticks = tick('zzz999', false);");
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 4));
    let Some(out) = run(&list(""), PATH, &setup, &scripts) else {
        return;
    };
    assert_eq!(last_code(&out), "resume_not_ticked");
    assert_eq!(count(&out, "profile-layout-save-button"), 0);
}

#[test]
fn checks_the_ticks_again_right_before_saving_the_place() {
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 12));
    scripts.push(
        "(function(){document.querySelector('[data-qa=\"profile-resumes-list-checkbox-def456\"]').checked=true;return {code:'ticked'};})()"
            .to_string(),
    );
    scripts.push(item_save_script(HASH));
    let Some(out) = run(&list(""), PATH, PAGE, &scripts) else {
        return;
    };
    assert!(
        codes(&out).contains(&"filled".to_string()),
        "{:?}",
        codes(&out)
    );
    assert_eq!(last_code(&out), "other_resumes_ticked");
    assert_eq!(count(&out, "profile-layout-save-button"), 0);
}

#[test]
fn leaves_a_locked_original_alone() {
    let html = list("").replacen(
        r#"data-qa="resume-profile-experience-checkable-item-checkbox" checked"#,
        r#"data-qa="resume-profile-experience-checkable-item-checkbox" checked disabled"#,
        1,
    );
    let Some(out) = run(
        &html,
        PATH,
        PAGE,
        &[locate_script(&place()), untick_script(&place())],
    ) else {
        return;
    };
    assert_eq!(out["results"][0]["locked"], json!(true));
    assert_eq!(codes(&out)[1], "original_locked");
    assert!(clicks(&out).is_empty());
}

#[test]
fn an_original_already_unticked_is_not_clicked() {
    let html = list("").replacen(
        r#"data-qa="resume-profile-experience-checkable-item-checkbox" checked"#,
        r#"data-qa="resume-profile-experience-checkable-item-checkbox""#,
        1,
    );
    let Some(out) = run(&html, PATH, PAGE, &[untick_script(&place())]) else {
        return;
    };
    assert_eq!(codes(&out), ["unticked"]);
    assert!(clicks(&out).is_empty());
}

#[test]
fn stops_off_the_list_or_without_signing_in() {
    let Some(out) = run(
        "<p>Резюме</p>",
        PATH,
        "",
        &[locate_script(&place()), add_script()],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["waiting", "waiting"]);
    let Some(out) = run(
        &list(""),
        "/resume/abc123",
        "",
        &[locate_script(&place()), add_script()],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["editor_missing", "editor_missing"]);
    let Some(out) = run(
        r#"<div data-qa="account-login-page"></div>"#,
        PATH,
        "document.getElementById('HH-Lux-InitialState').remove();",
        &[locate_script(&place())],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["not_signed_in"]);
}

/// The profile editor pages carry no initial state: being on them is the sign-in mark.
#[test]
fn the_profile_editor_counts_as_signed_in_without_initial_state() {
    let Some(out) = run(
        &list(""),
        PATH,
        "document.getElementById('HH-Lux-InitialState').remove();",
        &[locate_script(&place())],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["located"]);
}

#[test]
fn page_text_is_never_executed() {
    let mut hostile = place();
    hostile.employer = r#"");window.__pwned=1;(""#.into();
    let Some(out) = run(
        &list(""),
        PATH,
        "",
        &[
            locate_script(&hostile),
            fill_script(
                &fields(),
                r#"'});window.__pwned=1;({'"#,
                "abc123\"];window.__pwned=1;//",
            ),
            "(function(){return {code: String(window.__pwned||0)};})()".to_string(),
        ],
    ) else {
        return;
    };
    assert_eq!(last_code(&out), "0");
}

#[test]
fn does_not_fill_or_save_a_form_it_did_not_open() {
    let setup =
        format!("{PAGE}document.getElementById('form').innerHTML = form(empty, window.__ticks);");
    let scripts = [
        add_script(),
        fill_script(&fields(), NOW, HASH),
        item_save_script(HASH),
    ];
    let Some(out) = run(&list(""), PATH, &setup, &scripts) else {
        return;
    };
    assert_eq!(
        codes(&out),
        ["form_unexpected", "form_missing", "form_missing"]
    );
    assert!(clicks(&out).is_empty());
}

#[test]
fn every_step_waits_until_the_page_was_reloaded() {
    let Some(out) = run(
        &list(""),
        PATH,
        "window.__oqStale = 1;",
        &[
            locate_script(&place()),
            add_script(),
            item_save_script(HASH),
            read_back_script(&place(), NOW, Some("2023")),
        ],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["waiting", "waiting", "waiting", "waiting"]);
    assert!(clicks(&out).is_empty());
}

#[test]
fn reads_back_the_original_still_ticked() {
    let extra = group(
        "ООО «Ромашка»",
        &card("c2", "Руководитель отдела продаж", NOW, true),
    );
    let Some(out) = run(
        &list(&extra),
        PATH,
        PAGE,
        &[read_back_script(&place(), NOW, Some("2023"))],
    ) else {
        return;
    };
    assert_eq!(
        out["results"][0],
        json!({"code": "read", "added": true, "originalTicked": true, "endKept": false})
    );
}

fn saved_new_place() -> Vec<String> {
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 12));
    scripts.extend(polled(item_save_script(HASH), 2));
    scripts.push(RELOADED.to_string());
    scripts.extend(polled(new_place_ticks_script(&place(), NOW, HASH), 3));
    scripts
}

#[test]
fn accepts_the_saved_new_place_ticked_only_here() {
    let Some(out) = run(&list(""), PATH, PAGE, &saved_new_place()) else {
        return;
    };
    assert_eq!(last_code(&out), "only_here", "{:?}", codes(&out));
    assert_eq!(count(&out, "profile-layout-save-button"), 1);
    no_resume_tick_clicked(&out);
}

#[test]
fn refuses_when_hh_ticked_the_new_place_for_another_resume_too() {
    let setup = format!("{PAGE}window.__newTicks = tick('abc123', true) + tick('def456', true);");
    let Some(out) = run(&list(""), PATH, &setup, &saved_new_place()) else {
        return;
    };
    assert_eq!(last_code(&out), "other_resumes_ticked");
    assert_eq!(count(&out, "profile-layout-save-button"), 1);
    no_resume_tick_clicked(&out);
}

#[test]
fn reads_back_a_new_place_that_lost_its_end_date() {
    let mut scripts = saved_new_place();
    scripts.push(RELOADED.to_string());
    scripts.push(read_back_script(&place(), NOW, Some("2023")));
    let setup = format!("{PAGE}window.__period = 'Март 2019 — по настоящее время';");
    let Some(out) = run(&list(""), PATH, &setup, &scripts) else {
        return;
    };
    assert_eq!(
        out["results"].as_array().and_then(|r| r.last()).cloned(),
        Some(json!({"code": "read", "added": true, "originalTicked": true, "endKept": false}))
    );
}

/// A press of «Добавить новый» on a page that was not ready yet does nothing.
#[test]
fn presses_add_again_when_no_form_opened_and_gives_up_after_three() {
    let deaf_once = format!(
        "document.addEventListener('click', (e) => {{ if (e.target.closest('[data-qa=\"list-add\"]') && !window.__deaf) {{ window.__deaf = 1; e.stopImmediatePropagation(); }} }}, true);{PAGE}"
    );
    let Some(out) = run(&list(""), PATH, &deaf_once, &polled(add_script(), 7)) else {
        return;
    };
    assert_eq!(last_code(&out), "form_open", "{:?}", codes(&out));
    assert_eq!(count(&out, "list-add"), 2);
    let deaf = format!(
        "document.addEventListener('click', (e) => {{ if (e.target.closest('[data-qa=\"list-add\"]')) e.stopImmediatePropagation(); }}, true);{PAGE}"
    );
    let Some(out) = run(&list(""), PATH, &deaf, &polled(add_script(), 16)) else {
        return;
    };
    assert_eq!(last_code(&out), "add_no_form");
    assert_eq!(count(&out, "list-add"), 3);
}

/// hh.ru's month list sometimes ignores the first press of its activator.
#[test]
fn opens_a_month_list_again_when_the_first_press_did_nothing() {
    let deaf_once = format!(
        "document.addEventListener('click', (e) => {{ if (e.target.closest('[data-qa=\"magritte-select-activator\"]') && !window.__deafMonth) {{ window.__deafMonth = 1; e.stopImmediatePropagation(); }} }}, true);{PAGE}"
    );
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 16));
    let Some(out) = run(&list(""), PATH, &deaf_once, &scripts) else {
        return;
    };
    assert!(
        codes(&out).contains(&"filled".to_string()),
        "{:?}",
        codes(&out)
    );
    assert_eq!(count(&out, "magritte-select-option-03"), 1);
    assert_eq!(count(&out, "magritte-select-option-05"), 1);
}

/// hh.ru may close the place form and stay on the list instead of opening the resume.
#[test]
fn counts_the_place_as_saved_when_hh_returns_to_the_list() {
    let setup = format!("{PAGE}window.__stayOnList = 1;");
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 12));
    scripts.extend(polled(item_save_script(HASH), 3));
    let Some(out) = run(&list(""), PATH, &setup, &scripts) else {
        return;
    };
    assert_eq!(last_code(&out), "item_saved", "{:?}", codes(&out));
    assert_eq!(count(&out, "profile-layout-save-button"), 1);
}

/// A place with this company, these dates and this text already on hh.ru (an
/// earlier run saved it): the list as hh.ru shows it after that save.
fn list_with_saved(text: &str, checked: bool) -> String {
    list(&group(
        "ООО «Ромашка»",
        &card("c3", "Руководитель отдела продаж", text, checked)
            .replace(">3 года<", ">Март 2019 — Май 2023 (4 года)<"),
    ))
}

#[test]
fn finds_no_saved_place_when_hh_has_none_and_clicks_nothing() {
    let script = existing_place_script(&fields(), NOW, false);
    let Some(out) = run(&list(""), PATH, PAGE, &[script]) else {
        return;
    };
    assert_eq!(codes(&out), ["absent"]);
    assert!(clicks(&out).is_empty());
}

#[test]
fn finds_the_place_an_earlier_run_saved_and_ticks_it_here_once() {
    let html = list_with_saved(NOW, false);
    let Some(out) = run(
        &html,
        PATH,
        PAGE,
        &[existing_place_script(&fields(), NOW, false)],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["present"]);
    assert!(clicks(&out).is_empty());
    let Some(out) = run(
        &html,
        PATH,
        PAGE,
        &polled(existing_place_script(&fields(), NOW, true), 3),
    ) else {
        return;
    };
    assert_eq!(last_code(&out), "ticked");
    assert_eq!(
        count(&out, "resume-profile-experience-checkable-item-checkbox"),
        1
    );
    no_resume_tick_clicked(&out);
}

#[test]
fn a_saved_place_already_ticked_here_is_not_clicked() {
    let html = list_with_saved(NOW, true);
    let Some(out) = run(
        &html,
        PATH,
        PAGE,
        &[existing_place_script(&fields(), NOW, true)],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["ticked"]);
    assert!(clicks(&out).is_empty());
}

#[test]
fn other_dates_or_text_are_not_the_saved_place() {
    let other_text = list_with_saved("Совсем другой текст про другое", false);
    let other_dates =
        list_with_saved(NOW, false).replace("Март 2019 — Май 2023", "Март 2018 — Май 2023");
    for html in [other_text, other_dates] {
        let Some(out) = run(
            &html,
            PATH,
            PAGE,
            &[existing_place_script(&fields(), NOW, true)],
        ) else {
            return;
        };
        assert_eq!(codes(&out), ["absent"]);
        assert!(clicks(&out).is_empty());
    }
}

#[test]
fn another_resumes_place_with_the_same_start_of_text_is_not_taken() {
    let theirs = format!("{NOW} и ещё абзац, которого нет в письме");
    let html = list_with_saved(&theirs, false);
    let Some(out) = run(
        &html,
        PATH,
        PAGE,
        &[existing_place_script(&fields(), NOW, true)],
    ) else {
        return;
    };
    assert_eq!(codes(&out), ["absent"]);
    assert!(clicks(&out).is_empty());
}

#[test]
fn of_several_saved_places_the_exact_text_wins() {
    let near = format!("{} и ещё абзац, которого нет в письме", NOW);
    let html = list(&group(
        "ООО «Ромашка»",
        &[
            card("c3", "Руководитель отдела продаж", &near, false),
            card("c4", "Руководитель отдела продаж", NOW, false),
        ]
        .join("")
        .replace(">3 года<", ">Март 2019 — Май 2023<"),
    ));
    let Some(out) = run(
        &html,
        PATH,
        PAGE,
        &polled(existing_place_script(&fields(), NOW, true), 2),
    ) else {
        return;
    };
    assert_eq!(last_code(&out), "ticked");
    let probe = run(
        &html,
        PATH,
        PAGE,
        &[
            existing_place_script(&fields(), NOW, true),
            "(function(){return {code:String(document.querySelector('#c4 input').checked)+','+String(document.querySelector('#c3 input').checked)};})()".to_string(),
        ],
    );
    let Some(probe) = probe else { return };
    assert_eq!(codes(&probe), ["waiting", "true,false"]);
}

fn deaf_save(always: bool) -> String {
    let once = if always { "" } else { "&& !window.__deafSave" };
    format!(
        "document.addEventListener('click', (e) => {{ if (e.target.closest('[data-qa=\"profile-layout-save-button\"]') {once}) {{ window.__deafSave = 1; e.stopImmediatePropagation(); }} }}, true);{PAGE}"
    )
}

/// hh.ru sometimes ignores the first «Сохранить» with no field error: the form
/// stays open, so it is pressed once more.
#[test]
fn presses_save_once_more_when_hh_ignores_the_first_press() {
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 12));
    scripts.extend(polled(item_save_script(HASH), 24));
    let Some(out) = run(&list(""), PATH, &deaf_save(false), &scripts) else {
        return;
    };
    assert_eq!(last_code(&out), "item_saved", "{:?}", codes(&out));
    assert_eq!(count(&out, "profile-layout-save-button"), 2);
}

#[test]
fn presses_save_at_most_twice() {
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 12));
    scripts.extend(polled(item_save_script(HASH), 40));
    let Some(out) = run(&list(""), PATH, &deaf_save(true), &scripts) else {
        return;
    };
    assert_eq!(last_code(&out), "waiting", "{:?}", codes(&out));
    assert_eq!(count(&out, "profile-layout-save-button"), 2);
}

/// hh.ru ignored both presses: the form that stayed open is described in the
/// log (empty fields, visible field errors, the save button) so the next live
/// failure names its cause instead of «no_confirmation».
#[test]
fn describes_the_form_that_hh_would_not_save() {
    let setup = format!(
        "document.addEventListener('click', (e) => {{ if (e.target.closest('[data-qa=\"profile-layout-save-button\"]')) \
{{ const p = document.getElementById('place'); if (p && !document.getElementById('err')) \
p.insertAdjacentHTML('beforeend', '<div id=\"err\" data-qa=\"form-helper-error\">Укажите компанию</div>'); }} }}, true);{}",
        deaf_save(true)
    );
    let mut scripts = polled(add_script(), 2);
    scripts.extend(polled(fill_script(&fields(), NOW, HASH), 12));
    scripts.extend(polled(item_save_script(HASH), 40));
    scripts.push(form_state_script());
    let Some(out) = run(&list(""), PATH, &setup, &scripts) else {
        return;
    };
    let state = out["results"]
        .as_array()
        .and_then(|r| r.last())
        .cloned()
        .unwrap_or_default();
    let notes = form_state_notes(&state);
    assert_eq!(
        notes,
        vec![
            ("form_empty", "none".to_string()),
            ("form_errors", "form-helper-error".to_string()),
            ("form_invalid", "0".to_string()),
            ("form_save", "on".to_string()),
        ],
        "{state}"
    );
    notes.iter().for_each(|(_, code)| assert_log_code(code));
}

#[test]
fn says_the_form_is_gone_when_hh_left_it() {
    let Some(out) = run(&list(""), PATH, PAGE, &[form_state_script()]) else {
        return;
    };
    assert_eq!(last_code(&out), "form_gone");
}

/// The connector log drops a whole line whose code is not `[a-z0-9_-]{1,60}`.
fn assert_log_code(code: &str) {
    assert!(
        !code.is_empty()
            && code.len() <= 60
            && code
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-'),
        "not a log code: {code}"
    );
}

#[test]
fn form_state_codes_stay_inside_the_log_alphabet() {
    let state = json!({
        "code": "state",
        "empty": ["company", "sm"],
        "errors": ["Magritte_Field Error!", "alert", "x".repeat(80)],
        "invalid": 2,
        "save": "locked"
    });
    let notes = form_state_notes(&state);
    notes.iter().for_each(|(_, code)| assert_log_code(code));
    assert_eq!(notes[0].1, "company_sm");
    assert!(notes[1].1.starts_with("magritte-field-error-_alert_"));
    assert_eq!(notes[2].1, "2");
    assert_eq!(notes[3].1, "locked");
    assert_eq!(
        form_state_notes(&json!({"code": "form_gone"})),
        vec![("form_state", "form_gone".to_string())]
    );
}
