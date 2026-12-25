# HANDOFF - Cronometro Ciclismo

Sesion de trabajo: 29 nov 2026 (ver `git log` para la fecha del ultimo cambio). Usuaria: Nancy (Nancyms1012). UI en español, sin instalar software (todo por git push / navegador). Recarga con Ctrl+Shift+R tras cada cambio.

- Repo: Nancyms1012/cronometro-ciclismo, rama `main` (push directo a main).
- Sitio: https://nancyms1012.github.io/cronometro-ciclismo/ (GitHub Pages; tarda ~30-60 s en publicar).
- Sitio estatico HTML + CSS + JS. Sin build. Archivos: `index.html`, `styles.css`, `app.js` (cronometro), `nube.js` (respaldo en la nube), `general.html` + `general.js` (tabla general de la serie), `supabase/crono_schema.sql` (SQL de las tablas de la nube).
- Datos en `localStorage`: `cronometro-ciclismo` (evento actual), `cronometro_tab` (pestaña activa), `cronometro-serie` (serie por fechas, compartida con general.html) y `cronometro_sb_sesion` (sesion de la nube).

## Relacion con otras apps

Independiente de La Copa (control-evento / formulario-inscripciones) en codigo y datos. Comparte solo el **proyecto de Supabase** `ijqalxopeqyqfzwpfmfj` (el de La Copa, llamado "inscripciones") para el respaldo en la nube, con tablas propias `crono_*` protegidas con login (ver "Respaldo en la nube"). Cada evento tiene un `eventoId` unico que se usa como `id` en la nube.

## Estado guardado (localStorage `cronometro-ciclismo`)

`eventoId, tipoEvento, formatoEvento, pasos, configVueltas, porcentajeCorte, nombreCarrera, distancia, eventos, corredores, llegadas, salidasDesfase, estadosCorredor, corredoresQueSalieron` (se arma con `armarEstado()`; `guardarDatos()` lo guarda y no hace nada si `window.__noGuardar`)

- `corredores[]`: `{dorsal, nombre, equipo, categoria, evento, licencia, sexo, cedula, uci}` (dorsal es string; sexo 'M'|'F'|''; cedula y uci solo letras/numeros, opcionales).
- `llegadas[]`: clasificacion. En modo clasico se llena al registrar; **en modo por vueltas se DERIVA de `pasos`** con `recalcularLlegadasDesdePasos()` (no editar `llegadas` a mano en ese modo). Trae `vueltas`.
- `pasos[]`: `{dorsal, tiempo}` un registro por paso por meta (tiempo = cronometro en ms). El numero de vuelta se calcula por orden de tiempo.
- `salidasDesfase`: minutos de desfase por `evento|categoria` (o categoria sola).
- `configVueltas`: `{ "evento|categoria": { vueltas, minutos, vueltasFinal } }`. XCO usa `vueltas`; XCC/XCE usan `minutos` y opcional `vueltasFinal`.
- `estadosCorredor`: `{dorsal: 'DNS'|'DNF'|'DSQ'|'LAP'}`.
- `porcentajeCorte`: 80 por defecto (1-100).

## Interfaz

- Barra fija arriba (`.encabezado-app`) con boton de barras (`#btn-menu`), etiqueta del tipo de evento y, a la derecha, el boton **NUBE** (`#btn-nube`, color `#CCFF33`).
- Pestañas (`.tabs-principales`, `data-tab` en `#layout-principal`): `config`, `carrera`, `ajustes`, `premiacion`, `exportar` y `general` (solo visible con formato "Serie por fechas").
- El menu abre **paneles flotantes** (clase `.flotante-activo` sobre `.grupo-config`, `.grupo-ajustes`, `.sec-premiacion`, `.sec-exportar`) debajo de la tira fija `.grupo-carrera` (secciones 4 y 5, sticky en pantallas >= 900 px). Si se usa el menu desde otra pestaña, vuelve a Carrera. Boton "Pagina completa" pasa el panel a su pestaña. En pantallas < 900 px el panel tapa casi todo (limitacion conocida).
- Numeracion: 1-3 Configuraciones, 4-6 Carrera, 7-8 Ajustes en carrera, 9 Premiacion, 10 Exportar. Nancy pide mantener el orden numerico al mover secciones.

