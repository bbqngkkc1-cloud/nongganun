/* 농가넌 런처 서비스워커
 * 목적: 런처(index.html·아이콘·manifest·og 이미지)를 캐시해 두어 두 번째 실행부터 바로 뜨고,
 *       네트워크가 끊겨도 런처 화면은 열리게 합니다.
 * 원칙:
 *  - 판정 앱(script.google.com iframe) 등 다른 출처 요청은 절대 가로채지 않습니다(그대로 통과).
 *  - 런처 범위(/nongganun/) 밖 요청도 건드리지 않습니다.
 *  - index.html(화면 이동)은 network-first — 새로 배포한 내용이 항상 먼저 보이도록.
 *  - 아이콘·manifest 같은 정적 자산은 stale-while-revalidate — 빠르게 보여주고 뒤에서 갱신.
 *  - 영상(mp4)은 부분(Range) 요청이 많아 캐시하지 않고 브라우저에 맡깁니다.
 */
'use strict';

var VERSION = 'v32-ui';
var CACHE_PREFIX = 'nongganun-launcher-';
var CACHE_NAME = CACHE_PREFIX + VERSION;

// 런처가 놓인 경로(예: /nongganun/). 이 범위 밖 요청은 건드리지 않습니다.
function scopePath() {
  try { return new URL(self.registration.scope).pathname; } catch (_) { return '/'; }
}

var CORE_ASSETS = [
  './',
  './index.html',
  './institutions.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './og-image.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      // 하나가 실패해도 설치는 계속 진행합니다.
      return Promise.all(CORE_ASSETS.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { return null; });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        // 우리 런처의 옛 버전 캐시만 지웁니다(같은 출처의 다른 앱 캐시는 그대로).
        if (key !== CACHE_NAME && key.indexOf(CACHE_PREFIX) === 0) return caches.delete(key);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (!request || request.method !== 'GET') return;

  var url;
  try { url = new URL(request.url); } catch (_) { return; }

  // 1) 다른 출처(script.google.com 판정 앱, 카카오 SDK 등)는 손대지 않습니다.
  if (url.origin !== self.location.origin) return;

  // 2) 런처 범위 밖(같은 출처의 다른 사이트)도 손대지 않습니다.
  var scope = scopePath();
  if (url.pathname.indexOf(scope) !== 0) return;

  // 3) 영상은 부분 요청(Range) 대응을 브라우저에 맡깁니다.
  if (/\.(mp4|webm|m4v|mov)$/i.test(url.pathname)) return;

  // 4) 서비스워커 스크립트 자체는 캐시하지 않습니다(업데이트 확인이 막히지 않도록).
  if (/\/sw\.js$/i.test(url.pathname)) return;

  // 5) 화면 이동은 network-first, 그 밖의 정적 자산은 stale-while-revalidate.
  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(staleWhileRevalidate(request));
  }
});

function cacheable(response) {
  return !!response && response.ok && response.status === 200 && response.type === 'basic';
}

function putInCache(request, response) {
  var copy = response.clone();
  caches.open(CACHE_NAME).then(function (cache) {
    return cache.put(request, copy);
  }).catch(function () { /* 저장 실패는 무시 */ });
}

function networkFirst(request) {
  return fetch(request).then(function (response) {
    if (cacheable(response)) putInCache(request, response);
    return response;
  }).catch(function () {
    return caches.match(request, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      return caches.match(scopePath()).then(function (shell) {
        return shell || offlineResponse();
      });
    });
  });
}

function staleWhileRevalidate(request) {
  return caches.match(request, { ignoreSearch: true }).then(function (hit) {
    var network = fetch(request).then(function (response) {
      if (cacheable(response)) putInCache(request, response);
      return response;
    }).catch(function () {
      return hit || Response.error();
    });
    return hit || network;
  });
}

function offlineResponse() {
  var body = '<!doctype html><html lang="ko"><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<title>농가넌</title>'
    + '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f0f7f3;color:#145236;font-family:system-ui,sans-serif;text-align:center;padding:24px">'
    + '<div><h1 style="font-size:24px;margin:0 0 8px">농가넌</h1>'
    + '<p style="margin:0;color:#3d5c4a;font-size:14px">지금은 오프라인이라 런처를 새로 불러오지 못했어요.<br>연결된 뒤 다시 열어 주세요.</p></div></body></html>';
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
