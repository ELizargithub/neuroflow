# 🧠 NeuroFlow — когнитивная ОС

Веб-приложение для самонаблюдения и работы мозга: внимание, обучение, привычки и продуктивность на основе биоритмов и нейронауки. От личной кривой энергии по модели сна Борбели до годовой карты привычек, инструментов отказа от курения и голосового дневника с нейро-разбором. Чем лучше вы видите собственные закономерности, тем больше можете на них влиять — поэтому приложение учится на ваших отметках, а не на «среднем человеке».
Чистый HTML5 + TailwindCSS + Chart.js + Vanilla JS, без сборщика. Опциональный бэкенд на Python добавляет ИИ (Claude) и сохранение на диск.

> Образовательный проект, а не медицинское изделие. Модели упрощены и опираются на опубликованные исследования (ссылки — внутри модулей и ниже).

---

## 🚀 Быстрый старт

**Вариант 1 — без установки.** Откройте `index.html` двойным кликом в Chrome, Edge или Firefox. Всё работает в браузере; при первом запуске нужен интернет: Tailwind, Chart.js и шрифты грузятся с CDN.

**Вариант 2 — VS Code + Live Server.** Откройте папку проекта в VS Code, установите рекомендованные расширения (VS Code предложит их сам), затем нажмите **Go Live** в строке состояния.

**Вариант 3 — Python-бэкенд (рекомендуется).**

```bash
python backend/server.py
```

Откроется `http://127.0.0.1:8765`. Бэкенд нужен, чтобы работали системные push-уведомления (браузеры не дают их странице, открытой как файл), сохранение состояния в `backend/data/state.json` и ИИ-функции.

### ✨ ИИ-режим (Claude)

```bash
python -m pip install -r backend/requirements.txt
```

Задайте ключ API и перезапустите сервер (Windows PowerShell):

```powershell
$env:ANTHROPIC_API_KEY = "ваш-ключ"; python backend/server.py
```

macOS / Linux:

```bash
ANTHROPIC_API_KEY="ваш-ключ" python backend/server.py
```

После этого в Neuro-Notebook включается галочка «Использовать Claude» (конспект, карточки и подкаст пишет модель), в тренажёре Фейнмана появляется кнопка «ИИ-ученик», а в голосовом дневнике — «Разбор Claude» (бережное резюме записи, эмоции, переформулировки возможных искажений и мягкий вопрос для размышления). Без ключа всё работает на встроенном русском NLP-движке.

| Переменная | По умолчанию | Назначение |
|---|---|---|
| `ANTHROPIC_API_KEY` | — | ключ API Anthropic |
| `NEUROFLOW_MODEL` | `claude-opus-5-5` | модель Claude |
| `NEUROFLOW_EFFORT` | `medium` | глубина рассуждений: `low` / `medium` / `high` |
| `NEUROFLOW_PORT` | `8765` | порт сервера |
| `NEUROFLOW_AI` | — | `1`, если вы авторизованы через `ant auth login` без ключа в переменной |

Ответы модели приходят строго по JSON-схеме (structured outputs). Запросы отправляются с серверным fallback (`fallbacks: "default"`): если классификатор безопасности отклонит запрос, API сам повторит его на запасной модели. Для ИИ-функций нужен Python 3.10+ (у актуальных версий SDK такое требование); ядро сервера работает и на 3.9.

---

## 🧩 Модули

