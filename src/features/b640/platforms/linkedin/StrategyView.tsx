import { useState } from 'react';
import { ActionDock, Button, Icon, ResultLine, StatusLine } from '../../kit';
import {
  MAX_AUDIENCE,
  MAX_SAMPLE_TEXT,
  MAX_STRATEGY_TOPICS,
  MAX_VOICE_SAMPLES,
  STRATEGY_FREQUENCIES,
  STRATEGY_FREQUENCY_LABELS,
  STRATEGY_SAMPLE_KIND_LABELS,
  STRATEGY_SAMPLE_KINDS,
  type LinkedinStrategy,
  type StrategySampleKind,
  type VoiceSample,
} from '../../../../../shared/linkedinStrategy';
import { PlatformRetry } from '../PlatformRetry';
import { useLoad } from '../../today/useLoad';
import { getStrategy, saveStrategy } from './strategyApi';
import { addTopic, removeAt, strategyProblem } from './strategyModel';

interface TextFieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly maxLength: number;
  readonly onChange: (value: string) => void;
  readonly rows?: number;
  readonly onEnter?: () => void;
}

/** Подпись и поле ввода: однострочное или, с `rows`, многострочное. */
function TextField({ id, label, value, maxLength, onChange, rows, onEnter }: TextFieldProps) {
  const common = { className: 'input', id, maxLength, value };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {rows ? (
        <textarea {...common} rows={rows} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input
          {...common}
          type="text"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !onEnter) return;
            event.preventDefault();
            onEnter();
          }}
        />
      )}
    </div>
  );
}

function KindSelect({
  value,
  onChange,
}: {
  readonly value: StrategySampleKind;
  readonly onChange: (kind: StrategySampleKind) => void;
}) {
  return (
    <div className="field">
      <label htmlFor="st-sk">Что это</label>
      <select
        className="input"
        id="st-sk"
        value={value}
        onChange={(event) => onChange(event.target.value as StrategySampleKind)}
      >
        {STRATEGY_SAMPLE_KINDS.map((item) => (
          <option key={item} value={item}>
            {STRATEGY_SAMPLE_KIND_LABELS[item]}
          </option>
        ))}
      </select>
    </div>
  );
}

function SampleForm({
  onAdd,
  onCancel,
}: {
  readonly onAdd: (sample: VoiceSample) => void;
  readonly onCancel: () => void;
}) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<StrategySampleKind>('post');
  const [text, setText] = useState('');
  const ready = Boolean(title.trim() && text.trim());
  const add = () => ready && onAdd({ title: title.trim(), kind, text: text.trim() });
  return (
    <div className="rw-add">
      <TextField
        id="st-st"
        label="Название текста"
        value={title}
        maxLength={100}
        onChange={setTitle}
      />
      <KindSelect value={kind} onChange={setKind} />
      <TextField
        id="st-sx"
        label="Текст"
        value={text}
        maxLength={MAX_SAMPLE_TEXT}
        rows={4}
        onChange={setText}
      />
      <div className="b6-acts">
        <Button variant="primary" disabled={!ready} onClick={add}>
          Добавить
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          Отмена
        </Button>
      </div>
    </div>
  );
}

function VoiceSamples({
  strategy,
  onChange,
}: {
  readonly strategy: LinkedinStrategy;
  readonly onChange: (next: LinkedinStrategy) => void;
}) {
  const [adding, setAdding] = useState(false);
  const full = strategy.voiceSamples.length >= MAX_VOICE_SAMPLES;
  const add = (sample: VoiceSample) => {
    onChange({ ...strategy, voiceSamples: [...strategy.voiceSamples, sample] });
    setAdding(false);
  };
  return (
    <div className="rw-sec">
      <h3 id="st-v">Ваш голос</h3>
      <p className="s">Добавьте три своих текста, и посты будут звучать как вы</p>
      <ul className="rw-ex" aria-labelledby="st-v">
        {strategy.voiceSamples.map((sample, index) => (
          <li key={`${sample.title}-${index}`}>
            <span className="b6-rt">
              <b>{sample.title}</b>
              <span className="s">{STRATEGY_SAMPLE_KIND_LABELS[sample.kind]}</span>
            </span>
            <button
              className="ib"
              type="button"
              aria-label={`Убрать: ${sample.title}`}
              onClick={() =>
                onChange({ ...strategy, voiceSamples: removeAt(strategy.voiceSamples, index) })
              }
            >
              <Icon name="close" />
            </button>
          </li>
        ))}
      </ul>
      {adding ? (
        <SampleForm onAdd={add} onCancel={() => setAdding(false)} />
      ) : full ? null : (
        <div>
          <Button variant="quiet" icon="plus" onClick={() => setAdding(true)}>
            Добавить текст
          </Button>
        </div>
      )}
    </div>
  );
}