## Funciones clave en `app.js`

- Tipo de evento: `esModoVueltas()`, `aplicarTipoEvento()` (no deja cambiar entre modo clasico y por vueltas si ya hay resultados).
- Orden: `cmpGeneral` (vueltas desc, `tiempo`), `cmpCategoria` (vueltas desc, `tiempoReal`); en modo clasico equivalen al orden por tiempo de antes. `difTexto()` arma "+tiempo" o "-N vuelta(s)".
- Vueltas: `registrarVuelta`, `infoCategoria` (lider por vuelta, 1a vuelta, % de corte, corte, total, fin del lider), `haTerminado`, `categoriaCerrada`, `renderizarPanel80`, `renderizarConfigVueltas`, `renderizarUltimasVueltas`, `aplicarEstadoVueltas`, `marcarLapRapido`.
- Premiacion: `construirPremiacion(filtroSexo)`; en XCC/XCE queda PARCIAL hasta que la categoria cierre (lider termino y todos terminaron o tienen estado).
- Sexo: `normalizarSexo()`; filtro `#filtro-sexo-premiacion` afecta pantalla y CSV de premiacion.
- Identificadores: `limpiarId()`; serie: `aplicarFormatoEvento()`, `enviarResultadosSerie()`, `leerSerie()` / `actualizarSerie()`.
- `nube.js`: `iniciarSesionNube`, `sincronizarNube`, `respaldarAntesDeBorrar`, `listarEventosNube` / `cargarEventoNube`, `cargarSerieNube`, `renderizarNube`.
- `general.js`: `buscarCorredor`, `similitudNombres`, `calcularGeneral`, `restaurarSerie`, `guardarEstadoSerie`.

## Reglas confirmadas con Nancy

- Atletismo y XCM se mantienen como estaban (una llegada por corredor).
- **Clasificacion general (seccion 6) = orden de llegada** (T. Crono, el reloj general), independiente del T. Real. **Clasificacion por categoria, premiacion y exportaciones por categoria = T. Real** (T. Crono − desfase de la categoria). Nancy aclaro que la "tabla general que suma fechas" es otra cosa (`general.html`).
- XCC/XCO/XCE: calculo **por categoria**, no por tanda. El lider de una vuelta es el primero de la categoria en cruzarla.
- 80%: 80% (ajustable, a veces 60) de la 1a vuelta del lider, fijo toda la carrera; desde la 2a vuelta, corte = acumulado del lider en su ultima vuelta + ese valor.
- -X lap = vueltas del lider de la categoria − vueltas completadas del corredor.
- DNF/DSQ **si** con vueltas (caida, averia); DNS **no** con vueltas.
- Vueltas totales XCC/XCE = duracion ÷ 1a vuelta del lider, **redondeado a la mas cercana** (decision de Nancy: dejarlo asi por ahora; verificar contra el criterio de los jueces).

## Serie por fechas

Decision de Nancy: **dos paginas separadas pero conectadas** (cronometro + `general.html`), no una sola.

