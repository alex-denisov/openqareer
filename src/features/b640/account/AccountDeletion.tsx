import { useState } from 'react';
import { eraseAtsForms } from '../apply/ats/atsDesktop';
import { Dialog } from '../kit/Dialog';
import { Icon } from '../kit/Icon';
import { useShell } from '../shell/ShellContext';
import { requestAccountDeletion, type AccountDeletion } from './accountDeletionApi';
import { ErrorLine } from './parts';

/** «19 декабря» — день, когда данные сотрутся. */
function deadline(purgeAfter: string): string {
  return new Date(purgeAfter).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

/** B810: после запроса вход закрыт, поэтому вернуть аккаунт можно только письмом. */
const RESTORE_ADDRESS = 'privacy@openqareer.com';

interface AskProps {
  readonly open: boolean;
  readonly busy: boolean;
  readonly failed: boolean;
  readonly onDelete: () => void;
  readonly onClose: () => void;
}

/** n05b: что будет после удаления и как его отменить. */
function DeleteDialog({ open, busy, failed, onDelete, onClose }: AskProps) {
  return (
    <Dialog open={open} title="Удалить аккаунт?" onClose={onClose}>
      <ul className="c5-list">
        <li>Профиль, отклики и дневник сотрутся через 30 дней.</li>
        <li>Автоотклики и публикации по расписанию остановятся сразу.</li>
        <li>Вход закроется сразу, на всех устройствах.</li>
        <li>Вернуть аккаунт до конца срока: {RESTORE_ADDRESS}.</li>
      </ul>
      {failed ? <ErrorLine text="Аккаунт не удалён" /> : null}
      <div className="actions">
        <button
          className="btn is-danger"
          type="button"
          disabled={busy}
          aria-busy={busy || undefined}
          onClick={onDelete}
        >
          <Icon name="trash" />
          Удалить аккаунт
        </button>
        <button className="btn" type="button" onClick={onClose}>
          Оставить
        </button>
      </div>
    </Dialog>
  );
}

/** Состояние удаления: запрос, ожидание и ошибка на месте. */
function useAccountDeletion(initial: AccountDeletion | null) {
  const [deletion, setDeletion] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function act(action: () => Promise<AccountDeletion | null>) {
    setBusy(true);
    setFailed(false);
    try {
      setDeletion(await action());
      setAsking(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return {
    deletion,
    asking,
    busy,
    failed,
    ask: () => {
      setFailed(false);
      setAsking(true);
    },
    close: () => setAsking(false),
    remove: () =>
      void act(async () => {
        const requested = await requestAccountDeletion();
        // Сбой стирания запрос не отменяет: при выходе приложение сотрёт формы ещё раз.
        await eraseAtsForms().catch(() => null);
        return requested;
      }),
  };
}

/** Сессии уже закрыты сервером; кнопка возвращает на экран входа. */
function SignedOutRow({ onExit }: { readonly onExit: () => void }) {
  return (
    <button className="btn is-sm" type="button" onClick={onExit}>
      Выйти
    </button>
  );
}

/**
 * «Удаление аккаунта» (B689): удаление запрашивается после окна n05b, данные
 * стираются через 30 дней. B810: вход закрывается сразу, в строке — срок и «Выйти».
 */
export function AccountDeletionGroup({ initial }: { readonly initial: AccountDeletion | null }) {
  const state = useAccountDeletion(initial);
  const { signOut } = useShell();
  const { deletion } = state;
  return (
    <section className="set-group" aria-label="Удаление аккаунта">
      <h3 className="set-h">Удаление аккаунта</h3>
      <ul className="set-list">
        <li className="set-row">
          <div className="set-l">
            <span className="set-t">
              {deletion ? `Аккаунт удалится ${deadline(deletion.purgeAfter)}` : 'Удалить аккаунт'}
            </span>
            {deletion ? <span className="set-v">Вход закрыт. Вернуть: {RESTORE_ADDRESS}</span> : null}
            {state.failed && !state.asking ? <ErrorLine text="Не получилось" /> : null}
          </div>
          <div className="set-r">
            {deletion ? (
              // Выход при уже закрытой сессии может ответить ошибкой: тогда перечитываем страницу.
              <SignedOutRow onExit={() => void signOut().catch(() => window.location.reload())} />
            ) : (
              <button className="btn is-sm is-danger" type="button" aria-label="Удалить аккаунт" onClick={state.ask}>
                Удалить
              </button>
            )}
          </div>
        </li>
      </ul>
      <DeleteDialog
        open={state.asking}
        busy={state.busy}
        failed={state.failed}
        onDelete={state.remove}
        onClose={state.close}
      />
    </section>
  );
}
