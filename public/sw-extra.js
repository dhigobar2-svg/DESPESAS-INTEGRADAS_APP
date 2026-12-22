// Código próprio carregado pelo service worker gerado (vite.config.ts →
// workbox.importScripts): notificações e "Compartilhar → Despesas".

self.addEventListener("push", (ev) => {
  let d = {};
  try { d = ev.data ? ev.data.json() : {}; } catch { /* carga ilegível */ }
  ev.waitUntil(self.registration.showNotification(d.titulo || "Despesas Integradas", {
    body: d.corpo || "Toque para ver as contas em aberto.",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: "vencimentos",       // o aviso do dia substitui o anterior
    renotify: true,
    lang: "pt-BR",
    data: { url: d.url || "/?tela=expenses&ver=vencimentos" },
  }));
});

self.addEventListener("notificationclick", (ev) => {
  ev.notification.close();
  const url = new URL(ev.notification.data?.url || "/", self.location.origin).href;
  ev.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abertas) {
      try {
        await c.focus();
        // O app aberto troca de tela sozinho; só recarrega se ele não responder.
        const atendeu = await new Promise((ok) => {
          const canal = new MessageChannel();
          canal.port1.onmessage = () => ok(true);
          setTimeout(() => ok(false), 1500);
          c.postMessage({ tipo: "abrir", url }, [canal.port2]);
        });
        if (!atendeu) await c.navigate(url);
        return;
      } catch { /* tenta a próxima */ }
    }
    await self.clients.openWindow(url);
  })());
});

// Foto/print ou texto compartilhado por outro app: guarda e abre o lançamento.
self.addEventListener("fetch", (ev) => {
  const url = new URL(ev.request.url);
  if (ev.request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/compartilhar") return;
  ev.respondWith((async () => {
    try {
      const f = await ev.request.formData();
      await caches.delete("compartilhado");
      const cache = await caches.open("compartilhado");
      const fotos = f.getAll("fotos").filter((x) => typeof x !== "string" && x.size);
      await Promise.all(fotos.map((foto, i) =>
        cache.put(`/compartilhado/${i}`, new Response(foto, { headers: { "Content-Type": foto.type } }))));
      const texto = [f.get("titulo"), f.get("texto")].filter(Boolean).join("\n");
      if (texto) await cache.put("/compartilhado/texto", new Response(texto));
    } catch { /* abre o app mesmo assim */ }
    return Response.redirect("/?rapido=compartilhado", 303);
  })());
});
