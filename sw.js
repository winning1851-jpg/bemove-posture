const C='bemove-v15';
const FILES=['./','./index.html','./app.js','./analysis.js','./hero.js','./logo.js','./img/logo-mark.png','./img/logo-hex.png','./img/push-beyond.png','./firebase-config.js','./mp/fb.js','./manifest.json','./icon-180.png','./icon-192.png','./icon-512.png','./mp/vision_bundle.mjs','./mp/pose_model.js','./mp/wasm/vision_wasm_internal.js','./mp/wasm/vision_wasm_internal.wasm'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;e.respondWith(fetch(e.request).then(r=>{if(r.ok&&new URL(e.request.url).origin===location.origin){const cp=r.clone();caches.open(C).then(c=>c.put(e.request,cp))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true})))});
