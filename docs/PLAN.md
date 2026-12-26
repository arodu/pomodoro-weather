# Plan y checklist de paridad

Estado a 2026-12-26. Referencia: `../clima-pomodoro` (escritorio).

## Fase 1 — Base PWA (HECHO)

- [x] Shell instalable: `manifest.webmanifest`, iconos 192/512/maskable/apple, `.nojekyll`, workflow de GitHub Pages con rutas relativas.
- [x] Service worker: precache del shell, navegación offline a `index.html`, cache-first same-origin, limpieza de versiones viejas.
- [x] Layout vertical móvil-first con canvas a pantalla completa, HUD superior/inferior translúcido con color de banda dinámico, safe-areas, fuente Fredoka local.
- [x] Configuración web completa en `localStorage` (con sanitizado): ubicación, viaje automático + umbral, pomodoro, sonido/volumen, notificaciones, colores de acento, refresco del clima, borrar caché, restablecer.
- [x] Primera vez: onboarding (“Usar mi ubicación” / buscar ciudad / San Juan de los Morros). Geocodificación inversa con fallback a coordenadas.
- [x] Viaje: chequeo silencioso con GPS si el permiso ya está concedido; actualiza sola si distancia ≥ umbral (25 km por defecto; máx. 1 chequeo/15 min y al volver a la pestaña).
- [x] Clima Open-Meteo: actual + hourly (temp, WMO, prob. lluvia, viento) + salida/puesta; caché offline 6 h; respaldo sin red con zona horaria de ciudad; refresco periódico.
- [x] Pomodoro con deadlines, pausa/reanudar, descanso largo cada N, auto-inicio, alarma Web Audio, notificaciones del navegador, barra de progreso y acentos por estado.
- [x] Línea de tiempo con vista previa (temp/clima/viento interpolados) y retorno suave a la hora real.
- [x] Escena vertical hi-bit fiel al escritorio (`240×H`, H 420–600 según aspecto): cielo Bayer, sol/luna fases, estrellas, nubes cel-shaded de base recta (8 sprites) con entrada desde borde + disolución + techo Bayer, Los Morros completos cel-shaded con tonos precalculados, lomas, bruma Bayer, nieve en cumbres, lago con reflexión/horizonte/columna con lengüetas/rizos/ondas de lluvia, cabaña 3D (fachada a dos aguas, tejas, ventanas con cruceta, puerta, chimenea) + humo + muelle con pilotes + **bote actor** (amarrado/cruce/pesca/regreso), arboleda venezolana por especie (samán, ceiba, cují, araguaney feb–may, palmas), arboleda lejana, arbustos, primer plano con promontorio + banco + palmas en silueta + juncos/eneas + aves + luciérnagas.
- [x] Clima en escena: lluvia, nieve, granizo en tormentas fuertes, niebla en franjas, relámpagos, arcoíris con prob. lluvia ≥60 %, estrellas fugaces, fuegos artificiales (24/25/31 dic, 1 ene).
- [x] Transiciones suaves de clima y hora (sin reinicios; nubes no aparecen de golpe).
- [x] Iconos PWA (192/512/maskable/apple) derivados del icono original de escritorio (`assets/icon-source.png`).
- [x] Correcciones de revisión: `barSignature`, carrera de `refreshWeather` con cambio de ubicación, `maybeTravelCheck` solo con permiso `granted`, slider con teclado, restablecer refresca el clima, campos numéricos vacíos usan defaults, pomodoro con calendario encadenado y tick en intervalo.
- [x] Pruebas Node (17) + verificación visual headless (4 tamaños, 9 climas) + offline.

## Fase 2 — Paridad de escena y eventos (PENDIENTE)

- [ ] Eventos de cielo del escritorio: satélite, avión con luz roja, Venus (lucero), halo lunar/parhelios, velo de nube, eclipse lunar (fechas `LUNAR_ECLIPSES`), rayos crepusculares, relámpago de calor.
- [ ] Lluvia de meteoros por fechas (`METEOR_SHOWERS`: Cuadrántidas, Líridas, Eta Acuáridas, Perseidas, Oriónidas, Leónidas, Gemínidas, Úrsidas) en vez de probabilidad genérica.
- [ ] Chubasco con sol (`sun_shower`) como evento con ciclo y arcoíris ligado a él (hoy el arcoíris es una función senoidal simple).
- [ ] Acumulación de nieve en el suelo, techos/árboles y ventisqueros (el granizo en tormentas fuertes ya está).
- [x] Bote único actor: amarrado, cruce ocasional o sale a pescar con remero/caña/boya/picada/farol/regreso.
- [ ] Escena viva restante: pescador en muelle (compartido con el bote), patos, garza, mariposas/libélula, capibara, saltos de pez, TV parpadeante, hojas que caen con viento, nenúfares, guirnalda de luces, reflejo de fuegos artificiales.
- [x] Árboles por especie (samán/ceiba/cují/araguaney) con plantilla cel-shaded por tamaño y floración mar–abr (parcial feb/may); palmas/chaguaramos.
- [ ] Detalles hi-bit: pulir sombreado de copas, reflejo de nubes/árboles, disposición de nubes, opciones de calidad/rendimiento en móviles lentos (bajar fps o resolución lógica).
- [ ] Eventos ligados al clima que faltan: `heat lightning`, ráfagas (`wind_boost`), niebla que se abre (`fog_open`), viento afectando lluvia/hojas/humo con la misma fórmula del escritorio (parcialmente hecho).

## Fase 3 — PWA / UX (PENDIENTE)

- [ ] Botón/aviso “Instalar app” (`beforeinstallprompt`) y guía iOS (Compartir → Añadir a pantalla de inicio).
- [ ] Aviso de nueva versión del SW (“Actualizar”) y recarga controlada.
- [ ] Exportar/importar configuración (JSON) y restablecer solo ubicación.
- [ ] Unidades: °F opcional; reloj 12/24 h ya existe en config (añadir control en el diálogo si se desea).
- [ ] Pantalla de detalle del clima (sensación térmica, viento, prob. lluvia) y fase lunar.
- [ ] Accesibilidad: revisar contraste, roles ARIA del slider y del diálogo, tamaños de toque; probar en Android real (Chrome) e iOS Safari.
- [ ] Optimizar batería: pausar rAF cuando no está visible (ya), reducir fps en `prefers-reduced-motion`, revisar coste por frame en móvil.
- [ ] Pruebas E2E automatizadas (Playwright) y lint (eslint/prettier opcional sin añadir build).

## Fase 4 — Publicación

- [ ] Crear repo GitHub `clima-pomodoro-pwa`, push, activar Pages con GitHub Actions y verificar en `https://<usuario>.github.io/clima-pomodoro-pwa/` (HTTPS, SW, instalación en Android).
- [ ] (Opcional) Publicar en Play Store vía Bubblewrap/TWA.
