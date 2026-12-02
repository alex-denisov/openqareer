// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { click, mount, type Mounted } from '../kit/testDom';
import { nodeByCode } from '../routes';
import { GrowthScreen } from './GrowthScreen';

const openConsultant = vi.hoisted(() => vi.fn());
vi.mock('../shell/ShellContext', () => ({
  useShell: () => ({ openConsultant }),
  useScreenChrome: () => undefined,
}));
vi.mock('../today/useLoad', () => ({
  useLoad: () => ({
    state: 'ready',
    retry: () => undefined,
    data: {
      state: 'ready',
      company: 'Вектор Банк',
      title: 'Руководитель разработки',
      goal: { kind: 'promotion', chosenAt: '2026-01-12T10:00:00.000Z' },
      steps: [
        {
          title: 'План 90 дней закрыт',
          sub: '1 марта',
          state: 'done',
          source: 'из плана 30-60-90',
        },
      ],
      arguments: [],
      wage: null,
    },
  }),
}));

let view: Mounted | null = null;
afterEach(() => view?.unmount());

describe('S12 «Работаю»: действия цели по макету', () => {
  it('одна кнопка «Подготовить разговор о повышении», без «Сменить цель»; ведёт к консультанту', () => {
    view = mount(<GrowthScreen node={nodeByCode('s12')!} />);
    const lead = view.container.querySelector('section.cr-next');
    const buttons = [...(lead?.querySelectorAll('.cr-form-act .btn') ?? [])];
    expect(buttons.map((item) => item.textContent)).toEqual(['Подготовить разговор о повышении']);
    expect(buttons[0]?.className).toBe('btn is-primary is-lg');
    click(buttons[0] ?? null);
    expect(openConsultant).toHaveBeenCalledOnce();
  });

  it('у шага цели нет ни ⓘ, ни пометки источника', () => {
    view = mount(<GrowthScreen node={nodeByCode('s12')!} />);
    const steps = view.container.querySelector('ol.steps');
    expect(steps?.querySelector('button')).toBeNull();
    expect(steps?.textContent).not.toContain('30-60-90');
  });
});
