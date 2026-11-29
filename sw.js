const CACHE = 'maestro-v20';
const META = 'maestro-meta';
const VOICE = 'maestro-voice'; // التسجيلات الصوتية المحفوظة على الجهاز
const META_KEY = 'https://maestro.invalid/mz-names';
const NET_WAIT = 2500; // أقصى انتظار للإنترنت قبل استخدام النسخة المحفوظة (يمنع تأخّر فتح التطبيق)

// يفعّل النسخة الجديدة فوراً دون انتظار إغلاق الصفحات
self.addEventListener('install', () => {
  self.skipWaiting();
});

// يحذف النسخ المحفوظة القديمة فقط (لا يمسّ الأغاني ولا التسجيلات الصوتية)
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE && n !== META && n !== VOICE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

// الأحدث من الإنترنت أولاً، لكن إن تأخّر الاتصال أكثر من NET_WAIT تُعرض النسخة المحفوظة فوراً
// ويستمر التحديث في الخلفية ليُستعمل في المرة القادمة
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    const net = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) cache.put(req, res.clone()).catch(() => {});
      return res;
    });
    if (!cached) return net;
    event.waitUntil(net.catch(() => {}));
    return Promise.race([
      net.catch(() => cached),
      new Promise((r) => setTimeout(() => r(cached), NET_WAIT))
    ]);
  })());
});

// ===== Web Push (عبر ntfy) =====
async function readMeta() {
  try {
    const c = await caches.open(META);
    const r = await c.match(META_KEY);
    return r ? await r.json() : {};
  } catch (e) { return {}; }
}

// يعرض إشعاراً ثم يغلقه فوراً (المتصفح يشترط إشعاراً مع كل push)
async function quiet() {
  await self.registration.showNotification('Maestro', { tag: 'mz-quiet', silent: true });
  const list = await self.registration.getNotifications({ tag: 'mz-quiet' });
  list.forEach((n) => n.close());
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let d = {};
    try { d = event.data.json(); } catch (e) {}
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (wins.some((w) => w.visibilityState === 'visible')) return; // التطبيق مفتوح ويعرضها بنفسه

    const meta = await readMeta();
    const names = meta.names || {};
    const L = meta.t || {};
    const m = d.message || {};

    if (d.event !== 'message' || !m.id) {
      return self.registration.showNotification('Maestro', { body: L.exp || '', tag: 'mz-exp' });
    }

    let title = '', body = '', from = '';
    if (m.attachment) {
      if (m.message === 'cover') return quiet();
      const pp = String(m.message || '').split('|');
      if (pp.length >= 6 && pp[4] !== '1') return quiet();
      from = String((m.message || '').split('|')[0] || '').trim().toLowerCase();
      if (!names[from]) return quiet();
      title = names[from];
      body = '🎵 ' + (m.title || '');
    } else {
      let p = null;
      try { p = JSON.parse(m.message); } catch (e) {}
      if (!p || !p.f) return quiet();
      from = String(p.f).toLowerCase();
      if (p.k === 'req') {
        title = p.n || from;
        body = (L.req || '') + ' ' + (p.n || from);
      } else if (p.k === 'acc') {
        title = p.n || from;
        body = (p.n || from) + ' ' + (L.acc || '');
      } else if (p.k === 'call') {
        if (p.a !== 'ring' || Date.now() - (p.ts || 0) > 60000) return quiet();
        title = names[from] || p.n || from;
        body = (p.v ? '📹 ' : '📞 ') + (L.call || 'مكالمة واردة');
      } else if (p.k === 'prof') {
        return quiet();
      } else if (p.k === 'rej') {
        return quiet();
      } else if (p.k === 'hb' || p.k === 'rc') {
        return quiet();
      } else {
        if (!names[from]) return quiet();
        title = names[from];
        body = (p.s ? '🎵 ' + p.s + ' ' : '') + (p.t || '');
      }
    }
    return self.registration.showNotification(title, {
      body,
      tag: 'mz-' + from,
      renotify: true,
      vibrate: [120, 60, 120],
      data: { from }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if ('focus' in w) { await w.focus(); return; }
    }
    await self.clients.openWindow(self.registration.scope);
  })());
});
