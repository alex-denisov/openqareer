# Обзор внешних репозиториев для источников OpenQareer

Дата исследования: 2026-12-04. Цель: понять, какие из 52 переданных репозиториев могут помочь расширить пул работодателей и источников вакансий OpenQareer, а какие содержат полезные дополнительные материалы.

## Изменения и проверка на 2026-12-05–06

Решение владельца: ATS-источник активируется по доказательствам для конкретной доски; все семь полей профиля компании не являются обязательным условием. В production-importer внесена отдельная проверка связи «официальная careers-страница → ATS-доска», свежего ответа доски с вакансиями и robots. Отсутствующие профильные поля можно обогащать независимо.

| Срез | Что подготовлено | Фактическое состояние |
|---|---|---|
| P1/P2 — MIT board corpus из `daily-jobs` + `openings-mcp` | 56 728 уникальных пар provider/board с provenance; 44 412 имеют adapter в production SHA `0bab17b…`; объединение содержит 63 275 provenance-строк. | 37 пар имеют сохранённый B643 first-party signal; 33 уже получили source IDs, 4 теперь перепроверены через EU. Все четыре компании имеют активный career-site source: Aker BioMarine 2, Altamira 4, DolarApp/ARQ 40, Instant Impact 36 itemsActiveTotal (32 в активном индексе на 20:43 UTC); их direct ATS placement source_id остаётся NULL. На production snapshot `20:55:29Z` было 624 007 active и 5 188 dormant companies, 9 069 `ats_candidate` placements — все без source_id. Из external-repo импорта: 530 candidate placements / 529 dormant companies; у этих новых строк `website_url` и `careers_url` пусты, поэтому source-owner verification пока невозможен. Ещё 1 438 external-repo placements сопоставлены с существующими компаниями, из них 421 имеют website и 25 careers URL. Шесть direct ATS IDs из готового batch на `20:54:59Z` имели 0 rows. Pinpoint API Instant Impact запрещён robots; разрешённый official RSS feed добавляется. Остальные 56 691 MIT pairs не имеют B643 first-party evidence. Массовую активацию по slug/API count не выполняем. |
| P3 — ATS adapters | Добавлены Gem и Rippling; добавлены Avature и MokaHR. Общая регистрация требует точного source evidence для новых провайдеров; FreeHire `jobs > 0` больше не считается подтверждением владельца. | ADP MyJobs оставлен как lead: шесть EU-досок вернули пустой результат. Avature пока не имеет EU-route проверки. Eightfold, SAP, UKG, Dayforce и несколько израильских ATS остаются с конкретными блокерами в исходном обзоре. |
| P4 — RSS | Добавлены 12 OpenRadar feeds и 1 проверенный company-owned Instant Impact feed с 12-часовым интервалом; парсер передаёт employer name для company feed, валидирует HTTP(S) item links, ограничивает body и хранит route measurements. | 12 feeds OpenRadar: robots разрешил, HTTP 200, разобрано 579 публикаций. Instant Impact `jobs.rss`: robots 200/allowed, RSS 200, parser выдал 30 вакансий. Всего 13 feeds и 609 parsed postings в probe; новый Instant Impact feed ещё не включён в production. |
| P4 — Telegram | Для 35 публичных адресов OpenRadar удалён AGPL-код; 10 каналов уже дублируют включённые источники, 25 новых адресов сохранены отдельно. | У `t.me/robots.txt` на EU-route был timeout; 25 адресов не активируются до читаемого разрешения. |
| P4/P5 — отраслевые и региональные источники | Crypto-crawler и израильский job-hunter сопоставлены с company directory; списки из репозиториев без лицензии, пользовательские данные и неподтверждённые имена оставлены leads. | Подтверждены 6 direct ATS связей из MIT repo data: Retool/Gem, Boom Supersonic/Rippling, Netwrix/Rippling, ZEDEDA/Rippling, Social Discovery Group/Teamtailor, TRM Labs/Ashby; EU probes увидели 212 вакансий. Все 6 прошли dry-run с CAS, но их ATS source IDs в production на `2026-12-05T20:54:59Z` имели 0 rows. Четыре career-site sources Aker/Altamira/DolarApp/Instant Impact уже имели 82 itemsActiveTotal и 78 активных строк в `vacancy_pool_index`. |
| Безопасность | robots/RSS redirects проверяют публичный hostname на каждом hop, downgrade с HTTPS запрещён; ответы ограничены; RSS item URLs валидируются. FreeHire count без owner-link не создаёт ATS-канал. | Повторный security review: PASS по redirect, ownership gate, Avature host, RSS URLs и body limits; WARN по DNS rebinding TOCTOU. 2026-12-06 владелец подтвердил письменное разрешение по PRB-049; issue перемещён в closed. |

### EU rechecks четырёх старых B643-пар (`2026-12-05T20:29–20:43Z`)

| Компания / ATS | EU observation | Production state на `2026-12-05T20:43:44Z` |
|---|---|---|
| Aker BioMarine / Teamtailor | Официальная careers page `Jobs list - Aker BioMarine` 200; её robots 200/allow, Teamtailor robots 301 на эту careers host и затем `/jobs.rss` allowed; Teamtailor RSS 200, 2 records. Страница отдаёт собственный `/jobs.rss`, Teamtailor assets и бренд. | `src-company-site-aker-biomarine` healthy, 2 stored/active; direct `ats-teamtailor-akerbiomarine` source state отсутствует. |
| Altamira / Greenhouse | Careers page 200, title `Careers | Altamira`, содержит компанию и slug `altamiratechnologies`; Greenhouse robots 200/allow, API 200, 4 jobs. В текущем HTML Greenhouse host не найден как прямой link. | `src-company-site-altamira` healthy, 4 stored/active; direct ATS source state отсутствует. |
| DolarApp / Ashby `arq` | `dolarapp.com` redirects to `www.arqfinance.com`; careers page 200, title `ARQ | Careers at ARQ`, Ashby host and `arq` board present; Ashby robots 401 (parser allows), API 200, 39 jobs. Page does not name DolarApp; alias comes from the official domain redirect. | `src-company-site-dolarapp` healthy, 40 stored/active; direct `ats-ashby-arq` source state absent. |
| Instant Impact / Pinpoint | Careers page 200, title and company match; it links the Pinpoint board. Pinpoint `/postings.json` robots 200 but Disallow, so its 200 API response (38) is not used. Official `/jobs.rss` robots 200/allow, RSS 200; parser produced 30 jobs. | `src-company-site-instant-impact` last healthy sync 2026-11-13, 36 found and 32 active in index. Added the permitted company RSS as `src-company-rss-instant-impact`; Pinpoint endpoint stays disabled. |

### Условия перед production release

