import { useEffect, useRef } from 'react';
import {
  WebAuthnAbortService,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
} from '@simplewebauthn/browser';
import { CoachApiError } from '../coach/apiClient';
import type { AuthUser } from '../coach/coachApi';
import { fetchPasskeyLoginOptions, loginWithPasskey } from '../coach/passkeyLoginApi';

/** Запрос ключа на сервере живёт 5 минут; новый берётся за 30 секунд до конца. */
const CHALLENGE_RENEW_MS = 270_000;

/** B810: ключ принят, но вход закрыт запросом на удаление — это надо сказать. */
function closedAccountMessage(reason: unknown): string | undefined {
  return reason instanceof CoachApiError && reason.code === 'account_deletion_requested'
    ? reason.message
    : undefined;
}

/**
 * B755: вход ключом доступа через подсказку браузера в поле почты (conditional mediation).
 * Без поддержки, при отмене и при любой ошибке молчит: на экране входа ничего не появляется.
 * Пароль и форма остаются как были; при уходе со страницы ожидание ключа отменяется.
 */
export function usePasskeyAutofill(
  onSignedIn: (user: AuthUser) => void,
  enabled: boolean,
  onRefused?: (message: string) => void,
): void {
  const signedIn = useRef(onSignedIn);
  const refused = useRef(onRefused);
  useEffect(() => {
    refused.current = onRefused;
  }, [onRefused]);
  useEffect(() => {
    signedIn.current = onSignedIn;
  }, [onSignedIn]);
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    let renew: ReturnType<typeof setTimeout> | undefined;
    async function listen(): Promise<void> {
      try {
        if (!(await browserSupportsWebAuthnAutofill())) return;
        const { options, token } = await fetchPasskeyLoginOptions();
        if (!active) return;
        // Запрос живёт 5 минут: раньше срока ожидание перезапускается с новым запросом.
        renew = setTimeout(() => {
          WebAuthnAbortService.cancelCeremony();
          if (active) void listen();
        }, CHALLENGE_RENEW_MS);
        const assertion = await startAuthentication({
          optionsJSON: options,
          useBrowserAutofill: true,
        });
        clearTimeout(renew);
        if (!active) return;
        const user = await loginWithPasskey(token, assertion);
        if (active) signedIn.current(user);
      } catch (reason) {
        // Подсказка ключа — необязательная часть входа: сбой не должен ничего показывать.
        const message = closedAccountMessage(reason);
        if (active && message) refused.current?.(message);
      }
    }
    void listen();
    return () => {
      active = false;
      clearTimeout(renew);
      WebAuthnAbortService.cancelCeremony();
    };
  }, [enabled]);
}
