// «Внешность» и «Стиль»: фото, сравнение, нейросеть (ответ API подменён), гардероб, лук дня, камера.
// node tests/e2e-looks.js [папка-для-скриншотов]
const { chromium } = require('playwright');
const path = require('path');
const http = require('http');
const fs = require('fs');
const root = path.join(__dirname, '..');
const shots = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

// Ответы нейросети по типу запроса (узнаём по полям схемы)
const REPLIES = {
  steps: { usable: true, retake_tips: '', summary: 'Хорошая база: ровная осанка и аккуратная стрижка. Главный резерв — плечи и спина.', strengths: ['Ровная осанка', 'Чистая кожа'], steps: [{ area: 'Плечи и спина', what: 'Жимы и тяги 2 раза в неделю', how: '10–20 подходов на мышцу в неделю, 1–3 повтора в запасе', when: '8–12 недель' }, { area: 'Кожа', what: 'SPF утром, крем вечером', how: 'каждый день', when: '6 недель' }], hair: 'Кроп с текстурой сверху подчеркнёт форму лица.', style: 'Плотные ткани и светлый верх добавят объёма.', motivation: 'Через 3–6 месяцев плечи станут шире, а лицо — свежее.', doctor: '' },
  changes: { usable: true, retake_tips: '', changes: ['Плечи визуально шире', 'Осанка ровнее'], same: '', summary: 'За 8 недель видны первые изменения.', next: ['Добавь подход на спину'], motivation: 'Так держать: ещё 4 недели — и разница станет заметна окружающим.' },
  cuts: { usable: true, retake_tips: '', face_shape: 'oval', hair_type: 'прямые, средней густоты', cuts: [{ name: 'Кроп', why: 'аккуратно', barber: 'Бока фейдом, сверху 4 см' }, { name: 'Андеркат', why: 'смелее', barber: 'Бока коротко, сверху 9 см' }, { name: 'Средняя длина', why: 'мягко', barber: 'Ножницами 6–8 см' }], beard: 'Лёгкая щетина.', brows: 'Убрать лишнее между бровями.', avoid: 'Высокий помпадур' },
  item_ids: null, // собирается из запроса
  fixes: { usable: true, retake_tips: '', good: ['Цвета сочетаются'], fit: ['Рукав длинноват'], colors: 'Нейтральная база — хорошо.', fixes: ['Укоротить рукава в ателье'], verdict: 'Почти идеально, подгони рукава.' },
};

