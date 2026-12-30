# Ночной журнал: сборка «Крыла» (31.12.2026, ~00:30–03:00)

## Итог одной строкой

MCP-сервер «Крыло» построен, собран, покрыт 34 тестами (все зелёные), проверен живьём
по настоящему stdio с обеих сторон (из WSL и с Windows через `wsl.exe`), закоммичен и запушен — 8 коммитов.

## Что построено

- **4 инструмента**: `ping`, `machine_status` (прокси/докер/диск/порты одним вызовом),
  `stacks` (list/status/up/down + **детект конфликтов портов** между стаками), `logs`
  (свежие ошибки: laravel-лог + docker compose logs, фильтры по уровню и подстроке).
- **Реестр `stacks.json`**: все 14 raan_* проектов с портами, health-url, типом приложения и путём к логам.
- **Генератор реестра** `npm run registry:gen` (`scripts/gen-registry.mjs`) — сканирует
  `/home/username/work/raan_*` и выводит stacks.json из диска; воспроизводим байт-в-байт.
- **Тесты** (vitest, 34): юниты утилит, мок-тесты compose-парсинга, e2e через in-memory
  transport SDK и **реальный stdio** с рукописным JSON-RPC-клиентом.
- **README** (EN, для резюме), **.mcp.json** для подключения Claude Code проектом.
- Безопасность: `down` никогда не делает `-v` (тома не сносятся), каждое up/down пишется в `logs/actions.log`.

## Как подключить (утром, одна команда)

```bash
claude mcp add wing -- wsl.exe -d ubuntu -- node /home/username/work/another/mcp_server/dist/index.js
```

или просто открыть сессию Claude Code в папке проекта — там лежит `.mcp.json`, приложение
предложит одобрить сервер «wing». Внутри WSL команда та же без `wsl.exe -d ubuntu --`.

## Проверено живьём (факты)

- 34/34 тестов, чистая сборка с нуля (`rm -rf dist && tsc`) — без ошибок.
- Живой JSON-RPC по stdio: initialize → tools/list (4 инструмента) → ping → stacks list.
- `stacks list` против живого докера: 14 стаков, все down (правда), compose-ошибок нет,
  конфликты портов {80, 5432, 8080, 8081} — сходится с ручным анализом.
- `logs esg_arm` нашёл **9 реальных ошибок** в настоящем laravel-логе рабочего проекта.
- `machine_status` с Windows через `wsl.exe` — валидный ответ `wing v0.1.0`.
- Прокси 127.0.0.1:10809 из WSL недостижим — инструмент честно объясняет это NAT-заметкой,
  а не врёт «прокси упал».

## Пойманные баги (все исправлены и покрыты)

1. **Laravel пишет датированные логи** (`laravel-2026-06-29.log`), а не `laravel.log` —
   живой тест поймал ENOENT. Реестр хранит каталог, сканер берёт самый свежий по mtime.
2. **Health-порт выбирался «первый попавшийся»** — у percona-стака health смотрел на SMTP 1025,
   у laravel-стаков на postgres 5432. Теперь выбирается HTTP-порт (80/8080/8081/8090).
3. TS: неверный каст `ErrnoException.killed` в exec.ts.
4. Тест искал неэкранированную кавычку в JSON.stringify — виноват тест, поправлен ассерт.
5. **Два подряд битых Write при генерации stacks.json** (мой глюк эмиссии длинного JSON) —
   выкрутился генератором: данные больше не пишутся руками, всё выводится из диска кодом.

## Принятые решения (пока ты спал)

- **playing исключён по твоему слову**: «утилита для тебя, про playing забываем» — реестр только raan_*.
- **up/down живьём не дёргал**: это твои рабочие проекты; ночью поднимать их без тебя — дурной тон.
  Код пути up/down покрыт юнит-тестами на моках + audit-логом. При тебе прогоним на любом стаке.
- `.night/` (скрипты разведки, смоук, скрипты сборки) — в .gitignore, это цех, не продукт.
- README на английском — репо публичное, это лицо проекта (и строчка в резюме).
- Порты по умолчанию для machine_status — объединение портов всех raan_* (80, 8080, 8081, 8090, 5432, 6379, 8025).

## Идеи на потом (не делал — без тебя не расширяю проверенный продукт)

1. Vue-дашборд статусов поверх этого же API (и MCP для агентов, и Vue для резюме).
2. Алерты: инцидент = N подряд неудач health → webhook в Telegram (через твой прокси).
3. `wing` в hooks Claude Code: перед каждым тест-прогоном агент сам дёргает machine_status.
4. История проверок в SQLite + графики uptime (это уже мостик к пету «uptime-монитор»).

## Коммиты (master, origin запушен)

```
9f1a1bb Add registry generator script under scripts/
26b3b4f Add vitest suite: unit tests and MCP e2e over in-memory and stdio transports
8e95d68 Resolve newest dated laravel log; health checks prefer HTTP ports
f74326c Add package-lock.json
daca8f5 Populate stacks registry with 14 raan_* projects via disk scanner
5a059f7 Add wing skeleton: stdio MCP server with ping, machine_status, stacks, logs tools
23606d3 Init  (твой)
+ docs-коммит с README/.mcp.json и этот журнал
```

Спокойного утра, братан. Крыло готово — теперь у меня есть глаза на твою машину.
