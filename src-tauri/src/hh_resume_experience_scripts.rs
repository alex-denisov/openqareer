//! B678 slice 4 / B787: the fixed page scripts that put a reworded place of work
//! into one hh.ru resume.
//!
//! A place of work on hh.ru belongs to the profile and is ticked per resume, so
//! editing it in place would change every resume that shows it. The scripts add
//! a new place ticked only for this resume and untick this resume's original;
//! the original's text is never changed and nothing is ever deleted.
//!
//! Selectors from a live walk on 30.11.2026 (copy of adenisov.test's resume):
//! - this resume's list `/profile/edit/experience?resumeFrom=<id>`: cards
//!   `resume-profile-experience-checkable-item` with a readonly
//!   `…-checkbox` (its `checked` is the server state on a fresh page; a click
//!   toggles what is drawn) and `…-edit`; card texts `position-title`,
//!   `position-description`; the company is the group header
//!   `company-name-title` above its cards; `list-add` «Добавить новый»;
//!   `profile-layout-save-button` «Сохранить и продолжить»;
//! - a place's own form `/profile/edit/experience/<place id>` and the new place
//!   form (same list address): `resume-profile-experience-specific-company-input…`,
//!   `…-position-input…`, month selects `resume-editor-experience-{start,end}-month-input`
//!   (activator `magritte-select-activator`, options `magritte-select-option-01…12`),
//!   years `resume-editor-experience-{start,end}-year-input`,
//!   `resume-editor-experience-present-checkbox` (on by default for a new place),
//!   `resume-editor-experience-description-input`; «Резюме с этим местом работы»
//!   `profile-resumes-list-checkbox-<resume id>`, folded behind
//!   `profile-resumes-list-expand-button`; saving with `profile-layout-save-button`
//!   leaves for `/resume/<id>`. A new place comes ticked only for `resumeFrom`.
//!
//! Every script stops (a code other than `waiting`) when the page is not what it
//! expects. The new place is saved only while it is ticked for exactly this
//! resume; the only box ever unticked is this resume's tick of the original.

use crate::hh_apply_scripts::{literal, wrap};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const HH_EXP_CARD: &str = "resume-profile-experience-checkable-item";
pub const HH_EXP_LIST_PATH: &str = "/profile/edit/experience";
pub const HH_EXP_ADD: &str = r#"[data-qa="list-add"]"#;
pub const HH_EXP_SAVE: &str = r#"[data-qa="profile-layout-save-button"]"#;
pub const HH_EXP_COMPANY: &str = r#"[data-qa^="resume-profile-experience-specific-company-input"]"#;
pub const HH_EXP_POSITION: &str =
    r#"[data-qa^="resume-profile-experience-specific-position-input"]"#;
pub const HH_EXP_DATE: &str = "resume-editor-experience-";
pub const HH_EXP_PRESENT: &str = r#"[data-qa="resume-editor-experience-present-checkbox"]"#;
pub const HH_EXP_TEXT: &str = r#"[data-qa="resume-editor-experience-description-input"]"#;
pub const HH_EXP_TICK: &str = "profile-resumes-list-checkbox-";
pub const HH_EXP_EXPAND: &str = r#"[data-qa="profile-resumes-list-expand-button"]"#;
/// How much of a description identifies a place (cards may shorten it).
const DESCRIPTION_KEY_CHARS: usize = 40;

/// The place of work as the resume shows it: how the original card is found.
#[derive(Debug, Clone, Serialize)]
pub struct PlaceKey {
    pub employer: String,
    pub position: String,
    pub was: String,
}

/// The original place's form, copied into the new place. Months are as shown («Апрель»).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaceFields {
    pub company: String,
    pub position: String,
    pub start_month: String,
    pub start_year: String,
    #[serde(default)]
    pub end_month: String,
    #[serde(default)]
    pub end_year: String,
    #[serde(default)]
    pub now: bool,
}

fn object(value: &impl Serialize) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "{}".to_string())
}

