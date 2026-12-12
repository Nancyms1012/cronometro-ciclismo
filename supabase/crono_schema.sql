-- =====================================================================
-- Cronometro Ciclismo - respaldo en la nube (Supabase, proyecto ijqalxopeqyqfzwpfmfj)
-- Ejecutar UNA vez en Supabase > SQL Editor.
--
-- Crea solo tablas nuevas con prefijo crono_. NO toca ninguna tabla de La Copa
-- (inscripciones, cronograma, pasos_carrera, etc.).
--
-- Seguridad: RLS activado y acceso SOLO para usuarios con sesion iniciada
-- (Supabase Auth). Cada usuario ve unicamente sus propias filas.
-- El rol anon (la llave publica que usan las otras apps) NO tiene acceso.
-- =====================================================================

-- Un evento completo (corredores, vueltas, llegadas, configuracion) por fila
create table if not exists public.crono_eventos (
  id             text primary key,                       -- eventoId generado por la app
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nombre         text,
  tipo_evento    text,                                   -- Atletismo, XCM, XCC, XCO, XCE
  formato        text,                                   -- unica | serie
  datos          jsonb not null,                         -- copia del estado de la app
  creado_en      timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);

-- Datos de la serie por fechas (tabla acumulada, tabla de puntos, resultados, configuracion)
create table if not exists public.crono_series (
  user_id        uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  datos          jsonb not null,
  actualizado_en timestamptz not null default now()
);

create index if not exists crono_eventos_user_idx on public.crono_eventos (user_id, actualizado_en desc);

alter table public.crono_eventos enable row level security;
alter table public.crono_series  enable row level security;

-- Sin acceso para la llave publica (anon); solo usuarios con sesion
revoke all on public.crono_eventos from anon;
revoke all on public.crono_series  from anon;
grant select, insert, update, delete on public.crono_eventos to authenticated;
grant select, insert, update, delete on public.crono_series  to authenticated;

drop policy if exists "crono_eventos solo dueno" on public.crono_eventos;
create policy "crono_eventos solo dueno" on public.crono_eventos
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "crono_series solo dueno" on public.crono_series;
create policy "crono_series solo dueno" on public.crono_series
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());
