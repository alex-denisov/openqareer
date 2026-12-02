import { useCallback, useState } from 'react';

/** B817 stage 2: one write at a time on a card; the server's Russian refusal is shown as is. */
export function useCardAction(onChanged: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (work: () => Promise<unknown>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await work();
        onChanged();
        return true;
      } catch (failure) {
        setError(failure instanceof Error && failure.message ? failure.message : 'Не получилось. Повторите.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onChanged],
  );
  return { busy, error, run };
}
