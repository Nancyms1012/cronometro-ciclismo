// =============================================
// RESPALDO EN LA NUBE (Supabase) - Cronometro Ciclismo
// Inicio de sesion con correo y contrasena (Supabase Auth). Cada usuario ve solo sus eventos.
// Las tablas crono_eventos y crono_series se crean con supabase/crono_schema.sql.
// La app sigue funcionando sin internet y sin sesion: esto es un respaldo adicional.
// =============================================

const SB_URL = 'https://ijqalxopeqyqfzwpfmfj.supabase.co';
const SB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImlqcWFseG9wZXF5cWZ6d3BmbWZqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2OTk3ODksImV4cCI6MjEwMTI3NTc4OX0.aBusNxkym2JqjXRaKtgHPA-K1cywsb4CqK9NCRvpRw0'; // llave publica (anon); la proteccion real son las politicas RLS
const CLAVE_SESION_NUBE = 'cronometro_sb_sesion';

let sesionNube = null;
try { sesionNube = JSON.parse(localStorage.getItem(CLAVE_SESION_NUBE)); } catch (e) { sesionNube = null; }
let hashEventoNube = '';
let hashSerieNube = '';
let sincronizandoNube = false;
let ultimaSyncNube = null;
let errorNube = '';

function guardarSesionNube(s) {
    sesionNube = s;
    try {
        if (s) localStorage.setItem(CLAVE_SESION_NUBE, JSON.stringify(s));
        else localStorage.removeItem(CLAVE_SESION_NUBE);
    } catch (e) {}
}

async function sbFetch(ruta, opciones, reintentar) {
    opciones = opciones || {};
    if (reintentar === undefined) reintentar = true;
    const headers = Object.assign({
        apikey: SB_ANON,
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + (sesionNube ? sesionNube.access_token : SB_ANON)
    }, opciones.headers || {});
    const res = await fetch(SB_URL + ruta, Object.assign({}, opciones, { headers }));
    if (res.status === 401 && sesionNube && reintentar && await refrescarSesionNube()) return sbFetch(ruta, opciones, false);
    return res;
}

async function refrescarSesionNube() {
    if (!sesionNube || !sesionNube.refresh_token) return false;
    try {
        const res = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', {
            method: 'POST',
            headers: { apikey: SB_ANON, 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: sesionNube.refresh_token })
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.access_token) { guardarSesionNube(null); renderizarNube(); return false; }
        guardarSesionNube({ access_token: j.access_token, refresh_token: j.refresh_token || sesionNube.refresh_token, user_id: (j.user && j.user.id) || sesionNube.user_id, email: (j.user && j.user.email) || sesionNube.email });
        return true;
    } catch (e) { return false; }
}

async function iniciarSesionNube() {
    const email = document.getElementById('nube-email').value.trim();
    const password = document.getElementById('nube-password').value;
    if (!email || !password) { mostrarNotificacion('Escribe el correo y la contrasena', 'error'); return; }
    try {
        const res = await fetch(SB_URL + '/auth/v1/token?grant_type=password', {
            method: 'POST',
            headers: { apikey: SB_ANON, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password })
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.access_token) {
            mostrarNotificacion(res.status === 400 ? 'Correo o contrasena incorrectos' : (j.error_description || j.msg || 'No se pudo iniciar sesion'), 'error');
            return;
        }
        guardarSesionNube({ access_token: j.access_token, refresh_token: j.refresh_token, user_id: j.user && j.user.id, email: (j.user && j.user.email) || email });
        document.getElementById('nube-password').value = '';
        errorNube = '';
        renderizarNube();
        mostrarNotificacion('Sesion iniciada', 'exito');
        sincronizarNube(true);
    } catch (e) {
        mostrarNotificacion('Sin conexion: no se pudo iniciar sesion', 'error');
    }
}

function cerrarSesionNube() {
    guardarSesionNube(null);
    hashEventoNube = ''; hashSerieNube = ''; ultimaSyncNube = null; errorNube = '';
    renderizarNube();
    mostrarNotificacion('Sesion cerrada. Los datos siguen guardados en este navegador.', 'info');
}

function textoErrorTabla(res) {
    if (res.status === 404) return 'Faltan las tablas en Supabase (ejecuta supabase/crono_schema.sql)';
    if (res.status === 401 || res.status === 403) return 'Sin permiso: vuelve a iniciar sesion';
    return 'Error de la nube (' + res.status + ')';
}

