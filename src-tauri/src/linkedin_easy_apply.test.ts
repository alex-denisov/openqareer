import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const SCRIPT = readFileSync(join(__dirname, 'linkedin_easy_apply.js'), 'utf8');
const JOB = 'https://www.linkedin.com/jobs/view/4487891415/';

const ACT = {
  fields: [
    { key: 'phone', value: '+7 965 193 6059' },
    { key: 'city', value: 'Москва' },
    { key: 'years', skill: 'Team Management', value: '14' },
    { key: 'right', value: 'Нет' },
    { key: 'visa', value: 'Да' },
  ],
  answers: [{ text: 'Why this role?', value: 'Fits my experience.' }],
};

const FORM = `
<button aria-label="Easy Apply to IT Director" id="open">Easy Apply</button>
<div role="dialog" id="dialog" hidden>
  <section id="s1">
    <label for="ph">Mobile phone number</label><input id="ph" required>
    <label for="ct">City</label><input id="ct" required value="Dubai">
    <button aria-label="Continue to next step" id="n1">Next</button>
  </section>
  <section id="s2" hidden>
    <label for="yr">How many years of work experience do you have with Team Management?</label>
    <input id="yr" type="text" required>
    <fieldset><legend>Are you legally authorized to work in United Arab Emirates?</legend>
      <input type="radio" id="ry" name="r" value="Yes" required><label for="ry">Yes</label>
      <input type="radio" id="rn" name="r" value="No" required><label for="rn">No</label>
    </fieldset>
    <label for="sp">Will you now or in the future require sponsorship?</label>
    <select id="sp" required><option value="">Select an option</option><option value="Yes">Yes</option><option value="No">No</option></select>
    <label for="why">Why this role?</label><textarea id="why"></textarea>
    <button aria-label="Review your application" id="n2">Review</button>
  </section>
  <section id="s3" hidden>
    <button aria-label="Submit application" id="submit">Submit application</button>
  </section>
</div>`;

function page(html: string, url = JOB, submit = false) {
  const { window } = new JSDOM(`<body>${html}</body>`, { url, runScripts: 'outside-only' });
  window.Element.prototype.getClientRects = function (this: Element) {
    return (this.closest('[hidden]') ? [] : [{}]) as unknown as DOMRectList;
  };
  const doc = window.document;
  const show = (id: string, hideId?: string) => {
    doc.getElementById(id)!.hidden = false;
    if (hideId) doc.getElementById(hideId)!.hidden = true;
  };
  doc.getElementById('open')?.addEventListener('click', () => show('dialog'));
  doc.getElementById('n1')?.addEventListener('click', () => show('s2', 's1'));
  doc.getElementById('n2')?.addEventListener('click', () => show('s3', 's2'));
  let submitted = false;
  doc.getElementById('submit')?.addEventListener('click', () => {
    submitted = true;
    doc.getElementById('s3')!.textContent = 'Your application was sent to Acme';
  });
  const script = SCRIPT.replace('__OQ_EASY_APPLY__', () => JSON.stringify({ ...ACT, submit }));
  const step = () => (window.eval(script) as { code: string; missing?: number }).code;
  const run = () => {
    const codes: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const code = step();
      codes.push(code);
      if (!['opening', 'next', 'waiting', 'submitting'].includes(code)) break;
    }
    return codes;
  };
  const value = (id: string) => (doc.getElementById(id) as HTMLInputElement).value;
  return { run, step, value, doc, submitted: () => submitted, window };
}

describe('B641: ответы в форме Easy Apply в окне LinkedIn приложения', () => {
  it('открывает форму, заполняет шаги и останавливается на «Submit application»', () => {
    const p = page(FORM);
    const codes = p.run();
    expect(codes.at(-1)).toBe('ready');
    expect(codes[0]).toBe('opening');
    expect(p.value('ph')).toBe('+7 965 193 6059');
    expect(p.value('ct')).toBe('Москва');
    expect(p.value('yr')).toBe('14');
    expect((p.doc.getElementById('rn') as HTMLInputElement).checked).toBe(true);
    expect(p.value('sp')).toBe('Yes');
    expect(p.value('why')).toBe('Fits my experience.');
    expect(p.submitted()).toBe(false);
  });

  it('город ставит из профиля поверх подставленного LinkedIn, прочее не переписывает', () => {
    const p = page(
      FORM.replace('<input id="ph" required>', '<input id="ph" required value="+971 50">'),
    );
    p.run();
    expect(p.value('ct')).toBe('Москва');
    expect(p.value('ph')).toBe('+971 50');
  });

  it('незнакомый обязательный вопрос оставляет кандидату', () => {
    const p = page(FORM.replace('with Team Management', 'with Kubernetes'));
    const codes = p.run();
    expect(codes.at(-1)).toBe('needs_candidate');
    expect(p.value('yr')).toBe('');
    expect(p.submitted()).toBe(false);
  });

  it('вне LinkedIn и на странице входа ничего не делает', () => {
    expect(page(FORM, 'https://example.com/jobs/view/1/').step()).toBe('off_page');
    expect(page(FORM, 'https://www.linkedin.com/login').step()).toBe('signed_out');
  });

  it('по подтверждению кандидата нажимает «Submit application» и видит отправку', () => {
    const p = page(FORM, JOB, true);
    const codes = p.run();
    expect(p.submitted()).toBe(true);
    expect(codes.at(-1)).toBe('already_sent');
  });

  it('без подтверждения и с пустым обязательным вопросом не отправляет', () => {
    const p = page(FORM.replace('with Team Management', 'with Kubernetes'), JOB, true);
    expect(p.run().at(-1)).toBe('needs_candidate');
    expect(p.submitted()).toBe(false);
  });

  it('скрипт не отправляет форму и не ходит в сеть', () => {
    for (const call of [
      'fetch(',
      'XMLHttpRequest',
      'requestSubmit',
      '.submit(',
      'location.assign',
      'location.href =',
    ]) {
      expect(SCRIPT.includes(call), call).toBe(false);
    }
  });
});
