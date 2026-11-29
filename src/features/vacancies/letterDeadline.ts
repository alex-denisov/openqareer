import { logConnectorDiagnostic } from '../connections/connectorSession';

/**
 * B787: в .app промис native fetch шага «Письмо» мог не завершиться, и экран
 * висел на «Собираем письмо…». Общий дедлайн обрывает ожидание ошибкой —
 * экран показывает «Письмо не собралось» с повтором; журнал коннектора
 * пишет начало и конец запроса, чтобы проход показал, висит ли промис.
 */
export const LETTER_DEADLINE_MS = 45_000;
export const LETTER_DEADLINE_MESSAGE = 'Письмо не собралось';

function deadline(): { readonly promise: Promise<never>; readonly cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(LETTER_DEADLINE_MESSAGE)), LETTER_DEADLINE_MS);
  });
  return { promise, cancel: () => clearTimeout(timer) };
}

export async function withLetterDeadline<T>(
  scope: string,
  request: () => Promise<Response>,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  const timer = deadline();
  let status = 'error';
  logConnectorDiagnostic(scope, 'start', undefined);
  try {
    const response = await Promise.race([request(), timer.promise]);
    status = String(response.status);
    return await read(response);
  } catch (reason) {
    if (reason instanceof Error && reason.message === LETTER_DEADLINE_MESSAGE) status = 'timeout';
    throw reason;
  } finally {
    timer.cancel();
    logConnectorDiagnostic(scope, 'end', `status=${status} ms=${Date.now() - startedAt}`);
  }
}