/// Shared helpers: normalised text, the cards, their company, the form fields.
fn helpers() -> String {
    format!(
        "if(window.__oqStale)return {{code:'waiting'}};if(!signedIn())return {{code:'not_signed_in'}};\
var norm=function(s){{return String(s||'').replace(/\\s+/g,' ').trim().toLowerCase();}};\
var st=window.__oqExp=window.__oqExp||{{}};var LIST={list};\
var onList=function(){{return location.pathname.replace(/\\/$/,'')===LIST;}};\
var inCard=function(c,qa){{var e=c.querySelector('[data-qa=\"'+qa+'\"]');return e?norm(e.textContent):'';}};\
var cards=function(){{return Array.prototype.slice.call(document.querySelectorAll('[data-qa=\"'+{card}+'\"]'));}};\
var cardBox=function(c){{return c.querySelector('[data-qa=\"'+{card}+'-checkbox\"]');}};\
var companyOf=function(c){{var a=c.parentElement;while(a){{var hs=Array.prototype.filter.call(\
a.querySelectorAll('[data-qa=\"company-name-title\"]'),function(h){{return !h.closest('[data-qa=\"'+{card}+'\"]');}});\
if(hs.length===1)return norm(hs[0].textContent);if(hs.length>1)return '';a=a.parentElement;}}return '';}};\
var locked=function(e){{return !!(e&&(e.disabled||e.getAttribute('aria-disabled')==='true'));}};\
var D={date};var month=function(side){{return q('[data-qa=\"'+D+side+'-month-input\"]');}};\
var year=function(side){{return q('[data-qa=\"'+D+side+'-year-input\"]');}};\
var monthText=function(side){{var m=month(side);var a=m&&m.querySelector('[data-qa=\"magritte-select-activator\"]');\
var t=a?String(a.textContent).trim():'';return t.replace(/^месяц\\s*/i,'');}};\
var MONTHS=['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];\
var KEY={key};",
        list = literal(HH_EXP_LIST_PATH),
        card = literal(HH_EXP_CARD),
        date = literal(HH_EXP_DATE),
        key = DESCRIPTION_KEY_CHARS,
    )
}

/// The resume ticks of the open form: this resume ticked and no other. The folded
/// list is unfolded once first. Answers `null` when only this resume is ticked.
fn ticks_check(resume_id: &str) -> String {
    format!(
        "var H={hash};var tickCode=function(){{var x=q({expand});\
if(x&&/ещё|еще/i.test(x.textContent)){{if(!st.expanded){{st.expanded=1;x.click();}}return 'waiting';}}\
var ts=document.querySelectorAll('[data-qa^=\"'+{tick}+'\"]');if(ts.length===0)return 'waiting';var mine=false;\
for(var t=0;t<ts.length;t++){{if(!ts[t].checked)continue;\
if(ts[t].getAttribute('data-qa')==={tick}+H)mine=true;else return 'other_resumes_ticked';}}\
return mine?null:'resume_not_ticked';}};",
        hash = literal(resume_id),
        expand = literal(HH_EXP_EXPAND),
        tick = literal(HH_EXP_TICK),
    )
}

/// The cards that are this place: same company and position, and — when the
/// resume had text — a description that starts like it.
fn matcher(place: &PlaceKey) -> String {
    format!(
        "var P={place};var emp=norm(P.employer),pos=norm(P.position),was=norm(P.was).slice(0,KEY);\
var same=function(c,text){{var e=companyOf(c),p=inCard(c,'position-title');\
if(!e||!(e.indexOf(emp)>=0||emp.indexOf(e)>=0))return false;if(p!==pos)return false;\
if(!text)return true;var d=inCard(c,'position-description');\
return !!d&&(d.indexOf(text)>=0||text.indexOf(d.slice(0,KEY))>=0);}};\
var matches=function(text){{return cards().filter(function(c){{return same(c,text);}});}};",
        place = object(place),
    )
}

/// Polled on this resume's freshly loaded list: finds the original place.
pub fn locate_script(place: &PlaceKey) -> String {
    wrap(&format!(
        "{helpers}{matcher}if(!onList())return {{code:'editor_missing'}};if(cards().length===0)return {{code:'waiting'}};\
var m=matches(was);if(m.length===0)return {{code:'place_not_found'}};\
if(m.length>1)return {{code:'place_ambiguous'}};var b=cardBox(m[0]);\
if(!b)return {{code:'place_not_found'}};\
return {{code:'located',checked:!!b.checked,locked:locked(m[0])||locked(b)}};",
        helpers = helpers(),
        matcher = matcher(place),
    ))
}

