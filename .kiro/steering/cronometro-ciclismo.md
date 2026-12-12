# Cronometro Ciclismo (Nancy / Nancyms1012)

Al empezar una sesion sobre este proyecto, leer primero `HANDOFF.md` y `README.md` de la raiz del repo.

- Sitio estatico HTML/CSS/JS en GitHub Pages, rama `main`, push directo. Datos en `localStorage` (`cronometro-ciclismo`).
- UI en español. Nancy no instala software; recarga con Ctrl+Shift+R.
- Dos modos: Atletismo/XCM (una llegada por corredor, no cambiar su comportamiento) y XCC/XCO/XCE (por vueltas, `pasos` -> `llegadas` derivadas).
- Mantener la numeracion de secciones en orden (1-10) al mover secciones entre pestañas.
- Respaldo en la nube: Supabase de La Copa (`ijqalxopeqyqfzwpfmfj`) con tablas propias `crono_*` protegidas con login (RLS por usuario); `nube.js`, SQL en `supabase/crono_schema.sql`. Nancy debe correr el SQL y crear su usuario; no mezclar con tablas de La Copa. No poner la `service_role` en el codigo (solo la anon).
- Serie por fechas: `general.html` en la pestaña Tabla general; datos compartidos en `cronometro-serie`; corredores se unen por cedula > UCI ID > dorsal > nombre aproximado.
- La clasificacion general va por orden de llegada (T. Crono); categorias y premiacion por T. Real.
- Probar con rama temporal + Playwright via jsDelivr (ver HANDOFF.md) y luego fast-forward a `main`.
