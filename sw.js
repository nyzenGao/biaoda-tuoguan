/* 表达训练场 · Service Worker
 *
 * 策略：
 *   - 应用外壳（HTML / manifest / 图标）→ 预缓存，stale-while-revalidate
 *   - 跨域请求（LLM 评分、语音转写）→ 完全不拦截，直接放行
 *   - 导航请求 → 缓存优先，断网时回退到缓存的 index.html
 *
 * 为什么放行跨域：评分与转写必须拿实时响应，缓存只会返回过期结果；
 * 且这两类是 POST + 带 Authorization 头，Service Worker 不应介入。
 */

const VERSION = 'v3.1.0';
const CACHE = 'ec-shell-' + VERSION;

const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

/* ---------- 安装：预缓存外壳 ---------- */
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      // 用 addAll 保证原子性；任一资源 404 会导致整体失败，便于及早发现
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

/* ---------- 激活：清理旧版本缓存 ---------- */
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k.startsWith('ec-shell-') && k !== CACHE)
            .map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

/* ---------- 请求拦截 ---------- */
self.addEventListener('fetch', event => {
  const req = event.request;

  // 只处理 GET
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 只处理同源；跨域（LLM / ASR）一律放行，不缓存
  if (url.origin !== self.location.origin) return;

  // 导航请求：网络优先，失败回退缓存（保证能离线打开）
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  // 静态资源：缓存优先 + 后台更新
  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req)
        .then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then(c => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

/* ---------- 手动更新：页面可通过 postMessage 触发 ---------- */
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
