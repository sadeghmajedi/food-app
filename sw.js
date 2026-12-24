// Service Worker — Food Recorder
// استراتژی: Network First برای فایل‌های اصلی اپ + کش برای حالت آفلاین
// نسخهٔ کش باید هم‌زمان با APP_VERSION در script.js و version.json آپدیت شود

const CACHE_VERSION = "v1.14";
const NET_TIMEOUT_MS = 4000;   // v1.12: حداکثر انتظار برای شبکه پیش از نشان دادن نسخه‌ی کش‌شده
let stalledUntil = 0;          // v1.12: تا این زمان شبکه «راکد» فرض می‌شود و کش بی‌درنگ استفاده می‌شود
const CACHE_NAME = "food-recorder-" + CACHE_VERSION;

const CORE_ASSETS = [
  "./",
  "index.html",
  "style.css",
  "script.js",
  "manifest.json",
  "icon-180.png",
  "icon-192.png",
  "icon-512.png",
];

// ==================== نصب: کش‌کردن فایل‌های اصلی ====================
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(
      // v1.13: cache:"reload" تا فایل کهنه از کش HTTP وارد کش نسخه‌ی جدید نشود
      CORE_ASSETS.map((f) => new Request(f, { cache: "reload" }))
    ))
  );
});

// ==================== فعال‌سازی: حذف کش‌های نسخه‌های قدیمی ====================
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("food-recorder-") && key !== CACHE_NAME) // فقط کش‌های همین اپ
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// ==================== دریافت پیام از صفحه برای فعال‌سازی فوری نسخهٔ جدید ====================
self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// ==================== استراتژی fetch ====================
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // version.json همیشه مستقیم از شبکه خوانده شود؛ هرگز نباید کش شود
  // چون مبنای تشخیص «نسخهٔ جدید موجود است» در چک آپدیت است
  if (url.pathname.endsWith("version.json")) {
    event.respondWith(
      fetch(event.request, { cache: "no-store" }).catch(
        () => new Response(JSON.stringify({}), { headers: { "Content-Type": "application/json" } })
      )
    );
    return;
  }

  // بقیهٔ فایل‌ها: Network First (همیشه سعی کن نسخهٔ تازه از شبکه بگیری) و اگر آفلاین بودیم، از کش.
  // v1.12 — کار با اینترنت مختل (همان درس PFM v1.38.2): اگر اینترنت وصل باشد ولی سایت جواب ندهد
  // (نه پاسخ، نه خطا)، قبلاً صفحه تا ابد سفید می‌ماند. حالا حداکثر NET_TIMEOUT_MS منتظر شبکه می‌مانیم و بعد
  // نسخه‌ی کش‌شده نشان داده می‌شود؛ دریافت از شبکه در پس‌زمینه ادامه دارد و اگر رسید کش را به‌روز می‌کند.
  const req = event.request;
  // اگر همین چند لحظه پیش شبکه جواب نداده، برای بقیهٔ فایل‌ها (style.css، script.js) دوباره ۴ ثانیه صبر نکن
  const waitMs = Date.now() < stalledUntil ? 0 : NET_TIMEOUT_MS;
  // v1.13: HTML، JS و CSS با سرور تطبیق داده می‌شوند (no-cache) تا فایل‌های دو نسخه با هم ترکیب نشوند
  const net = (url.origin === self.location.origin
    ? fetch(req.url, { cache: "no-cache", credentials: "same-origin" })
    : fetch(req)).then((networkResponse) => {
    stalledUntil = 0;
    if (networkResponse && networkResponse.status === 200) {
      const responseClone = networkResponse.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(req, responseClone));
    }
    return networkResponse;
  });
  const fromCache = () =>
    caches.match(req).then((cached) => cached || (req.mode === "navigate" ? caches.match("index.html") : null));
  event.respondWith(new Promise((resolve) => {
    let settled = false;
    net.then(
      (r) => {
        if (settled) return;
        if (r.status < 400 || url.origin !== self.location.origin) { settled = true; resolve(r); return; }
        // v1.14: خطای سرور (مثل 503) هم مثل قطع شبکه است؛ اگر کش سالم هست همان استفاده شود
        fromCache().then((c) => { if (!settled) { settled = true; resolve(c || r); } });
      },
      // index.html فقط برای خود صفحه (داخل fromCache)، نه به‌جای script.js یا style.css
      () => fromCache().then((c) => {
        if (!settled) { settled = true; resolve(c || Response.error()); }
      })
    );
    setTimeout(() => {
      if (settled) return;
      stalledUntil = Date.now() + 30000;
      fromCache().then((c) => { if (c && !settled) { settled = true; resolve(c); } });
    }, waitMs);
  }));
  event.waitUntil(net.catch(() => {}));
});