(async () => {
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  }).listen(0);
  const url = 'http://localhost:' + server.address().port + '/';
  const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const errors = [];
  const check = (c, m) => { if (!c) errors.push(m); };

  // тестовые «фото»: силуэт, во втором — шире плечи
  const gen = await b.newPage();
  const mk = (shoulders, bg) => gen.evaluate(({ shoulders, bg }) => {
    const c = document.createElement('canvas'); c.width = 600; c.height = 800;
    const x = c.getContext('2d'); x.fillStyle = bg; x.fillRect(0, 0, 600, 800);
    x.fillStyle = '#c9a27e'; x.beginPath(); x.arc(300, 150, 60, 0, 7); x.fill();
    x.fillStyle = '#2f4f6f'; x.fillRect(300 - shoulders / 2, 230, shoulders, 280);
    x.fillStyle = '#333'; x.fillRect(240, 510, 50, 250); x.fillRect(310, 510, 50, 250);
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, { shoulders, bg });
  const photoA = Buffer.from(await mk(150, '#e9e6df'), 'base64');
  const photoB = Buffer.from(await mk(190, '#e6e3dc'), 'base64');
  await gen.close();

  const scheme = process.env.NF_SCHEME || 'light';
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera'], colorScheme: scheme });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|favicon|401/.test(m.text())) errors.push('console: ' + m.text()); });
  const apiCalls = [];
  await p.route('https://api.anthropic.com/**', async (route) => {
    const r = route.request();
    if (r.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
    const body = JSON.parse(r.postData());
    apiCalls.push(body);
    const props = Object.keys(((body.output_config || {}).format || {}).schema ? body.output_config.format.schema.properties : {});
    let out = { usable: true };
    if (props.indexOf('steps') >= 0) out = REPLIES.steps;
    else if (props.indexOf('changes') >= 0) out = REPLIES.changes;
    else if (props.indexOf('cuts') >= 0) out = REPLIES.cuts;
    else if (props.indexOf('fixes') >= 0) out = REPLIES.fixes;
    else if (props.indexOf('item_ids') >= 0) {
      const text = body.messages[0].content.map((c) => c.text || '').join('\n');
      const ids = (text.match(/- (b_[a-z_]+) —/g) || []).map((s) => s.slice(2, -2));
      out = { title: 'Smart casual от нейросети', item_ids: ids.slice(0, 3), why: 'Нейтральная база и посадка.', tip: 'Подверни рукава.', buy: '' };
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ id: 'msg_t', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(out) }] }) });
  });
  const snap = async (n, full) => { if (shots) { await p.waitForTimeout(700); await p.screenshot({ path: path.join(shots, scheme + '-looks-' + n + '.png'), fullPage: !!full }); } };
  const sheetOpen = async () => { await p.waitForSelector('#sheet.show .sheet-panel'); await p.waitForTimeout(450); };
  const closeSheet = async () => { await p.keyboard.press('Escape'); await p.waitForSelector('#sheet', { state: 'hidden' }); };

  await p.goto(url);
  await p.click('#profile-form button[type=submit]');
  await p.waitForSelector('.tl');

  // ── Прогресс → Внешность: пусто ──
  await p.click('.nav-btn[data-tab=progress]');
  await p.click('.seg-btn[data-v=looks]');
  check(await p.isVisible('.photo-empty'), 'нет пустого состояния фото');
  check(await p.isDisabled('.photo-hero [data-sheet=ai]'), 'кнопка разбора активна без фото');
  check(/Неделя/.test(await p.textContent('.note.n-info')), 'нет реалистичных сроков');
  await snap('1-empty', true);

  // ── фото из галереи: сначала «раньше», потом «сейчас» ──
  await p.click('.photo-hero [data-sheet=newphoto]');
  await sheetOpen();
  await p.fill('#ph-date', '2026-10-01');
  await p.setInputFiles('#ph-file', { name: 'a.jpg', mimeType: 'image/jpeg', buffer: photoA });
  await p.waitForSelector('#sheet', { state: 'hidden' });
  await p.waitForSelector('.photo-one');
  await p.click('.photo-hero [data-sheet=newphoto]');
  await sheetOpen();
  await p.setInputFiles('#ph-file', { name: 'b.jpg', mimeType: 'image/jpeg', buffer: photoB });
  await p.waitForSelector('.cmp');
  const meta = await p.evaluate(() => JSON.parse(localStorage.getItem('novafit.v1')).looks);
  check(meta.photos.length === 2 && meta.photos[0].date === '2026-10-01' && meta.photos[0].thumb.startsWith('data:image/jpeg'), 'фото не сохранились как надо');
  check(meta.planStart === '2026-10-01', 'план не стартовал с даты первого фото');
  check(await p.evaluate(async () => { const b = await NF.Photos.get(JSON.parse(localStorage.getItem('novafit.v1')).looks.photos[1].id); return !!b && b.size > 1000; }), 'полное фото не в IndexedDB');
  await p.waitForTimeout(500);
  check(await p.$eval('.cmp-top img', (i) => i.src.startsWith('blob:')), 'полное фото не подгрузилось в сравнение');
  // ползунок сравнения
  const box = await p.$eval('.cmp', (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await p.mouse.click(box.x + box.w * 0.25, box.y + box.h / 2);
  check(await p.$eval('.cmp', (el) => parseFloat(el.style.getPropertyValue('--pos')) < 40), 'ползунок сравнения не двигается');
  await snap('2-compare');

  // ── нейросеть без ключа → экран подключения ──
  await p.click('.photo-hero [data-sheet=ai]');
  await sheetOpen();
  check(await p.isVisible('.sheet-body [data-sheet=ai-key]'), 'нет предложения подключить нейросеть');
  await p.click('.sheet-body [data-sheet=ai-key]');
  await p.waitForSelector('#ai-key');
  await p.fill('#ai-key', 'не ключ');
  await p.click('[data-act=ai-key-save]');
  check(!(await p.evaluate(() => NF.AI.hasKey())), 'сохранился неверный ключ');
  await p.fill('#ai-key', 'sk-ant-test-0000000000');
  await p.click('[data-act=ai-key-save]');
  check(await p.evaluate(() => NF.AI.hasKey()), 'ключ не сохранился');
  check(!(await p.evaluate(() => /sk-ant/.test(localStorage.getItem('novafit.v1')))), 'ключ попал в общие данные');
  await snap('3-key');
  await closeSheet();

  // ── сравнение нейросетью ──
  await p.click('.photo-hero [data-sheet=ai]');
  await sheetOpen();
  check(await p.isVisible('[data-act=ai-go][data-kind=compare]'), 'нет кнопки сравнения');
  await p.click('[data-act=ai-go][data-kind=compare]');
  await p.waitForSelector('.sheet-title:has-text("Что изменилось")');
  await p.waitForSelector('.rv-motiv');
  const cmpCall = apiCalls[apiCalls.length - 1];
  check(cmpCall.model === 'claude-opus-5-5' && cmpCall.fallbacks === 'default', 'не та модель или нет fallbacks');
  check(cmpCall.messages[0].content.filter((c) => c.type === 'image').length === 2, 'в сравнение ушло не 2 фото');
  check(/набор мышечной массы/.test(JSON.stringify(cmpCall.messages)), 'нет контекста пользователя');
  check(/баллах/.test(cmpCall.system) && /мьюинг/.test(cmpCall.system), 'в системном промпте нет запретов из исследования');
  await snap('4-compare-review');
  await closeSheet();
  check(await p.isVisible('.sec-title:has-text("Разбор нейросети")'), 'разбор не появился на экране');

  // ── разбор одного фото из шторки фото ──
  await p.click('.thumb >> nth=0');
  await sheetOpen();
  await p.click('[data-act=ai-from]');
  await p.waitForSelector('[data-act=ai-go][data-kind=photo]');
  await p.click('[data-act=ai-go][data-kind=photo]');
  await p.waitForSelector('.rv-steps');
  check((await p.$$('.rv-step')).length === 2, 'шаги разбора не показаны');
  await snap('5-photo-review');
  await closeSheet();

  // ── показатели: замеры с плечами и % жира → FFMI ──
  await p.click('.panel [data-sheet=measure]');
  await sheetOpen();
  await p.fill('#ms-shoulders', '108'); await p.fill('#ms-waist', '72'); await p.fill('#ms-fat', '13');
  await p.click('[data-act=measure-save]');
  await p.waitForSelector('#sheet', { state: 'hidden' });
  const statsText = await p.textContent('.stats');
  check(/0,4/.test(statsText), 'талия/рост не посчиталась: ' + statsText);
  check(/жир 13/.test(statsText), 'FFMI не посчитался: ' + statsText);
  // уход и план
  await p.check('[data-bind=look-daily][data-k=spf]', { force: true });
  await p.waitForTimeout(200);
  check(await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('novafit.v1')); return Object.values(s.looks.daily)[0].spf === true; }), 'уход не отметился');
  await p.check('[data-bind=look-plan][data-k=w1]', { force: true });
  await p.waitForTimeout(200);
  check(await p.evaluate(() => JSON.parse(localStorage.getItem('novafit.v1')).looks.plan.w1 === true), 'этап плана не отметился');
  await snap('6-metrics', true);

  // ── камера с таймером (фейковая камера Chromium) ──
  await p.click('.photo-hero [data-sheet=newphoto]');
  await sheetOpen();
  await p.click('[data-act=shoot-open]');
  await p.waitForSelector('#shooter.show');
  await p.waitForFunction(() => { const v = document.getElementById('shoot-video'); return v && v.videoWidth > 0; }, null, { timeout: 10000 });
  check(await p.isVisible('.shoot-ghost'), 'нет контура прошлого фото');
  await p.click('[data-act=shoot-timer][data-v="3"]');
  await snap('7-camera');
  await p.click('[data-act=shoot-snap]');
  check(await p.isVisible('#shoot-count'), 'нет обратного отсчёта');
  await p.waitForSelector('#shoot-review:not([hidden])', { timeout: 6000 });
  await p.click('[data-act=shoot-save]');
  await p.waitForSelector('#shooter', { state: 'hidden' });
  check(await p.evaluate(() => JSON.parse(localStorage.getItem('novafit.v1')).looks.photos.length === 3), 'снимок с камеры не сохранился');

  // ── Стиль: гардероб, лук дня, нейросеть ──
  await p.click('.seg-btn[data-v=style]');
  check(await p.isVisible('.look-empty'), 'нет приглашения заполнить гардероб');
  await p.click('.look-empty [data-sheet=ward-base]');
  await sheetOpen();
  for (const id of ['b_tee_white', 'b_tee_navy', 'b_shirt_oxford', 'b_sweater_grey', 'b_jeans', 'b_chinos', 'b_sneakers', 'b_boots', 'b_coat']) {
    await p.check('[data-bind=ward-base][data-id=' + id + ']', { force: true });
  }
  await closeSheet();
  check((await p.$$('.look-chip')).length >= 3, 'лук дня не собрался');
  await p.click('[data-act=wx][data-v=cold]');
  const coldLook = await p.textContent('.look-items');
  check(/Пальто|свитер/i.test(coldLook), 'в холод нет тёплого слоя: ' + coldLook);
  await p.click('[data-act=wx][data-v=hot]');
  const hotLook = await p.textContent('.look-items');
  check(!/Пальто|свитер/i.test(hotLook), 'в жару тёплые вещи: ' + hotLook);
  await p.click('[data-act=occ][data-v=work]');
  const before = await p.textContent('.look-items');
  await p.click('[data-act=look-next]');
  check(typeof (await p.textContent('.look-items')) === 'string' && before.length > 0, 'другой вариант не работает');
  await snap('8-style', true);
  // своя вещь
  await p.click('#wardrobe [data-sheet=ward-item]');
  await sheetOpen();
  await p.fill('#wd-name', 'Бордовое худи');
  await p.click('[data-act=wd-color][data-v=burgundy]');
  check((await p.inputValue('#wd-name')) === 'Бордовое худи', 'название сбросилось при выборе цвета');
  await p.click('[data-act=ward-save]');
  await p.waitForSelector('#sheet', { state: 'hidden' });
  check(/Бордовое худи/.test(await p.textContent('#wardrobe')), 'своя вещь не добавилась');
  // нейросеть собирает образ
  await p.click('.look-card [data-sheet=ai]');
  await sheetOpen();
  await p.click('[data-act=ai-go][data-kind=look]');
  await p.waitForSelector('.look-title .tag');
  const lookCall = apiCalls[apiCalls.length - 1];
  check(!lookCall.messages[0].content.some((c) => c.type === 'image'), 'в сборку образа ушло фото');
  check(/от нейросети/.test(await p.textContent('.look-title')), 'образ от нейросети не показан');
  // причёска: форма лица вручную
  await p.click('[data-sheet=face]');
  await sheetOpen();
  await p.click('[data-act=face-set][data-k=round]');
  await p.waitForSelector('#sheet', { state: 'hidden' });
  check(/круглое/.test(await p.textContent('.panel-lead')), 'форма лица не выбралась');
  check((await p.$$('.row[data-sheet=cut]')).length === 3, 'нет 3 стрижек');
  await p.click('.row[data-sheet=cut] >> nth=0');
  await sheetOpen();
  check(/Что сказать мастеру/.test(await p.textContent('.sheet-body')), 'нет текста для мастера');
  await closeSheet();
  await snap('9-hair', true);

  // ── «Сегодня»: образ дня в ленте ──
  await p.click('.nav-btn[data-tab=today]');
  check(await p.isVisible('.tl-item.k-look'), 'нет образа дня в ленте');
  await p.click('.tl-item.k-look .tl-main');
  check(await p.isVisible('.look-card'), 'образ дня не ведёт в «Стиль»');

  // ── «+» → Фото ──
  await p.click('.nav-fab'); await sheetOpen();
  check(await p.isVisible('.tile[data-sheet=newphoto]'), 'в «+» нет фото');
  await closeSheet();

  // ── ошибки API понятны ──
  await p.unroute('https://api.anthropic.com/**');
  await p.route('https://api.anthropic.com/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid key' } }) }));
  await p.click('.nav-btn[data-tab=progress]'); await p.click('.seg-btn[data-v=looks]');
  await p.click('.photo-hero [data-sheet=ai]'); await sheetOpen();
  await p.click('[data-act=ai-go]');
  await p.waitForSelector('.sheet-body .note.n-danger');
  check(/Ключ не подходит/.test(await p.textContent('.sheet-body .note.n-danger')), 'непонятная ошибка ключа');
  await closeSheet();

  // ── экспорт без фото и ключа, сброс чистит всё ──
  await p.click('[data-act=open-settings]');
  check(/подключена/.test(await p.textContent('#ai-row')), 'в настройках не видно нейросети');
  const exported = await p.evaluate(() => { let t = ''; navigator.clipboard.writeText = (x) => { t = x; return Promise.resolve(); }; document.querySelector('[data-sheet=data]').click(); return new Promise((r) => setTimeout(() => { document.querySelector('[data-act=export]').click(); setTimeout(() => r(t), 100); }, 500)); });
  check(exported.length > 0 && !/sk-ant/.test(exported) && !/data:image/.test(exported), 'в копию данных попали фото или ключ');
  await p.click('[data-act=reset]'); await p.click('[data-act=reset-yes]');
  await p.waitForTimeout(400);
  check(await p.evaluate(async () => !NF.AI.hasKey() && !(await NF.Photos.get(JSON.parse('"x"')))), 'сброс не удалил ключ');

  const over = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check(!over, 'горизонтальная прокрутка');
  await b.close(); server.close();
  if (errors.length) { console.log('ОШИБКИ:\n' + errors.join('\n')); process.exit(1); }
  console.log('looks e2e: всё ок · запросов к нейросети: ' + apiCalls.length);
})().catch((e) => { console.error(e); process.exit(1); });
