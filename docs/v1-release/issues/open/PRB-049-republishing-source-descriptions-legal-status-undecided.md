### PRB-049 · Правовой статус публикации описаний вакансий источников целиком не решён · `P2` · `Problem`

- **Type / Status:** Problem · Identified
- **Impact / Urgency:** High / Medium
- **Service / component:** публичный каталог /vacancies, источники в server/vacancies/*
- **Discovered:** 2026-10-05 by Claude Code (CPO), during the organic-growth and AEO audit
- **Symptom:** Каталог публикует полный текст описаний с Himalayas, ATS-досок и других источников, кроме ссылки на источник. Условия источников и право на такую публикацию не зафиксированы по каждому источнику; расширение sitemap умножит масштаб.
- **Reproduce:** Открыть любую вакансию: в теле полный текст источника («Originally posted on Himalayas»).
- **Root cause:** Политика источников для публичного показа не записана.
- **Workaround:** Не расширять sitemap (PRB-046) до решения.
- **Resolution / fix:** Решение `general-counsel-advisor` по каждому источнику: полный текст, выдержка или только ссылка; запись политики в `docs/agents/`.
- **Links:** PRB-046, PRB-047; audit [2026-10-05 organic growth](../../audits/2026-10-05-organic-growth-aeo/README.md)
