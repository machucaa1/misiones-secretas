# Instrucciones del proyecto: Misiones Secretas

## Objetivo
Crear una PWA móvil instalable para un juego de misiones secretas de cenas y fiestas, en español de España, con React + Vite, Supabase (base de datos, acceso anónimo y tiempo real), GitHub y Cloudflare Pages.

## Estilo
- Caricatura de agencia de detectives: colores vivos, contornos negros gruesos, esquinas redondeadas, botones grandes, bocadillos, sellos de «SECRETO» y animaciones suaves.
- Texto legible y diseño pensado primero para móvil.
- Mascota: castor detective original con gabardina, sombrero y lupa. Dibujarlo en SVG sencillo como componente separado para poder cambiarlo después.
- Ayuda del castor en pasos cortos con «Siguiente» y «Saltar», accesible de nuevo mediante un botón de ayuda. Tono divertido y breve.

## Pantallas y reglas
1. Inicio: crear partida o unirse con código.
2. Crear: apodo, ocasión (cena o cumpleaños) y misiones por jugador (3 por defecto).
3. Sala: código, enlace, QR, jugadores y botón «Empezar» solo para anfitrión. Entre 3 y 15 jugadores.
4. Misiones propias: ocultas hasta pulsar; cada misión muestra un jugador objetivo.
5. Final: el anfitrión termina; clasificación, misiones reveladas y «Jugar otra vez» con el mismo grupo.
- «Cumplida»: el objetivo confirma que ocurrió; suma 1 punto.
- «Acusar»: elegir jugador y escribir qué se cree que intentaba. El acusado confirma si se acertó. Si acierta, esa misión queda anulada; si falla, quien acusa pierde 1 punto.
- Un cambio de misión por jugador.
- Al volver al enlace, una persona recupera su sitio.
- No se permite leer misiones ajenas ni cambiar puntos desde el navegador. Reparto y puntuación se calculan en servidor mediante Supabase y RLS. Nunca incluir claves secretas en el cliente ni en GitHub.
- Misiones en tabla fácil de editar, con 10 ejemplos. Sin pagos ni registro.
- Se puede jugar sin instalar. Al terminar ofrecer instalación e instrucciones para Android/iPhone; explicar cómo abrir en navegador externo desde TikTok o Instagram.

## Forma de trabajo
- Avanzar en las siete fases solicitadas por el usuario: 1) base y diseño, 2) crear y unirse, 3) publicar, 4) reparto, 5) puntos, 6) final, 7) acabado.
- Tras cada fase, compilar, crear un commit local y actualizar este archivo con lo hecho y lo pendiente.
- No esperar aprobación entre fases. Detenerse cuando se necesite que el usuario cree/conecte cuentas o pegue claves, o cuando algo falle.
- Explicar los pasos al usuario en lenguaje sencillo, indicando claramente qué debe pulsar y dónde pegar texto cuando haga falta.
- Priorizar opciones gratuitas y avisar antes de cualquier coste.
- Mantener la interfaz en español de España.

## Estado de fases
- Fase 1: completada por el usuario; portada React/Vite y SVG del castor en `src/mascot/Beaver.jsx`.
- Fase 2: completada a nivel de configuración y compilación. Crear/unirse/sala con código, enlace, QR, apodos únicos, límite de 3–15, expulsión/inicio de anfitrión, persistencia local y Realtime están implementados. `npm run build` correcto; comprobación real de acceso anónimo y RPC `join_game` correcta. No se creó partida de prueba ni se verificó la experiencia completa en varios navegadores.
- Fase 3: repositorio privado GitHub configurado y `master` enviado a `https://github.com/machucaa1/misiones-secretas.git`. Falta crear/conectar el proyecto Cloudflare Pages y cargar las dos variables públicas de Supabase en su configuración de compilación. No hay `wrangler` instalado ni cuenta Cloudflare conectada en este entorno.
- Fases 4 a 7: pendientes.
