/* NovaFit — нейросеть для разбора фото, причёски и образа.
 * Работает через официальный Anthropic SDK (js/vendor/anthropic-sdk.min.js,
 * грузится только при первом запросе) по ключу пользователя. Ключ хранится
 * только на этом телефоне и не попадает в «Скопировать данные».
 * Правила ответа — из исследования «Внешность: исследования по оценке и улучшению»:
 * никаких оценок в баллах, только то, что меняется, без вредных «лайфхаков».
 */
(function (g) {
  const NF = (g.NF = g.NF || {});
  const KEY = 'novafit.aikey';
  const MODEL = 'claude-opus-5-5';
  let sdkPromise = null;

  function loadSDK() {
    if (g.NFAnthropic) return Promise.resolve(g.NFAnthropic);
    if (sdkPromise) return sdkPromise;
    sdkPromise = new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = 'js/vendor/anthropic-sdk.min.js';
      s.onload = function () { g.NFAnthropic ? resolve(g.NFAnthropic) : reject(new Error('sdk')); };
      s.onerror = function () { sdkPromise = null; reject(new Error('sdk')); };
      document.head.appendChild(s);
    });
    return sdkPromise;
  }

  function getKey() { try { return g.localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function setKey(k) {
    try { if (k) g.localStorage.setItem(KEY, k.trim()); else g.localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }
  /** В превью (встроенная страница) запросы в интернет запрещены. */
  function available() { return !g.__NF_EMBED; }

  const SYSTEM = [
    'Ты — доброжелательный и честный тренер по внешнему виду в приложении NovaFit. Приложение помогает безопасно набирать мышечную массу, следить за уходом и стилем. Пользователь сам прислал своё фото или данные и хочет понять, что улучшить. Твоя задача — мотивировать на конкретные действия.',
    '',
    'Как отвечать:',
    '- По-русски, на «ты», коротко и конкретно. Без воды, пафоса и лести.',
    '- Сначала то, что уже хорошо, потом главные шаги. Каждый шаг: что сделать, как, когда будет видно результат.',
    '- Говори только о том, что действительно видно на фото или есть в данных. Не выдумывай изменения.',
    '- Опирайся на то, что меняется за 3–12 месяцев: мышцы верха тела (плечи, спина, грудь), процент жира, осанка, кожа (уход, SPF 30+, сон, овощи и фрукты), ухоженность (стрижка по форме лица, брови, борода или бритьё), одежда по размеру и под фигуру.',
    '- Реалистичные сроки: заметно в зеркале — через 8–12 недель, заметно окружающим — через 6 месяцев. Новичок-мужчина за 3 месяца набирает примерно 1–2,5 кг мышц, женщина — 0,5–1,5 кг. Не обещай большего.',
    '',
    'Чего не делать никогда:',
    '- Не ставь оценки внешности в баллах, процентах или рейтингах и не сравнивай с «идеалом». Научной проверки у таких оценок нет.',
    '- Не критикуй то, что не меняется: кости лица, симметрию, форму носа и глаз, рост, цвет кожи, национальность, возраст. Не делай выводов о характере и здоровье по фото.',
    '- Не советуй мьюинг, боунсмэшинг, стероиды, SARMs и «гормоны», солярий, жёсткие диеты, инъекции и препараты не от врача, «таблетки для красоты».',
    '- Процедуры и рецептурные средства (ретиноиды, лечение акне и облысения, брекеты) — только как «обсуди с дерматологом / врачом» и только если на фото видна конкретная проблема.',
    '',
    'Особые случаи:',
    '- Фото нельзя разобрать (нет человека, лицо или фигура плохо видны, сильный фильтр, тёмно, фронталка вблизи) — usable=false и в retake_tips объясни, как переснять: 1,5–2 м от камеры, на уровне груди, таймер, дневной свет, без фильтров, нейтральное выражение.',
    '- Видна сильная худоба, высыпания, выпадение волос или другое, что стоит показать врачу, — мягко скажи об этом в поле doctor (если такое поле есть), без диагнозов. Иначе оставь поле пустым.',
    '- Пользователю меньше 18 лет или человек на фото выглядит младше 18 — ничего не говори о теле, весе и фигуре: только осанка, уход, стрижка и одежда.',
    '- Если пользователь пишет о сильной тревоге из-за внешности, мягко посоветуй поговорить с психотерапевтом.',
  ].join('\n');

  const str = { type: 'string' };
  const strs = { type: 'array', items: { type: 'string' } };
  function obj(props) { return { type: 'object', additionalProperties: false, required: Object.keys(props), properties: props }; }

  const SCHEMAS = {
    photo: obj({
      usable: { type: 'boolean' }, retake_tips: str, summary: str, strengths: strs,
      steps: { type: 'array', items: obj({ area: str, what: str, how: str, when: str }) },
      hair: str, style: str, motivation: str, doctor: str,
    }),
    compare: obj({ usable: { type: 'boolean' }, retake_tips: str, changes: strs, same: str, summary: str, next: strs, motivation: str }),
    hair: obj({
      usable: { type: 'boolean' }, retake_tips: str,
      face_shape: { type: 'string', enum: ['oval', 'round', 'square', 'heart', 'long', 'diamond', 'unclear'] },
      hair_type: str,
      cuts: { type: 'array', items: obj({ name: str, why: str, barber: str }) },
      beard: str, brows: str, avoid: str,
    }),
    look: obj({ title: str, item_ids: strs, why: str, tip: str, buy: str }),
    outfit: obj({ usable: { type: 'boolean' }, retake_tips: str, good: strs, fit: strs, colors: str, fixes: strs, verdict: str }),
  };

  const TASKS = {
    photo: 'Разбери моё фото. Что уже хорошо, 3–5 главных шагов на ближайшие 4–12 недель (поле steps: area — область, what — что сделать, how — как, when — когда будет видно), что с причёской (hair) и одеждой (style). В motivation — каким я могу стать за 3–6 месяцев, если буду следовать плану: реалистично и вдохновляюще.',
    compare: 'Первое фото — раньше, второе — сейчас (даты ниже). Честно опиши видимые изменения (changes). Если разницы не видно, так и скажи в same и объясни, что за такой срок это нормально, и что надёжнее смотреть на вес и замеры. Затем следующие шаги (next) и мотивация (motivation). Если фото сделаны в разных условиях и честно сравнить нельзя — скажи об этом в summary.',
    hair: 'Определи по фото форму лица (face_shape) и тип волос (hair_type). Предложи 3 стрижки под это лицо (cuts: name, why — почему подходит, barber — что именно сказать мастеру). Если я мужчина — совет по бороде или щетине (beard), иначе пустая строка. Совет по бровям (brows) и чего избегать (avoid).',
    look: 'Собери образ на сегодня только из вещей моего гардероба ниже — в item_ids перечисли их id (верх, низ, обувь и по погоде второй слой или верхняя одежда). title — короткое название образа. why — почему он работает (1–2 предложения). tip — один совет. buy — если для такого дня чего-то не хватает в гардеробе, что докупить (иначе пустая строка).',
    outfit: 'Оцени, как сидит одежда на фото: шов плеча на краю плеча, длина рукава и брюк, натяжение на пуговицах и в талии, складки над обувью. Сначала что хорошо (good), потом замечания по посадке (fit), сочетание цветов (colors), конкретные исправления (fixes) — что подогнать в ателье, что заменить. verdict — одна фраза итога.',
  };

  function friendly(code, msg) { const e = new Error(msg); e.code = code; e.userMsg = msg; return e; }

  function mapError(e, A) {
    if (e && e.userMsg) return e;
    const status = e && e.status;
    const text = (e && e.message) || '';
    if (A && e instanceof A.AuthenticationError) return friendly('auth', 'Ключ не подходит. Проверь его в Настройках → Нейросеть.');
    if (A && (e instanceof A.PermissionDeniedError)) return friendly('forbidden', 'Доступ запрещён. Проверь права ключа. API Anthropic работает не во всех странах.');
    if (status === 402 || /credit balance|billing/i.test(text)) return friendly('billing', 'На счёте API закончились деньги. Пополни баланс на console.anthropic.com.');
    if (A && e instanceof A.RateLimitError) return friendly('rate', 'Слишком много запросов. Подожди минуту и попробуй снова.');
    if (status === 529 || (A && A.OverloadedError && e instanceof A.OverloadedError)) return friendly('overloaded', 'Нейросеть сейчас перегружена. Попробуй через пару минут.');
    if (A && e instanceof A.APIConnectionError) return friendly('network', 'Нет связи с нейросетью. Проверь интернет.');
    if (A && e instanceof A.BadRequestError) return friendly('bad', 'Запрос отклонён: ' + text.slice(0, 160));
    if (A && e instanceof A.InternalServerError) return friendly('server', 'Ошибка на стороне нейросети. Попробуй ещё раз.');
    return friendly('unknown', 'Не получилось: ' + (text || 'неизвестная ошибка').slice(0, 160));
  }

  /**
   * Запрос к нейросети. kind — photo | compare | hair | look | outfit.
   * opts: { images: [{data: base64, type}], labels: [подпись к каждому фото], context: текст }.
   * Возвращает объект по схеме или бросает ошибку с понятным userMsg.
   */
  async function run(kind, opts) {
    if (!available()) throw friendly('embed', 'В превью нейросеть недоступна — она работает в установленном приложении.');
    const key = getKey();
    if (!key) throw friendly('nokey', 'Сначала добавь ключ API в Настройках → Нейросеть.');
    let SDK;
    try { SDK = await loadSDK(); } catch (e) { throw friendly('sdk', 'Не удалось загрузить модуль нейросети.'); }
    const A = SDK.Anthropic;
    const client = new A({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 180000 });
    const content = [];
    (opts.images || []).forEach(function (im, i) {
      if (opts.labels && opts.labels[i]) content.push({ type: 'text', text: opts.labels[i] });
      content.push({ type: 'image', source: { type: 'base64', media_type: im.type || 'image/jpeg', data: im.data } });
    });
    content.push({ type: 'text', text: TASKS[kind] + (opts.context ? '\n\n' + opts.context : '') });
    let res;
    try {
      res = await client.beta.messages.parse({
        model: MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system: SYSTEM,
        output_config: { effort: 'medium', format: SDK.jsonSchemaOutputFormat(SCHEMAS[kind]) },
        messages: [{ role: 'user', content: content }],
      });
    } catch (e) {
      throw mapError(e, A);
    }
    if (res.stop_reason === 'refusal') throw friendly('refusal', 'Нейросеть не стала это разбирать. Попробуй другое фото: человек в обычной одежде, дневной свет.');
    if (res.stop_reason === 'max_tokens') throw friendly('cut', 'Ответ оборвался. Попробуй ещё раз.');
    if (!res.parsed_output) throw friendly('parse', 'Нейросеть ответила в непонятном виде. Попробуй ещё раз.');
    return res.parsed_output;
  }

  /** Проверка ключа: самый короткий запрос. */
  async function ping() {
    const key = getKey();
    if (!key) throw friendly('nokey', 'Ключ не задан.');
    let SDK;
    try { SDK = await loadSDK(); } catch (e) { throw friendly('sdk', 'Не удалось загрузить модуль нейросети.'); }
    const A = SDK.Anthropic;
    const client = new A({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 0, timeout: 60000 });
    try {
      const res = await client.beta.messages.create({
        model: MODEL, max_tokens: 64,
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: 'Ответь одним словом: «готово».' }],
      });
      return res.model || MODEL;
    } catch (e) { throw mapError(e, A); }
  }

  NF.AI = { run: run, ping: ping, getKey: getKey, setKey: setKey, hasKey: function () { return !!getKey(); }, available: available, MODEL: MODEL, SCHEMAS: SCHEMAS, SYSTEM: SYSTEM };
})(typeof window !== 'undefined' ? window : globalThis);