function filaEvento(datos) {
    return {
        id: datos.eventoId,
        user_id: sesionNube.user_id,
        nombre: datos.nombreCarrera || '',
        tipo_evento: datos.tipoEvento,
        formato: datos.formatoEvento,
        datos: datos,
        actualizado_en: new Date().toISOString()
    };
}

async function sincronizarNube(manual) {
    if (!sesionNube || sincronizandoNube || window.__noGuardar) return;
    if (!navigator.onLine) { errorNube = 'Sin conexion'; renderizarNube(); return; }
    sincronizandoNube = true;
    renderizarNube();
    try {
        if (!eventoId) guardarDatos();
        const datos = armarEstado();
        const vacio = datos.corredores.length === 0 && datos.pasos.length === 0 && datos.llegadas.length === 0;
        const txt = JSON.stringify(datos);
        if (!vacio && (manual === true || txt !== hashEventoNube)) {
            const res = await sbFetch('/rest/v1/crono_eventos?on_conflict=id', {
                method: 'POST',
                headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
                body: JSON.stringify(filaEvento(datos))
            });
            if (!res.ok) { errorNube = textoErrorTabla(res); return; }
            hashEventoNube = txt;
        }
        const serieTxt = localStorage.getItem('cronometro-serie') || '';
        if (serieTxt && (manual === true || serieTxt !== hashSerieNube)) {
            const res = await sbFetch('/rest/v1/crono_series?on_conflict=user_id', {
                method: 'POST',
                headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
                body: JSON.stringify({ user_id: sesionNube.user_id, datos: JSON.parse(serieTxt), actualizado_en: new Date().toISOString() })
            });
            if (!res.ok) { errorNube = textoErrorTabla(res); return; }
            hashSerieNube = serieTxt;
        }
        errorNube = '';
        ultimaSyncNube = new Date();
        if (manual === true) mostrarNotificacion('Guardado en la nube', 'exito');
    } catch (e) {
        errorNube = 'Sin conexion';
    } finally {
        sincronizandoNube = false;
        renderizarNube();
    }
}

// Antes de "Nueva competencia": deja el evento actual en la nube (se arma el contenido de inmediato)
function respaldarAntesDeBorrar() {
    if (!sesionNube || !navigator.onLine) return;
    try {
        if (!eventoId) return;
        const datos = armarEstado();
        if (datos.corredores.length === 0 && datos.pasos.length === 0 && datos.llegadas.length === 0) return;
        sbFetch('/rest/v1/crono_eventos?on_conflict=id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
            body: JSON.stringify(filaEvento(datos))
        }).catch(() => {});
    } catch (e) {}
}

async function listarEventosNube() {
    if (!sesionNube) return;
    try {
        const res = await sbFetch('/rest/v1/crono_eventos?select=id,nombre,tipo_evento,formato,actualizado_en&order=actualizado_en.desc&limit=50');
        if (!res.ok) { mostrarNotificacion(textoErrorTabla(res), 'error'); return; }
        const filas = await res.json();
        if (!filas.length) { mostrarNotificacion('Todavia no hay eventos guardados en la nube', 'info'); return; }
        const lista = filas.map(f => {
            const fecha = new Date(f.actualizado_en).toLocaleString('es-CR');
            const nombre = (f.nombre || '(sin nombre)').replace(/</g, '&lt;');
            return `<button class="btn btn-importar nube-evento" data-id="${encodeURIComponent(f.id)}" style="display:block;width:100%;text-align:left;margin-bottom:6px;">${nombre} &middot; ${f.tipo_evento || ''}${f.formato === 'serie' ? ' &middot; serie' : ''}<br><small style="font-weight:normal;text-transform:none;">${fecha}</small></button>`;
        }).join('');
        const modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.id = 'modal-nube';
        modal.innerHTML = `<div class="modal-content"><h3>Eventos en la nube</h3><p class="modal-info">Elige el evento que quieres abrir en este navegador.</p>${lista}<div class="modal-botones"><button class="btn btn-cancelar-import" onclick="document.getElementById('modal-nube').remove()">Cancelar</button></div></div>`;
        modal.addEventListener('click', e => {
            const b = e.target.closest('.nube-evento');
            if (b) cargarEventoNube(decodeURIComponent(b.dataset.id));
        });
        document.body.appendChild(modal);
    } catch (e) {
        mostrarNotificacion('Sin conexion', 'error');
    }
}

