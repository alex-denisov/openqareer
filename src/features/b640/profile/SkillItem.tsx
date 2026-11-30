import { useState } from 'react';
import { changeMemory } from '../../coach/coachApi';
import { saveResumeStudioDraft } from '../../resume/resumeApi';
import { Icon } from '../kit';
import { freshDraft, PROFILE_CHANGED } from './ExperienceEditScreen';
import { withoutSkill } from './skillAddModel';

/** Удаления идут по одному: профиль сохраняется целиком, два сразу вернули бы навык. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Убираем факт импорта и навык из свежего профиля (B809). Факт первым: после
 * сбоя навык ещё в профиле, и повтор снова знает, что удалять.
 */
async function removeSkill(name: string): Promise<void> {
  const { draft, memoryIds } = withoutSkill(await freshDraft(), name);
  for (const memoryId of memoryIds) await changeMemory(memoryId, { action: 'delete' });
  await saveResumeStudioDraft(
    memoryIds.length > 0 ? withoutSkill(await freshDraft(), name).draft : draft,
  );
  window.dispatchEvent(new Event(PROFILE_CHANGED));
}

function enqueueRemoval(name: string): Promise<void> {
  const next = queue.then(() => removeSkill(name));
  queue = next.catch(() => undefined);
  return next;
}

/** Навык в профиле: название и крестик. */
export function SkillItem({ name }: { readonly name: string }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      await enqueueRemoval(name);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <span className="pf-chip">
        {name}
        <button
          type="button"
          aria-label={`Убрать навык ${name}`}
          disabled={busy}
          onClick={() => void remove()}
        >
          <Icon name="close" />
        </button>
      </span>
      {failed ? (
        <small className="is-err" role="alert">
          <Icon name="warn" />
          Навык не удалился
        </small>
      ) : null}
    </li>
  );
}