- `formatoEvento` ('unica' | 'serie') se guarda en el estado. Con 'serie' se muestran los elementos con `data-requiere-serie`: pestaña y opcion de menu **Tabla general** (carga `general.html` en `<iframe id="iframe-general">` la primera vez), los 4 campos de la serie en Configuraciones (nombre, cantidad de fechas, fecha actual, fechas a descartar) y el boton **Enviar resultados a la tabla general** (Exportar).
- **Datos compartidos** en `localStorage['cronometro-serie']`: `{config, tablaCorredores, tablaPuntos, resultadosFechaActual}`. Ambas paginas usan `leerSerie()` / `actualizarSerie(patch)` (merge parcial) y se avisan con el evento `storage`. "Nueva competencia" NO borra esta clave: la serie sigue entre fechas. El boton "BORRAR TODO" de general.html la vacia.
- `general.js` ahora **guarda y restaura** su estado (tabla acumulada, tabla de puntos, resultados, config) y recalcula al abrir.
- `enviarResultadosSerie()`: posicion por categoria (evento|categoria) ordenada por `cmpCategoria` (T. Real; en vueltas, mas vueltas primero); DNF/DSQ/DNS con su estado (0 puntos); corredores sin registro se mandan como DNS. -X lap queda clasificado normal.
- **No hace falta importar nada** (las importaciones de general.html son opcionales): si no hay tabla de puntos usa 100 a 1 por defecto, y los corredores que no estan en la tabla acumulada se agregan solos desde los resultados enviados. Importar la tabla acumulada solo sirve si la serie ya tiene fechas corridas fuera del cronometro.
- Flujo por fecha: 1) en Configuraciones poner la "Fecha actual"; 2) correr la fecha; 3) Exportar > Enviar resultados; 4) en Tabla general pulsar CALCULAR (los puntos de esa fecha se suman a lo acumulado).
- **Union de corredores entre fechas** (`buscarCorredor` en general.js), en este orden: 1) **cedula**, 2) **UCI ID**, 3) **dorsal** (no se une si la cedula/UCI difieren o si los nombres son claramente distintos, porque un dorsal puede reutilizarse por otra persona), 4) **nombre aproximado** (`similitudNombres`: ignora tildes, mayusculas y orden de palabras, tolera errores de escritura y nombres incompletos; umbral 0.82 y diferencia minima de 0.05 con el segundo candidato para evitar ambiguedad). Si nada coincide se agrega como corredor nuevo. Al unir se completan cedula/UCI faltantes y se actualiza el dorsal al mas reciente. Al calcular se avisa cuantos se unieron por cada criterio y se listan las uniones por nombre para revisarlas. (Nancy, 29 nov 2026: "por ahora dorsal; si el dorsal cambia, cedula o UCI ID, o como ultima opcion nombre pero no exacto".)
- Los corredores del cronometro tienen campos opcionales `cedula` y `uci` (registro, edicion, importacion CSV con columnas `Cedula` y `UCI_ID`, exportar base de datos, envio a la tabla general). Se guardan solo letras y numeros; cedulas en notacion cientifica de Excel se ignoran con aviso (hay que formatear la columna como Texto). `general.js` tambien acepta `CEDULA` y `UCI_ID` en la tabla acumulada y en los resultados importados.
- general.js maneja hasta 7 fechas de puntos (I a VII); la fecha actual debe ser <= 7.

## Respaldo en la nube (Supabase) - implementado y ACTIVO

Decision de Nancy (29 nov 2026): usar el proyecto de Supabase de La Copa (`ijqalxopeqyqfzwpfmfj`, llamado "inscripciones") **sin mezclar datos**, y **proteger con login** (opcion C).

