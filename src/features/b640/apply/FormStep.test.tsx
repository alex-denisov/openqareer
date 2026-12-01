// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApplicationQuestionnaire } from '../../../../shared/applicationQuestionnaire';
import { click, mount, type Mounted } from '../kit/testDom';
import { FormStep, type QuestionnaireState } from './FormStep';
import { useVisibilityQuestion } from './visibilityQuestion';

vi.mock('../../../services/desktop/desktopBridge', async (original) => ({
  ...(await original<object>()),
  isTauriEnvironment: () => true,
}));

vi.stubGlobal('matchMedia', () => ({
  matches: false,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
}));

const form = {
  questions: [{ id: 'q1', text: 'Почему мы?', required: true, kind: 'text' }],
  suggestions: [],
  formUrl: 'https://hh.ru/applicant/vacancy_response?vacancyId=1',
} as unknown as ApplicationQuestionnaire;
const state = {
  form,
  draft: { q1: 'Потому' },
  submitted: { kind: 'idle' },
  saveError: null,
  save: vi.fn(),
  setAnswer: vi.fn(),
} as unknown as QuestionnaireState;
const onSend = vi.fn();
let view: Mounted | null = null;
afterEach(() => view?.unmount());

function Harness() {
  const visibility = useVisibilityQuestion();
  return (
    <>
      <button type="button" onClick={visibility.ask}>
        hh спросил
      </button>
      <FormStep state={state} form={form} visibility={visibility} onSend={onSend} />
    </>
  );
}

const named = (text: string) =>
  [...view!.container.querySelectorAll('button')].find((item) => item.textContent === text) as HTMLButtonElement;
const option = (text: string) =>
  [...view!.container.querySelectorAll('label.vt-opt')].find((item) => item.textContent === text)!.querySelector('input');

describe('B787: вопрос hh.ru о показе резюме в анкете', () => {
  it('появляется после вопроса hh.ru; без «Да» отклик не уходит', () => {
    view = mount(<Harness />);
    const send = () => named('Отправить отклик с анкетой');
    expect(view.container.textContent).not.toContain('покажет ваше резюме');
    expect(send().disabled).toBe(false);
    click(named('hh спросил'));
    expect(view.container.textContent).toContain('hh.ru покажет ваше резюме работодателям из другой страны. Разрешить?');
    expect(send().disabled).toBe(true);
    click(option('Нет'));
    expect(send().disabled).toBe(true);
    click(option('Да'));
    expect(send().disabled).toBe(false);
    click(send());
    expect(onSend).toHaveBeenCalledOnce();
  });
});

describe('B801: анкета на сайте компании (o04b)', () => {
  it('«Скопировать ответы» — главная и при неполных обязательных', () => {
    const questions = [...form.questions, { id: 'q2', text: 'Когда?', required: true, kind: 'text' }];
    const partial = { ...form, formUrl: 'https://jobs.example.com/apply', questions } as ApplicationQuestionnaire;
    function Site() {
      const visibility = useVisibilityQuestion();
      return <FormStep state={{ ...state, form: partial }} form={partial} visibility={visibility} onSend={onSend} />;
    }
    view = mount(<Site />);
    const copy = named('Скопировать ответы');
    expect(copy.disabled).toBe(false);
    expect(copy.className).toContain('is-primary');
    expect(view.container.textContent).not.toContain('Ответьте');
  });
});

describe('B641: годы опыта, которых нет в профиле', () => {
  it('поле пустое, помечено «нужно ответить», в поле подсказка с общим стажем', () => {
    const questions = [{ id: 'y1', text: 'Сколько лет опыта: Бюджетирование?', required: true, kind: 'text' }];
    const hinted = {
      ...form,
      formUrl: 'https://jobs.example.com/apply',
      questions,
      hints: [{ questionId: 'y1', text: 'Общий стаж по роли: 16 лет' }],
    } as ApplicationQuestionnaire;
    function Hinted() {
      const visibility = useVisibilityQuestion();
      return <FormStep state={{ ...state, form: hinted, draft: {} }} form={hinted} visibility={visibility} onSend={onSend} />;
    }
    view = mount(<Hinted />);
    const field = view.container.querySelector<HTMLTextAreaElement>('#qa-y1')!;
    expect(field.value).toBe('');
    expect(field.placeholder).toBe('Общий стаж по роли: 16 лет');
    expect(view.container.querySelector('.qa-q .tag.part')?.textContent).toBe('нужно ответить');
  });
});