/// Polled: opens the original's own form once (hh.ru goes to its page) and reads it.
/// Nothing on that page is ever saved.
pub fn read_original_script(place: &PlaceKey) -> String {
    wrap(&format!(
        "{helpers}{matcher}if(onList()){{if(st.opened)return {{code:'waiting'}};var m=matches(was);\
if(m.length!==1)return {{code:'place_not_found'}};\
var pen=m[0].querySelector('[data-qa=\"'+{card}+'-edit\"]');if(!pen)return {{code:'place_not_found'}};\
st.opened=1;pen.click();return {{code:'waiting'}};}}\
if(!/^\\/profile\\/edit\\/experience\\/\\d+\\/?$/.test(location.pathname))return {{code:'form_missing'}};\
var c=q({company});if(!c||!c.value)return {{code:'waiting'}};var now=q({present});\
var sm=monthText('start');if(!sm)return {{code:'waiting'}};\
return {{code:'read',fields:{{company:c.value,position:(q({position})||{{}}).value||'',\
startMonth:sm,startYear:(year('start')||{{}}).value||'',\
endMonth:monthText('end'),endYear:(year('end')||{{}}).value||'',now:!!(now&&now.checked)}}}};",
        helpers = helpers(),
        matcher = matcher(place),
        card = literal(HH_EXP_CARD),
        company = literal(HH_EXP_COMPANY),
        position = literal(HH_EXP_POSITION),
        present = literal(HH_EXP_PRESENT),
    ))
}

/// Polls between presses of «Добавить новый» when no form opened (a press on a
/// page that was not ready yet does nothing).
const ADD_RETRY_POLLS: usize = 4;
/// Polls (500 ms each) the place form may stay open after «Сохранить» with no
/// field error before it is pressed a second and last time.
const SAVE_RETRY_POLLS: usize = 16;
/// Presses of «Добавить новый» before giving up; each only opens an empty form.
const ADD_TRIES: usize = 3;

/// Polled on this resume's list: «Добавить новый», pressed again when no form
/// opened; done when an empty place form is open.
pub fn add_script() -> String {
    wrap(&format!(
        "{helpers}if(!onList())return {{code:'editor_missing'}};var c=q({company});\
if(c){{if(!st.added)return {{code:'form_unexpected'}};return {{code:c.value?'form_not_empty':'form_open'}};}}\
st.polls=(st.polls||0)+1;if(st.added&&(st.polls-st.addedAt)<ADD_RETRY)return {{code:'waiting'}};\
if((st.added||0)>=ADD_TRIES)return {{code:'add_no_form'}};var a=q({add});if(!a)return {{code:'waiting'}};\
if(locked(a))return {{code:'add_locked'}};st.added=(st.added||0)+1;st.addedAt=st.polls;a.click();return {{code:'waiting'}};",
        helpers = helpers(),
        company = literal(HH_EXP_COMPANY),
        add = literal(HH_EXP_ADD),
    ).replace("ADD_RETRY", &ADD_RETRY_POLLS.to_string()).replace("ADD_TRIES", &ADD_TRIES.to_string()))
}

