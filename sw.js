/* 表达训练场 · Service Worker（GitHub Pages 扁平版）
 *
 * 策略：
 *   - 应用外壳（HTML / manifest / 图标）→ 预缓存，导航请求网络优先、失败回退缓存
 *   - 跨域请求（LLM 评分、语音转写）→ 完全不拦截，直接放行
 *
 * 为什么放行跨域：评分与转写必须拿实时响应，缓存只会返回过期结果；
 * 且这两类是 POST + 带 Authorization 头，Service Worker 不应介入。
 */

const VERSION = 'v3.1.4';
const CACHE = 'ec-shell-' + VERSION;

const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png'
];

/* ---------- 安装：预缓存外壳 ---------- */
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE).then(cache =>
      // 逐个添加而非 addAll：addAll 是原子的，任一资源 404 会导致整个 SW 装不上，
      // 一个漏传的图标就能让 PWA 完全失效。逐个添加可容错，失败项只告警。
      Promise.all(SHELL.map(url =>
        cache.add(url).catch(() => console.warn('[SW] 预缓存跳过（资源不可用）：' + url))
      ))
    ).then(() => self.skipWaiting())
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

  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 只处理同源；跨域（LLM / ASR）一律放行，不缓存
  if (url.origin !== self.location.origin) return;

  // 导航请求：网络优先，失败回退缓存（保证能离线打开）
  if (req.mode === 'navigate') {
    event.respondWith(
      // cache:'no-cache' 强制向服务器校验。
      // GitHub Pages 对所有文件设了 Cache-Control: max-age=600，
      // 默认 fetch 会直接用浏览器本地缓存，导致上传新版本后最多 10 分钟仍看到旧页面。
      fetch(req, { cache: 'no-cache' })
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

/* ---------- 手动更新 ---------- */
self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
