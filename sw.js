
importScripts(
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js"
);

var C = "timbre-v3-push";
var F = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png"
];

var CFG = {
  apiKey: "AIzaSyBCBENlMqT-8132pOgNKz44PO0Zj_EOCuc",
  authDomain: "timbre-covide.firebaseapp.com",
  projectId: "timbre-covide",
  storageBucket: "timbre-covide.firebasestorage.app",
  messagingSenderId: "156370055673",
  appId: "1:156370055673:web:053f8a11d2b4c53b868d28"
};

firebase.initializeApp(CFG);

var messaging = firebase.messaging();

messaging.onBackgroundMessage(function(payload) {
  var d = payload.data || {};

  var title = d.title || "🔔 Timbre COVIDE";

  var options = {
    body: d.body || "Alguien está tocando tu timbre.",
    icon: new URL("icon-192.png", self.registration.scope).href,
    badge: new URL("icon-192.png", self.registration.scope).href,
    tag: d.id ? "timbre-" + d.id : "timbre-covide",
    renotify: false,
    data: {
      url: self.registration.scope,
      id: d.id || ""
    }
  };

  return self.registration.showNotification(title, options);
});

self.addEventListener("notificationclick", function(event) {
  event.notification.close();

  var url = event.notification.data &&
    event.notification.data.url
      ? event.notification.data.url
      : self.registration.scope;

  event.waitUntil(
    self.clients.matchAll({
      type: "window",
      includeUncontrolled: true
    }).then(function(list) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].url.indexOf(self.registration.scope) === 0) {
          return list[i].navigate(url).then(function(client) {
            return client.focus();
          });
        }
      }

      return self.clients.openWindow(url);
    })
  );
});

self.addEventListener("install", function(e) {
  e.waitUntil(
    caches.open(C).then(function(c) {
      return c.addAll(F);
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", function(e) {
  e.waitUntil(
    caches.keys().then(function(k) {
      return Promise.all(
        k.filter(function(x) {
          return x !== C;
        }).map(function(x) {
          return caches.delete(x);
        })
      );
    })
  );
  self.clients.claim();
});

self.addEventListener("fetch", function(e) {
  if (e.request.method !== "GET") return;

  e.respondWith(
    fetch(e.request).then(function(r) {
      var cp = r.clone();
      caches.open(C).then(function(c) {
        c.put(e.request, cp);
      });
      return r;
    }).catch(function() {
      return caches.match(e.request).then(function(m) {
        return m || caches.match("index.html");
      });
    })
  );
});