| № | Модуль | Что внутри |
|---|---|---|
| — | **Пульт** | фаза дня, энергия сейчас, **отметка самочувствия в одно касание**, ближайшие окна дня (пик, спад, вечер, отбой), окно сонной консолидации, достижения, привычки на сегодня, быстрая голосовая запись, годовая карта нейро-активности |
| 01 | **Сон и энергия** | двухпроцессная модель Борбели (Process S + Process C) с инерцией сна; **график сна на будни и выходные** → хронотип и социальный джетлаг по MCTQ; **дневной сон**; **напитки с кофеином списком** (эспрессо, фильтр, чай, энергетик или своя доза — дозы складываются, видно, сколько останется к отбою); **личная подстройка**: по отметкам «как вы сейчас» и результатам PVT модель находит ваш сдвиг ритма и перестраивает кривую |
| 02 | **Нейро-телеметрия** | **Mini-PVT** (время реакции, провалы ≥ 500 мс, фальстарты, 1/RT); **детектор клавиатурного почерка** (WPM, доля Backspace, паузы, CV интервалов, время удержания клавиш, базовая линия) → «Обнаружена усталость префронтальной коры»; сводный индекс усталости |
| 03 | **Фокус и нейро-аудио** | адаптивный Bio-Pomodoro (50/10 · 25/5 · 15/5 по энергии и усталости), **BLACKOUT MODE** (OLED `#000000`, полноэкранный), синтезатор Web Audio: белый, розовый и коричневый шум, бинауральные биения γ 40 / β 18 / α 10 / θ 6 Гц с осциллографом |
| 04 | **Neuro-Notebook** | загрузка .txt и .md или демо-лекции → Smart-конспект (TextRank, определения, факты) → флеш-карточки (интервалы Лейтнера и пред-сонное повторение за 45 минут до отбоя) → аудио-подкаст из двух ведущих через `speechSynthesis`; экспорт в Markdown и CSV для Anki |
| 05 | **Тренажёр Фейнмана** | полнота по концептам, необъяснённый жаргон, читаемость (Флеш–Оборнева), аналогии, беглость набора по Backspace → **Индекс понимания 0–100%**, радар-профиль и каверзный вопрос ученика (с озвучкой) |
| 06 | **Neuro Mind Maps** | **живой граф из пузырей**, как в Obsidian: понятия расталкивают друг друга, ветки держат их, как пружины, пузыри «дышат» и появляются с отскоком; наведение подсвечивает соседей; узлы перетаскиваются, карта двигается и масштабируется колесом или двумя пальцами; двойной клик по пузырю добавляет ветку, по пустому месту показывает всю карту; **связи между любыми понятиями** (`Shift` + клик или кнопка в инспекторе), сворачивание веток, правка узлов и заметок; раскладка запоминается; карта из конспекта; экспорт SVG; для экранного диктора карта продублирована текстовым списком |
| 07 | **Восстановление** | «Физиологический вздох» на 60 с (вдох 4 + 1 с, выдох 7 с, звуковой гид «прибой»); **циркадный UI-хамелеон** (утро ~480 нм / изумрудный день / янтарный Bio-Night / авто по биоритму) со спектром и долей синего канала; протоколы дня с уровнем доказательности; серия дней с практикой, 23 достижения за реальные действия, умные уведомления |
| 08 | **Лаборатория привычек** | карточки с **годовой тепловой картой** (как в GitHub: дни недели × месяцы, сегодняшний день в рамке), кнопка «Сегодня» с кольцом прогресса, таймер, серия 🔥; 15 шаблонов полезных привычек и 11 зависимостей (курение, вейп, алкоголь, кофеин, сахар, думскроллинг…); для отказа — **таймер свободы, сэкономленные деньги и время, шкала восстановления организма** (ВОЗ / NHS), журнал срывов без самобичевания; **SOS-сёрфинг тяги** (дыхательная волна на 3, 5 или 10 минут, оценка тяги до и после, триггеры HALT, аналитика тяги); планы «если → то», WOOP, мини-версия, привязка к якорю и связка соблазнов; кривая автоматизма по Лалли (66 дней); привычки «Фокус», «Дыхание», «Карточки» и «Дневник» отмечаются сами из других модулей |
| 09 | **Голосовой нейро-дневник** | запись голоса (MediaRecorder) с живой расшифровкой (Web Speech API, ru-RU) или ввод текстом; 16 вопросов-подсказок; **нейро-разбор**: названные эмоции (маркировка аффекта), баланс тяжелее ↔ легче, возможные когнитивные искажения (КПТ) с цитатой и вопросом себе, фокус на себе, темы, темп речи; архив с прослушиванием, поиском, фильтрами по настроению и тегам, годовой картой записей; инсайты за 30 дней (настроение ↔ энергия по модели биоритма, частое искажение); экспорт в Markdown |
| 10 | **Тренажёр мозга** | пять тестов из когнитивной психологии по 1–2 минуты: **N-back** с подстройкой уровня (рабочая память, индекс Pr), **повтор цифр** вперёд и назад (кратковременная память), **блоки Корси** (зрительно-пространственная память), **тест Струпа** (подавление помех) и **«Реакция и стоп»** (Go/No-Go: скорость и самоконтроль); тренировка дня, личные рекорды, график прогресса и сравнение результатов при высокой и низкой энергии; время реакции уточняет личную кривую энергии |

