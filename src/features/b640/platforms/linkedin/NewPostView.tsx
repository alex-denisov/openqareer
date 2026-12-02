import { useState } from 'react';
import { Button, StatusLine } from '../../kit';
import { createDraft, listDraftTopics } from '../../../today/linkedinDraftApi';
import { PlatformRetry } from '../PlatformRetry';
import { useLoad } from '../../today/useLoad';
import { LiError } from './LiError';
import { draftErrorText } from './useLinkedinDrafts';
import { getStrategy } from './strategyApi';
import { postTopicGroups } from './strategyModel';

const PROFILE_TOPICS = 6;

interface Topics {
  readonly strategy: readonly string[];
  readonly profile: readonly { readonly id: string; readonly title: string }[];
}

async function readTopics(signal: AbortSignal): Promise<Topics> {
  const [strategy, page] = await Promise.all([
    getStrategy(signal).catch(() => null),
    listDraftTopics(PROFILE_TOPICS, 0),
  ]);
  const groups = postTopicGroups(strategy?.topics ?? [], page.items);
  return { strategy: groups.strategy, profile: groups.profile };
}

type Choice =
  | { readonly from: 'profile'; readonly id: string; readonly title: string }
  | { readonly from: 'strategy'; readonly title: string };

function TopicGroup({
  legend,
  items,
  choice,
  onPick,
}: {
  readonly legend: string;
  readonly items: readonly Choice[];
  readonly choice: Choice | null;
  readonly onPick: (choice: Choice) => void;
}) {
  if (!items.length) return null;
  return (
    <fieldset className="field">
      <legend>{legend}</legend>
      <div className="chips">
        {items.map((item) => (
          <label className="chip rw-rc" key={item.title}>
            <input
              type="radio"
              name="np-topic"
              checked={choice?.title === item.title && choice.from === item.from}
              onChange={() => onPick(item)}
            />
            <span>{item.title}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function draftInput(topic: string, choice: Choice | null) {
  return {
    kind: 'post' as const,
    topic,
    inputType: 'topic' as const,
    ...(choice?.from === 'profile' ? { topicId: choice.id } : {}),
  };
}

function OwnTopic({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className="field">
      <label htmlFor="wr-o">Или своя тема</label>
      <input
        className="input"
        id="wr-o"
        type="text"
        maxLength={200}
        placeholder="Например, итоги года на складе"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function Form({ topics, onDone }: { readonly topics: Topics; readonly onDone: () => void }) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const [own, setOwn] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [error, setError] = useState('');
  const topic = own.trim() || choice?.title || '';
  async function start() {
    setState('busy');
    try {
      await createDraft(draftInput(topic, own.trim() ? null : choice));
      onDone();
    } catch (reason) {
      setError(draftErrorText(reason));
      setState('error');
    }
  }
  if (state === 'busy') return <StatusLine state="wait" text="Готовим черновик…" />;
  const shown = own.trim() ? null : choice;
  const pick = (next: Choice) => {
    setOwn('');
    setChoice(next);
  };
  const profileItems = topics.profile.map((item) => ({ from: 'profile' as const, ...item }));
  const strategyItems = topics.strategy.map((title) => ({ from: 'strategy' as const, title }));
  return (
    <section className="card rw-wr" aria-labelledby="wr-t">
      <h2 id="wr-t" className="q-title">
        О чём пост
      </h2>
      {state === 'error' ? <LiError text={error} onRetry={() => void start()} /> : null}
      <TopicGroup legend="Из вашего профиля" items={profileItems} choice={shown} onPick={pick} />
      <TopicGroup legend="Из ваших тем" items={strategyItems} choice={shown} onPick={pick} />
      <OwnTopic value={own} onChange={setOwn} />
      <div className="b6-acts">
        <Button variant="primary" disabled={!topic} onClick={() => void start()}>
          Подготовить черновик
        </Button>
        <Button variant="quiet" onClick={onDone}>
          Отмена
        </Button>
      </div>
    </section>
  );
}

/** g31m «Новый пост»: тема из профиля, из стратегии или своя, затем черновик от ИИ. */
export function NewPostView({ onDone }: { readonly onDone: () => void }) {
  const load = useLoad(readTopics);
  if (load.state === 'loading') return <StatusLine state="wait" text="Загружаем темы…" />;
  if (load.state === 'error')
    return <PlatformRetry text="Не удалось загрузить темы" onRetry={load.retry} />;
  return <Form topics={load.data} onDone={onDone} />;
}
