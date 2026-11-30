import { DESKTOP_DOWNLOAD_PATH, WINDOWS_DOWNLOAD_PATH } from '../../site/DesktopDownload';
import { Icon } from '../kit/Icon';

const PERKS = {
  linkedin: ['Оптимизация профиля', 'Посты и комментарии', 'Мои связи'],
  hh: ['Автоподнятие резюме', 'Автоотклики', 'Аналитика резюме'],
} as const;

/**
 * a10 (LinkedIn) и a10b (hh.ru): на сайте, пока данных площадки из приложения нет.
 */
export function AppWorks({ platform }: { readonly platform: keyof typeof PERKS }) {
  return (
    <section className="lead app-works" aria-labelledby="app-works-t">
      <h2 className="lead-title" id="app-works-t">
        Работает в приложении
      </h2>
      <div className="actions">
        <a className="btn is-primary" href={DESKTOP_DOWNLOAD_PATH} download>
          <Icon name="download" />
          Скачать для macOS
        </a>
        <a className="btn" href={WINDOWS_DOWNLOAD_PATH} download>
          <Icon name="download" />
          Скачать для Windows
        </a>
      </div>
      <h3 className="li-sec-t" id="app-works-perks">
        Что вас ждёт в приложении
      </h3>
      <ul className="app-works-list" aria-labelledby="app-works-perks">
        {PERKS[platform].map((perk) => (
          <li key={perk}>{perk}</li>
        ))}
      </ul>
    </section>
  );
}