Модули связаны: кривая энергии задаёт интервалы таймера, время напоминаний и вечерний режим, телеметрия меняет режим Pomodoro, а результаты PVT и теста «Реакция и стоп» подстраивают кривую энергии под вас; тренажёр мозга сравнивает ваши результаты с этой кривой; конспект превращается в карточки, карту знаний и тему для Фейнмана. Минуты фокуса, дыхательные сессии, повторённые карточки, тесты PVT и тренажёра, отметки самочувствия и записи дневника попадают в годовую карту нейро-активности и автоматически отмечают связанные привычки; каждая запись дневника сохраняет уровень энергии на момент записи, чтобы инсайты могли сопоставить настроение с биоритмом.

Данные прежней версии переносятся автоматически при первом запуске: старая песочница сна превращается в график на будни и выходные, а задачи дня, бюджет ⚡ и очки опыта удаляются.

Кнопка **SOS · тяга** (внизу справа) появляется, когда у вас есть хотя бы одна привычка «Избавиться», и открывает сёрфинг тяги с любого экрана. Кнопка «✨ Демо-год» в лаборатории привычек заполняет карты историей за год, «Убрать демо» удаляет её одним нажатием.

---

## 📁 Структура проекта

```
NeuroFlow/
├── index.html               ← единый интерфейс (11 видов), конфиг Tailwind
├── css/neuroflow.css        ← дизайн-система: темы-хамелеоны, палитра привычек, тепловые карты, BLACKOUT
├── js/
│   ├── core/
│   │   ├── utils.js         ← DOM, время, цвета темы, тосты, скачивание
│   │   ├── store.js         ← состояние + шина событий + localStorage + синхронизация вкладок + журнал активности
│   │   ├── ui.js            ← модальные окна, поповеры, годовая тепловая карта, кольцо прогресса
│   │   ├── idb.js           ← IndexedDB для аудио дневника
│   │   ├── api.js           ← клиент опционального бэкенда
│   │   └── nlp-ru.js        ← стеммер Snowball, TF-IDF, TextRank, определения, читаемость
│   ├── data/
│   │   ├── content.js       ← демо-лекции, темы Фейнмана, шаблоны карт, протоколы, достижения
│   │   ├── habit-presets.js ← шаблоны привычек и зависимостей, шкалы восстановления, триггеры, наука
│   │   └── neuro-lexicon.js ← словари эмоций, когнитивных искажений, кризисных фраз, вопросы-подсказки
│   ├── modules/
│   │   ├── biorhythm.js     ← 01 модель Борбели, график сна, кофеин, дневной сон, личная подстройка
│   │   ├── telemetry.js     ← 02 Mini-PVT, клавиатурный почерк, индекс усталости
│   │   ├── focus.js         ← 03 Bio-Pomodoro, BLACKOUT
│   │   ├── neuroaudio.js    ← 03 шумы и бинауральные биения (Web Audio)
│   │   ├── notebook.js      ← 04 конспект, карточки, сонная консолидация, подкаст
│   │   ├── feynman.js       ← 05 индекс понимания и ученик
│   │   ├── mindmap.js       ← 06 граф из пузырей: физика сил на canvas, связи, экспорт SVG
│   │   ├── recovery.js      ← 07 дыхание, циркадный UI, протоколы, данные
│   │   ├── gamification.js  ← 07 достижения, серия дней, уведомления
│   │   ├── habits.js        ← 08 привычки, годовые карты, отказ от зависимостей, SOS-сёрфинг тяги
│   │   ├── journal.js       ← 09 голосовой дневник, расшифровка, нейро-разбор, архив, инсайты
│   │   ├── games.js         ← 10 тренажёр мозга: N-back, цифры, Корси, Струп, Go/No-Go
│   │   └── dashboard.js     ← пульт
│   └── app.js               ← запуск, навигация, HUD, горячие клавиши, фон
├── backend/
│   ├── server.py            ← стандартная библиотека Python; Claude подключается опционально
│   └── requirements.txt     ← anthropic (только для ИИ)
├── .vscode/                 ← расширения, задачи, запуск и отладка
└── tailwind.config.js       ← для автодополнения Tailwind в VS Code
```

Скрипты подключаются обычными тегами `<script>` в общем пространстве имён `window.NF`, поэтому проект открывается двойным кликом, без сборки и CORS-ограничений ES-модулей. Модули общаются через шину событий: `bio:updated`, `checkin:changed`, `day:changed`, `games:changed`, `game:changed`, `theme:changed`, `habits:changed`, `journal:changed`, `activity:changed`.

Если приложение открыто в нескольких вкладках, они не затирают данные друг друга. Когда одна вкладка сохраняет состояние, браузер присылает остальным событие `storage`: они подхватывают свежую версию, сохраняют свои ещё не записанные правки и шлют `store:external`, а пользователь видит предложение обновить страницу.

