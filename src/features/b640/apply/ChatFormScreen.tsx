import type { HhChatQuestionnaire } from '../../../../shared/hhChatQuestionnaire';
import { QUESTIONNAIRE_ANSWER_MAX_LENGTH } from '../../../../shared/applicationQuestionnaire';
import { Button, Icon, Link, ResultLine, StatusLine, useIsMobile } from '../kit';
import { buildNodePath } from '../routes';
import { CtxHead } from '../shell/CtxHead';
import { useScreenChrome, useShell } from '../shell/ShellContext';
import { chatAskLabel, chatMeta } from './model/chatFormModel';
import { answerOf, readiness, readinessTitle, type FormReadiness } from './model/formModel';
import { useChatQuestionnaire, type ChatQuestionnaireState } from './hh/useChatQuestionnaire';

/** Пройденный шаг: ссылка-заглушка без адреса, как в макете, — отклик уже ушёл. */
function DoneStep({ label, checked }: { readonly label: string; readonly checked: boolean }) {
  return (
    // eslint-disable-next-line jsx-a11y/anchor-is-valid -- шаг пройден и недоступен, у заглушки нет адреса
    <a className="r6-step-done" aria-disabled="true">
      {checked ? <Icon name="check" /> : null}
      {label}
    </a>
  );
}

/** Шаги отклика уже пройдены: вкладки только показывают путь, анкета — текущий шаг (o04t). */
function ChatSteps() {
  const { path } = useShell();
  return (
    <nav className="tabs sec-tabs r6-steps resp-tabs" aria-label="Отклик">
      <div className="sec-tabs-in">
        <DoneStep label="Резюме" checked />
        <DoneStep label="Письмо" checked />
        <a href={`${path}?step=chat`} aria-current="page">
          Анкета
        </a>
        <DoneStep label="Отправка" checked={false} />
      </div>
    </nav>
  );
}

function focusField(fieldId: string): void {
  const field = document.getElementById(fieldId);
  field?.scrollIntoView({ block: 'center' });
  field?.focus();
}

const fieldIdOf = (questionId: string) => `tt-${questionId}`;

interface ActionsProps {
  readonly ready: FormReadiness;
  readonly chat: ChatQuestionnaireState;
}

/** «Ответьте на N вопросов» ведёт к первому пустому; «Отправить анкету» — когда готовы все. */
function ChatActions({ ready, chat }: ActionsProps) {
  const next = ready.nextRequired;
  const done = chat.sent.kind === 'done';
  return (
    <>
      {next ? (
        <Button variant="primary" icon="edit" onClick={() => focusField(fieldIdOf(next.id))}>
          {chatAskLabel(ready.missingRequired)}
        </Button>
      ) : null}
      <Button
        variant={next || done ? undefined : 'primary'}
        icon="send"
        disabled={Boolean(next) || done}
        busy={chat.sent.kind === 'busy'}
        onClick={chat.send}
      >
        Отправить анкету
      </Button>
    </>
  );
}

function SentLine({ chat }: { readonly chat: ChatQuestionnaireState }) {
  const sent = chat.sent;
  if (sent.kind === 'error') return <StatusLine state="err" text={sent.text} />;
  if (sent.kind !== 'done') return null;
  return (
    <ResultLine
      text={
        sent.placed
          ? 'Анкета отправлена в чат hh.ru'
          : 'Ответы скопированы: вставьте их в открытом чате hh.ru'
      }
    />
  );
}