/// Polled: fills the new place and checks it is ticked for this resume only.
/// Never touches a resume tick other than unfolding the list.
pub fn fill_script(fields: &PlaceFields, text: &str, resume_id: &str) -> String {
    wrap(&format!(
        "{helpers}{ticks}var V={fields},T={text};var c=q({company});if(!c||!st.added||!onList())return {{code:'form_missing'}};\
var setv=function(e,key,v){{if(!e)return false;if(e.value===v)return true;\
st.typed=st.typed||{{}};if((st.typed[key]=(st.typed[key]||0)+1)>3)return false;\
var proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;\
Object.getOwnPropertyDescriptor(proto,'value').set.call(e,v);\
e.dispatchEvent(new Event('input',{{bubbles:true}}));e.dispatchEvent(new Event('change',{{bubbles:true}}));\
return e.value===v;}};\
var pick=function(side,v){{if(!v)return true;if(norm(monthText(side))===norm(v))return true;\
var n=MONTHS.indexOf(norm(v));if(n<0)return false;st.month=st.month||{{}};var s=st.month[side]=st.month[side]||{{}};\
var o=q('[data-qa=\"magritte-select-option-'+(n<9?'0':'')+(n+1)+'\"]');\
if(o&&s.open&&!s.picked){{s.picked=1;o.click();return false;}}\
if(s.open&&!o&&!s.picked&&++s.idle>=3&&s.open<3)s.open=-s.open;\
if(!(s.open>0)){{var m=month(side);var a=m&&m.querySelector('[data-qa=\"magritte-select-activator\"]');if(!a)return false;s.open=Math.abs(s.open||0)+1;s.idle=0;a.click();}}\
return false;}};\
var ok=[setv(c,'company',V.company),setv(q({position}),'position',V.position),setv(year('start'),'sy',V.startYear)].every(Boolean);\
var started=pick('start',V.startMonth);ok=ok&&started;var now=q({present});\
if(V.now){{if(!now)return {{code:'waiting'}};if(!now.checked&&!st.now){{st.now=1;now.click();}}ok=ok&&now.checked;}}\
else{{if(now&&now.checked){{if(!st.notNow){{st.notNow=1;now.click();}}return {{code:'waiting'}};}}\
var ey=setv(year('end'),'ey',V.endYear);var ended=started&&pick('end',V.endMonth);ok=ok&&ey&&ended;}}\
ok=setv(q({area}),'text',T)&&ok;\
var tc=tickCode();if(tc==='waiting'){{st.ticksOk=0;return {{code:'waiting'}};}}if(tc)return {{code:tc}};\
st.ticksOk=(st.ticksOk||0)+1;\
if(!ok||st.ticksOk<2||q('[aria-invalid=\"true\"]'))return {{code:'waiting'}};return {{code:'filled'}};",
        helpers = helpers(),
        ticks = ticks_check(resume_id),
        fields = object(fields),
        text = literal(text),
        company = literal(HH_EXP_COMPANY),
        position = literal(HH_EXP_POSITION),
        present = literal(HH_EXP_PRESENT),
        area = literal(HH_EXP_TEXT),
    ))
}

/// Polled: saves the new place (pressing «Сохранить» again once if hh.ru
/// ignores the first press), checking the resume ticks again right
/// before the click; done when hh.ru leaves for this resume's page.
pub fn item_save_script(resume_id: &str) -> String {
    wrap(&format!(
        "{helpers}{ticks}if(location.pathname.replace(/\\/$/,'')==='/resume/'+H)return {{code:'item_saved'}};\
if(st.itemSaved&&onList()&&!q({company})&&cards().length>0)return {{code:'item_saved'}};if(!onList()||!q({company}))return {{code:st.itemSaved?'waiting':'form_missing'}};\
if(!st.added)return {{code:'form_missing'}};if(q('[aria-invalid=\"true\"]'))return {{code:'field_invalid'}};\
if(!st.itemSaved){{var tc=tickCode();if(tc)return {{code:tc}};var b=q({save});if(!b||locked(b))return {{code:'waiting'}};\
st.itemSaved=1;st.savePolls=0;b.click();return {{code:'waiting'}};}}\
st.savePolls=(st.savePolls||0)+1;if(st.itemSaved===1&&st.savePolls>={retry}){{var b2=q({save});if(b2&&!locked(b2)){{st.itemSaved=2;b2.click();}}}}\
return {{code:'waiting'}};",
        helpers = helpers(),
        ticks = ticks_check(resume_id),
        company = literal(HH_EXP_COMPANY),
        save = literal(HH_EXP_SAVE),
        retry = SAVE_RETRY_POLLS,
    ))
}