---

## ⌨️ Горячие клавиши

| Клавиши | Действие |
|---|---|
| `Alt` + `1…9` | пульт и модули 01–08 |
| `Alt` + `0` | голосовой дневник |
| `Alt` + `B` | BLACKOUT MODE (в нём: `Пробел` — пауза, `Esc` — выход) |
| `Alt` + `G` | тренажёр мозга (в тестах: `Пробел`, цифры `1…9`, `Esc` — остановить) |
| `Пробел` | ответ в Mini-PVT |
| `Tab` / `Enter` / `Del` / `F2` / `Esc` | карта знаний: ребёнок, сосед, удалить, переименовать, снять выделение |
| `Shift` + клик | карта знаний: связать выбранное понятие с другим (повторно — убрать связь) |

На Mac вместо `Alt` нажимайте `Option`. Сочетания привязаны к физическим клавишам, поэтому работают в любой раскладке.

---

## 🔒 Данные и приватность

Всё хранится в `localStorage` вашего браузера. Резервная копия — модуль «Восстановление» → «Экспорт JSON». Клавиатурный трекер учитывает только тайминги нажатий в полях с пометкой «⌨ телеметрия», сам текст никуда не отправляется. В ИИ-режиме текст лекции, объяснения или записи дневника уходит в API Anthropic только по вашему нажатию. Бэкенд слушает только `127.0.0.1` и отклоняет запросы с других сайтов.

**Голосовой дневник.** Аудиозаписи хранятся только в этом браузере (IndexedDB) и не входят в «Экспорт JSON»; текст записей можно выгрузить кнопкой «Экспорт .md». Живую расшифровку выполняет движок распознавания речи браузера: в Chrome звук отправляется на серверы Google, в Edge — Microsoft. Если это нежелательно, пишите текстом — нейро-разбор работает локально. Разбор подсказывает возможные искажения мышления, но не ставит диагнозов; при признаках кризиса приложение показывает сообщение поддержки с номером экстренной помощи 112.

---

## 🛠 Если что-то не так

- **Нет стилей или графиков** — нет доступа к CDN. Проверьте интернет; для полного офлайна скачайте `chart.umd.js` в проект и соберите Tailwind через CLI (команда — в `tailwind.config.js`).
- **Подкаст молчит** — в системе нет русского голоса. Windows: Параметры → Время и язык → Речь → Добавить голоса. macOS: Универсальный доступ → Устная речь.
- **Не включаются push-уведомления** — откройте приложение через `python backend/server.py`: для `file://` браузеры не выдают разрешение. Внутренние уведомления-тосты работают всегда.
- **Бинауральные биения не слышны** — нужны стереонаушники: биение возникает в мозге из разницы частот левого и правого уха.
- **Дневник не слышит голос** — разрешите доступ к микрофону (значок в адресной строке). Живая расшифровка есть в Chrome и Edge; в Firefox звук запишется, а текст можно ввести вручную. Надёжнее всего открывать приложение через `python backend/server.py`.
- **Приложение открыто в двух вкладках** — данные не потеряются: вкладка подхватывает изменения из другой и предлагает обновить страницу, чтобы экран их показал.
- **Тяжёлая отмена алкоголя или других веществ** — шкала восстановления в приложении образовательная. При зависимости отказ может быть опасен: обратитесь к врачу.

---

## 📚 Научная основа (выборочно)