function Questions({
  form,
  chat,
}: {
  readonly form: HhChatQuestionnaire;
  readonly chat: ChatQuestionnaireState;
}) {
  return (
    <ul>
      {form.questions.map((question) => {
        const fieldId = fieldIdOf(question.id);
        return (
          <li className="qa" key={question.id}>
            <div className="qa-q">
              <span>{question.text}</span>
            </div>
            <div className="field">
              <label className="vh" htmlFor={fieldId}>
                Ваш ответ
              </label>
              <textarea
                id={fieldId}
                rows={2}
                placeholder="Ваш ответ"
                maxLength={QUESTIONNAIRE_ANSWER_MAX_LENGTH}
                value={answerOf(chat.draft, question.id)}
                readOnly={chat.sent.kind === 'done'}
                onChange={(event) => chat.setAnswer(question.id, event.currentTarget.value)}
                onBlur={chat.save}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function ChatHead({ form }: { readonly form: HhChatQuestionnaire }) {
  const title = [form.vacancyTitle, form.vacancyCompany].filter(Boolean).join(' · ');
  return (
    <CtxHead
      kind="Отклик"
      title={title || 'Отклик'}
      meta={chatMeta(form)}
      open={{
        path: buildNodePath('o01c', { responseId: form.applicationId }),
        label: 'Открыть: отклик',
      }}
    />
  );
}

function ChatForm({
  form,
  chat,
}: {
  readonly form: HhChatQuestionnaire;
  readonly chat: ChatQuestionnaireState;
}) {
  const ready = readiness(form.questions, chat.draft);
  const mobile = useIsMobile();
  return (
    <>
      <ChatHead form={form} />
      <div className="col">
        <section className="lead" aria-labelledby="tt-title">
          <h2 className="lead-title is-long" id="tt-title">
            {readinessTitle(ready)}
          </h2>
          <Questions form={form} chat={chat} />
          {chat.saveError ? <StatusLine state="err" text={chat.saveError} /> : null}
          <SentLine chat={chat} />
          <div className="actions qa-mob">
            <ChatActions ready={ready} chat={chat} />
          </div>
        </section>
      </div>
      <div className="col">
        <aside className="qa-side" aria-label="Готовность анкеты">
          <p className="qa-count">
            <b className="num">{`${ready.answered} из ${ready.total}`}</b> готовы
          </p>
        </aside>
      </div>
      {mobile ? null : (
        <div className="act-dock is-auto qa-dock">
          <ChatActions ready={ready} chat={chat} />
        </div>
      )}
    </>
  );
}

function NoChatForm({ applicationId }: { readonly applicationId: string }) {
  return (
    <div className="col">
      <section className="lead" aria-labelledby="tt-title">
        <h2 className="lead-title" id="tt-title">
          Анкеты в чате hh.ru пока нет
        </h2>
        <div className="actions">
          <Link className="btn" to={buildNodePath('o01c', { responseId: applicationId })}>
            <Icon name="right" />
            Открыть: отклик
          </Link>
        </div>
      </section>
    </div>
  );
}

function Body({
  applicationId,
  chat,
}: {
  readonly applicationId: string;
  readonly chat: ChatQuestionnaireState;
}) {
  const { state } = chat;
  const form = state.data;
  if (form?.state === 'ready') return <ChatForm form={form} chat={chat} />;
  if (state.status === 'error' && !form) {
    return (
      <div className="col">
        <StatusLine
          state="err"
          text={state.error}
          action={
            <Button variant="quiet" size="sm" onClick={chat.reload}>
              Повторить
            </Button>
          }
        />
      </div>
    );
  }
  if (!form)
    return (
      <div className="col">
        <StatusLine state="wait" text="Загружаем анкету" />
      </div>
    );
  return <NoChatForm applicationId={applicationId} />;
}

/** O4t: анкета, которую работодатель прислал в чат отклика hh.ru. */
export function ChatFormScreen({ applicationId }: { readonly applicationId: string }) {
  const chat = useChatQuestionnaire(applicationId);
  useScreenChrome({ title: 'Отклик', crumb: 'Анкета' });
  return (
    <>
      <ChatSteps />
      <div
        className="page two"
        data-b640-node="o02"
        data-b640-section="apply"
        data-apply-step="chat"
      >
        <Body applicationId={applicationId} chat={chat} />
      </div>
    </>
  );
}
