/* eslint-disable no-undef -- исполняется в окне LinkedIn приложения, ответы вставляет linkedin_easy_apply.rs */
// B641: подтверждённые кандидатом ответы в форме Easy Apply. Один вызов — один шаг: открыть форму,
// заполнить пустые поля, перейти к следующему шагу. На «Submit application» останавливается и отвечает
// `ready`; нажимает её, только если кандидат подтвердил отправку в приложении (`submit: true`).
(function () {
  var ACT = __OQ_EASY_APPLY__;
  var norm = function (text) {
    return String(text || '')
      .replace(/\s+/g, ' ')
      .trim();
  };
  var lower = function (text) {
    return norm(text).toLowerCase();
  };
  var visible = function (el) {
    return !!el && el.getClientRects().length > 0 && !el.closest('[hidden]');
  };
  var buttonText = function (el) {
    return norm(el.getAttribute('aria-label') || el.textContent);
  };
  var buttons = function (root) {
    return [].slice.call(root.querySelectorAll('button')).filter(visible);
  };
  var findButton = function (root, pattern) {
    return buttons(root).filter(function (el) {
      return pattern.test(buttonText(el)) || pattern.test(norm(el.textContent));
    })[0];
  };

  if (!/(^|\.)linkedin\.com$/.test(location.hostname)) return { code: 'off_page' };
  if (/\/(login|checkpoint|authwall|uas\/)/.test(location.pathname)) return { code: 'signed_out' };

  var dialog = [].slice.call(document.querySelectorAll('[role="dialog"]')).filter(visible)[0];
  if (!dialog) {
    var open = findButton(document, /^easy apply\b/i);
    if (open) {
      open.click();
      return { code: 'opening' };
    }
    if (/\bapplied\b|application submitted/i.test(norm(document.body.textContent).slice(0, 20000)))
      return { code: 'already_applied' };
    return { code: 'waiting' };
  }
  if (/application (was )?sent|your application was sent/i.test(norm(dialog.textContent)))
    return { code: 'already_sent' };

  var YES = /^(yes|да)$/i;
  var NO = /^(no|нет)$/i;
  var byKey = function (key) {
    return ACT.fields.filter(function (f) {
      return f.key === key;
    })[0];
  };
  var yearsFor = function (skill) {
    var wanted = lower(skill);
    return ACT.fields.filter(function (f) {
      return f.key === 'years' && lower(f.skill) === wanted;
    })[0];
  };
  // Вопрос формы → ответ кандидата: тот же текст вопроса или известный по смыслу.
  var answerFor = function (label) {
    var text = lower(label)
      .replace(/[*✱]+$/, '')
      .trim();
    var exact = ACT.answers.filter(function (a) {
      return lower(a.text) === text;
    })[0];
    if (exact) return exact.value;
    var years =
      /years of (?:work )?experience (?:do you (?:currently )?have )?(?:with|in|using) (.+?)\??$/i.exec(
        text,
      );
    if (years) return (yearsFor(years[1]) || {}).value;
    var rules = [
      [/sponsorship|work visa|require.*visa/, 'visa'],
      [/authori[sz]ed to work|right to work|eligible to work|legally (?:able|permitted)/, 'right'],
      [/phone|mobile/, 'phone'],
      [/e-?mail/, 'email'],
      [/\bcity\b|location \(city\)/, 'city'],
      [/salary|compensation|pay expectation/, 'salary'],
      [/notice period|when can you start|start date|earliest start/, 'start'],
      [/^(?:full |legal )?name$/, 'name'],
    ];
    for (var i = 0; i < rules.length; i++) {
      if (rules[i][0].test(text)) return (byKey(rules[i][1]) || {}).value;
    }
    return undefined;
  };
  var labelOf = function (field) {
    var id = field.getAttribute('id');
    var label = id && dialog.querySelector('label[for="' + id + '"]');
    return norm((label && label.textContent) || field.getAttribute('aria-label') || '');
  };
  var changed = false;
  var put = function (field, value) {
    var proto =
      field.tagName === 'TEXTAREA'
        ? HTMLTextAreaElement
        : field.tagName === 'SELECT'
          ? HTMLSelectElement
          : HTMLInputElement;
    Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    changed = true;
  };
  var sameChoice = function (option, value) {
    var have = lower(option);
    var want = lower(value);
    return have === want || (YES.test(want) && YES.test(have)) || (NO.test(want) && NO.test(have));
  };

  // Текстовые поля и списки: только пустые, своё LinkedIn уже подставил.
  [].slice
    .call(
      dialog.querySelectorAll(
        'input:not([type]), input[type="text"], input[type="tel"], input[type="email"], input[type="number"], textarea, select',
      ),
    )
    .filter(visible)
    .forEach(function (field) {
      var value = answerFor(labelOf(field));
      if (value === undefined || value === '') return;
      if (field.tagName === 'SELECT') {
        var current = field.options[field.selectedIndex];
        if (current && current.value && !/select an option/i.test(current.textContent)) return;
        var option = [].slice.call(field.options).filter(function (o) {
          return o.value && sameChoice(o.textContent, value);
        })[0];
        if (option) put(field, option.value);
        return;
      }
      // Город LinkedIn берёт из своего профиля; в форму идёт город профиля кандидата.
      var city = byKey('city');
      var isCity = city && value === city.value;
      if (norm(field.value) && !(isCity && norm(field.value) !== norm(value))) return;
      if (field.type === 'number' || /numeric/.test(field.getAttribute('id') || '')) {
        var digits = /\d+(?:[.,]\d+)?/.exec(String(value).replace(/\s/g, ''));
        if (digits) put(field, digits[0].replace(',', '.'));
        return;
      }
      put(field, String(value));
    });

  // Вопросы с вариантами: fieldset с legend.
  [].slice
    .call(dialog.querySelectorAll('fieldset'))
    .filter(visible)
    .forEach(function (set) {
      var radios = [].slice.call(set.querySelectorAll('input[type="radio"]'));
      if (
        !radios.length ||
        radios.some(function (r) {
          return r.checked;
        })
      )
        return;
      var legend = set.querySelector('legend');
      var value = answerFor(norm(legend && legend.textContent));
      if (value === undefined) return;
      var pick = radios.filter(function (r) {
        var label = r.id && dialog.querySelector('label[for="' + r.id + '"]');
        return sameChoice((label && label.textContent) || r.value, value);
      })[0];
      if (pick) {
        pick.click();
        changed = true;
      }
    });

  if (changed) return { code: 'waiting' };

  var missing = [].slice
    .call(dialog.querySelectorAll('input, textarea, select'))
    .filter(function (field) {
      if (!visible(field) || field.type === 'hidden' || field.type === 'file') return false;
      var required = field.required || field.getAttribute('aria-required') === 'true';
      if (!required) return false;
      if (field.type === 'radio' || field.type === 'checkbox') {
        var group = field.name
          ? dialog.querySelectorAll('input[name="' + field.name + '"]')
          : [field];
        return ![].slice.call(group).some(function (box) {
          return box.checked;
        });
      }
      if (field.tagName === 'SELECT') {
        var chosen = field.options[field.selectedIndex];
        return !chosen || !chosen.value || /select an option/i.test(chosen.textContent);
      }
      return !norm(field.value);
    });
  var names = {};
  var count = missing.filter(function (field) {
    var key = field.type === 'radio' ? 'r:' + field.name : 'f:' + (field.id || Math.random());
    if (names[key]) return false;
    names[key] = true;
    return true;
  }).length;
  if (count > 0) return { code: 'needs_candidate', missing: count };

  var submit = findButton(dialog, /^submit application\b/i);
  // Отправка — только когда кандидат сам нажал «Отправить в LinkedIn» в приложении.
  if (submit && ACT.submit === true) {
    submit.click();
    return { code: 'submitting' };
  }
  if (submit) return { code: 'ready' };
  var next = findButton(
    dialog,
    /^(continue to next step|review your application|next|review|continue)$/i,
  );
  if (next) {
    next.click();
    return { code: 'next' };
  }
  return { code: 'waiting' };
})();