async function cargarEventoNube(id) {
    try {
        const res = await sbFetch('/rest/v1/crono_eventos?id=eq.' + encodeURIComponent(id) + '&select=nombre,datos');
        if (!res.ok) { mostrarNotificacion(textoErrorTabla(res), 'error'); return; }
        const filas = await res.json();
        if (!filas.length) { mostrarNotificacion('No se encontro el evento', 'error'); return; }
        if (!confirm('Se abrira "' + (filas[0].nombre || 'sin nombre') + '" y se reemplazaran los datos de este navegador. Tu evento actual se guarda primero en la nube. Continuar?')) return;
        respaldarAntesDeBorrar();
        await new Promise(r => setTimeout(r, 600));
        window.__noGuardar = true; // evita que el guardado automatico pise el evento cargado
        localStorage.setItem('cronometro-ciclismo', JSON.stringify(filas[0].datos));
        location.reload();
    } catch (e) {
        mostrarNotificacion('Sin conexion', 'error');
    }
}

async function cargarSerieNube() {
    try {
        const res = await sbFetch('/rest/v1/crono_series?select=datos&limit=1');
        if (!res.ok) { mostrarNotificacion(textoErrorTabla(res), 'error'); return; }
        const filas = await res.json();
        if (!filas.length) { mostrarNotificacion('Todavia no hay una serie guardada en la nube', 'info'); return; }
        if (!confirm('Se reemplazara la serie de este navegador (tabla acumulada, puntos y resultados) con la de la nube. Continuar?')) return;
        localStorage.setItem('cronometro-serie', JSON.stringify(filas[0].datos));
        location.reload();
    } catch (e) {
        mostrarNotificacion('Sin conexion', 'error');
    }
}

function renderizarNube() {
    const estado = document.getElementById('nube-estado');
    const btn = document.getElementById('btn-nube');
    if (btn) {
        if (!sesionNube) { btn.textContent = 'NUBE'; btn.title = 'Iniciar sesion para respaldar en la nube'; btn.classList.remove('nube-error'); }
        else {
            btn.textContent = errorNube ? 'NUBE !' : (sincronizandoNube ? 'NUBE ...' : (ultimaSyncNube ? 'NUBE OK' : 'NUBE'));
            btn.title = errorNube ? errorNube : 'Guardar ahora en la nube';
            btn.classList.toggle('nube-error', !!errorNube);
        }
    }
    if (!estado) return;
    const login = document.getElementById('nube-login');
    const acciones = document.getElementById('nube-acciones');
    if (!sesionNube) {
        estado.textContent = 'Sin sesion. Inicia sesion para guardar tus eventos en la nube. Los datos siguen guardandose en este navegador.';
        login.hidden = false; acciones.hidden = true;
        return;
    }
    login.hidden = true; acciones.hidden = false;
    let texto = 'Sesion: ' + (sesionNube.email || '');
    if (sincronizandoNube) texto += ' - guardando...';
    else if (errorNube) texto += ' - ' + errorNube;
    else if (ultimaSyncNube) texto += ' - ultimo respaldo ' + ultimaSyncNube.toLocaleTimeString('es-CR');
    else texto += ' - pendiente de respaldo';
    estado.textContent = texto;
}

// Boton NUBE de la barra superior: con sesion guarda ahora; sin sesion abre el formulario de acceso
document.getElementById('btn-nube').addEventListener('click', function () {
    if (sesionNube) { sincronizarNube(true); return; }
    if (window.cronoAbrirPanel) window.cronoAbrirPanel('config');
    setTimeout(function () {
        const campo = document.getElementById('nube-email');
        if (campo) { campo.scrollIntoView({ block: 'center' }); campo.focus(); }
    }, 150);
});

document.getElementById('nube-password').addEventListener('keypress', e => { if (e.key === 'Enter') iniciarSesionNube(); });
setInterval(() => sincronizarNube(false), 20000);
window.addEventListener('online', () => sincronizarNube(false));
renderizarNube();
if (sesionNube) setTimeout(() => sincronizarNube(false), 1500);