- Borbély A. A. (1982). A two process model of sleep regulation. *Human Neurobiology*, 1.
- Daan S., Beersma D., Borbély A. (1984). Timing of human sleep. *Am J Physiol*, 246.
- Åkerstedt T., Folkard S. (1997). The three-process model of alertness. *Chronobiology International*, 14.
- Van Dongen H. et al. (2003). The cumulative cost of additional wakefulness. *Sleep*, 26.
- Roenneberg T., Wirz-Justice A., Merrow M. (2003). Life between clocks: daily temporal patterns of human chronotypes. *J Biol Rhythms*, 18.
- Wittmann M. et al. (2006). Social jetlag. *Chronobiology International*, 23.
- Brooks A., Lack L. (2006). A brief afternoon nap following nocturnal sleep restriction: which nap duration is most recuperative? *Sleep*, 29.
- Drake C. et al. (2013). Caffeine effects on sleep taken 0, 3, or 6 hours before bed. *J Clin Sleep Med*, 9.
- Gooley J. et al. (2011). Room light before bedtime suppresses melatonin. *JCEM*, 96.
- Volkow N. et al. (2012). Sleep deprivation downregulates dopamine D2R. *J Neurosci*, 32.
- Basner M., Dinges D. (2011). Maximizing sensitivity of the PVT to sleep loss. *Sleep*, 34.
- Giancardo L. et al. (2015). Psychomotor impairment detection via keyboard typing. *Scientific Reports*, 5.
- Gais S. et al. (2006). Sleep after learning aids memory recall. *Learning & Memory*, 13.
- Rasch B., Born J. (2013). About sleep's role in memory. *Physiological Reviews*, 93.
- Cepeda N. et al. (2006). Distributed practice in verbal recall tasks. *Psychological Bulletin*, 132.
- Bower G. et al. (1969). Hierarchical retrieval schemes in recall of categorized word lists. *Journal of Verbal Learning and Verbal Behavior*, 8.
- Nesbit J., Adesope O. (2006). Learning with concept and knowledge maps: a meta-analysis. *Review of Educational Research*, 76.
- Fruchterman T., Reingold E. (1991). Graph drawing by force-directed placement. *Software: Practice and Experience*, 21.
- Cowan N. (2001). The magical number 4 in short-term memory. *Behavioral and Brain Sciences*, 24.
- Miller G. A. (1956). The magical number seven, plus or minus two. *Psychological Review*, 63.
- Kirchner W. K. (1958). Age differences in short-term retention of rapidly changing information. *J Exp Psychol*, 55.
- Kessels R. et al. (2000). The Corsi Block-Tapping Task: standardization and normative data. *Applied Neuropsychology*, 7.
- Stroop J. R. (1935). Studies of interference in serial verbal reactions. *J Exp Psychol*, 18; MacLeod C. (1991). Half a century of research on the Stroop effect. *Psychological Bulletin*, 109.
- Verbruggen F., Logan G. (2008). Automatic and controlled response inhibition in the go/no-go and stop-signal paradigms. *J Exp Psychol: General*, 137.
- Melby-Lervåg M., Hulme C. (2013). Is working memory training effective? A meta-analytic review. *Developmental Psychology*, 49.
- Simons D. et al. (2016). Do “brain-training” programs work? *Psychological Science in the Public Interest*, 17.
- Erickson K. et al. (2011). Exercise training increases size of hippocampus and improves memory. *PNAS*, 108.
- Balban M. et al. (2023). Brief structured respiration practices enhance mood. *Cell Reports Medicine*, 4.
- Garcia-Argibay M. et al. (2019). Efficacy of binaural auditory beats: a meta-analysis. *Psychological Research*, 83.
- Оборнева И. В. (2006). Автоматизированная оценка сложности учебных текстов на основе статистических параметров.
- Lally P. et al. (2010). How are habits formed: modelling habit formation in the real world. *European Journal of Social Psychology*, 40.
- Yin H., Knowlton B. (2006). The role of the basal ganglia in habit formation. *Nature Reviews Neuroscience*, 7.
- Graybiel A. (2008). Habits, rituals, and the evaluative brain. *Annual Review of Neuroscience*, 31.
- Schultz W., Dayan P., Montague P. R. (1997). A neural substrate of prediction and reward. *Science*, 275.
- Gollwitzer P., Sheeran P. (2006). Implementation intentions and goal achievement: a meta-analysis. *Advances in Experimental Social Psychology*, 38.
- Bowen S., Marlatt A. (2009). Surfing the urge: brief mindfulness-based intervention for college student smokers. *Psychology of Addictive Behaviors*, 23.
- Milkman K., Minson J., Volpp K. (2014). Holding the Hunger Games hostage at the gym. *Management Science*, 60.
- Oettingen G. (2014). *Rethinking Positive Thinking: Inside the New Science of Motivation*.
- Juliano L., Griffiths R. (2004). A critical review of caffeine withdrawal. *Psychopharmacology*, 176.
- Ebrahim I. et al. (2013). Alcohol and sleep I: effects on normal sleep. *Alcoholism: Clinical and Experimental Research*, 37.
- Mehta G. et al. (2018). Short-term abstinence from alcohol and changes in cardiovascular risk factors, liver function tests and cancer-related growth factors. *BMJ Open*, 8.
- Lieberman M. et al. (2007). Putting feelings into words: affect labeling disrupts amygdala activity. *Psychological Science*, 18.
- Tackman A. et al. (2019). Depression, negative emotionality, and self-referential language. *Journal of Personality and Social Psychology*, 116.
- Beck A. (1979). *Cognitive Therapy and the Emotional Disorders*; Burns D. (1980). *Feeling Good: The New Mood Therapy*.
