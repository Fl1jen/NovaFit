/* NovaFit — фото прогресса: хранение на телефоне (IndexedDB) и подготовка снимков.
 * Полные фото лежат только в IndexedDB этого устройства; в общих данных — дата,
 * поза и маленькое превью. В интернет фото уходят, только когда ты сам нажимаешь
 * «Разобрать» (и только в нейросеть Anthropic по твоему ключу).
 */
(function (g) {
  const NF = (g.NF = g.NF || {});
  const DB = 'novafit-photos', STORE = 'photos';
  const FULL = 1568;   // длинная сторона: оптимум для разбора изображений нейросетью
  const THUMB = 360;
  let dbp = null;
  const urls = {};

  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (resolve, reject) {
      if (!g.indexedDB) { reject(new Error('noidb')); return; }
      const rq = g.indexedDB.open(DB, 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE); };
      rq.onsuccess = function () { resolve(rq.result); };
      rq.onerror = function () { dbp = null; reject(rq.error || new Error('idb')); };
    });
    return dbp;
  }

  function tx(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = function () { resolve(req ? req.result : undefined); };
        t.onerror = function () { reject(t.error || new Error('idb')); };
        t.onabort = function () { reject(t.error || new Error('idb')); };
      });
    });
  }

  function put(id, blob) { return tx('readwrite', function (st) { return st.put(blob, id); }); }
  function get(id) { return tx('readonly', function (st) { return st.get(id); }); }
  function del(id) { drop(id); return tx('readwrite', function (st) { return st.delete(id); }); }
  function clear() { Object.keys(urls).forEach(drop); return tx('readwrite', function (st) { return st.clear(); }); }

  /** Адрес картинки для <img> (blob: URL, кэшируется). */
  function url(id) {
    if (urls[id]) return Promise.resolve(urls[id]);
    return get(id).then(function (b) {
      if (!b) return null;
      urls[id] = URL.createObjectURL(b);
      return urls[id];
    });
  }
  function drop(id) { if (urls[id]) { try { URL.revokeObjectURL(urls[id]); } catch (e) { /* ignore */ } delete urls[id]; } }

  /** Картинка из файла или blob с учётом поворота из EXIF. */
  function decode(src) {
    if (src && typeof src.getContext === 'function') return Promise.resolve(src); // уже canvas
    if (g.createImageBitmap) {
      return g.createImageBitmap(src, { imageOrientation: 'from-image' }).catch(function () { return viaImg(src); });
    }
    return viaImg(src);
  }
  function viaImg(src) {
    return new Promise(function (resolve, reject) {
      const u = URL.createObjectURL(src);
      const im = new Image();
      im.onload = function () { resolve(im); setTimeout(function () { URL.revokeObjectURL(u); }, 1000); };
      im.onerror = function () { URL.revokeObjectURL(u); reject(new Error('badimage')); };
      im.src = u;
    });
  }

  function sizeOf(img) {
    return { w: img.naturalWidth || img.videoWidth || img.width, h: img.naturalHeight || img.videoHeight || img.height };
  }

  function draw(img, max) {
    const s = sizeOf(img);
    const k = Math.min(1, max / Math.max(s.w, s.h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(s.w * k));
    c.height = Math.max(1, Math.round(s.h * k));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  function toBlob(canvas, q) {
    return new Promise(function (resolve, reject) {
      if (canvas.toBlob) canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error('encode')); }, 'image/jpeg', q);
      else {
        const d = canvas.toDataURL('image/jpeg', q);
        const bin = atob(d.split(',')[1]); const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type: 'image/jpeg' }));
      }
    });
  }

  /** Подготовить снимок: полный JPEG до 1568 px + превью до 360 px (data URL). */
  function prepare(src) {
    return decode(src).then(function (img) {
      const full = draw(img, FULL);
      const th = draw(img, THUMB);
      const thumb = th.toDataURL('image/jpeg', 0.7);
      return toBlob(full, 0.86).then(function (blob) { return { blob: blob, thumb: thumb, w: full.width, h: full.height }; });
    });
  }

  /** Base64 без префикса — для отправки в нейросеть. */
  function toBase64(blob) {
    return new Promise(function (resolve, reject) {
      const r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(r.error || new Error('read')); };
      r.readAsDataURL(blob);
    });
  }

  NF.Photos = { put: put, get: get, del: del, clear: clear, url: url, drop: drop, prepare: prepare, toBase64: toBase64, FULL: FULL };
})(typeof window !== 'undefined' ? window : globalThis);
