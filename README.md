# Cronometro Ciclismo

Aplicacion web para cronometrar competencias de ciclismo y atletismo. Funciona en el navegador, sin servidor y sin internet (los PDF necesitan internet la primera vez para cargar jsPDF).

- Sitio: https://nancyms1012.github.io/cronometro-ciclismo/
- Contexto completo para retomar el trabajo: [HANDOFF.md](./HANDOFF.md)

## Tipos de evento

Se elige en **Configuraciones > 1. Configuracion del Evento**.

| Tipo | Modo | Que cambia |
|---|---|---|
| Atletismo, XCM | Una sola llegada por corredor | Clasificacion por tiempo (comportamiento original) |
| XCC, XCO, XCE | Por vueltas | Cada paso por meta suma una vuelta; clasificacion por vueltas y luego tiempo |

## Formato del evento

En **Configuraciones > 1** hay un selector **Formato del evento**:
- **Fecha unica** (por defecto): un solo evento.
- **Serie por fechas (suma de puntos):** habilita la pestaña **Tabla general** (y su opcion en el menu de barras), que muestra `general.html` dentro de la app (acumulado de puntos con descartes, Top 5 y PDF), los campos de la serie en Configuraciones y el boton **Enviar resultados a la tabla general** en Exportar. La tabla acumulada, la tabla de puntos y los resultados se guardan en el navegador (`cronometro-serie`) y "Nueva competencia" no los borra. En la serie, los corredores se unen entre fechas por cedula, luego UCI ID, luego dorsal y, como ultima opcion, por nombre aproximado. No hace falta importar archivos: la tabla se arma con los resultados enviados (puntos 100-1 por defecto); la importacion de tabla acumulada es opcional para series con fechas previas. Al volver a "Fecha unica" la pestaña se oculta.

## Pantallas

- **Barra superior fija:** icono de barras (menu) y etiqueta con el tipo de evento.
- **Pestañas (pagina completa):** Configuraciones, Carrera, Ajustes en carrera, Premiacion, Exportar. Se recuerda la ultima usada.
- **Menu de barras:** abre cualquiera de esas secciones como panel flotante sobre Carrera, sin ocultar el cronometro ni el campo de dorsal. El panel tiene boton "Pagina completa". Esc cierra.

| Seccion | Pestaña | Contenido |
|---|---|---|
| 1 | Configuraciones | Nombre, distancia, eventos, tipo de evento, nueva competencia |
| 2 | Configuraciones | Registrar corredores (dorsal, nombre, equipo, categoria, evento, licencia, sexo), importar CSV, plantilla, exportar base de datos |
| 3 | Configuraciones | Horarios de salida (desfase por categoria); en modo por vueltas: vueltas (XCO) o duracion (XCC/XCE), vueltas finales opcionales y porcentaje de corte |
| 4 | Carrera | Cronometro |
| 5 | Carrera | Registrar llegadas (o vueltas) por dorsal |
| 6 | Carrera | Clasificacion general (+ panel de la regla del 80% en modo por vueltas) |
| 7 | Ajustes en carrera | Control DNS / DNF / DSQ (+ -X LAP en modo por vueltas) |
| 8 | Ajustes en carrera | Correcciones de llegada (eliminar, modificar tiempo) |
| 9 | Premiacion | Top 5 por categoria, con filtro por sexo |
| 10 | Exportar | Exportar por categoria o evento (CSV y PDF) |

## Modo por vueltas (XCC / XCO / XCE)

- **Registro:** dorsal + Enter suma una vuelta. Debajo se ven las ultimas 3 vueltas.
- **Clasificacion:** mas vueltas primero, luego menor tiempo. "-1 vuelta" si va una vuelta atras de su lider de categoria.
- **XCO:** vueltas fijas por categoria; al completarlas el corredor termina.
- **XCC / XCE:** duracion en minutos por categoria. Vueltas totales = duracion ÷ 1a vuelta del lider, redondeado a la vuelta mas cercana (se puede fijar a mano). Avisa "ULTIMA VUELTA" y cuando el lider termina; despues cada corredor termina al cruzar la meta.
- **Regla del 80%** (por categoria): 80% de la 1a vuelta del lider (fijo); desde la 2a vuelta, corte = acumulado del lider + ese valor. El porcentaje se cambia en Configuraciones (a veces 60). Muestra botones para marcar "-X lap" a quienes pasan el corte.
- **Estados:** DNF y DSQ se permiten con vueltas (salen de la clasificacion y quedan abajo con sus vueltas). DNS no se permite con vueltas. -X LAP = vueltas del lider de la categoria − vueltas del corredor; sigue clasificado.

## Tiempos

- **T. Crono:** tiempo del cronometro general al cruzar la meta.
- **T. Real:** T. Crono menos el desfase de salida de la categoria; es el tiempo que realmente hizo el corredor.
- La **clasificacion general** (seccion 6) se mantiene por orden de llegada (T. Crono). Las clasificaciones **por categoria**, la premiacion y sus exportaciones usan T. Real.

## Importar corredores

CSV con encabezado: `Dorsal, Nombre, Equipo, Categoria, Evento, Sexo, Cedula, UCI_ID` (cedula y UCI ID opcionales; en Excel formatea esas columnas como Texto) (acepta `,` `;` o tabulador; tambien Licencia). Sexo: M/F, Masculino/Femenino, Hombre/Mujer. Hay plantilla descargable.

## Archivos

- `index.html` - Estructura y logica de pestañas/menu/panel flotante
- `styles.css` - Estilos
- `app.js` - Logica de la aplicacion
- `nube.js` - Respaldo en la nube (Supabase, con login)
- `general.html`, `general.js` - Tabla general de la serie por fechas (acumulado de puntos, Top 5, PDF)
- `supabase/crono_schema.sql` - SQL de las tablas de la nube
- `HANDOFF.md` - Contexto, decisiones y pendientes

## Respaldo en la nube (opcional)

Configuraciones > 1 > **Respaldo en la nube**: inicia sesion con tu cuenta de Supabase y los eventos se guardan solos (cada evento por separado) y se pueden volver a abrir con **Cargar evento**. Las tablas (`crono_eventos`, `crono_series`) se crean con `supabase/crono_schema.sql`, estan protegidas con login y no tocan las tablas de La Copa. Sin sesion o sin internet la app funciona igual con el guardado local.

## Datos

Todo se guarda en `localStorage` (evento actual en `cronometro-ciclismo`, serie por fechas en `cronometro-serie`, pestaña activa en `cronometro_tab`). Solo hay un evento a la vez en el navegador: "Nueva competencia" lo borra. Para conservar los eventos usa el respaldo en la nube (con sesion se sube el evento antes de borrar) y exporta CSV/PDF al terminar.