function Topics({
  strategy,
  onChange,
}: {
  readonly strategy: LinkedinStrategy;
  readonly onChange: (next: LinkedinStrategy) => void;
}) {
  const [draft, setDraft] = useState('');
  const full = strategy.topics.length >= MAX_STRATEGY_TOPICS;
  const add = () => {
    onChange({ ...strategy, topics: addTopic(strategy.topics, draft) });
    setDraft('');
  };
  return (
    <div className="rw-sec">
      <h3 id="st-th">О чём писать</h3>
      <p className="s">От 3 до 5 тем</p>
      <div className="chips" aria-labelledby="st-th">
        {strategy.topics.map((topic, index) => (
          <span className="chip is-x" key={topic}>
            <span>{topic}</span>
            <button
              className="cx"
              type="button"
              aria-label={`Убрать тему: ${topic}`}
              onClick={() => onChange({ ...strategy, topics: removeAt(strategy.topics, index) })}
            >
              <Icon name="close" />
            </button>
          </span>
        ))}
      </div>
      {full ? null : (
        <div className="rw-inline">
          <TextField
            id="st-nt"
            label="Своя тема"
            value={draft}
            maxLength={80}
            onChange={setDraft}
            onEnter={add}
          />
          <Button variant="quiet" icon="plus" disabled={!draft.trim()} onClick={add}>
            Добавить тему
          </Button>
        </div>
      )}
    </div>
  );
}

function Frequency({
  strategy,
  onChange,
}: {
  readonly strategy: LinkedinStrategy;
  readonly onChange: (next: LinkedinStrategy) => void;
}) {
  return (
    <fieldset className="rw-sec field">
      <legend>Как часто публиковать</legend>
      <div className="chips">
        {STRATEGY_FREQUENCIES.map((value) => (
          <label className="chip rw-rc" key={value}>
            <input
              type="radio"
              name="st-freq"
              checked={strategy.frequency === value}
              onChange={() => onChange({ ...strategy, frequency: value })}
            />
            <span>{STRATEGY_FREQUENCY_LABELS[value]}</span>
          </label>
        ))}
      </div>
      <p className="s">Не чаще одного поста в неделю: так мы бережём ваш аккаунт</p>
    </fieldset>
  );
}

type SaveState = 'idle' | 'busy' | 'saved' | 'error';

function SaveStatus({ state }: { readonly state: SaveState }) {
  if (state === 'busy') return <StatusLine state="wait" text="Сохраняем…" />;
  if (state === 'saved') return <ResultLine text="Стратегия сохранена" />;
  if (state === 'error') return <StatusLine state="err" text="Не удалось сохранить стратегию" />;
  return null;
}

function SaveDock({
  disabled,
  saved,
  onSave,
  onDone,
}: {
  readonly disabled: boolean;
  readonly saved: boolean;
  readonly onSave: () => void;
  readonly onDone: () => void;
}) {
  return (
    <ActionDock
      kind="commit"
      primary={
        <Button variant="primary" disabled={disabled} onClick={onSave}>
          Сохранить стратегию
        </Button>
      }
      secondary={
        <Button variant="quiet" onClick={onDone}>
          {saved ? 'К постам' : 'Отмена'}
        </Button>
      }
    />
  );
}

function Editor({
  initial,
  onDone,
}: {
  readonly initial: LinkedinStrategy;
  readonly onDone: () => void;
}) {
  const [strategy, setStrategy] = useState(initial);
  const [state, setState] = useState<SaveState>('idle');
  const problem = strategyProblem(strategy);
  const change = (next: LinkedinStrategy) => {
    setStrategy(next);
    setState('idle');
  };
  async function save() {
    setState('busy');
    try {
      setStrategy(await saveStrategy(strategy));
      setState('saved');
    } catch {
      setState('error');
    }
  }
  return (
    <section className="card rw-strat" aria-labelledby="st-t">
      <h2 id="st-t" className="q-title">
        Стратегия
      </h2>
      <VoiceSamples strategy={strategy} onChange={change} />
      <TextField
        id="st-a"
        label="Для кого пишете"
        value={strategy.audience}
        maxLength={MAX_AUDIENCE}
        onChange={(audience) => change({ ...strategy, audience })}
      />
      <Topics strategy={strategy} onChange={change} />
      <Frequency strategy={strategy} onChange={change} />
      <SaveStatus state={state} />
      {problem ? <p className="s">{problem}</p> : null}
      <SaveDock
        disabled={Boolean(problem) || state === 'busy'}
        saved={state === 'saved'}
        onSave={() => void save()}
        onDone={onDone}
      />
    </section>
  );
}

/** g31l «Стратегия»: голос по своим текстам, аудитория, 3–5 тем и частота. */
export function StrategyView({ onDone }: { readonly onDone: () => void }) {
  const load = useLoad(getStrategy);
  if (load.state === 'loading') return <StatusLine state="wait" text="Загружаем стратегию…" />;
  if (load.state === 'error')
    return <PlatformRetry text="Не удалось загрузить стратегию" onRetry={load.retry} />;
  return <Editor initial={load.data} onDone={onDone} />;
}
