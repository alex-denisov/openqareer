import { useEffect, useState } from 'react';
import { dayMonth } from '../footprint/footprintModel';
import { chainNames, crossedNote, type ReferralPick } from './model/referralModel';
import { Button, Icon, InfoTip, StatusLine } from '../kit';
import { listB640ContactMessages, type B640ContactMessage } from '../messages/contactMessageApi';
import { useContactMessage } from '../messages/useContactMessage';
import { VariantButton, VariantSwitch } from './VariantControls';
import type { ConnectionCirclePath } from '../../vacancies/vacancyLetterApi';

export interface ReferralLetterProps {
  readonly vacancyId: string;
  readonly path: ConnectionCirclePath;
  readonly pick: ReferralPick;
  /** «Не отправлять»: черновик убран, адресат возвращается к работодателю. */
  readonly onClose: () => void;
  /** «Отправил»: история сообщений знакомому перечитывается. */
  readonly onSent: () => void;
}

/** «Вы → Игорь Шаталов → Анна Ветрова» и где кандидат пересёкся со знакомым. */
export function ReferralChain({ path, pick }: Pick<ReferralLetterProps, 'path' | 'pick'>) {
  const note = crossedNote(path, pick);
  return (
    <ol className="pc-line lt-chain" aria-label="Цепочка знакомств">
      {chainNames(pick).map((name, index) => (
        <li key={`${index}-${name}`}>
          {index > 0 ? <Icon name="right" /> : null}
          {name}
        </li>
      ))}
      {note ? (
        <li>
          <InfoTip label="Где пересеклись" text={note} />
        </li>
      ) : null}
    </ol>
  );
}

type Draft = ReturnType<typeof useContactMessage>;

function DraftActions({ state }: { readonly state: Draft }) {
  if (state.step === 'approved') {
    return (
      <div className="actions m-commit">
        <Button variant="primary" icon="check" busy={state.pending} onClick={state.markSent}>
          Отправил
        </Button>
      </div>
    );
  }
  return (
    <div className="actions m-commit">
      <Button
        variant="primary"
        icon="check"
        disabled={!state.message || !state.text.trim() || state.variants.busy}
        busy={state.pending}
        onClick={state.approve}
      >
        Одобрить
      </Button>
      {state.message ? <VariantButton variants={state.variants} /> : null}
      <Button variant="quiet" onClick={state.discard}>
        Не отправлять
      </Button>
    </div>
  );
}

function DraftBody({ state }: { readonly state: Draft }) {
  return (
    <>
      {state.pending && !state.message ? (
        <p className="ls-state" role="status">
          Собираем письмо…
        </p>
      ) : null}
      {state.message ? (
        <>
          {state.step === 'draft' ? <VariantSwitch variants={state.variants} /> : null}
          <textarea
            className="letter full ap-letter"
            aria-label="Текст письма"
            value={state.text}
            readOnly={state.step === 'approved' || state.pending || state.variants.busy}
            onChange={(event) => state.setText(event.currentTarget.value)}
          />
        </>
      ) : null}
      {state.failure ? (
        <StatusLine
          state="err"
          text={state.failure.text}
          action={
            <Button size="sm" onClick={state.failure.retry}>
              Повторить
            </Button>
          }
        />
      ) : null}
      {state.notice ? (
        <p className="row-sub" role="status">
          {state.notice}
        </p>
      ) : null}
    </>
  );
}

/** Отправленные этому знакомому сообщения: «Вы → Игорь Шаталов · 3 октября». */
export function SentMessages({
  items,
  name,
}: {
  readonly items: readonly B640ContactMessage[];
  readonly name: string;
}) {
  const sent = items.filter((item) => item.sentAt);
  if (sent.length === 0) return null;
  return (
    <section className="mod lt-msgs" aria-labelledby="lt-msgs-t">
      <h3 className="mod-title" id="lt-msgs-t">
        Сообщения
      </h3>
      <ul className="rows exp-rows">
        {sent.map((item) => (
          <li className="row" key={item.id}>
            <div>
              <div className="row-title">
                {`Вы → ${name} · `}
                <span className="num">{dayMonth(item.sentAt ?? null)}</span>
              </div>
              <div className="row-sub">{`«${item.text}»`}</div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function useSentHistory(
  contactId: string,
  reloadKey: number,
): readonly B640ContactMessage[] {
  const [items, setItems] = useState<readonly B640ContactMessage[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    // История — подсказка: не загрузилась — блока просто нет, письмо работает.
    listB640ContactMessages(contactId, controller.signal).then(setItems, () => setItems([]));
    return () => controller.abort();
  }, [contactId, reloadKey]);
  return items;
}

/**
 * O2g: письмо знакомому с просьбой познакомить или порекомендовать. Платформа ничего не отправляет:
 * «Одобрить» копирует текст и открывает профиль знакомого, «Отправил» отмечает отправку.
 */
export function ReferralLetter(props: ReferralLetterProps) {
  // Другой знакомый или другая просьба — свой черновик со своими вариантами.
  return <ReferralDraft key={`${props.pick.contactId}|${props.pick.kind}`} {...props} />;
}

function ReferralDraft({ vacancyId, pick, onClose, onSent }: ReferralLetterProps) {
  // Тот же получатель при перерисовке — тот же объект: второй черновик не просится.
  const [target] = useState(() => ({ contactId: pick.contactId, vacancyId }));
  const state = useContactMessage({
    target,
    kind: pick.kind,
    recipientName: pick.via.fullName,
    onSent,
    onClose,
  });
  return (
    <>
      <DraftBody state={state} />
      <DraftActions state={state} />
    </>
  );
}