- Код и импортёр находятся в отдельной ветке `codex/repos-source-activation-20261205`; PR [#1496](https://github.com/alex-denisov/openqareer/pull/1496) готов к ревью, имеет `merge-ready` и auto-merge. На проверке production `/health` после включения auto-merge ещё показывал SHA `0bab17b37df726b8de18e6aef24979cb13c89817`; изменений из PR в production пока нет.
- Локально прошли `npm run typecheck`, Prettier и `git diff --check`; тесты не запускались.
- Право на публикацию полных текстов владелец подтвердил письменно по [PRB-049](../../issues/closed/PRB-049-republishing-source-descriptions.md). Gem terms отдельно ограничивают клиентский сервис: “solely for (i) Customer’s internal business purposes and (ii) other purposes separately authorized by Gem Software in writing.” Этот срез использует только публичный jobs endpoint с низкой частотой, без customer account/API key; другие платные/authenticated сервисы Gem не подключаются. См. [Gem Terms of Service](https://www.gem.com/compliance/terms).
- Ashby документирует публичный job-board API, а Teamtailor описывает public-read API для клиентских интеграций; используемые здесь источники остаются открытыми employer career pages/feeds. См. [Ashby Public Job Posting API](https://developers.ashbyhq.com/docs/public-job-posting-api) и [Teamtailor API access scopes](https://support.teamtailor.com/en/articles/5963369-use-our-teamtailor-api).

### Дополнительные материалы: что применимо и что не переношу

| Материал | Что найдено в коде/данных | Как применить / почему пока не меняю продукт |
|---|---|---|
| [Morrow](https://github.com/GuptaSoujanya/Morrow), MIT | `common/interview_practice.py` даёт 564 Q&A/follow-up; 180 full-stack и 180 system-design записей в основном учебные упражнения и пересекаются с текущими банками. 24 React Q&A имеют отдельную MIT-атрибуцию. | Отдельный курс не нужен. Кандидаты для существующих банков — case questions в Solutions Architect и непокрытые React topics в Frontend/Full Stack; содержимое нужно адаптировать к схеме OpenQareer и пересчитать topic evidence. Пока не импортированы. |
| [ai-job-search](https://github.com/shahtirthhh/ai-job-search), MIT | `tools/careers_emails.py` ищет общие адреса `jobs@` на сайте компании, соблюдает robots и отказывает при неизвестном статусе. | Владелец подтвердил, что отдельная сущность для `jobs@` не нужна. Контактный crawler не интегрируется. |
| [jobadabra-benchmarks](https://github.com/jobadabra/jobadabra-benchmarks) и [job-application-agent](https://github.com/anurudhvarma/job-application-agent) | Benchmark commit содержит `forms.json` с 10 записями; README говорит о пяти заполненных формах. Job-application-agent описывает Workday, Avature и Phenom, в том числе consent/privacy вопросы; лицензии не найдены, заметки затрагивают реальные application/account workflows. | Не переношу fixture/инструкции. Если нужен OpenQareer guide, написать собственные инструкции для Workday/Phenom/Avature по открытому UX без использования чужих записей; это отдельный продуктовый объём. |
| [career-ops-ayman](https://github.com/aymanapatel/career-ops-ayman), [Morrow outreach](https://github.com/GuptaSoujanya/Morrow/tree/main/common), [outreach-hub](https://github.com/RupeshThori1603/outreach-hub) | Первый экспортирует пользовательские contacts.tsv в vCard; Morrow создаёт Gmail drafts для ручной отправки; outreach-hub не имеет LICENSE и использует LinkedIn search endpoints. | Нет пригодного разрешённого employer-contact roster. Не переносить персональные контакты, Gmail-интеграции и синтетические outreach records. |
| LinkedIn и Telegram | JobNavigator использует личную cookie/Voyager сессию; Job_Automation обращается к guest Jobs API без LICENSE/проверки robots. JobPulse использует Telethon account session, сообщения и sender_id. OpenRadar содержит 25 новых channel URLs, но `t.me/robots.txt` timeout. | В OpenQareer уже есть `linkedinPostParser`, guest-job readers и `telegramChannelParser`; новых пригодных лицензированных публичных коннекторов не найдено. Личные сессии, непрозрачный доступ и каналы с неизвестным robots не активируются. |

### Решения владельца по дополнительным материалам

- Отдельный Morrow-курс и общая контактная сущность `jobs@` не нужны.
- Кандидаты Morrow можно адаптировать только внутрь существующих interview banks после проверки дубликатов, актуальности и role-topic evidence; отдельный AI/ML slug без вакансий не создаётся.
- Инструкции по ATS-формам из репозиториев без лицензии не копировать; оригинальные гайды остаются отдельным будущим объёмом.

## Как читать выводы

- README, деревья файлов и выборочные исходные файлы проверялись в публичных репозиториях. Указанные авторами масштабы и актуальность не считаются независимо подтверждёнными результатами OpenQareer.
- В исходном срезе 2026-12-04 сторонние crawlers не запускались; позже выполнены только явно перечисленные EU probes. Production snapshot 2026-12-05 читался read-only, кроме ранее добавленных source-free candidate rows, описанных ниже. Эта ветка не записывала данные в production и не активировала source IDs.
- «Кандидат» означает только исходный сигнал для поиска и последующей проверки. Он не подтверждает компанию, её профиль или активность доски.
- Профильные поля компании обогащаются по мере наличия и не блокируют ATS-источник все вместе. Для активации конкретной доски нужна проверяемая связь employer→board, свежий live response с вакансиями и robots-разрешение; ATS-slug, нормализованное имя или один API-count не подтверждают владельца.
- Неясная лицензия, происхождение данных, платный внешний API, чужие контакты или данные кандидатов отмечены явно. Их перенос не предлагается до отдельного решения.

## Что уже есть в OpenQareer

В checkout проекта уже включён список из **588 ATS-досок** из Career Ops: `server/companyDirectory/careerOps/data/employer-boards.ndjson`. Это зафиксированный снимок upstream commit `4eb444d0ba5fa75569c11ec503e2c0a864cf41fd`, с полями ATS, board ID, careers URL, именем, сайтом (если есть), регионом и provenance. Локальная документация прямо называет строки кандидатами и требует проверки связи доски с работодателем перед добавлением в `company_directory` и `company_placement`. Таким образом, ещё один похожий каталог сначала нужно сравнить с этим файлом и production, а не загружать целиком.

В проекте уже есть отдельные модели `company_directory` и `company_placement`. На начальном production SHA `0bab17b…` было 11 базовых ATS-провайдеров; этот change slice добавляет Gem, Rippling, Avature и MokaHR. Отдельно source-specific importer требует точную ownership evidence, свежую доску и robots; остальные профильные поля остаются независимым обогащением.

## Приоритетные находки

| Приоритет | Репозитории | Применение в этой работе | Результат и ограничение |
|---|---|---|---|
| 1 | [daily-jobs](https://github.com/Code-Tomato/daily-jobs), [job-board-directory](https://github.com/kalebconfer-sys/job-board-directory) | Сверить ATS boards с 588 Career Ops records и production; превратить подтверждённые company→board links в source-specific import. | MIT union — 56 728 provider/board leads. Текущий batch содержит 6 подтверждённых досок, но все 6 уже принадлежат company_directory; новых компаний в batch пока нет. У четырёх старых B643-пар нет свежих receipts; EU recheck остановлен strict host-key mismatch, а `known_hosts_eu_1` отсутствует. Остальные не активируются по одному лишь name/slug/API count. `job-board-directory` не имеет найденной лицензии. |
| 2 | [career-agent](https://github.com/koteshrv/career-agent), `seeder/` | Сравнить provider coverage и отдельно оценить очевидные first-party leads. | Seeder AGPL-3.0; 58 252 seeded rows имеют hostname-as-company/aggregator noise. Wholesale import не делал. |
| 3 | [openings-mcp](https://github.com/amikai/openings-mcp) | Сверить provider modules и добавить только отсутствующие разрешённые adapters. | MIT; этот slice добавляет Avature/MokaHR, улучшает Gem/Rippling и общий source gate. Hosted MCP не вызывался, 41k+ roster остаётся lead data. |
| 4 | [openradar](https://github.com/MikhailSagalaev/openradar), [crypto crawler](https://github.com/crypto-jobs-fyi/crawler), [Israeli Job Hunter Bot](https://github.com/ayal1206-hub/job-hunter-bot) | Активировать permissioned RSS feeds; проверять региональные company lists отдельно. | 12 RSS feeds добавлены в source registry; Telegram 25 URLs остаются неактивными из-за timeout у `t.me/robots.txt`. Crypto/Israeli leads не включены wholesale из-за owner, freshness и лицензии. |
| 5 | [RoleRadar](https://github.com/swanidhi/role-radar), [JobPilot](https://github.com/Srishh24/jobpilot), [ApplyPilot](https://github.com/chinmaymprashanth/applypilot), [Job Radar](https://github.com/souravkumar27/job-radar) | Использовать конфиги для coverage gap analysis. | Данные узкие и требуют first-party ownership verification; RoleRadar GPL-3.0. Их lists не импортированы в active source registry. |

## Вывод по каждому репозиторию

| № | Репозиторий | Что нашёл | Возможное использование / ограничение |
|---:|---|---|---|
| 1 | [JobNavigator](https://github.com/vesaias/JobNavigator) | Самостоятельная система поиска; README перечисляет ATS endpoints и job aggregators, включая Workday, Greenhouse, Lever, Ashby и другие. LinkedIn-пути используют личную cookie-сессию и авторизованный Voyager, не публичный company-post scraper. MIT. | Сравнить списки провайдеров и адаптеры с существующими. LinkedIn personal session, автоотклики, профильные данные и пользовательские интеграции не переносить; OpenQareer уже имеет отдельные guarded post/guest-job parsers. |
| 2 | [openradar](https://github.com/MikhailSagalaev/openradar) | Федеративная лента вакансий/заказов, парсеры для сайтов, RSS, Telegram и email; нормализация, дедупликация, оценки, контакты в постах. AGPL-3.0. | Можно изучить контракты ingest и модель provenance/дедупликации. Нет подтверждённого общего реестра работодателей; код в proprietary backend требует отдельного AGPL решения. Контакты — персональные данные третьих лиц. |
| 3 | [jobadabra-benchmarks](https://github.com/jobadabra/jobadabra-benchmarks) | Сравнение заполнения форм на небольшом наборе ATS форм; README сообщает 12 форм и 0 реальных отправок. | Использовать максимум как идею безопасного QA/измерения полноты форм. Выборка мала; результат нельзя считать отраслевой оценкой. Лицензия на данные не установлена. |
| 4 | [vani](https://github.com/bharathvbcr/vani) | Заявлена поддержка 30 ATS APIs и страниц карьеры; README описывает public-only поведение и запрет обхода robots/login. Код под PolyForm Noncommercial 1.0, что не подходит коммерческому OpenQareer без отдельного разрешения. | Использовать только как идею URL validation/liveness; не переносить код в продукт и не считать user-managed watchlist профилями работодателей. |
| 5 | [daily-jobs](https://github.com/Code-Tomato/daily-jobs) | MIT. В checkout: `companies.json` — 1 054 записи, `companies-found.json` — 21 102 кандидата; README на 2026-12-03 заявляет 641 346 US вакансий и 20 419 компаний, а также 1 028 curated + 19 391 найденную компанию. Эти counts не сходятся с размерами текущих JSON. Скрипты дают нормализованную форму вакансии и 44 семейства/способа чтения ATS и карьерных страниц. | Сильный источник для локальной сверки досок и новых lead-кандидатов. Локально проверить не каждую запись; многие имеют лишь ATS+slug, US-фокус, свежесть разнится. Сначала выяснить расхождение и свежесть конкретного файла; не импортировать вакансии/компании без dedupe и B614 проверки. |
| 6 | [career-ops-ayman](https://github.com/aymanapatel/career-ops-ayman) | Система персонального поиска и набора карьерных навыков, 14 режимов; общего employer pool нет. Код MIT. | `discover-ats.mjs` проверяет ATS board по настоящей URL/tenant+site и ≥1 вакансии, preview по умолчанию. Можно адаптировать с атрибуцией как метод проверки; user profile/contacts не переносить. |
| 7 | [Job_Automation](https://github.com/OzSpidey/Job_Automation) | README перечисляет Workday/Oracle для 400+ Fortune 1000, Lever/Greenhouse, а также LinkedIn guest scraper и auto-apply. | Сравнить конкретные ATS-механики после проверки кода и лицензии. Не переносить автоотклик и LinkedIn-маршрут; список компаний — только leads. |
| 8 | [ai-job-search](https://github.com/shahtirthhh/ai-job-search) | Локальные команды scrape/apply/interview и MIT-код; `job_scraper/visa_companies.csv` содержит 341 разношёрстный lead с 237 пустыми website и posting URL вместо careers URL. | Использовать только после фильтрации staffing/aggregator и проверки official domain. Контакты и candidate profiles не копировать; dataset provenance не равен MIT-лицензии на job postings. |
| 9 | [JobPulse-ai-scanner](https://github.com/idanlasry/JobPulse-ai-scanner) | Telegram job-group монитор читает `config/groups.txt` через Telethon account session, хранит сообщения и sender_id; лимит 50, пауза 2 s. Нет LICENSE. | Не источник компаний/ATS и не публичный crawler. Не собирать/переносить group posts, account session, sender IDs, профили и eval-данные. |
| 10 | [job-alert](https://github.com/zohoMatt/job-alert) | Node watcher с адаптерами Greenhouse, Lever, Ashby, Workday, Rippling, Workable, Eightfold; импорт компаний и проверка board URL/token. | Полезно сравнить преобразование URL→ATS и тестовые случаи. `data/companies.json` — пользовательский конфиг, не доказательство полного корпоративного профиля; лицензию и соответствие кода проверить до переноса. |
| 11 | [job-board-directory](https://github.com/kalebconfer-sys/job-board-directory) | CSV/JSON каталог: `platform, token, company, board_url, api_url, open_roles, count_basis, region`. README объясняет проверку досок через публичный API ATS. Текущий checkout содержит 12 244 строки; README ссылается на 12 237 в сборке от 2026-10-12. | Один из лучших источников новых ATS board leads, в т.ч. для сверки уже известных работодателей. Есть discrepancy чисел и нет LICENSE-файла; до массового копирования нужны решение по правам и независимое сопоставление каждой доски с официальной компанией. Число вакансий — timestamped signal, не гарантия. |
| 12 | [Job-watcher](https://github.com/gabjew90/Job-watcher) | Сканер энергетических и data-center ролей; исходники включают config, answer bank, résumé, application logs и черновики конкретного кандидата. | Можно отдельно изучить публичную стратегию источников по энергетике. Никакие профили, контакты, черновики и application-файлы не копировать. |
| 13 | [DreamTrack](https://github.com/MatLBS/DreamTrack) | Франкоязычный личный application tracker со сканированием и AI-score; реестр компаний не обнаружен. | В первую очередь не релевантен. Возможны продуктовые идеи трекера, но не данные источников. |
| 14 | [AI Engineering Field Guide](https://github.com/auspicie/ai-engineering-field-guide) | Сборник анализа AI engineering ролей, вакансий и интервью; README заявляет 1 765 job descriptions и подборку вопросов/интервью. | Дополнительные материалы для интервью и навыков — после проверки первичной provenance, дат и лицензии. Это исследовательская подборка, не источник компании/вакансии. |
| 15 | [jobadabra](https://github.com/jobadabra/jobadabra) | Европа-ориентированный crawler boards/employer feeds, периодический поиск и заполнение форм с review перед submit. | Изучить европейские source adapters и generic form fields. Нет доказанного широкого company registry в README; код/лицензия и источники нужно отдельно проверить. Не переносить auto-apply. |
| 16 | [job-hunter-bot](https://github.com/ayal1206-hub/job-hunter-bot) | Узкий список израильских работодателей; Greenhouse, Lever, Comeet и email alert ingestion; Telegram и GitHub Actions. | Региональные ATS leads и источники можно проверить против сайта каждой компании. Не копировать email/Telegram routing как data; лицензия не подтверждена. |
| 17 | [job_tracker](https://github.com/loxsmoke/job_tracker) | Навык `/onboard-companies` ищет работодателей в Wayback; описаны ATS-сопоставления Ashby, Lever, Greenhouse, Gem, Breezy и ручные провайдеры. | Использовать только как идею исторического lead discovery. Архивная страница не подтверждает действующую карьерную доску; Workday/iCIMS и bespoke покрыты не полностью. |
| 18 | [crypto-jobs-fyi/crawler](https://github.com/crypto-jobs-fyi/crawler) | Специализированные crypto/Web3/AI/fintech списки и скрейперы; поддерживаются Greenhouse, Ashby, Lever, Workable, SmartRecruiters, BambooHR, Gem и bespoke. Раздел WIP содержит ссылки будущих интеграций. | Хороший отраслевой lead-пул и примеры scraper structure. WIP URL не значит, что адаптер работает; есть ограничения пагинации и headed-only случаи. Проверить LICENSE и актуальность ссылок; каждую компанию полностью разрешить. |
| 19 | [job-crawler](https://github.com/yatharthMogra/job-crawler) | Monorepo ingestion и backend сервисов, профилей/рекомендаций. Конкретный открытый employer corpus не найден. | Можно смотреть архитектуру ingestion только при необходимости; для текущего набора компаний нет подтверждённых данных. |
| 20 | [resume-tailor](https://github.com/nateci/resume-tailor) | GitHub API помечает репозиторий как private; общий README упоминает списки New Grad и ATS scraping. | Публично код и данные недоступны, безопасно изучить их нельзя. Не использовать без предоставленного владельцем доступа. |
| 21 | [career-os](https://github.com/miklosp/career-os) | Персональный карьерный pipeline, CV-факты, pipeline статусов и workflow на базе career-ops. | Не найден независимый общий каталог компаний. Не копировать персональные материалы; возможно позже посмотреть generic fact-checking подход после лицензии. |
| 22 | [ApplyFirst](https://github.com/kelly0921/ApplyFirst) | Каталог программ для студентов/новичков со стратегией official-source verification, confidence labels и дедупликацией. | Заимствовать можно идею статуса доказательств, если нужно. Это программы, не вакансии и не ATS source catalog; лицензия на данные не ясна. |
| 23 | [jobwatch](https://github.com/Alanhsiu/jobwatch) | New-grad SWE/ML/Quant watchlist с company config, ролями и расписанием; ограниченный сегмент. | Извлечь возможные employer leads только для entry-level coverage и проверить оригинальные careers URLs. Свежесть и лицензия требуют проверки. |
| 24 | [speedyapply-ext](https://github.com/DevanshKalra-ai/speedyapply-ext) | Autofill extension для Greenhouse, Ashby, Lever и Workable; описывает распознавание порталов/полей. | Может подсказать generic ATS form field taxonomy для вторичной задачи. Не помогает наполнить employer pool; использовать fixture без пользовательских данных, после license review. |
| 25 | [ai-jobhunter](https://github.com/TomasJank/ai-jobhunter) | Local-first daily search через бесплатные career-site APIs, ATS/RSS; показывает результаты и ошибки источников; README отдельно исключает LinkedIn scraping. | Хороший ориентир для source health/failure transparency и адаптеров. Широкого общего каталога компаний не заявлено; проверить код и лицензию, прежде чем переносить. |
| 26 | [saturn-crawler](https://github.com/mn3265-commits/saturn-crawler) | `data/crawled-boards.json` с широким crawl universe; README заявляет 22 940 компаний и 3 117 найденных досок, а также company/site/board статусы. Скрипты копируются из локального проекта `sponsorpath`; в seed-наборах происхождение части компаний неоднозначно. | Очень сильный по масштабу сигнал, но самый неоднозначный по provenance. Нет обнаруженной лицензии; не импортировать и не распространять. Требуется отдельное решение, можно ли исследовать только явно публичные official-site-derived leads и как исключить частные/партнёрские списки. |
| 27 | [career-opportunities](https://github.com/thecoralstash-sketch/career-opportunities) | Генерируемый каталог вакансий; README отсутствует. В данных были 526 ролей; вакансии/ссылки устарели (последняя запись 2026-11-08, хотя оболочка страницы обновлялась позднее); встречаются LinkedIn URLs. | Не employer registry. Не импортировать вакансии и не полагаться на дату генерации сайта. Лицензия не найдена. |
| 28 | [hirememaybe](https://github.com/vderunov/hirememaybe) | Браузерный AI search по Djinni/DOU/RSS/выбранным careers sites, ограниченный поиск; MIT. | Можно изучить provider abstraction, ограничение запросов/стоимости и URL allowlist. Готового общего списка компаний нет. |
| 29 | [RoleRadar](https://github.com/swanidhi/role-radar) | YAML registry целевых компаний, direct career adapters и company coverage/failure reports; GH, Lever, Ashby, Workday, custom company sources. Есть LinkedIn Playwright путь. GPL-3.0. | Полезный источник для сравнения покрытий и идеи отчёта по источнику. Названия/slug сверять с официальными сайтами; LinkedIn-путь исключить. Код использовать только после GPL решения. |
| 30 | [AutoJob](https://github.com/feritzcan2/AutoJob) | Много досок и career pages, contact lookup, LinkedIn outreach и auto-apply; GPL-3.0-or-later / альтернативная коммерческая лицензия. | Для первой задачи не брать автоотклик/contact/LinkedIn. Можно сравнить ATS mapping; любое заимствование требует GPL/commercial license review. |
| 31 | [job_ftch](https://github.com/letya999/job_ftch) | AGPL-3.0-only typed pipeline: источники career/RSS/API/Telegram, sanitation, normalization, dedupe, evidence-backed decisions, maturity/failure state. | Архитектурно ценно для provenance и качества импорта. Код нельзя переносить в закрытый сервис без отдельного AGPL решения; Telegram в OpenQareer надо оценивать как отдельный источник. |
| 32 | [career-agent](https://github.com/koteshrv/career-agent) | Main repo MIT; `seeder/` отдельно AGPL-3.0, содержит несколько реестров до 58 252 seeded rows и 230 ATS. В данных есть company/provider/careers URL/count, но автоматические строки включают hostname вместо компании, агрегаторы и lower-bound count. | Сильный кандидат-корпус для локальной сверки только после отдельного решения по AGPL/data provenance. Не импортировать wholesale; каждую новую company row проверять по B614, а source — через OpenQareer pipeline. |
| 33 | [Morrow](https://github.com/GuptaSoujanya/Morrow) | Local-first job workspace; `common/interview_practice.py` содержит 564 Q&A/follow-up, из них 180 full-stack и 180 system-design преимущественно учебных записей; 24 React Q&A отдельно атрибутированы MIT. | Отдельный курс не нужен. Возможны только отобранные case questions для Solutions Architect и непокрытые React topics в Frontend/Full Stack после адаптации и обновления topic evidence. Кандидатские ответы/application CSV/LinkedIn/outreach data не переносить. |
| 34 | [openings-mcp](https://github.com/amikai/openings-mcp) | MIT MCP с ATS adapters, company rosters и 5 собственными career pages; в README заявлены 41k+ работодателей/досок и 20+ ATS. Архитектура stateless: live public queries, без своей истории/хранилища. | Сильный источник для gap-analysis по адаптерам и проверки поведения публичных endpoint. Сам по себе не даёт batch scheduler или автономного исторического ingestion. Hosted endpoint не вызывался; rosters — leads, не доказанные профили. |
| 35 | [companies-hiring-now](https://github.com/prostyropor-star/companies-hiring-now) | Ежемесячные role/country/city списки работодателей, основанные по README на ATS pages; декабрьские срезы по США, UK, DACH и ролям. | Только discovery leads для сегментов/географии. Нет подтверждения лицензии или полноты профиля; до использования проверить права и каждую запись. |
| 36 | [jobpilot](https://github.com/Srishh24/jobpilot) | Actions collector config примерно для 70 компаний/порталов; GH/Lever/Ashby/SmartRecruiters/Workable/Workday и опциональные search APIs. | Можно взять config как перечень leads для dedupe и оценки покрытия. Ограничения на регион и upstream APIs; проверьте лицензию/официальный источник каждой строки. |
| 37 | [outreach-hub](https://github.com/RupeshThori1603/outreach-hub) | Multi-source aggregator вакансий плюс CRM, outreach и Gmail reply tracking; общего работодательно-ATS реестра не найдено. | Можно сравнить публичные job board adapters. Контакты, Gmail-интеграции и данные outreach не переносить. |
| 38 | [jobo-sheets](https://github.com/JoboAI/jobo-sheets) | Google Sheets add-on для Jobo API: jobs и hiring signals заданных компаний. | Это клиент стороннего API, а не свободный каталог. Не добавляет независимый источник данных; API credentials/terms и расходы требуют отдельного решения. |
| 39 | [applypilot](https://github.com/chinmaymprashanth/applypilot) | README описывает ежедневный US tech сбор: около 1 250 GH/Lever/Ashby досок плюс Workday и другие ATS. | Candidate source list полезен для дополнительной сверки US tech. Проверить фактический конфиг, лицензию и каждую компанию; регион узкий. |
| 40 | [jobseveryhour-job-listings](https://github.com/WPPlugins/jobseveryhour-job-listings) | GPLv2+ WordPress plugin, который читает кэшируемый внешний JobEveryHour API. | Это aggregator display/cache client, а не ATS/career-site scraper или employer-source catalog. Использовать только как внешний агрегатор после проверки API terms, свежести и источников. |
| 41 | [career-site-jobs](https://github.com/AnointedxWolf/career-site-jobs) | Тонкая обёртка для hosted Apify actor `trap_check~career-site-jobs`; скрейпер находится у внешнего провайдера. | Не переносимый local scraper. Возможен только как платная внешняя зависимость после проверки API, цены, условий и прав; сейчас не подключать. |
| 42 | [all-jobs-scraper](https://github.com/voidd0/all-jobs-scraper) | Скрипты вызывают Apify actor и сохраняют CSV/JSON; извлечение выполняет actor. | Wrapper можно не интегрировать, пока не решено использовать платный сервис. Нет собственного source discovery корпуса. |
| 43 | [RoleRadar](https://github.com/BhumikaSigadapu3/RoleRadar) | Resume/job matching, enrichment и export scoring artifacts; company source discovery не видно. | Не помогает наполнить company/source registry. Могут пригодиться идеи ranking, но это вне текущего приоритета. |
| 44 | [2027-New-Grad-Jobs](https://github.com/ApplyGuy/2027-New-Grad-Jobs) | CC BY 4.0 feed: checkout содержит 199 вакансий от 127 labels; 143 postings указывают на поддерживаемые ATS endpoints, часть direct board links уже есть в production/lead manifest. | Пять новых board URLs записаны только как unverified candidates с attribution, `listingUrl` и posted date; 89 board rows не дублировались. Date/posted fields не заменяют текущую live-проверку и полный профиль компании. |
| 45 | [youxai-mcp](https://github.com/Ar5en1c/youxai-mcp) | Hosted MCP с employer-live get_job и account-bound matching/application status tools. | Нет открытого company roster; не подключать ради импорта. Внешний сервис и аккаунтные данные создают отдельные privacy/terms границы. |
| 46 | [job-application-agent](https://github.com/anurudhvarma/job-application-agent) | Human-in-loop autofill, generic field mapping, ATS notes (Workday, Phenom, Avature); останавливается до Submit. | Возможный источник generic формовых инструкций/названий вопросов для вторичной задачи. Не копировать персональные ответы/профили; сначала проверить лицензию и фактическую применимость. |
| 47 | [career-site-jobs-live](https://github.com/Apitory/career-site-jobs-live) | Описание и wrapper к Apify actor для запроса live listings по company/ATS input. | Не отдельная реализация scraper; те же вопросы цены, API terms и происхождения данных, что у #41–42. |
| 48 | [job-radar](https://github.com/souravkumar27/job-radar) | Часовой MBA-focused watchlist: ATS careers sources плюс LinkedIn public feed и email alerts; дедуплицирует источники. | ATS employer config можно исследовать как lead set. LinkedIn/email-маршруты из сбора исключить; каждая company row нуждается в профиле B614. |
| 49 | [OpenRecruit](https://github.com/clawnify/OpenRecruit) | Шаблон employer-owned ATS/careers-site и pipeline, с emphasis на проверяемых доказательствах для hiring decisions. | Не vacancy-source collector. Может подсказать принципы доказательности для вторичных внутренних инструкций; данных о работодателях нет. |
| 50 | [CareerFlow](https://github.com/kontosk1yqqez/careerflow) | Кандидатский tracker/registration API; поиск и пул работодателей не обнаружены. | Практически не относится к source discovery; нечего переносить в текущей задаче. |
| 51 | [ats-jobs-hiring-intel-mcp](https://github.com/yun87457-web/ats-jobs-hiring-intel-mcp) | Hosted API/MCP и Apify/RapidAPI варианты для 6 ATS; заявлены freshness buckets, fingerprints и truncation metadata. | Использовать как чек-лист оценки свежести/пагинации своих адаптеров, не как доверенный импорт. До внешнего вызова потребуются review условий, расходов и источника данных. Hosted сервис не вызывался. |
| 52 | [jobven-job-postings](https://github.com/poliha/jobven-job-postings) | CC BY 4.0 отчёты с агрегатами по доле вакансий с оплатой, work arrangement, индустрии и навыкам; README отделяет агрегаты от сырых записей, которые регулируются API terms. | Возможен внешний benchmark для будущего market report с атрибуцией. Не источник company rows или вакансий; сырые данные нельзя считать доступными по CC BY. |

## Дополнительные материалы: что выглядит полезным

1. **ATS-провайдеры и инструкции для заполнения форм.** `openings-mcp`, `daily-jobs`, `vani`, `job-alert`, `JobNavigator`, `RoleRadar` и `job-application-agent` содержат адаптеры, тестовые fixtures или сведения о полях порталов. Предлагаю сначала сравнить список провайдеров с нашими коннекторами, а в OpenQareer переносить только реально отсутствующий public source adapter и только после лицензии/ToS review.
2. **Интервью и навыки.** `AI Engineering Field Guide` содержит интервью-вопросы и анализ вакансий; `ai-job-search`, `career-ops-ayman` и `Morrow` описывают карьерные workflow. Это не универсальные или официальные ответы работодателей. Можно использовать для отдельного анализа вопросов/тем после проверки источников, дат и лицензии.
3. **Контакты работодателей.** `openradar` и `AutoJob` упоминают поиск контактов; `outreach-hub` — CRM/Gmail. Контакты конкретных рекрутеров — персональные данные третьих лиц. Их массовый импорт в OpenQareer не предлагаю. Возможность хранить только публичный общий hiring email потребует отдельного точного scope, provenance и retention decision.
4. **Автоотклик.** Несколько проектов заполняют/отправляют формы. Это не требуется для текущей задачи наполнения employer/source registry. Изучать можно generic field labels с фиктивными fixtures, без переноса личных ответов и без автоматического Submit.

## Дальнейшие шаги

1. Выбрать разрешённые внешние corpora: в первую очередь `daily-jobs`; отдельно решить судьбу каталога `job-board-directory` без явной лицензии, `saturn-crawler` с неясной provenance и AGPL seeder CareerAgent.
2. Собрать локальный candidate union и сопоставить с `employer-boards.ndjson`, текущим профилем `company_directory` и `company_placement`; разделить «новая компания», «существующая компания / найден ещё один канал», «дубликат/сомнительное имя», «неразрешённый источник». Этот шаг сам по себе ещё не должен активировать polling.
3. Для каждого кандидата привязать board к официальному домену/карьерной странице, проверить ATS через его публичный endpoint и получить обязательные поля B614 из первичных источников. Сохранить evidence и unresolved причины.
4. Для уже известных работодателей искать дополнительные public channels и проверять, что они реально ведут на вакансии именно этого работодателя. Кандидатская ссылка переходит в рабочий placement только после review и проверки актуальной source механики.
5. Импортировать небольшими compare-and-set партиями; после каждого пакета сверять полный ожидаемый diff и счётчики. Автономный сбор включать отдельно и лишь для прошедших проверку источников.

## Ход выполнения после владельческого уточнения

Владелец уточнил, что ожидает фактического наполнения справочника и глубокого чтения кода репозиториев, а не только предварительного отчёта. Поэтому кандидатные данные из двух MIT-репозиториев (`daily-jobs`, `openings-mcp`) сверены с production по board ID, компании и связям размещений.

На production 2026-12-04 создана неактивная очередь для проверки:

- 4 649 новых строк `company_directory` со статусом `dormant`, без ATS-пары и LinkedIn-профиля;
- 8 129 ссылок-кандидатов в `company_placement` с типом `ats_candidate`, `source_id = NULL`, `health = candidate`; 4 675 относятся к новым компаниям, 3 449 имеют только предположительную связь с уже известной компанией по нормализованному имени, ещё 5 взяты из CC BY 4.0 direct-listing feed Apply Guy;
- 33 440 board-связок не дублировались, потому что уже были распознаны через профиль компании или `company_placement`; прямые careers URL тоже пропущены;
- 39 Workday строк используют tenant, для которого уже есть общий source ID. Они остаются только кандидатами: модель source ID пока не различает несколько site-путей одного tenant.

Каждая новая строка хранит ссылку ATS и provenance репозитория/ревизии/файла. Обязательные поля B614 остаются пустыми; профили dormant, кандидатные ссылки не имеют source ID и не поступают в сборщик. Кандидаты нельзя активировать до подтверждения работодателя и полного профиля из первичных источников.

Кодовая проверка всех 52 репозиториев завершена. Массово использованы только каталоги с ясной лицензией (MIT и CC BY 4.0); списки без лицензии, с AGPL/NC/FSL ограничениями, сомнительной provenance или с пользовательскими данными сохранены только как анализ/отвергнутые leads.

### Проверенный источник существующей компании

Для Infobip официальная [страница карьеры](https://www.infobip.com/careers) ведёт на Workday tenant `infobip.wd3.myworkdayjobs.com`; карточки вакансий показывают сайт `InfobipCareers`. Публичный Workday CXS API на `https://infobip.wd3.myworkdayjobs.com/wday/cxs/infobip/InfobipCareers/jobs` вернул `total=153` при read-only проверке 2026-12-05. В production уже есть `ats:workday:infobip/wd3/infobipcareers`, но он пока без `source_id` и привязан к активной строке `Infobip HR`; полная строка `Infobip` `infobip-cpaas` имеет недоказанные по B614 LinkedIn ID/гео/отрасль/группу доменов. Поэтому источник отмечен как реальная находка, но переназначение и включение в crawler отложено до исправления профиля и неоднозначной привязки.

### Свежий CC BY источник для entry-level

Из [2027-New-Grad-Jobs](https://github.com/ApplyGuy/2027-New-Grad-Jobs) (CC BY 4.0, snapshot `updatedAt=2026-12-04T21:20:13Z`) проверены 199 вакансий. 94 поддерживаемые ATS board URL уже были в production или candidate manifest; 5 новых board URL записаны как `ats_candidate` с `listingUrl`, датой публикации и атрибуцией. Официальная страница ISN показывает активные роли, а Greenhouse board с названием ISN IGM показывает две вакансии; соотнесение перенесено в evidence как suggestion к существующей записи `isn-software`, а созданный мной дублирующий dormant placeholder удалён. Источник остаётся candidate, без source ID. Остальные 18 записей без tenant/board token по job URL не импортировались.

Дополнительные source-level проверки из существующих профилей:

- **Infobip:** официальный careers flow указывает на Workday tenant/site, а public CXS на 2026-12-04 вернул `total=153`. Однако production placement уже принадлежит `infobip-hr`, без source ID; вероятный корректный профиль `infobip-cpaas` неполон по B614 evidence. Автоматически переназначать или включать источник нельзя без отдельного audited решения и доказательства полного профиля.
- **Shield AI:** официальная страница careers links на Ashby board `jobs.ashbyhq.com/shield`; в production есть существующий `shield-ai` row без профиля. Текущий OpenQareer endpoint probe получил HTTP 200, но не распознал JSON payload, поэтому кандидат остался неактивным; в evidence указаны компания, официальный URL и обязательные недостающие поля.

Независимая read-only сверка candidate import подтвердила 4 649 dormant external rows и 8 129 `ats_candidate` placements, все с `source_id=NULL`; нарушений статуса/ATS-полей у dormant rows нет. Кандидатные записи не попадают в crawler: `readDirectoryCompanies()` выбирает только `status='active'`, а `readRolloutPlacementBoards()` выбирает только `type='ats'`. В 3 454 existing-company hints фактическая `company_key` остаётся `NULL`; совпадение названия сохранено только как suggestion evidence.

Есть 39 Workday tenant-level source ID collisions: существующий polling source использует `ats-workday-{tenant}`, тогда как кандидат содержит `tenant/wdN/site`. Эти кандидаты не должны получать такой source ID автоматически: иначе отдельный Workday site может слиться с уже существующим или приписать вакансии неверной компании. Один Ashby slug `Superhuman%20Platform%20Inc` также помечен как требующий нормализации/проверки source ID; он не активирован.

## Кодовые файлы, проверенные по каждому репозиторию

Это индекс фактически просмотренных файлов и того, что они подтверждают. «Кандидат» означает лид для дальнейшей проверки, а не пригодный к активации ATS source.

| № | Репозиторий | Файлы/код, просмотренные в глубину | Результат проверки |
|---:|---|---|---|
| 1 | [JobNavigator](https://github.com/vesaias/JobNavigator) | `backend/scraper/ats/{__init__,ashby,generic,greenhouse,lever,oracle_hcm,phenom,rippling,smartrecruiters,talentbrew,workday}.py`; `backend/scraper/sources/{company_pages,freehire,jobspy,linkedin_personal}.py`; `backend/scraper/targets.py`; `_shared/{still_open,job_boards}.py`; `LICENSE` | Есть реальные API parsers и состояния open/closed/unknown, но общего employer catalog нет. LinkedIn `/jobs/collections/recommended` и `/top-applicant` требуют личную cookie-сессию/Voyager, не расширяют публичный company-post сбор. Сравнить adapter/liveness методы; user targets, private session, Apify и apply не импортировать. MIT с атрибуцией. |
| 2 | [openradar](https://github.com/MikhailSagalaev/openradar) | `src/sources/ats-companies.ts`, `src/sources/ats.ts`, `src/core/source-health.ts`, `scripts/verify-ats-boards.mjs`, `docs/SOURCES_COVERAGE.md`, `docs/SOURCES_ROBOTS.md`, `LICENSE` | 1 399 ATS name/slug лидов; verifier отделяет live/empty/dead/blocked/error и ставит pacing. Нет per-row полного профиля и dated evidence. AGPL-3.0: не копировать код/каталог без legal решения; кандидатов можно только независимо проверить. |
| 3 | [jobadabra-benchmarks](https://github.com/jobadabra/jobadabra-benchmarks) | `README.md`, `QA.md`, `forms.json`, `forms-fresh.json`, `judge-cases.json`, результаты | 12 ATS-форм в работе, метрики на 5 формах и 0 реальных отправок. QA-подход слабой выборки; нет LICENSE, формовые payload/candidate examples не переносить. |
| 4 | [vani](https://github.com/bharathvbcr/vani) | `internal/sources/boardurl.go`, `internal/sources/{ashby,greenhouse,lever,workday,...}`, `cmd/vani/boards.go`, fixtures, `docs/LEGAL.md`, `NOTICE`, `LICENSE` | Нет общего company pool; корректно валидирует vendor host/tenant, pacing/cooldown и 429. PolyForm Noncommercial: нельзя брать код для коммерческого OpenQareer без отдельного разрешения. |
| 5 | [daily-jobs](https://github.com/Code-Tomato/daily-jobs) | `skills/find-jobs/scripts/{ats.py,jobs.py,probe.py,detect_ats.py,companies.json,companies-found.json}`, `skills/find-jobs/scripts/adapters/*.py`, `references/scraping.md`, `README.md`, `LICENSE` | 21 102 found + 1 054 curated rows и 44 семейства скрейперов. Found list: Common Crawl/name guesses + upstream API check, но нет corporate site/careers URL и полного профиля. MIT; использованы только source leads, не descriptions. |
| 6 | [career-ops-ayman](https://github.com/aymanapatel/career-ops-ayman) | `DATA_CONTRACT.md`, `discover-ats.mjs`, `scan-ats-full.mjs`, `verify-ats.mjs`, `docs/SUPPORTED_JOB_BOARDS.md`, `plugins-registry/startup-boards.json`, `prompts_lists/dream_companies.csv`, `contacts.mjs` | Preview-first 11-provider board discovery, URL/Workday input requirements и live-posting check — хорошая методика; собственного employer pool нет. Контакты и user profile не копировать. MIT code. |
| 7 | [Job_Automation](https://github.com/OzSpidey/Job_Automation) | `json/workday_companies.json`, `json/oracle_companies.json`, `json/rippling_companies.json`, `json/smartrecruiters_companies.json`, `linkedin_nologin_scraper.py`, `opt-oz/config/{settings,universe}.yaml`, `README.md` | README называет scraper-файлы, которых нет в tracked snapshot. Workday/Oracle/Rippling конфиги — tokens без website, provenance или last verified; единственный Python scraper — LinkedIn guest. Без LICENSE; списки только leads, LinkedIn и user configs исключены. |
| 8 | [ai-job-search](https://github.com/shahtirthhh/ai-job-search) | `.claude/skills/job-scraper/SKILL.md`, `.agents/skills/{freehire-search,jobbank-search}/SKILL.md`, `tools/careers_emails.py`, `job_scraper/visa_companies.csv`, `LICENSE` | CSV на 341 company/search lead, много пустых website/country/work mode и aggregator/staffing noise. Verbatim HR email discovery требует robots allow и не угадывает адреса; это third-party PII, не сохранять без отдельного privacy scope. |
| 9 | [JobPulse-ai-scanner](https://github.com/idanlasry/JobPulse-ai-scanner) | `engine/{listener,brain,checker}.py`, `scripts/eval_fetch.py`, `config/groups.txt`, `config/portfolio.txt`; Telethon account session, up to 50 channel messages, 2 s pause, stores sender IDs. | Telegram groups + candidate-specific scoring, без работодателей/ATS. Никакого group message, account session, sender ID, portfolio или evaluation payload в OpenQareer. Нет LICENSE. |
| 10 | [job-alert](https://github.com/zohoMatt/job-alert) | `data/companies.json`, `src/providers/{registry,greenhouse,lever,ashby,workday,rippling,workable,eightfold}.ts`, `src/core/http.ts`, `src/companies/add-manual.ts` | 61 user-added Notion rows; board API validates token on add, но нет company site/last verification, LICENSE отсутствует. Только lead hints; код/данные не копировались. |
| 11 | [job-board-directory](https://github.com/kalebconfer-sys/job-board-directory) | `job-board-directory.{csv,json}`, `board-hygiene.csv`, `sample/{README.md,boards-completeness.csv,change-events-sample.csv}`, `README.md` | Публичные API-checked ATS board URLs и полезная методика полноты/проверок; company поле часто slug. Количество расходится; LICENSE нет, поэтому не bulk-imported. |
| 12 | [Job-watcher](https://github.com/gabjew90/Job-watcher) | `src/discovery.py`, `src/sources/ats_boards.py`, `config.json`, `README.md` | Greenhouse response name match и Ashby/Lever ≥2 title matches уменьшают slug guessing; узкий datacenter-energy lead set без лицензии. Личные документы не открывались и не копировались. |
| 13 | [DreamTrack](https://github.com/MatLBS/DreamTrack) | `ai-watch-service/src/ai_watch/fetch.py`, `ai-watch-service/evals/dataset.json`, `README.md` | Fetcher использует недокументированный HiringCafe endpoint; eval содержит реальные вакансии/профили. Не использовать как crawler или dataset; LICENSE нет. |
| 14 | [AI Engineering Field Guide](https://github.com/auspicie/ai-engineering-field-guide) | `interview/data/README.md`, `interview/01-interview-process.md`, `interview/02-questions.md`, `interview/data/sources/*` | 1 765 JDs и интервью/take-home источники, часть из форумов/анекдотов и старых материалов; no LICENSE. Только исследовательские leads с source/date, не копировать вопросы/JDs verbatim. |
| 15 | [jobadabra](https://github.com/jobadabra/jobadabra) | `config/sources.json` (empty), `config/scout_seeds.json` (empty), `src/sources/{ats,ats_conditional,ats_eightfold,ats_oracle,ats_phenom,ats_sites,ats_slugs}.py`, tests, `LICENSE.md` | Есть API parsers/pacing/ETag, но конфиги пусты; общего employer pool нет. FSL-1.1-ALv2 Competing Use ограничение, похожий коммерческий продукт, значит код не переносить без разрешения. |
| 16 | [job-hunter-bot](https://github.com/ayal1206-hub/job-hunter-bot) | `config.yaml`, `jobbot/sources.py`, `README.md`, `docs/jobs.json`, `data/facts.json` | 17 GH + 16 Comeet Израиль leads без company URL/current check. 64 personalized jobs/facts — user-only data; исключены. No LICENSE. |
| 17 | [job_tracker](https://github.com/loxsmoke/job_tracker) | `.claude/skills/onboard-companies/SKILL.md`, `job_crawler.py`, `tracker/management/commands/{import_companies,scrape_custom_careers,fetch_preferred_companies}.py` | Wayback CDX, 1 req/sec, ограниченные ATS; company name из slug и custom-page parser не доказывают identity. Нет LICENSE и общего pool. |
| 18 | [crypto-jobs-fyi/crawler](https://github.com/crypto-jobs-fyi/crawler) | `crypto_companies.json`, `companies.json`, `crypto_jobs.json`, `crypto_current_jobs.json`, `src/company_item.py`, `src/scrape_{ashbyhq,greenhouse}.py`, `docs/company-research.md`, `LICENSE` | Apache-2.0 code; niche lists 190/392 rows, current jobs lack fresh per-posting timestamps, some URLs generic. Used only conceptually; scraped vacancy data rights/provenance unclear. |
| 19 | [job-crawler](https://github.com/yatharthMogra/job-crawler) | `job_ingestion/data/companies.json`, `scripts/company_discovery.py`, `scripts/run_yc_directory_crawl.py`, `app/ingestion/company_enrichment/resolver.py`, discovery tests | 7 276 board-token rows across 18 platforms; no per-row official URL/last check. Discovery can probe Google/CSE/Common Crawl results. July snapshot, no LICENSE; leads only. |
| 20 | [resume-tailor](https://github.com/nateci/resume-tailor) | Publicly accessible `README.md` only | GitHub marks repo private/no license; personal résumé/output files deliberately not inspected. No shareable employer corpus. |
| 21 | [career-os](https://github.com/miklosp/career-os) | `lib/ats-registry.json`, `modes/_scan-sources.md`, `modes/_ats/greenhouse.md`, `modes/interview-prep.md`, `README.md` | 129 host/regex→handler hints, no per-row company evidence, no LICENSE. Personal candidate layer excluded; registry can inform lead verification only. |
| 22 | [ApplyFirst](https://github.com/kelly0921/ApplyFirst) | `data/monitoring-sources.json`, `workers/source-adapters.js`, `scripts/monitor-official-pages.mjs` | Four student-program demo records, not employer vacancies; live fetch and persistence are gated. No LICENSE; status text not imported. |
| 23 | [jobwatch](https://github.com/Alanhsiu/jobwatch) | `companies.json`, `jobwatch.py`, `README.md` | 144 chosen names filtered from Simplify new-grad feed; no direct employer URL/ATS. No LICENSE; names only leads. |
| 24 | [speedyapply-ext](https://github.com/DevanshKalra-ai/speedyapply-ext) | `content/{detector,field-mapper}.js`, `content/portals/{greenhouse,ashby}.js`, `README.md` | Form field detection only, no source discovery. EEO/DOB/profile autofill makes it sensitive; no LICENSE, no code/questions copied. |
| 25 | [ai-jobhunter](https://github.com/TomasJank/ai-jobhunter) | `scraper/sources.default.json`, `scraper/sources/ats.js`, `scraper/sources/{amazon,apple,google,ibm}.js`, `scraper/lib.js`, `scraper/README.md` | 15 user search sources, public ATS/custom company adapters, no broad employer catalog. No LICENSE; source helper lacks clear timeout/backoff. |
| 26 | [saturn-crawler](https://github.com/mn3265-commits/saturn-crawler) | `data/{crawled-boards,crawl-seeds,nyc-startup-boards,yc-companies,target-boards}.json`, `scripts/{board-name,career-crawl}.mjs`, workflow | 22 940 sites, 3 117 found statuses/3 282 placements but bad tokens and cross-company links; private/external `sponsorpath` source-of-truth and newsletter/Gmail seeds, no LICENSE. Not imported. |
| 27 | [career-opportunities](https://github.com/thecoralstash-sketch/career-opportunities) | `catalogue.json`, `index.html`, `hackathons.html` | 526 static jobs; source timestamp Nov 8 despite later shell timestamp, LinkedIn links, no LICENSE or scraper. Not a company source pool. |
| 28 | [hirememaybe](https://github.com/vderunov/hirememaybe) | `src/sources.ts`, `src/lib/validate.ts`, `src/criteria.ts`, tests, `SECURITY.md`, MIT LICENSE | Djinni/DOU/Solana Jobs + user URLs via bounded browser/AI search; no employer catalog or native ATS parser. Reusable concept only. |
| 29 | [RoleRadar](https://github.com/swanidhi/role-radar) | `config/target_companies.yaml`, `src/scraper/company_careers/{registry,scanner,models,coverage_report}.py`, `adapters/greenhouse.py` and custom company adapters, tests | ~30 employer names/tokens with coverage/error states, but company name is trusted from config and not checked against board identity. GPL-3.0; LinkedIn path excluded. |
| 30 | [AutoJob](https://github.com/feritzcan2/AutoJob) | `app/sources/{source-search,collectors,browser-check,scan}.mjs`, `app/records/{listing-reader,job-urls}.mjs`, `app/site-extensions/*`, tests, `THIRD_PARTY_NOTICES.md` | No shared company registry; source is per-user. API/browser collectors, retries and site readiness differ; contact/LinkedIn/apply behavior excluded. GPL-3.0-or-later/commercial and third-party review required. |
| 31 | [job_ftch](https://github.com/letya999/job_ftch) | `config/sources.schema.json`, `job_ftch/config/site_parsers.yaml`, `job_ftch/application/public_source_registry.py`, `domain/browser_capability_inventory.py`, fixtures/SECURITY | Evidence-bearing typed pipeline and maturity states; no company list. AGPL-3.0-only; pattern only unless license decision. |
| 32 | [career-agent](https://github.com/koteshrv/career-agent) | `seeder/providers-enumerated.json`, `providers-seeded.json`, `providers-seeded-review.json`, `seeder/scripts/{probe_boards,emit_seeded,seed_lists}.py`, seeder LICENSE | 58 252 seeded rows, but enumerated 2 595 is less noisy; board probes sometimes confirm shape rather than employer identity, names can be hostnames/aggregators. Seeder AGPL-3.0; excluded from import. |
| 33 | [Morrow](https://github.com/GuptaSoujanya/Morrow) | `common/interview_practice.py` содержит 180 full-stack и 180 system-design Q&A/follow-up записей; это преимущественно учебные пары за 90 дней, не готовые интервью-вопросы. 24 React Q&A: 16 базовых и 8 по новым возможностям; commit `8f40bbe0d2a8e14a20c437e5d0be4ef01b87b095`. | Root MIT; React subset отдельно атрибутирован MIT `sudheerj/reactjs-interview-questions`. Тематические дубли: API, SQL/transactions, React state/rendering, testing, security, queues, CI/CD и observability. Возможные additions: rate-limit fairness, search-index freshness, retention/deletion cases для Solutions Architect; React keys, controlled forms, reconciliation и portals для Frontend/Full Stack. Порог role-level evidence пройден у текущих ролей, но эти topic IDs требуют отдельного свежего замера и editorial review. Отдельный курс и AI/ML slug владелец не запрашивает. Exclude candidate answers/application CSV/LinkedIn/outreach data. |
| 34 | [openings-mcp](https://github.com/amikai/openings-mcp) | `internal/provider/*/companies.yaml`, `internal/ats/{registry,workday,greenhouse,...}.go`, `.agents/skills/{discover-companies,verify-companies}/SKILL.md`, CI tests, MIT LICENSE | 41 703 static board/company mappings across 23 provider rosters. Name/slug does not prove corporate link, no per-row live timestamp/website. Used as lead corpus after production dedupe; no hosted MCP call. |
| 35 | [companies-hiring-now](https://github.com/prostyropor-star/companies-hiring-now) | `companies-using-{greenhouse,lever,ashby,smartrecruiters,personio,recruitee,breezy-hr,rippling,teamtailor,gem}.html`, `ats.html`, README | Ten HTML pages with top 100 company board URLs/open count; 34k+ wider list advertised for sale, no license, no crawl evidence. Used as discovery leads only, not copied. |
| 36 | [JobPilot](https://github.com/Srishh24/jobpilot) | `collector/config.yaml`, `collector/collect.py`, `app/sources.py`, `README.md` | 68 configs across ATS incl India; HTTP/schema success counts as OK even with zero postings; no official employer cross-check. No root LICENSE; not bulk-imported. |
| 37 | [outreach-hub](https://github.com/RupeshThori1603/outreach-hub) | `config/sources.yaml`, `backend/app/collectors/{base,careers}.py`, sources router, fixtures | Source probes GH/Lever/Ashby/SmartRecruiters/Workable, trusts input label and response shape. No LICENSE. Contact/Gmail runtime data excluded. |
| 38 | [jobo-sheets](https://github.com/JoboAI/jobo-sheets) | `src/Code.ts`, `src/Code.test.ts`, README, MIT LICENSE | Client to authenticated Jobo API, no scraper/company roster. No external API or credentials used. |
| 39 | [applypilot](https://github.com/chinmaymprashanth/applypilot) | README, `jobagent/search/simplify.py`, board detection and search modules | No static employer roster; derives ATS from external Simplify new-grad feed and title match. US/entry-level, no LICENSE; no bulk data copied. |
| 40 | [jobseveryhour-job-listings](https://github.com/WPPlugins/jobseveryhour-job-listings) | `readme.txt`, `includes/class-jehjl-api.php`, `class-jehjl-data.php`, `class-jehjl-settings.php` | GPLv2+ WordPress display/cache plugin over hosted aggregator API, not a crawler. One-hour cache/stale fallback; no employer direct source registry. |
| 41 | [career-site-jobs](https://github.com/AnointedxWolf/career-site-jobs) | `README.md`, `config.mjs`, `data/competitors.json`, static site | No parser/scraper code; delegates to paid Apify actor. No LICENSE. Not integrated. |
| 42 | [all-jobs-scraper](https://github.com/voidd0/all-jobs-scraper) | `run.py`, `input.json`, `examples/sample-output.json`, `README.md`, MIT LICENSE | Wrapper only; actor does scraping. No employer pool. No external actor called. |
| 43 | [RoleRadar](https://github.com/BhumikaSigadapu3/RoleRadar) | `data_pipeline/ingestion/{ats_detection,source_loader}.py`, ATS URL tests, README, MIT LICENSE | URL→ATS detection and source failure logging, but no employer catalog and endpoint response shape is not company identity proof. Pattern only. |
| 44 | [2027-New-Grad-Jobs](https://github.com/ApplyGuy/2027-New-Grad-Jobs) | `data/new-grad-jobs.json`, README, CC BY 4.0 LICENSE | 199 current feed rows / 127 labels in the fetched revision; 94 supported direct ATS boards overlap production/candidate data, 5 new board leads imported with attribution. Listings’ posted dates are not independent liveness proof. |
| 45 | [youxai-mcp](https://github.com/Ar5en1c/youxai-mcp) | README, `mcp.json`, `server.json`, MIT LICENSE | This checkout has no scraper or fixed company data; hosted API/account tools only. Not called. |
| 46 | [job-application-agent](https://github.com/anurudhvarma/job-application-agent) | `.claude/skills/job-apply/forms/{README,workday,koch,pwc,disney}.md`, `examples/answer_bank.example.md`, `.gitignore`, README | Human-in-loop form mechanics mixed with real candidate-specific choices/application details; no LICENSE. Sensitive answers not imported; generic mechanics need separate rights review. |
| 47 | [career-site-jobs-live](https://github.com/Apitory/career-site-jobs-live) | README, `sample-output.json` | No actor implementation; one stale Stripe Greenhouse sample, paid Apify endpoint. No LICENSE. |
| 48 | [job-radar](https://github.com/souravkumar27/job-radar) | `config.yaml`, `radar.py`, `tests/test_offline.py`, `data/jobs.db`, README | India MBA watchlist, ATS parsers plus LinkedIn/email; test suite mocked. No LICENSE; no employer source ownership check. No profile/contact data reused. |
| 49 | [OpenRecruit](https://github.com/clawnify/OpenRecruit) | `src/server/job-posting.ts`, `routes/{jobs,public}.ts`, `evidence.ts`, `seed.sql`, tests, MIT LICENSE | Employer ATS/public careers publisher, not crawler; synthetic Northwind seeds. Evidence quote-check pattern only. |
| 50 | [CareerFlow](https://github.com/kontosk1yqqez/careerflow) | `web/app.js`, `server/{index,db,mailer}.js`, README | Candidate tracker/account application, no collectors/company source records; no LICENSE. User data not used. |
| 51 | [ats-jobs-hiring-intel-mcp](https://github.com/yun87457-web/ats-jobs-hiring-intel-mcp) | README, API/MCP description and Apify/RapidAPI paths | Hosted/paid API, not an open company corpus; no hosted request made. Freshness/truncation fields may inform a later internal check. |
| 52 | [jobven-job-postings](https://github.com/poliha/jobven-job-postings) | `README.md`, methodology, CC BY 4.0 monthly aggregate CSVs | Company names and raw postings absent; only shares by pay/work-mode/industry/platform. Possible market-report benchmark with attribution, not an employer lead list. |

## Applied from `daily-jobs` · 2026-12-05

The MIT repository at commit `58a88b15ac3d6bbc139d72cd8269fe4825e6fe1f` contains
Gem's GraphQL list/detail adapter in
`skills/find-jobs/scripts/adapters/eightfold_phenom_gem.py` and Rippling's
JSON list/detail adapter in `skills/find-jobs/scripts/ats.py`. The Gem endpoint
is undocumented; the owner explicitly chose to connect this public endpoint
with pauses and request limits. The imported candidate set included 835 Gem
and 1,532 Rippling board leads.

- Measured `jobs.gem.com/robots.txt` and `api.rippling.com/robots.txt`: HTTP 404.
  The OpenQareer robots evaluator treats these as no published restrictions and
  still checks the exact endpoint before each source poll.
- A read-only Gem GraphQL request for board `retool` returned HTTP 200, 26 list
  entries, and a detail response with description and publication timestamp.
- Rippling slug `rippling` returned HTTP 200 with an unreadable/empty payload, so
  it remains an unverified lead. The concrete curated board `boom-supersonic`
  returned an HTTP 200 JSON array with 27 postings and fields `uuid`, `name`,
  `department`, `url`, and `workLocation`; a detail request returned
  `description` and `createdOn`.
- Added Gem and Rippling to the ATS adapters, company career-URL recognition,
  source liveness classification, and verified-import provider allowlist. Both
  read the complete current list and request detail for at most 25 stable board
  IDs per pass. Requests per provider are serialized with a one-second minimum
  gap; 429 pauses use `Retry-After` (60 seconds when absent); both poll at
  12-hour intervals. MIT attribution is in `NOTICE`.
- B643-9 link discovery now recognizes Gem and Rippling links. For these two
  providers it records evidence but defers placement until the seven profile
  fields and the importer-written `verifiedImport` evidence are present.

### Production candidate import · 2026-12-05

The production run was `observedAt=2026-12-05T02:10:18.106Z` and used the
compare-and-set importer `scripts/import-external-repo-ats-candidates.mjs`.
It deduplicated against current company names and `company_placement` rows before
writing:

- 1,438 repo boards already had a Freehire `ats` placement (258 Gem, 1,180
  Rippling). Their evidence now records the daily-jobs source and board URL;
  company ownership, the `url` column, and `source_id` were preserved. The repo
  company label matched the existing directory name on 1,146 rows and differed
  on 292; no owner was reassigned.
- 940 new leads became `ats_candidate` placements (582 Gem, 358 Rippling), all
  with `source_id=NULL`, `health='candidate'`, and priority 99.
- 529 new company rows were added as `dormant`; 530 candidate placements point
  to those rows because one new employer had two ATS boards. Seven profile fields
  and ATS activation fields remain null.
- 404 candidates with one exact normalized company-name match and 6 ambiguous
  names remain unassigned; their suggested keys are evidence only. The other
  530 candidate rows link to 529 new dormant company rows.
- Post-write read-only verification found 582 Gem and 358 Rippling candidates,
  all still source-free and candidate-health; all 529 new directory rows remain
  dormant with profile fields null. There are still zero active Gem/Rippling ATS
  source IDs. At `2026-12-05T02:15:37.887Z`, the directory contained 623,564
  active and 5,188 dormant rows; the live active count also changes independently
  through other workers.

### Primary source links added to existing companies

Исторический production snapshot этого раздела — 2026-12-05 03:03–03:16 UTC.
Следующее решение владельца заменило полный профиль на source-specific gate:
пустые geo, industry, domain group или LinkedIn ID не блокируют ATS, если
связь «официальная careers-страница → точная доска» и live source evidence
подтверждены. Формулировки ниже обновлены с учётом этого решения.

- **Retool (`company_key=retool`):** the official [careers page](https://retool.com/careers)
  links applications to Gem; an official [role page](https://retool.com/careers/software-engineer-resources--engineering--san-francisco-united-states)
  says “Apply on Gem”. The public `retool` board returned 26 postings. Its existing
  `ats:gem:retool` placement now has `url=https://jobs.gem.com/retool` and
  first-party evidence; company evidence now records `gem:retool`. `source_id`
  remains NULL in the historical snapshot. The LinkedIn vanity page is confirmed,
  but its numeric organization ID remains unresolved; this does not block the
  source-specific ATS activation path.
- **Boom Supersonic (`company_key=boom-supersonic`):** the official
  [careers page](https://boomsupersonic.com/careers) links the internship role to
  this [Rippling posting](https://ats.rippling.com/boom-supersonic/jobs/4053f749-3d30-4d71-a64c-5fa79e162bbf).
  The public `boom-supersonic` board returned 27 postings. Its existing
  `ats:rippling:boom-supersonic` placement now has
  `url=https://ats.rippling.com/boom-supersonic/jobs` and first-party evidence;
  `source_id` remains NULL in the historical snapshot. Its empty profile does not
  block a source-specific verified import.
- **Netwrix (`company_key=netwrix`):** the official [careers page](https://netwrix.com/en/careers/)
  links “See all open positions” to the localized [Rippling board](https://ats.rippling.com/en-GB/netwrix-corporation/jobs?page=0),
  which lists current roles across multiple countries. The existing
  `ats:rippling:netwrix-corporation` placement now carries that exact URL and
  evidence; `company_directory.evidence.ats` was corrected from “no ATS linked”.
  `ats_provider`, `ats_slug`, and `source_id` remain unset in the historical
  snapshot. B621 did resolve LinkedIn ID `455932` from the exact
  official-site-linked slug and guest job view; the stale field evidence was
  corrected. The source-specific importer records the exact company-board
  evidence; remaining company profile fields are enriched separately.
- **ZEDEDA (`company_key=zededa`):** the official [careers page](https://zededa.com/company/careers/)
  links two jobs to Rippling; the [Office Manager posting](https://ats.rippling.com/zededa/jobs/50bce6ac-901e-471c-bce0-6f7e1479fd3f)
  identifies ZEDEDA. Its existing `ats:rippling:zededa` placement now has
  `url=https://ats.rippling.com/zededa/jobs`; company evidence records the source
  and B621 ID `18308090`. `source_id` and directory ATS fields remain unset in
  the historical snapshot; the source-specific importer no longer waits for all
  profile fields.

No company source was activated at that snapshot. The four verified URLs live
in `company_placement`; the registered worker will poll them after
source-specific `verifiedImport` evidence is applied and the adapter release
reaches production. A
separate read-only check at `2026-12-05T03:03:33.799Z` confirmed all four links,
all 940 Gem/Rippling candidates still source-free, and zero active Gem/Rippling
source IDs.
- The verified-source importer now replaces field-level evidence alongside the
  profile values and preserves a matching B621 `how`/`checkedAt` trail. This
  fixes the reviewed Netwrix manifest’s stale-evidence risk; the manifest was
  not applied.
- The independent B614 reviewer accepted the updated Netwrix evidence package:
  `Global; 20+ countries` is supported by Netwrix’s official statement, the
  Rippling ownership link is official, and B621 verifies ID `455932`. This full
  profile package remains separate from source activation; the source-specific
  batch uses the official page-to-board link without waiting for all seven fields.
- A later read-only production check at `2026-12-05T03:16:55.569Z` counted 9,069
  total `ats_candidate` rows across all providers, all with `source_id=NULL` and
  `health='candidate'`; 5,188 company rows are dormant and active Gem/Rippling
  source IDs remain zero at that timestamp. Do not treat this as current
  production state; no production write has happened in this continuation.
- Release state: adapter changes are in isolated branch
  `codex/repos-source-activation-20261205`, based on `origin/main` SHA
  `0bab17b37df726b8de18e6aef24979cb13c89817`. Commit `316d7fb10` is in draft
  PR #1496; the branch has not been merged or deployed.
- Verification: `npm run typecheck`, targeted ESLint, `npx prettier --check`,
  and `git diff --check` passed after installing the locked dependencies with
  `npm ci --prefer-offline --no-audit --no-fund`. `node --check` and targeted
  ESLint/Prettier checks also passed for the candidate importer. No tests were
  run. The adapter code is local and has not been deployed.