/// Read once after hh.ru ignored «Сохранить»: what the open place form shows —
/// the empty fields, visible field errors (by data-qa, never their text), fields
/// marked invalid and whether the save button is locked. `form_state_notes`
/// turns it into log codes.
pub fn form_state_script() -> String {
    wrap(&format!(
        "{helpers}var c=q({company});if(!c)return {{code:'form_gone'}};\
var f={{company:c,position:q({position}),sy:year('start'),ey:year('end'),text:q({area})}};var now=q({present});\
var empty=Object.keys(f).filter(function(k){{if(k==='ey'&&now&&now.checked)return false;return !f[k]||!String(f[k].value||'').trim();}});\
if(!monthText('start'))empty.push('sm');if(!(now&&now.checked)&&!monthText('end'))empty.push('em');\
var errs=Array.prototype.filter.call(document.querySelectorAll('[data-qa*=\"error\"],[role=\"alert\"]'),\
function(e){{return String(e.textContent).trim().length>0;}}).map(function(e){{return e.getAttribute('data-qa')||'alert';}});\
var inv=document.querySelectorAll('[aria-invalid=\"true\"]').length;var b=q({save});\
return {{code:'state',empty:empty,errors:errs,invalid:inv,save:(!b?'none':locked(b)?'locked':'on')}};",
        helpers = helpers(),
        company = literal(HH_EXP_COMPANY),
        position = literal(HH_EXP_POSITION),
        present = literal(HH_EXP_PRESENT),
        area = literal(HH_EXP_TEXT),
        save = literal(HH_EXP_SAVE),
    ))
}

/// Polled on this resume's freshly loaded list: is a place with this company,
/// these dates and this text already on hh.ru (saved by an earlier run)? Answers
/// `absent` or `present`; with `tick` it ticks that place here once and answers
/// `ticked`. Only the exact text counts: another resume's place with the same
/// company and dates but other words is never taken.
pub fn existing_place_script(fields: &PlaceFields, text: &str, tick: bool) -> String {
    wrap(&format!(
        "{helpers}var V={fields},T=norm({text}),TICK={tick};\
if(!onList())return {{code:'editor_missing'}};if(cards().length===0)return {{code:'waiting'}};\
var emp=norm(V.company);var from=norm(V.startMonth+' '+V.startYear);\
var to=V.now?'настоящ':norm(V.endMonth+' '+V.endYear);\
var here=cards().filter(function(c){{var e=companyOf(c);if(!e||!(e.indexOf(emp)>=0||emp.indexOf(e)>=0))return false;\
var p=inCard(c,'position-period-subtitle');return p.indexOf(from)>=0&&p.indexOf(to)>0;}});\
var exact=here.filter(function(c){{return inCard(c,'position-description')===T;}});\
var pool=exact;if(pool.length===0)return {{code:'absent'}};\
var on=pool.filter(function(c){{var b=cardBox(c);return !!(b&&b.checked);}});\
var m=on.length?on[0]:pool[0];var b=cardBox(m);if(!b)return {{code:'place_not_found'}};\
if(!TICK)return {{code:'present'}};if(b.checked)return {{code:'ticked'}};\
if(st.ticked)return {{code:'waiting'}};if(locked(m)||locked(b))return {{code:'place_locked'}};\
st.ticked=1;b.click();return {{code:'waiting'}};",
        helpers = helpers(),
        fields = object(fields),
        text = literal(text),
        tick = tick,
    ))
}

/// Polled on this resume's freshly loaded list: unticks the original once. The
/// box's `checked` does not follow the click, so the read back decides.
pub fn untick_script(place: &PlaceKey) -> String {
    wrap(&format!(
        "{helpers}{matcher}if(!onList())return {{code:'editor_missing'}};if(cards().length===0)return {{code:'waiting'}};\
if(st.unticked)return {{code:'unticked'}};var m=matches(was);if(m.length!==1)return {{code:'place_not_found'}};\
var b=cardBox(m[0]);if(!b)return {{code:'place_not_found'}};if(!b.checked)return {{code:'unticked'}};\
if(locked(m[0])||locked(b))return {{code:'original_locked'}};st.unticked=1;b.click();return {{code:'waiting'}};",
        helpers = helpers(),
        matcher = matcher(place),
    ))
}

/// Polled: presses «Сохранить и продолжить» once; done when hh.ru leaves the list.
pub fn page_save_script() -> String {
    wrap(&format!(
        "{helpers}if(!onList())return {{code:'saved'}};var b=q({save});\
if(st.pageSaved)return {{code:'waiting'}};if(!b){{st.noSave=(st.noSave||0)+1;return {{code:st.noSave>6?'no_page_save':'waiting'}};}}\
if(locked(b))return {{code:'waiting'}};st.pageSaved=1;b.click();return {{code:'waiting'}};",
        helpers = helpers(),
        save = literal(HH_EXP_SAVE),
    ))
}