- Tablas nuevas con prefijo `crono_` (SQL en `supabase/crono_schema.sql`, Nancy lo corre a mano en el SQL Editor): `crono_eventos` (una fila por evento, `datos` jsonb con el estado completo; `id` = `eventoId`) y `crono_series` (una fila por usuario con el contenido de `cronometro-serie`). No toca tablas de La Copa.
- Seguridad: RLS activo, politicas solo para `authenticated` con `user_id = auth.uid()`, y `revoke` al rol `anon`. Se necesita un usuario en **Authentication > Users** (correo + contraseña, "Auto Confirm User"). Recomendado desactivar "Allow new users to sign up" (las otras apps de La Copa usan su propio login en `usuarios_evento`, no Supabase Auth).
- Cliente: `nube.js` (sin librerias; `fetch` directo a `/auth/v1` y `/rest/v1`), con la llave **anon** publica (la proteccion real es RLS). Sesion en `localStorage['cronometro_sb_sesion']` con refresco automatico del token.
- UI: Configuraciones > 1 > **Respaldo en la nube** (boton **Iniciar sesion** tambien en `#CCFF33`, Guardar ahora, Cargar evento, Cargar serie, Cerrar sesion) y un **boton NUBE** en la barra superior derecha, color `#CCFF33` (pedido por Nancy): sin sesion abre el formulario de acceso; con sesion hace "Guardar ahora". Texto: NUBE / NUBE ... / NUBE OK / NUBE ! (con borde rojo si hay error).
- Comportamiento: respaldo automatico cada 20 s (solo si cambio algo, hay sesion e internet); "Nueva competencia" sube el evento actual antes de borrar; "Cargar evento" guarda el actual y reemplaza los datos del navegador (usa `window.__noGuardar` para que el guardado automatico no pise lo cargado). La app sigue funcionando sin sesion y sin internet (localStorage).
- Estado de pruebas: tablas `crono_*` creadas en el proyecto real (verificado: anon recibe "permission denied"). Nancy inició sesión con un usuario de Supabase Auth y **pudo respaldar en la nube (probado contra el proyecto real, dic 2026)**. Antes se había probado contra un Supabase simulado.

## Pendientes / ideas

0. ~~Activar el respaldo en la nube~~ HECHO (tablas creadas, usuario creado, login y guardado probados por Nancy). Recomendado aún: desactivar "Allow new users to sign up" si ninguna otra app crea usuarios en ese proyecto.
1. Probar el modo por vueltas en una carrera real o de practica.
2. Probar el respaldo en la nube con las tablas reales; mas adelante, si hace falta, separar el evento en tablas por corredor/vuelta.
3. Porcentaje de corte por categoria (hoy es uno solo para todo el evento) si hace falta.
4. Pantallas < 900 px: la tira del cronometro no queda fija y el panel flotante tapa el dorsal.
5. XCC/XCE: no hay cierre automatico de carrera ni "tiempo restante"; la duracion solo sirve para estimar vueltas.
6. `exportarPendientes` / `exportarSinRegistro` siguen usando "tiene al menos una llegada"; en modo por vueltas conviene revisarlos.
7. Clasificacion general por puntos (`general.html`) no se adapto al modo por vueltas.

## Trampas para trabajar y probar (sandbox)

- Node: `bash -lc 'node --check app.js'`.
- Flujo usado: rama de prueba -> push -> probar -> merge fast-forward a `main` -> borrar rama. No dejar ramas de prueba.
- Para probar en navegador headless el sitio local no es accesible; se sirve la rama con jsDelivr (`https://cdn.jsdelivr.net/gh/Nancyms1012/cronometro-ciclismo@<SHA>/...`) interceptando una URL falsa con `page.route` (jsDelivr devuelve text/plain, hay que reenviar con el content-type correcto). Usar el SHA exacto del commit (la rama se cachea).
- Al sembrar `localStorage` para pruebas: la app guarda en `beforeunload`, asi que sembrar con `addInitScript` (una sola vez por sesion) y no con `evaluate` + `reload`.
- Si el repo local da "bad object HEAD": clonar de nuevo.
- Los cambios de estilo/estructura deben mantener los IDs existentes: `app.js` los busca por `getElementById` al cargar.


## Serie hasta 7 fechas (dic 2026)
`general.js`: `MAX_FECHAS = 7`, `ROMANOS`, `nFechas()`; columnas de la tabla, Top 5, CSV y PDF se arman según la cantidad de fechas configurada (2 a 7); `normalizarPtos()` completa con ceros los datos viejos de 5 fechas. Cantidad de fechas y fecha actual: máx. 7 en `index.html` y `general.html`.