/// Marks the page and reloads it. Every script waits while the mark is there,
/// so a run never starts on, or reads back, a DOM an earlier step changed.
pub fn reload_script() -> String {
    wrap("window.__oqStale=1;location.reload();return {code:'reloading'};")
}

/// Polled after the new place was saved: opens its own form once and checks,
/// without saving anything, that hh.ru ticked it for this resume and no other.
pub fn new_place_ticks_script(place: &PlaceKey, text: &str, resume_id: &str) -> String {
    wrap(&format!(
        "{helpers}{matcher}{ticks}if(onList()){{if(cards().length===0)return {{code:'waiting'}};if(st.opened)return {{code:'waiting'}};\
var m=matches(norm({text}).slice(0,KEY));if(m.length!==1)return {{code:'new_place_not_found'}};\
var pen=m[0].querySelector('[data-qa=\"'+{card}+'-edit\"]');if(!pen)return {{code:'new_place_not_found'}};\
st.opened=1;pen.click();return {{code:'waiting'}};}}\
if(!/^\\/profile\\/edit\\/experience\\/\\d+\\/?$/.test(location.pathname))return {{code:'form_missing'}};\
var tc=tickCode();if(tc==='waiting')return {{code:'waiting'}};if(tc)return {{code:tc}};return {{code:'only_here'}};",
        helpers = helpers(),
        matcher = matcher(place),
        ticks = ticks_check(resume_id),
        text = literal(text),
        card = literal(HH_EXP_CARD),
    ))
}

/// Reads this resume's freshly loaded list: the new place ticked, the original
/// not, and — for a place that has ended — the new place ending in `end_year`
/// rather than «по настоящее время».
pub fn read_back_script(place: &PlaceKey, text: &str, end_year: Option<&str>) -> String {
    wrap(&format!(
        "{helpers}{matcher}if(!onList())return {{code:'editor_missing'}};if(cards().length===0)return {{code:'waiting'}};\
var ticked=function(list){{return list.some(function(c){{var b=cardBox(c);return !!(b&&b.checked);}});}};\
var mine=matches(norm({text}).slice(0,KEY));var Y={year};\
var ends=Y===null||mine.some(function(c){{var p=inCard(c,'position-period-subtitle');\
return p.indexOf(Y)>=0&&p.indexOf('настоящ')<0;}});\
return {{code:'read',added:ticked(mine),originalTicked:was?ticked(matches(was)):true,endKept:ends}};",
        helpers = helpers(),
        matcher = matcher(place),
        text = literal(text),
        year = end_year.map(literal).unwrap_or_else(|| "null".into()),
    ))
}

#[cfg(test)]
#[path = "hh_resume_experience_scripts_tests.rs"]
mod tests;

/// The log takes only `[a-z0-9_-]` codes of up to 60 characters: anything else
/// is dropped whole, so every part of the form state is reduced to that.
pub fn form_state_notes(state: &Value) -> Vec<(&'static str, String)> {
    if state["code"] == "form_gone" {
        return vec![("form_state", "form_gone".into())];
    }
    let list = |key: &str| -> String {
        let parts: Vec<String> = state[key]
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(log_code)
                    .collect()
            })
            .unwrap_or_default();
        let joined = parts
            .into_iter()
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join("_");
        clip(if joined.is_empty() {
            "none".into()
        } else {
            joined
        })
    };
    let invalid = state["invalid"]
        .as_u64()
        .map_or("unknown".into(), |n| n.to_string());
    let save = clip(log_code(state["save"].as_str().unwrap_or("unknown")));
    vec![
        ("form_empty", list("empty")),
        ("form_errors", list("errors")),
        ("form_invalid", invalid),
        (
            "form_save",
            if save.is_empty() {
                "unknown".into()
            } else {
                save
            },
        ),
    ]
}

fn log_code(raw: &str) -> String {
    raw.to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' {
                c
            } else {
                '-'
            }
        })
        .collect()
}

fn clip(code: String) -> String {
    code.chars().take(60).collect()
}
