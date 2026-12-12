// =============================================
// CRONOMETRO CICLISMO v3.0
// Multi-evento, salidas escalonadas, premiacion
// =============================================

// --- Estado ---
let corredores = [];
let llegadas = [];
let salidasDesfase = {}; // { "categoria": minutos_desfase }
let estadosCorredor = {}; // { "dorsal": "DNS" | "DNF" | "DSQ" }
let corredoresQueSalieron = null; // null = todos salieron, array = solo estos dorsales
let tiempoInicio = null;
let tiempoTranscurrido = 0;
let cronometroInterval = null;
let carreraEnCurso = false;
let carreraPausada = false;
let tipoEvento = 'XCM';   // 'Atletismo' | 'XCM' | 'XCC' | 'XCO' | 'XCE'
let formatoEvento = 'unica'; // 'unica' | 'serie' (serie por fechas: habilita la pestaña Tabla general)
let eventoId = null;      // identificador unico del evento (para separarlo al conectar con Supabase)

function generarIdEvento() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
// XCC, XCO y XCE se corren por vueltas; Atletismo y XCM (una sola llegada) siguen igual.
function esModoVueltas() { return ['XCC', 'XCO', 'XCE'].indexOf(tipoEvento) !== -1; }

// --- Modo por vueltas (XCC / XCO / XCE) ---
let pasos = [];          // [{dorsal, tiempo}] un registro por cada paso por meta (vuelta)
let configVueltas = {};  // { "evento|categoria": { vueltas: n, minutos: n } }
let porcentajeCorte = 80; // % de la 1a vuelta del lider usado para la regla de corte (se puede bajar, ej. 60)

function vueltasDe(l) { return (l && l.vueltas) || 0; }
// Orden: mas vueltas primero y, a igual numero de vueltas, menor tiempo (sin vueltas = solo tiempo)
function cmpGeneral(a, b) { return vueltasDe(b) - vueltasDe(a) || a.tiempo - b.tiempo; }
function cmpCategoria(a, b) { return vueltasDe(b) - vueltasDe(a) || a.tiempoReal - b.tiempoReal; }
function difTexto(l, lider, campo) {
    if (l === lider) return '-';
    const dv = vueltasDe(lider) - vueltasDe(l);
    if (dv > 0) return `-${dv} vuelta${dv > 1 ? 's' : ''}`;
    return `+${formatearTiempo(l[campo] - lider[campo])}`;
}
function hdrV() { return esModoVueltas() ? 'Vueltas,' : ''; }
function colV(l) { return esModoVueltas() ? `${vueltasDe(l)},` : ''; }
function claveConfig(evento, categoria) { return `${evento || ''}|${categoria || ''}`; }
// Vueltas objetivo de una categoria (solo XCO). 0 = sin limite definido
function objetivoVueltas(evento, categoria) {
    if (tipoEvento !== 'XCO') return 0;
    const c = configVueltas[claveConfig(evento, categoria)];
    return (c && c.vueltas) || 0;
}

function contarPasos(dorsal) { return pasos.filter(p => p.dorsal === dorsal).length; }

// Datos de una categoria en modo vueltas: lider, 1a vuelta, 80%, corte, vueltas totales y fin del lider
function infoCategoria(evento, categoria) {
    const cr = corredores.filter(c => (c.evento || '') === (evento || '') && (c.categoria || '') === (categoria || ''));
    const desfase = getDesfaseCategoria(categoria, evento);
    const cruces = {}; // numero de vuelta -> { t: tiempo real del primero en cruzarla, dorsal }
    let hay = false;
    cr.forEach(c => {
        pasos.filter(p => p.dorsal === c.dorsal).sort((x, y) => x.tiempo - y.tiempo).forEach((p, i) => {
            const n = i + 1, t = p.tiempo - desfase;
            hay = true;
            if (!cruces[n] || t < cruces[n].t) cruces[n] = { t, dorsal: c.dorsal };
        });
    });
    if (!hay) return null;
    const vl = Math.max.apply(null, Object.keys(cruces).map(Number));
    const T1 = cruces[1] ? cruces[1].t : null;
    const info = { cr, desfase, cruces, vueltasLider: vl, liderDorsal: cruces[vl].dorsal, T1 };
    if (T1 != null) {
        info.ochenta = Math.round(T1 * porcentajeCorte / 100);
        if (vl >= 2) info.corte = cruces[vl].t + info.ochenta;
    }
    const cfg = configVueltas[claveConfig(evento, categoria)] || {};
    if (tipoEvento === 'XCO') {
        info.meta = cfg.vueltas || 0;
        info.total = info.meta || null;
    } else {
        info.minutos = cfg.minutos || 0;
        if (cfg.vueltasFinal) { info.total = cfg.vueltasFinal; info.manual = true; }
        else if (T1 && info.minutos) { info.ratio = info.minutos * 60000 / T1; info.total = Math.max(1, Math.round(info.ratio)); }
    }
    if (info.total && cruces[info.total]) { info.finLider = cruces[info.total].t; info.liderTermino = true; }
    return info;
}

// Un corredor termino: XCO = completo las vueltas; XCC/XCE = cruzo la meta despues de que el lider cerro su ultima vuelta
function haTerminado(c) {
    const propios = pasos.filter(p => p.dorsal === c.dorsal);
    if (!propios.length) return false;
    if (tipoEvento === 'XCO') {
        const m = objetivoVueltas(c.evento, c.categoria);
        return !!m && propios.length >= m;
    }
    const info = infoCategoria(c.evento, c.categoria);
    if (!info || !info.liderTermino) return false;
    return propios.some(p => p.tiempo - info.desfase >= info.finLider);
}

// Categoria cerrada: el lider termino y todos terminaron o tienen estado (DNS/DNF/DSQ/-X lap)
function categoriaCerrada(evento, categoria) {
    const info = infoCategoria(evento, categoria);
    if (!info || !info.liderTermino) return false;
    return info.cr.every(c => estadosCorredor[c.dorsal] || haTerminado(c));
}

// Reconstruye la clasificacion (llegadas) a partir de los pasos registrados
function recalcularLlegadasDesdePasos() {
    const porDorsal = {};
    pasos.forEach(p => { (porDorsal[p.dorsal] = porDorsal[p.dorsal] || []).push(p); });
    const nuevas = [];
    Object.keys(porDorsal).forEach(dorsal => {
        const c = corredores.find(x => x.dorsal === dorsal);
        if (!c) return;
        if (estadosCorredor[dorsal] === 'DNF' || estadosCorredor[dorsal] === 'DSQ') return; // abandonaron: no se clasifican
        const lista = porDorsal[dorsal].slice().sort((a, b) => a.tiempo - b.tiempo);
        const ultimo = lista[lista.length - 1];
        const real = ultimo.tiempo - getDesfaseCategoria(c.categoria, c.evento);
        nuevas.push({
            dorsal: c.dorsal, nombre: c.nombre, equipo: c.equipo, categoria: c.categoria,
            evento: c.evento, licencia: c.licencia || 'No', sexo: c.sexo || '',
            vueltas: lista.length, tiempo: ultimo.tiempo, tiempoReal: real,
            tiempoFormateado: formatearTiempo(ultimo.tiempo), tiempoRealFormateado: formatearTiempo(real)
        });
    });
    nuevas.sort(cmpGeneral);
    nuevas.forEach((l, i) => { l.posicion = i + 1; });
    llegadas = nuevas;
}

function registrarVuelta(dorsal) {
    const corredor = corredores.find(c => c.dorsal === dorsal);
    if (!corredor) { mostrarNotificacion(`No existe dorsal #${dorsal}`, 'error'); return; }
    if (estadosCorredor[dorsal]) { mostrarNotificacion(`#${dorsal} esta marcado ${estadosCorredor[dorsal]}`, 'error'); return; }
    const previos = pasos.filter(p => p.dorsal === dorsal);
    const meta = objetivoVueltas(corredor.evento, corredor.categoria);
    if (meta && previos.length >= meta) { mostrarNotificacion(`#${dorsal} ya completo las ${meta} vueltas`, 'error'); return; }
    if (tipoEvento !== 'XCO' && haTerminado(corredor)) { mostrarNotificacion(`#${dorsal} ya termino la carrera`, 'error'); return; }

    const desfase = getDesfaseCategoria(corredor.categoria, corredor.evento);
    const tiempo = Date.now() - tiempoInicio;
    const anterior = previos.length ? Math.max.apply(null, previos.map(p => p.tiempo)) : desfase;
    pasos.push({ dorsal, tiempo });
    recalcularLlegadasDesdePasos();

    const n = previos.length + 1;
    inputDorsalLlegada.value = '';
    inputDorsalLlegada.focus();
    renderizarTabla(); renderizarPendientes(); renderizarResultadosCategoria();
    renderizarPremiacion(); renderizarUltimasVueltas();
    let msg = `#${dorsal} ${corredor.nombre} - vuelta ${n} (${formatearTiempo(tiempo - anterior)})`;
    if (meta && n === meta) msg += ' - COMPLETO';
    mostrarNotificacion(msg, 'exito');
}

function renderizarUltimasVueltas() {
    const cont = document.getElementById('ultimas-vueltas');
    if (!cont) return;
    if (!esModoVueltas() || pasos.length === 0) { cont.innerHTML = ''; return; }
    const filas = pasos.slice(-3).reverse().map(p => {
        const c = corredores.find(x => x.dorsal === p.dorsal);
        const propios = pasos.filter(x => x.dorsal === p.dorsal).sort((x, y) => x.tiempo - y.tiempo);
        const idx = propios.indexOf(p);
        const desfase = c ? getDesfaseCategoria(c.categoria, c.evento) : 0;
        const previo = idx > 0 ? propios[idx - 1].tiempo : desfase;
        return `<div class="vuelta-item"><span class="v-dorsal">#${p.dorsal}</span><span class="v-nombre">${c ? c.nombre : ''}</span><span class="v-num">V${idx + 1}</span><span class="v-tiempo">${formatearTiempo(p.tiempo - previo)}</span></div>`;
    }).join('');
    cont.innerHTML = '<div class="ultimas-titulo">Ultimas vueltas registradas</div>' + filas;
}

// Panel de solo lectura por categoria: 80% del lider, corte, ultima vuelta y corredores pasados del corte
function renderizarPanel80() {
    const cont = document.getElementById('panel-80');
    if (!cont) return;
    if (!esModoVueltas()) { cont.hidden = true; cont.innerHTML = ''; return; }
    cont.hidden = false;
    const combos = [...new Set(corredores.map(c => claveConfig(c.evento, c.categoria)).filter(x => x !== '|'))].sort();
    if (!combos.length) { cont.innerHTML = ''; return; }
    const ahora = carreraEnCurso ? Date.now() - tiempoInicio : tiempoTranscurrido;
    const filas = combos.map(combo => {
        const [evt, cat] = combo.split('|');
        const label = (evt ? `${cat} (${evt})` : cat).replace(/</g, '&lt;');
        const info = infoCategoria(evt, cat);
        if (!info) return `<div class="p80-fila"><b>${label}</b> <span class="p80-sub">sin vueltas registradas</span></div>`;
        const lider = corredores.find(c => c.dorsal === info.liderDorsal);
        let html = `<div class="p80-fila"><b>${label}</b> `;
        html += `<span class="p80-sub">Lider #${info.liderDorsal}${lider ? ' ' + lider.nombre : ''} &middot; ${info.vueltasLider}${info.total ? ' / ' + info.total : ''} vueltas</span>`;
        if (info.ochenta != null) html += `<div class="p80-linea">${porcentajeCorte}% = <b>${formatearTiempo(info.ochenta)}</b>` +
            (info.corte != null ? ` &middot; Sacar si pasa despues de <b>${formatearTiempo(info.corte)}</b>${info.desfase ? ` <span class="p80-sub">(reloj ${formatearTiempo(info.corte + info.desfase)})</span>` : ''}` : ' <span class="p80-sub">(corte desde la 2a vuelta)</span>') + '</div>';
        if (info.ratio != null) html += `<div class="p80-linea p80-sub">${info.minutos} min &divide; ${formatearTiempo(info.T1)} = ${info.ratio.toFixed(2)} &rarr; ${info.total} vueltas</div>`;
        else if (info.manual) html += `<div class="p80-linea p80-sub">${info.total} vueltas (manual)</div>`;
        if (info.liderTermino) html += '<div class="p80-aviso p80-fin">&#127937; El lider termino: cada corredor termina al cruzar la meta</div>';
        else if (info.total && info.vueltasLider === info.total - 1) html += '<div class="p80-aviso">&#128276; ULTIMA VUELTA (campana)</div>';
        if (info.corte != null && !info.liderTermino && (ahora - info.desfase) > info.corte) {
            const pasados = info.cr.filter(c => !estadosCorredor[c.dorsal] && contarPasos(c.dorsal) > 0 && contarPasos(c.dorsal) < info.vueltasLider);
            if (pasados.length) html += '<div class="p80-linea p80-pasados">Pasaron el corte: ' + pasados.map(c => {
                const x = info.vueltasLider - contarPasos(c.dorsal);
                return `<button type="button" class="btn-lap-rapido" onclick="marcarLapRapido('${c.dorsal}')">#${c.dorsal} &rarr; -${x} lap</button>`;
            }).join(' ') + '</div>';
        }
        return html + '</div>';
    }).join('');
    cont.innerHTML = `<div class="p80-titulo">Regla del ${porcentajeCorte}% por categoria</div>` + filas;
}
setInterval(function () { if (esModoVueltas() && carreraEnCurso) renderizarPanel80(); }, 1000);

// Vueltas (XCO) o duracion en minutos (XCC / XCE) por categoria, en Configuraciones
function renderizarConfigVueltas() {
    const cont = document.getElementById('config-vueltas');
    if (!cont) return;
    if (!esModoVueltas()) { cont.hidden = true; cont.innerHTML = ''; return; }
    const combos = [...new Set(corredores.map(c => claveConfig(c.evento, c.categoria)).filter(x => x !== '|'))].sort();
    const campo = tipoEvento === 'XCO' ? 'vueltas' : 'minutos';
    const titulo = tipoEvento === 'XCO' ? 'Vueltas por categoria' : 'Duracion por categoria (minutos)';
    const unidad = tipoEvento === 'XCO' ? 'vueltas' : 'min';
    cont.hidden = false;
    const campoPorc = `<div class="salida-item"><span class="cat-nombre">Porcentaje de corte (regla del 80%)</span>
        <input type="number" min="1" max="100" id="input-porcentaje-corte" class="input-config-vueltas" value="${porcentajeCorte}">
        <span class="desfase-info">% (normal 80, a veces 60)</span></div>`;
    if (!combos.length) { cont.innerHTML = campoPorc + `<h3 class="subtitulo-config">${titulo}</h3><p class="placeholder-text">Registra corredores para definirlo.</p>`; return; }
    cont.innerHTML = campoPorc + `<h3 class="subtitulo-config">${titulo}</h3>` + combos.map(combo => {
        const [evt, cat] = combo.split('|');
        const label = (evt ? `${cat} (${evt})` : cat).replace(/</g, '&lt;');
        const val = (configVueltas[combo] && configVueltas[combo][campo]) || '';
        const extra = tipoEvento === 'XCO' ? '' : `<input type="number" min="1" class="input-config-vueltas" data-combo="${encodeURIComponent(combo)}" data-campo="vueltasFinal" value="${(configVueltas[combo] && configVueltas[combo].vueltasFinal) || ''}" placeholder="auto">
            <span class="desfase-info">vueltas (opcional)</span>`;
        return `<div class="salida-item"><span class="cat-nombre">${label}</span>
            <input type="number" min="1" class="input-config-vueltas" data-combo="${encodeURIComponent(combo)}" data-campo="${campo}" value="${val}" placeholder="-">
            <span class="desfase-info">${unidad}</span>${extra}</div>`;
    }).join('');
}
document.getElementById('config-vueltas').addEventListener('change', function (e) {
    const el = e.target;
    if (el.id === 'input-porcentaje-corte') {
        const v = parseInt(el.value, 10);
        porcentajeCorte = (v >= 1 && v <= 100) ? v : 80;
        el.value = porcentajeCorte;
        guardarDatos(); renderizarPanel80();
        return;
    }
    if (!el.classList || !el.classList.contains('input-config-vueltas')) return;
    const combo = decodeURIComponent(el.dataset.combo);
    configVueltas[combo] = configVueltas[combo] || {};
    configVueltas[combo][el.dataset.campo] = parseInt(el.value, 10) || 0;
    guardarDatos(); renderizarPendientes(); renderizarPremiacion(); renderizarPanel80();
});

// --- DOM ---
const inputNombreCarrera = document.getElementById('nombre-carrera');
const inputDistancia = document.getElementById('distancia');
const inputEventos = document.getElementById('eventos');
const inputDorsal = document.getElementById('dorsal');
const inputNombreCorredor = document.getElementById('nombre-corredor');
const inputEquipo = document.getElementById('equipo');
const inputCategoriaCorredor = document.getElementById('categoria-corredor');
const inputEventoCorredor = document.getElementById('evento-corredor');
const inputLicenciaCorredor = document.getElementById('licencia-corredor');
const inputSexoCorredor = document.getElementById('sexo-corredor');
const inputCedulaCorredor = document.getElementById('cedula-corredor');
const inputUciCorredor = document.getElementById('uci-corredor');
const btnAgregarCorredor = document.getElementById('btn-agregar-corredor');
const selectTipoEvento = document.getElementById('tipo-evento');
const selectFormatoEvento = document.getElementById('formato-evento');
const totalCorredores = document.getElementById('total-corredores');
const tiempoDisplay = document.getElementById('tiempo-display');
const btnIniciar = document.getElementById('btn-iniciar');
const btnPausar = document.getElementById('btn-pausar');
const btnReiniciar = document.getElementById('btn-reiniciar');
const inputDorsalLlegada = document.getElementById('dorsal-llegada');
const btnRegistrarLlegada = document.getElementById('btn-registrar-llegada');
const cuerpoTabla = document.getElementById('cuerpo-tabla');
const btnExportar = document.getElementById('btn-exportar');
const numPendientes = document.getElementById('num-pendientes');
const filtroCat = document.getElementById('filtro-cat');
const inputArchivoCSV = document.getElementById('archivo-csv');
const selectEventoExportar = document.getElementById('select-evento-exportar');
const selectEventoExportarCat = document.getElementById('select-evento-exportar-cat');

// --- Utilidad ---
function formatearTiempo(ms) {
    if (ms < 0) ms = 0;
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    const ms2 = ms % 1000;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(ms2).padStart(3,'0')}`;
}

function mostrarNotificacion(mensaje, tipo = 'info') {
    document.querySelectorAll('.notificacion').forEach(x => x.remove());
    const n = document.createElement('div');
    n.className = `notificacion ${tipo}`;
    n.textContent = mensaje;
    document.body.appendChild(n);
    setTimeout(() => n.remove(), 3000);
}

function obtenerCategorias() {
    return [...new Set(corredores.map(c => c.categoria).filter(c => c))];
}

function obtenerEventos() {
    const evtsCorredores = corredores.map(c => c.evento).filter(e => e);
    const evtsLlegadas = llegadas.map(l => l.evento).filter(e => e);
    return [...new Set([...evtsCorredores, ...evtsLlegadas])];
}

function actualizarDatalists() {
    const cats = obtenerCategorias();
    const evts = obtenerEventos();
    document.getElementById('lista-categorias').innerHTML = cats.map(c => `<option value="${c}">`).join('');
    document.getElementById('lista-eventos').innerHTML = evts.map(e => `<option value="${e}">`).join('');
    const filtroActual = filtroCat.value;
    filtroCat.innerHTML = '<option value="todas">-- Todas --</option>';
    cats.forEach(c => { filtroCat.innerHTML += `<option value="${c}">${c}</option>`; });
    evts.forEach(e => { filtroCat.innerHTML += `<option value="evento:${e}">Evento: ${e}</option>`; });
    filtroCat.value = filtroActual || 'todas';
    // Actualizar selectores de evento para exportar
    const evtActual1 = selectEventoExportar.value;
    const evtActual2 = selectEventoExportarCat.value;
    const optsEvento = '<option value="todos">-- Todos los eventos --</option>' + evts.map(e => `<option value="${e}">${e}</option>`).join('');
    selectEventoExportar.innerHTML = optsEvento;
    selectEventoExportarCat.innerHTML = optsEvento;
    selectEventoExportar.value = evtActual1 || 'todos';
    selectEventoExportarCat.value = evtActual2 || 'todos';
}

function getDesfaseCategoria(categoria, evento) {
    // Buscar por evento|categoria primero, luego solo por categoria
    const key = `${evento || ''}|${categoria || ''}`;
    if (salidasDesfase[key] !== undefined) return salidasDesfase[key] * 60000;
    if (salidasDesfase[categoria] !== undefined) return salidasDesfase[categoria] * 60000;
    return 0;
}

function getTiempoReal(llegada) {
    const desfase = getDesfaseCategoria(llegada.categoria, llegada.evento);
    return llegada.tiempo - desfase;
}


// --- Salidas escalonadas ---
function renderizarSalidas() {
    const container = document.getElementById('salidas-container');
    const selectEvento = document.getElementById('select-evento-salida');

    // Actualizar select de eventos
    const evts = obtenerEventos();
    selectEvento.innerHTML = '<option value="todos">-- Todos --</option>' + evts.map(e => `<option value="${e}">${e}</option>`).join('');

    // Llenar categorias
    filtrarCategoriasSalida();
    renderizarConfigVueltas();

    // Mostrar salidas ya registradas
    const registradas = Object.keys(salidasDesfase).filter(cat => salidasDesfase[cat] > 0);
    if (registradas.length === 0) {
        container.innerHTML = '<p class="placeholder-text">No hay salidas registradas.</p>';
        return;
    }
    container.innerHTML = registradas.map(key => {
        const minutos = salidasDesfase[key];
        const label = key.includes('|') ? key.split('|').reverse().join(' (') + ')' : key;
        return `<div class="salida-item">
            <span class="cat-nombre">${label}</span>
            <span class="hora-salida">+${minutos} min</span>
            <span class="desfase-info">(desfase desde inicio)</span>
        </div>`;
    }).join('');
}

function filtrarCategoriasSalida() {
    const selectEvento = document.getElementById('select-evento-salida');
    const selectSalida = document.getElementById('select-cat-salida');
    const eventoSel = selectEvento.value;

    let corredoresFiltrados = corredores;
    if (eventoSel !== 'todos') {
        corredoresFiltrados = corredores.filter(c => c.evento === eventoSel);
    }

    const combinaciones = [...new Set(corredoresFiltrados.map(c => `${c.evento || ''}|${c.categoria || ''}`).filter(x => x !== '|'))];
    selectSalida.innerHTML = combinaciones.sort().map(combo => {
        const [evt, cat] = combo.split('|');
        const label = evt ? `${cat} (${evt})` : cat;
        return `<option value="${combo}">${label}</option>`;
    }).join('');
}

function marcarSalidaAhora() {
    if (!tiempoInicio) {
        mostrarNotificacion('Primero inicia el cronometro', 'error');
        return;
    }
    const selectSalida = document.getElementById('select-cat-salida');
    const seleccionadas = Array.from(selectSalida.selectedOptions).map(o => o.value);
    if (seleccionadas.length === 0) {
        mostrarNotificacion('Selecciona al menos una categoria', 'error');
        return;
    }
    const minutosDesdeInicio = Math.round((Date.now() - tiempoInicio) / 60000);
    seleccionadas.forEach(combo => {
        salidasDesfase[combo] = minutosDesdeInicio;
    });
    renderizarSalidas();
    const nombres = seleccionadas.map(s => { const [e,c] = s.split('|'); return `${c} (${e})`; }).join(', ');
    mostrarNotificacion(`Salida: ${nombres} (+${minutosDesdeInicio} min)`, 'exito');
}

function actualizarDesfase(cat, valor) {
    salidasDesfase[cat] = parseInt(valor) || 0;
}

// --- Nueva Competencia ---
function nuevaCompetencia() {
    if (!confirm('ATENCION: Esto borrara TODOS los datos. Seguro?')) return;
    if (typeof respaldarAntesDeBorrar === 'function') respaldarAntesDeBorrar(); // si hay sesion en la nube, el evento queda guardado alli
    clearInterval(cronometroInterval);
    corredores = []; llegadas = []; salidasDesfase = {}; pasos = []; configVueltas = {}; porcentajeCorte = 80;
    estadosCorredor = {}; corredoresQueSalieron = null;
    tiempoInicio = null; tiempoTranscurrido = 0;
    carreraEnCurso = false; carreraPausada = false;
    eventoId = null;
    inputNombreCarrera.value = ''; inputDistancia.value = ''; inputEventos.value = '';
    tiempoDisplay.textContent = '00:00:00.000';
    btnIniciar.disabled = false; btnPausar.disabled = true;
    btnReiniciar.disabled = true; btnRegistrarLlegada.disabled = true;
    renderizarTodo();
    localStorage.removeItem('cronometro-ciclismo');
    mostrarNotificacion('Competencia borrada.', 'info');
}

function renderizarTodo() {
    renderizarCorredores(); renderizarTabla(); renderizarBotonesRapidos();
    renderizarPendientes(); renderizarResultadosCategoria();
    renderizarPremiacion(); actualizarDatalists(); renderizarSalidas();
    renderizarEstados();
}

// --- Tipo de evento ---
function aplicarTipoEvento() {
    const lap = esModoVueltas();
    selectTipoEvento.value = tipoEvento;
    document.body.classList.toggle('modo-vueltas', lap);
    document.getElementById('badge-tipo-evento').textContent = tipoEvento;
    document.getElementById('ayuda-tipo-evento').textContent = lap
        ? 'Modo por vueltas: cada paso por meta suma una vuelta. Define las vueltas (XCO) o la duracion (XCC / XCE) por categoria en la seccion 3. La regla de corte (80%, ajustable) aparece en la seccion 6.'
        : 'Una sola llegada por corredor; clasificacion por tiempo.';
    document.getElementById('titulo-registro').textContent = lap ? '5. Registrar Vueltas' : '5. Registrar Llegadas';
    btnRegistrarLlegada.textContent = lap ? 'REGISTRAR VUELTA' : 'REGISTRAR LLEGADA';
    document.getElementById('ayuda-correcciones').textContent = lap
        ? 'Eliminar llegada quita la ultima vuelta del dorsal. Modificar tiempo cambia el tiempo de esa ultima vuelta.'
        : 'Eliminar una llegada erronea o modificar el tiempo de un corredor.';
    renderizarConfigVueltas(); renderizarUltimasVueltas(); renderizarPanel80();
}
selectTipoEvento.addEventListener('change', function () {
    const nuevo = selectTipoEvento.value;
    const nuevoEsVueltas = ['XCC', 'XCO', 'XCE'].indexOf(nuevo) !== -1;
    if (nuevoEsVueltas !== esModoVueltas() && (llegadas.length > 0 || pasos.length > 0)) {
        mostrarNotificacion('Hay resultados registrados. Usa "Reiniciar tiempos" o "Nueva competencia" antes de cambiar entre modo por vueltas y una sola llegada.', 'error');
        selectTipoEvento.value = tipoEvento;
        return;
    }
    tipoEvento = nuevo;
    aplicarTipoEvento();
    renderizarTodo();
    guardarDatos();
});

// --- Formato del evento (fecha unica o serie por fechas) ---
function aplicarFormatoEvento() {
    const serie = formatoEvento === 'serie';
    selectFormatoEvento.value = formatoEvento;
    document.getElementById('ayuda-formato-evento').textContent = serie
        ? 'Se habilita la pestaña "Tabla general" (acumulado de puntos de la serie).'
        : 'Un solo evento, sin acumulado de puntos.';
    document.querySelectorAll('[data-requiere-serie]').forEach(el => { el.hidden = !serie; });
    if (!serie && window.cronoTabActual && window.cronoTabActual() === 'general') window.cronoMostrarTab('carrera');
}
selectFormatoEvento.addEventListener('change', function () {
    formatoEvento = selectFormatoEvento.value === 'serie' ? 'serie' : 'unica';
    aplicarFormatoEvento();
    guardarDatos();
});

// --- Serie por fechas: datos compartidos con general.html (clave 'cronometro-serie') ---
const CLAVE_SERIE = 'cronometro-serie';
function leerSerie() { try { return JSON.parse(localStorage.getItem(CLAVE_SERIE)) || {}; } catch (e) { return {}; } }
function actualizarSerie(patch) {
    const s = leerSerie();
    Object.assign(s, patch);
    try { localStorage.setItem(CLAVE_SERIE, JSON.stringify(s)); } catch (e) {}
}
const CAMPOS_SERIE = { nombre: 'serie-nombre', numFechas: 'serie-num-fechas', fechaActual: 'serie-fecha-actual', descarte: 'serie-descarte' };
function cargarCamposSerie() {
    const cfg = leerSerie().config || {};
    Object.keys(CAMPOS_SERIE).forEach(k => { if (cfg[k] !== undefined && cfg[k] !== null) document.getElementById(CAMPOS_SERIE[k]).value = cfg[k]; });
}
Object.keys(CAMPOS_SERIE).forEach(k => {
    document.getElementById(CAMPOS_SERIE[k]).addEventListener('change', function () {
        const cfg = {};
        Object.keys(CAMPOS_SERIE).forEach(j => { cfg[j] = document.getElementById(CAMPOS_SERIE[j]).value; });
        actualizarSerie({ config: cfg });
    });
});
window.addEventListener('storage', function (e) { if (e.key === CLAVE_SERIE) cargarCamposSerie(); });
cargarCamposSerie();

// Envia los resultados de esta fecha a la tabla general (posicion por categoria con T. Real; DNF/DSQ/DNS = 0 puntos)
function enviarResultadosSerie() {
    if (formatoEvento !== 'serie') { mostrarNotificacion('Activa "Serie por fechas" en Configuraciones', 'error'); return; }
    if (llegadas.length === 0 && Object.keys(estadosCorredor).length === 0) { mostrarNotificacion('No hay resultados que enviar', 'error'); return; }
    const filas = [];
    const cont = {};
    llegadas.slice().sort(cmpCategoria).forEach(l => {
        const k = claveConfig(l.evento, l.categoria);
        cont[k] = (cont[k] || 0) + 1;
        const ci = corredores.find(c => c.dorsal === l.dorsal) || {};
        filas.push({ cedula: ci.cedula || '', uci: ci.uci || '', dorsal: l.dorsal, nombre: l.nombre, categoria: l.categoria || '', equipo: l.equipo || '', evento: l.evento || '', tiempo: l.tiempoRealFormateado, estado: '', pos: String(cont[k]) });
    });
    const conLlegada = new Set(llegadas.map(l => l.dorsal));
    corredores.forEach(c => {
        if (conLlegada.has(c.dorsal)) return;
        const est = estadosCorredor[c.dorsal];
        const estado = (est === 'DNF' || est === 'DSQ' || est === 'DNS') ? est : 'DNS';
        filas.push({ cedula: c.cedula || '', uci: c.uci || '', dorsal: c.dorsal, nombre: c.nombre, categoria: c.categoria || '', equipo: c.equipo || '', evento: c.evento || '', tiempo: '', estado, pos: '' });
    });
    actualizarSerie({ resultadosFechaActual: filas });
    mostrarNotificacion(`${filas.length} resultados enviados a la tabla general`, 'exito');
    if (window.cronoMostrarTab) window.cronoMostrarTab('general');
}

// --- Identificadores (cedula / UCI ID): solo letras y numeros; la notacion cientifica de Excel se descarta ---
function limpiarId(v) {
    const t = String(v || '').trim();
    if (/^\d+([.,]\d+)?e\+?\d+$/i.test(t)) return '';
    return t.replace(/[^0-9a-z]/gi, '').toUpperCase();
}
function esNotacionCientifica(v) { return /^\d+([.,]\d+)?e\+?\d+$/i.test(String(v || '').trim()); }

// --- Sexo: normalizar valores (M/F) ---
function normalizarSexo(v) {
    const t = String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (['m', 'masculino', 'hombre', 'varon', 'h', 'male', 'masc'].includes(t)) return 'M';
    if (['f', 'femenino', 'mujer', 'female', 'dama', 'damas', 'fem'].includes(t)) return 'F';
    return '';
}
function etiquetaSexo(s) { return s === 'M' ? 'Masculino' : (s === 'F' ? 'Femenino' : ''); }

// --- Corredores ---
function agregarCorredor() {
    const dorsal = inputDorsal.value.trim();
    const nombre = inputNombreCorredor.value.trim();
    const equipo = inputEquipo.value.trim();
    const categoria = inputCategoriaCorredor.value.trim();
    const evento = inputEventoCorredor.value.trim();
    const licencia = inputLicenciaCorredor.value;
    const sexo = inputSexoCorredor.value;
    const cedula = limpiarId(inputCedulaCorredor.value);
    const uci = limpiarId(inputUciCorredor.value);
    if (!dorsal || !nombre) { mostrarNotificacion('Dorsal y nombre son obligatorios', 'error'); return; }
    if (corredores.find(c => c.dorsal === dorsal)) { mostrarNotificacion(`Dorsal #${dorsal} ya existe`, 'error'); return; }
    corredores.push({ dorsal, nombre, equipo, categoria, evento, licencia, sexo, cedula, uci });
    renderizarCorredores(); renderizarBotonesRapidos(); renderizarPendientes();
    actualizarDatalists(); renderizarSalidas();
    inputDorsal.value = ''; inputNombreCorredor.value = ''; inputEquipo.value = '';
    inputCedulaCorredor.value = ''; inputUciCorredor.value = '';
    inputDorsal.focus();
    mostrarNotificacion(`#${dorsal} ${nombre} registrado`, 'exito');
}

function eliminarCorredor(dorsal) {
    if (carreraEnCurso) { mostrarNotificacion('No puedes eliminar durante la carrera', 'error'); return; }
    corredores = corredores.filter(c => c.dorsal !== dorsal);
    renderizarCorredores(); renderizarBotonesRapidos(); renderizarPendientes();
    actualizarDatalists(); renderizarSalidas();
}

function renderizarCorredores() {
    totalCorredores.textContent = corredores.length;
}

function editarCorredor(dorsal) {
    const corredor = corredores.find(c => c.dorsal === dorsal);
    if (!corredor) { mostrarNotificacion(`No existe dorsal #${dorsal}`, 'error'); return; }
    const nuevoNombre = prompt('Nombre:', corredor.nombre);
    if (nuevoNombre === null) return;
    const nuevoEquipo = prompt('Equipo:', corredor.equipo);
    if (nuevoEquipo === null) return;
    const nuevaCategoria = prompt('Categoria:', corredor.categoria);
    if (nuevaCategoria === null) return;
    const nuevoEvento = prompt('Evento:', corredor.evento);
    if (nuevoEvento === null) return;
    const nuevaLicencia = prompt('Licencia Federacion (Si/No):', corredor.licencia || 'No');
    if (nuevaLicencia === null) return;
    const nuevoSexo = prompt('Sexo (M/F, vacio si no aplica):', corredor.sexo || '');
    if (nuevoSexo === null) return;
    const nuevaCedula = prompt('Cedula (opcional):', corredor.cedula || '');
    if (nuevaCedula === null) return;
    const nuevoUci = prompt('UCI ID (opcional):', corredor.uci || '');
    if (nuevoUci === null) return;

    corredor.nombre = nuevoNombre || corredor.nombre;
    corredor.equipo = nuevoEquipo;
    corredor.categoria = nuevaCategoria;
    corredor.evento = nuevoEvento;
    corredor.licencia = (nuevaLicencia.toLowerCase() === 'si' || nuevaLicencia.toLowerCase() === 'sí') ? 'Si' : 'No';
    corredor.sexo = normalizarSexo(nuevoSexo);
    corredor.cedula = limpiarId(nuevaCedula);
    corredor.uci = limpiarId(nuevoUci);

    // Actualizar tambien en llegadas si ya cruzo la meta
    const llegada = llegadas.find(l => l.dorsal === dorsal);
    if (llegada) {
        llegada.nombre = corredor.nombre;
        llegada.equipo = corredor.equipo;
        llegada.categoria = corredor.categoria;
        llegada.evento = corredor.evento;
        llegada.licencia = corredor.licencia;
        llegada.sexo = corredor.sexo;
    }

    if (esModoVueltas()) recalcularLlegadasDesdePasos();
    renderizarCorredores(); renderizarTabla(); actualizarDatalists();
    renderizarResultadosCategoria(); renderizarPremiacion(); renderizarSalidas();
    mostrarNotificacion(`Corredor #${dorsal} actualizado`, 'exito');
}

function buscarYEditarCorredor() {
    const dorsal = document.getElementById('buscar-dorsal').value.trim();
    if (!dorsal) { mostrarNotificacion('Ingresa un numero de dorsal', 'error'); return; }
    const corredor = corredores.find(c => c.dorsal === dorsal);
    if (!corredor) { mostrarNotificacion(`No existe corredor con dorsal #${dorsal}`, 'error'); return; }
    document.getElementById('buscar-dorsal').value = '';
    editarCorredor(dorsal);
}

function buscarYBorrarCorredor() {
    const dorsal = document.getElementById('buscar-dorsal').value.trim();
    if (!dorsal) { mostrarNotificacion('Ingresa un numero de dorsal', 'error'); return; }
    const corredor = corredores.find(c => c.dorsal === dorsal);
    if (!corredor) { mostrarNotificacion(`No existe corredor con dorsal #${dorsal}`, 'error'); return; }
    if (!confirm(`Borrar corredor #${dorsal} ${corredor.nombre}? Esto tambien elimina su llegada si la tiene.`)) return;

    // Eliminar de corredores
    corredores = corredores.filter(c => c.dorsal !== dorsal);
    // Eliminar de llegadas si existe
    const idxLlegada = llegadas.findIndex(l => l.dorsal === dorsal);
    if (idxLlegada !== -1) {
        llegadas.splice(idxLlegada, 1);
        llegadas.forEach((l, i) => { l.posicion = i + 1; });
    }
    // Eliminar estado si existe
    delete estadosCorredor[dorsal];
    pasos = pasos.filter(p => p.dorsal !== dorsal);
    if (esModoVueltas()) recalcularLlegadasDesdePasos();

    document.getElementById('buscar-dorsal').value = '';
    renderizarCorredores(); renderizarTabla(); renderizarPendientes();
    actualizarDatalists(); renderizarSalidas();
    renderizarResultadosCategoria(); renderizarPremiacion();
    mostrarNotificacion(`Corredor #${dorsal} ${corredor.nombre} eliminado completamente`, 'info');
}

function exportarBaseDatos() {
    if (corredores.length === 0) { mostrarNotificacion('No hay corredores registrados', 'error'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';
    let csv = 'Dorsal,Nombre,Equipo,Categoria,Evento,Licencia,Sexo,Cedula,UCI_ID\n';
    corredores.forEach(c => {
        csv += `${c.dorsal},"${c.nombre}","${c.equipo || ''}","${c.categoria || ''}","${c.evento || ''}","${c.licencia || 'No'}","${c.sexo || ''}","${c.cedula || ''}","${c.uci || ''}"\n`;
    });
    descargarCSV(csv, `base_datos_corredores_${nombre.replace(/\s+/g, '_')}`);
}


// --- Cronometro ---
function iniciarCronometro() {
    if (corredores.length === 0) { mostrarNotificacion('Registra al menos un corredor', 'error'); return; }
    if (carreraPausada) {
        tiempoInicio = Date.now() - tiempoTranscurrido;
        carreraPausada = false;
    } else {
        tiempoInicio = Date.now(); tiempoTranscurrido = 0;
        llegadas = []; pasos = [];
        renderizarTabla(); renderizarResultadosCategoria(); renderizarPremiacion(); renderizarUltimasVueltas();
    }
    carreraEnCurso = true;
    cronometroInterval = setInterval(actualizarDisplay, 10);
    btnIniciar.disabled = true; btnPausar.disabled = false;
    btnReiniciar.disabled = false; btnRegistrarLlegada.disabled = false;
    renderizarPendientes(); renderizarBotonesRapidos();
    mostrarNotificacion('CARRERA INICIADA!', 'exito');
}

function pausarCronometro() {
    carreraPausada = true; carreraEnCurso = false;
    clearInterval(cronometroInterval);
    tiempoTranscurrido = Date.now() - tiempoInicio;
    btnIniciar.disabled = false; btnPausar.disabled = true; btnRegistrarLlegada.disabled = true;
    mostrarNotificacion('Cronometro pausado', 'info');
}

function reiniciarCronometro() {
    if (!confirm('Se perderan todos los tiempos (corredores se mantienen).')) return;
    clearInterval(cronometroInterval);
    tiempoInicio = null; tiempoTranscurrido = 0;
    carreraEnCurso = false; carreraPausada = false; llegadas = []; pasos = [];
    tiempoDisplay.textContent = '00:00:00.000';
    btnIniciar.disabled = false; btnPausar.disabled = true;
    btnReiniciar.disabled = true; btnRegistrarLlegada.disabled = true;
    renderizarTabla(); renderizarPendientes(); renderizarBotonesRapidos();
    renderizarResultadosCategoria(); renderizarPremiacion(); renderizarUltimasVueltas();
    mostrarNotificacion('Tiempos reiniciados', 'info');
}

function actualizarDisplay() {
    tiempoTranscurrido = Date.now() - tiempoInicio;
    tiempoDisplay.textContent = formatearTiempo(tiempoTranscurrido);
}

// --- Llegadas ---
function registrarLlegada(dorsalParam) {
    if (!carreraEnCurso) { mostrarNotificacion('La carrera no esta en curso', 'error'); return; }
    const dorsal = dorsalParam || inputDorsalLlegada.value.trim();
    if (!dorsal) { mostrarNotificacion('Ingresa un dorsal', 'error'); return; }
    if (esModoVueltas()) { registrarVuelta(dorsal); return; }
    const corredor = corredores.find(c => c.dorsal === dorsal);
    if (!corredor) { mostrarNotificacion(`No existe dorsal #${dorsal}`, 'error'); return; }
    if (llegadas.find(l => l.dorsal === dorsal)) { mostrarNotificacion(`#${dorsal} ya cruzo la meta`, 'error'); return; }

    const tiempoCrono = Date.now() - tiempoInicio;
    const desfase = getDesfaseCategoria(corredor.categoria, corredor.evento);
    const tiempoReal = tiempoCrono - desfase;

    llegadas.push({
        posicion: llegadas.length + 1,
        dorsal: corredor.dorsal, nombre: corredor.nombre,
        equipo: corredor.equipo, categoria: corredor.categoria,
        evento: corredor.evento, licencia: corredor.licencia || 'No', sexo: corredor.sexo || '',
        tiempo: tiempoCrono, tiempoReal: tiempoReal,
        tiempoFormateado: formatearTiempo(tiempoCrono),
        tiempoRealFormateado: formatearTiempo(tiempoReal)
    });

    inputDorsalLlegada.value = '';
    renderizarTabla(); renderizarPendientes(); renderizarBotonesRapidos();
    renderizarResultadosCategoria(); renderizarPremiacion();
    mostrarNotificacion(`#${dorsal} ${corredor.nombre} - ${formatearTiempo(tiempoReal)}`, 'exito');
    if (llegadas.length === corredores.length) mostrarNotificacion('TODOS HAN LLEGADO!', 'info');
}

function registrarLlegadaRapida(dorsal) { registrarLlegada(dorsal); }


// --- Refrescar resultados (reordenar por tiempo) ---
function refrescarResultados() {
    // Reordenar llegadas por tiempo cronometro (general)
    if (esModoVueltas()) recalcularLlegadasDesdePasos(); else llegadas.sort(cmpGeneral);
    // Recalcular posiciones
    llegadas.forEach((l, i) => { l.posicion = i + 1; });
    // Recalcular tiempos reales por si cambio el desfase
    llegadas.forEach(l => {
        const desfase = getDesfaseCategoria(l.categoria, l.evento);
        l.tiempoReal = l.tiempo - desfase;
        l.tiempoRealFormateado = formatearTiempo(l.tiempoReal);
    });
    renderizarTabla(); renderizarPremiacion(); renderizarResultadosCategoria();
    mostrarNotificacion(`Resultados refrescados y reordenados (${llegadas.length} llegadas)`, 'exito');
}

// --- Tabla general ---
function renderizarTabla() {
    renderizarPanel80();
    if (llegadas.length === 0 && Object.keys(estadosCorredor).length === 0) {
        cuerpoTabla.innerHTML = '<tr><td colspan="11" class="tabla-vacia">No hay llegadas registradas</td></tr>';
        return;
    }
    const liderTabla = llegadas[0];
    let html = llegadas.map((l, i) => {
        const dif = esModoVueltas() ? difTexto(l, llegadas.find(x => claveConfig(x.evento, x.categoria) === claveConfig(l.evento, l.categoria)), 'tiempo') : difTexto(l, liderTabla, 'tiempo');
        return `<tr>
            <td>${l.posicion}</td><td>#${l.dorsal}</td><td>${l.nombre}</td>
            <td>${l.equipo || '-'}</td><td>${l.categoria || '-'}</td><td>${l.evento || '-'}</td><td class="col-vueltas">${l.vueltas || '-'}</td>
            <td>${l.licencia || 'No'}</td>
            <td>${l.tiempoFormateado}</td><td>${l.tiempoRealFormateado}</td><td>${dif}</td>
        </tr>`;
    }).join('');

    // Agregar DNF, luego DNS, luego DSQ al final
    const orden = ['DNF', 'DNS', 'DSQ'];
    orden.forEach(estado => {
        const conEstado = Object.keys(estadosCorredor).filter(d => estadosCorredor[d] === estado);
        conEstado.forEach(dorsal => {
            const c = corredores.find(x => x.dorsal === dorsal);
            if (!c) return;
            html += `<tr style="opacity:0.6;">
                <td></td><td>#${c.dorsal}</td><td>${c.nombre}</td>
                <td>${c.equipo || '-'}</td><td>${c.categoria || '-'}</td><td>${c.evento || '-'}</td><td class="col-vueltas">${contarPasos(c.dorsal) || ''}</td>
                <td>${c.licencia || 'No'}</td>
                <td colspan="3" style="text-align:center;font-weight:bold;">${estado}</td>
            </tr>`;
        });
    });
    // Corredores sin registro -> mostrar como DNS
    const dorsalesLlegados2 = llegadas.map(l => l.dorsal);
    corredores.filter(c => !dorsalesLlegados2.includes(c.dorsal) && !estadosCorredor[c.dorsal]).forEach(c => {
        html += `<tr style="opacity:0.6;">
            <td></td><td>#${c.dorsal}</td><td>${c.nombre}</td>
            <td>${c.equipo || '-'}</td><td>${c.categoria || '-'}</td><td>${c.evento || '-'}</td><td class="col-vueltas">${contarPasos(c.dorsal) || ''}</td>
            <td>${c.licencia || 'No'}</td>
            <td colspan="3" style="text-align:center;font-weight:bold;">DNS</td>
        </tr>`;
    });

    cuerpoTabla.innerHTML = html || '<tr><td colspan="11" class="tabla-vacia">No hay llegadas registradas</td></tr>';
}

// --- Pendientes (contador real: salieron - llegaron - DNF/DSQ) ---
function renderizarPendientes() {
    if (esModoVueltas()) {
        const enRutaV = corredores.filter(c => {
            if (corredoresQueSalieron && !corredoresQueSalieron.includes(c.dorsal)) return false;
            if (estadosCorredor[c.dorsal]) return false;
            if (haTerminado(c)) return false;
            return true;
        });
        numPendientes.textContent = enRutaV.length;
        return;
    }
    const dorsalesLlegados = llegadas.map(l => l.dorsal);
    const enRuta = corredores.filter(c => {
        if (corredoresQueSalieron && !corredoresQueSalieron.includes(c.dorsal)) return false;
        if (estadosCorredor[c.dorsal]) return false;
        if (dorsalesLlegados.includes(c.dorsal)) return false;
        return true;
    });
    numPendientes.textContent = enRuta.length;
}

// --- Botones rapidos removidos (se usa solo dorsal) ---
function renderizarBotonesRapidos() {
    // No se usan bolitas en esta version
}

// --- Resultados por categoria (solo para exportar, sin UI) ---
function renderizarResultadosCategoria() {
    // Ya no se renderiza visualmente, solo se usa para exportar
}


// --- Premiacion: solo categorias completas (verdes) ---
// Devuelve [{cat, top5}] aplicando el filtro de sexo ('todos', 'M' o 'F').
function construirPremiacion(filtroSexo) {
    const sexoDe = {};
    corredores.forEach(c => { sexoDe[c.dorsal] = c.sexo || ''; });
    const coincide = (dorsal, sexoPropio) => filtroSexo === 'todos' || (sexoDe[dorsal] !== undefined ? sexoDe[dorsal] : (sexoPropio || '')) === filtroSexo;

    const totalPorCat = {};
    corredores.filter(c => filtroSexo === 'todos' || (c.sexo || '') === filtroSexo)
        .forEach(c => { const cat = c.categoria || 'Sin categoria'; totalPorCat[cat] = (totalPorCat[cat] || 0) + 1; });

    const llegadasPorCat = {};
    llegadas.filter(l => coincide(l.dorsal, l.sexo)).forEach(l => {
        const cat = l.categoria || 'Sin categoria';
        if (!llegadasPorCat[cat]) llegadasPorCat[cat] = [];
        llegadasPorCat[cat].push(l);
    });

    const resultado = [];
    Object.keys(totalPorCat).sort().forEach(cat => {
        const grupo = (llegadasPorCat[cat] || []).slice().sort(cmpCategoria);
        const necesarios = Math.min(5, totalPorCat[cat]);
        // XCO: solo cuentan quienes completaron las vueltas de su categoria.
        // XCC / XCE: resultado parcial hasta tener la regla de ultima vuelta.
        const ref = corredores.find(c => (c.categoria || 'Sin categoria') === cat);
        const meta = ref ? objetivoVueltas(ref.evento, ref.categoria) : 0;
        const provisional = esModoVueltas() && (tipoEvento === 'XCO' ? !meta : !(ref && categoriaCerrada(ref.evento, ref.categoria)));
        const elegibles = meta ? grupo.filter(l => vueltasDe(l) >= meta) : grupo;
        const lista = (provisional || (esModoVueltas() && tipoEvento !== 'XCO')) ? (elegibles.length > 0 && necesarios > 0) : (elegibles.length >= necesarios && necesarios > 0);
        if (!lista) return;
        resultado.push({ cat, top5: elegibles.slice(0, 5), provisional });
    });
    return resultado;
}

function filtroSexoPremiacion() {
    const el = document.getElementById('filtro-sexo-premiacion');
    return el ? el.value : 'todos';
}

function renderizarPremiacion() {
    const container = document.getElementById('premiacion-container');
    if (llegadas.length === 0) { container.innerHTML = '<p class="placeholder-text">Inicia la carrera</p>'; return; }

    const filtro = filtroSexoPremiacion();
    const sufijo = filtro === 'todos' ? '' : ` - ${etiquetaSexo(filtro)}`;
    const lista = construirPremiacion(filtro);

    let html = '';
    lista.forEach(({ cat, top5, provisional }) => {
        const lider = top5[0];
        html += `<div class="premiacion-card"><h3>${cat}${sufijo} <span class="estado-premiacion">${provisional ? 'PARCIAL' : 'LISTA PARA PREMIAR'}</span></h3>
            <div class="tabla-container"><table>
            <thead><tr><th>Pos.</th><th>Dorsal</th><th>Nombre</th><th>Equipo</th>${esModoVueltas() ? '<th>Vueltas</th>' : ''}<th>T. Real</th><th>Dif.</th></tr></thead><tbody>`;
        top5.forEach((l, i) => {
            const dif = difTexto(l, lider, 'tiempoReal');
            html += `<tr><td>${i+1}</td><td>#${l.dorsal}</td><td>${l.nombre}</td><td>${l.equipo||'-'}</td>${esModoVueltas() ? `<td>${vueltasDe(l)}</td>` : ''}<td>${l.tiempoRealFormateado}</td><td>${dif}</td></tr>`;
        });
        html += '</tbody></table></div></div>';
    });

    if (!lista.length) html = '<p class="placeholder-text">Ninguna categoria lista para premiar aun</p>';
    container.innerHTML = html;
}

// --- Exportar General ---
function exportarCSV() {
    if (llegadas.length === 0) { mostrarNotificacion('No hay resultados', 'error'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';
    let csv = 'Posicion,Dorsal,Nombre,Equipo,Categoria,Evento,' + hdrV() + 'Tiempo Crono,Tiempo Real,Dif General,Pos Categoria,Dif Categoria\n';
    const liderGen = llegadas[0];
    const posCatCont = {}; const primerRealCat = {};
    llegadas.forEach(l => { const cat = l.categoria || 'Sin cat'; if (!primerRealCat[cat]) primerRealCat[cat] = l; });

    llegadas.forEach((l, i) => {
        const cat = l.categoria || 'Sin cat';
        posCatCont[cat] = (posCatCont[cat] || 0) + 1;
        const difGen = difTexto(l, liderGen, 'tiempo');
        const difCat = difTexto(l, primerRealCat[cat], 'tiempoReal');
        csv += `${l.posicion},${l.dorsal},"${l.nombre}","${l.equipo||''}","${l.categoria||''}","${l.evento||''}",${colV(l)}${l.tiempoFormateado},${l.tiempoRealFormateado},${difGen},${posCatCont[cat]},${difCat}\n`;
    });
    // DNF, DNS, DSQ al final (en ese orden)
    const dorsalesLlegados = llegadas.map(l => l.dorsal);
    const orden = ['DNF', 'DNS', 'DSQ'];
    orden.forEach(estado => {
        const conEstado = Object.keys(estadosCorredor).filter(d => estadosCorredor[d] === estado);
        conEstado.forEach(dorsal => {
            const c = corredores.find(x => x.dorsal === dorsal);
            if (!c) return;
            csv += `,${c.dorsal},"${c.nombre}","${c.equipo||''}","${c.categoria||''}","${c.evento||''}",${esModoVueltas() ? (contarPasos(c.dorsal) || '') + ',' : ''}${estado},${estado},-,-,-\n`;
        });
    });
    // Corredores sin registro (ni tiempo ni estado) -> marcar como DNS
    corredores.filter(c => !dorsalesLlegados.includes(c.dorsal) && !estadosCorredor[c.dorsal]).forEach(c => {
        csv += `,${c.dorsal},"${c.nombre}","${c.equipo||''}","${c.categoria||''}","${c.evento||''}",${esModoVueltas() ? ',' : ''}DNS,DNS,-,-,-\n`;
    });

    let enc = `Carrera: ${nombre}\nFecha: ${new Date().toLocaleDateString('es-ES')}\nTotal: ${corredores.length} | Llegaron: ${llegadas.length}\n\n`;
    descargarCSV(enc + csv, `resultados_general_${nombre.replace(/\s+/g,'_')}`);
}


// --- Exportar por Categoria ---
function exportarPorCategoria() {
    if (llegadas.length === 0) { mostrarNotificacion('No hay resultados', 'error'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';
    const categorias = {};
    llegadas.forEach(l => { const cat = l.categoria || 'Sin categoria'; if (!categorias[cat]) categorias[cat] = []; categorias[cat].push(l); });

    let csv = `Resultados por Categoria - ${nombre}\nFecha: ${new Date().toLocaleDateString('es-ES')}\n`;
    Object.keys(categorias).sort().forEach(cat => {
        const grupo = categorias[cat].slice().sort(cmpCategoria);
        const lider = grupo[0];
        csv += `\n--- ${cat} (${grupo.length} corredores) ---\n`;
        csv += 'Pos,Dorsal,Nombre,Equipo,Evento,' + hdrV() + 'Tiempo Real,Diferencia\n';
        grupo.forEach((l, i) => {
            const dif = difTexto(l, lider, 'tiempoReal');
            csv += `${i+1},${l.dorsal},"${l.nombre}","${l.equipo||''}","${l.evento||''}",${colV(l)}${l.tiempoRealFormateado},${dif}\n`;
        });
    });
    descargarCSV(csv, `resultados_por_categoria_${nombre.replace(/\s+/g,'_')}`);
}

// --- Exportar por Evento ---
function exportarPorEvento(eventoFiltro) {
    if (llegadas.length === 0) { mostrarNotificacion('No hay resultados', 'error'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';

    let llegadasFiltradas = [...llegadas];
    if (eventoFiltro && eventoFiltro !== 'todos') {
        llegadasFiltradas = llegadas.filter(l => l.evento === eventoFiltro);
        if (llegadasFiltradas.length === 0) { mostrarNotificacion(`No hay resultados para evento "${eventoFiltro}"`, 'error'); return; }
    }

    const eventos = {};
    llegadasFiltradas.forEach(l => { const evt = l.evento || 'Sin evento'; if (!eventos[evt]) eventos[evt] = []; eventos[evt].push(l); });

    let csv = `Resultados por Evento - ${nombre}\nFecha: ${new Date().toLocaleDateString('es-ES')}\n`;
    Object.keys(eventos).sort().forEach(evt => {
        const grupo = eventos[evt];
        const catsDentro = {};
        grupo.forEach(l => { const cat = l.categoria || 'Sin cat'; if (!catsDentro[cat]) catsDentro[cat] = []; catsDentro[cat].push(l); });

        csv += `\n========== EVENTO: ${evt} (${grupo.length} corredores) ==========\n`;
        Object.keys(catsDentro).sort().forEach(cat => {
            const subGrupo = catsDentro[cat].slice().sort(cmpCategoria);
            const lider = subGrupo[0];
            csv += `\n--- ${cat} (${subGrupo.length}) ---\n`;
            csv += 'Pos,Dorsal,Nombre,Equipo,' + hdrV() + 'Tiempo Real,Diferencia\n';
            subGrupo.forEach((l, i) => {
                const dif = difTexto(l, lider, 'tiempoReal');
                csv += `${i+1},${l.dorsal},"${l.nombre}","${l.equipo||''}",${colV(l)}${l.tiempoRealFormateado},${dif}\n`;
            });
        });
    });
    const sufijo = eventoFiltro && eventoFiltro !== 'todos' ? `_${eventoFiltro.replace(/\s+/g,'_')}` : '_todos';
    descargarCSV(csv, `resultados_evento${sufijo}_${nombre.replace(/\s+/g,'_')}`);
}

function exportarEventoSeleccionado() {
    const evento = selectEventoExportar.value;
    exportarPorEvento(evento);
}

function exportarEventoSeleccionadoCat() {
    const evento = selectEventoExportarCat.value;
    exportarPorEvento(evento);
}

// --- Exportar Pendientes ---
function exportarPendientes() {
    const dorsalesLlegados = llegadas.map(l => l.dorsal);
    const pendientes = corredores.filter(c => !dorsalesLlegados.includes(c.dorsal));
    if (pendientes.length === 0) { mostrarNotificacion('No hay pendientes', 'info'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';
    let csv = `Corredores pendientes de llegada - ${nombre}\nFecha: ${new Date().toLocaleDateString('es-ES')}\nTotal: ${pendientes.length}\n\n`;
    csv += 'Dorsal,Nombre,Equipo,Categoria,Evento,Estado\n';
    pendientes.forEach(c => {
        const estado = estadosCorredor[c.dorsal] || '';
        csv += `${c.dorsal},"${c.nombre}","${c.equipo||''}","${c.categoria||''}","${c.evento||''}",${estado}\n`;
    });
    descargarCSV(csv, `pendientes_${nombre.replace(/\s+/g,'_')}`);
}

// --- Exportar Sin Registro (ni tiempo, ni DNS, ni DNF, ni DSQ) ---
function exportarSinRegistro() {
    const dorsalesLlegados = llegadas.map(l => l.dorsal);
    const sinRegistro = corredores.filter(c => {
        if (dorsalesLlegados.includes(c.dorsal)) return false;
        if (estadosCorredor[c.dorsal]) return false;
        return true;
    });
    if (sinRegistro.length === 0) { mostrarNotificacion('Todos los corredores tienen tiempo o estado', 'info'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';
    let csv = `Corredores sin registro (sin tiempo, sin DNS/DNF/DSQ) - ${nombre}\nFecha: ${new Date().toLocaleDateString('es-ES')}\nTotal: ${sinRegistro.length}\n\n`;
    csv += 'Dorsal,Nombre,Equipo,Categoria,Evento\n';
    sinRegistro.forEach(c => { csv += `${c.dorsal},"${c.nombre}","${c.equipo||''}","${c.categoria||''}","${c.evento||''}"\n`; });
    descargarCSV(csv, `sin_registro_${nombre.replace(/\s+/g,'_')}`);
}

// --- Exportar Premiacion ---
function exportarPremiacion() {
    if (llegadas.length === 0) { mostrarNotificacion('No hay resultados', 'error'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';
    const filtro = filtroSexoPremiacion();
    const lista = construirPremiacion(filtro);
    if (!lista.length) { mostrarNotificacion('Ninguna categoria lista para premiar con ese filtro', 'error'); return; }
    const sexoDe = {};
    corredores.forEach(c => { sexoDe[c.dorsal] = c.sexo || ''; });

    let csv = `Premiacion Top 5 - ${nombre}\nFecha: ${new Date().toLocaleDateString('es-ES')}\n`;
    if (filtro !== 'todos') csv += `Sexo: ${etiquetaSexo(filtro)}\n`;
    lista.forEach(({ cat, top5, provisional }) => {
        const lider = top5[0];
        csv += `\n--- ${cat} (${provisional ? 'PARCIAL' : 'LISTA PARA PREMIAR'}) ---\n`;
        csv += 'Pos,Dorsal,Nombre,Equipo,Sexo,' + hdrV() + 'Tiempo Real,Diferencia\n';
        top5.forEach((l, i) => {
            const dif = difTexto(l, lider, 'tiempoReal');
            const sx = sexoDe[l.dorsal] !== undefined ? sexoDe[l.dorsal] : (l.sexo || '');
            csv += `${i+1},${l.dorsal},"${l.nombre}","${l.equipo||''}",${sx},${colV(l)}${l.tiempoRealFormateado},${dif}\n`;
        });
    });
    const suf = filtro === 'todos' ? '' : `_${etiquetaSexo(filtro)}`;
    descargarCSV(csv, `premiacion_${nombre.replace(/\s+/g,'_')}${suf}`);
}

function descargarCSV(csv, nombreArchivo) {
    const BOM = '\uFEFF';
    const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${nombreArchivo}_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    mostrarNotificacion('Archivo exportado', 'exito');
}

// --- Normalizar texto para PDF (quitar tildes) ---
function normalizarTexto(texto) {
    if (!texto) return '';
    return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x00-\x7F]/g, '');
}

// --- Generar PDF Clasificacion General ---
function generarPDFGeneral() {
    try {
        if (llegadas.length === 0) { mostrarNotificacion('No hay resultados', 'error'); return; }
        if (!window.jspdf) { alert('Error: la libreria jsPDF no se cargo. Necesitas conexion a internet.'); return; }
        const { jsPDF } = window.jspdf;
    const doc = new jsPDF('portrait', 'mm', 'letter');
    const nombre = inputNombreCarrera.value || 'Carrera';

    // Titulo
    doc.setFontSize(18);
    doc.setTextColor(200, 0, 0);
    doc.setFont(undefined, 'bold');
    doc.text(normalizarTexto(nombre.toUpperCase()), doc.internal.pageSize.getWidth() / 2, 20, { align: 'center' });
    doc.setFontSize(12);
    doc.setTextColor(0, 0, 0);
    doc.text('CLASIFICACION GENERAL - TOTAL', doc.internal.pageSize.getWidth() / 2, 28, { align: 'center' });

    // Datos de la tabla
    const datos = llegadas.map((l, i) => [l.posicion, l.dorsal, normalizarTexto(l.nombre), normalizarTexto(l.categoria) || '-', l.tiempoRealFormateado]);

    // Agregar DNF, DNS, DSQ
    const dorsalesLlegados = llegadas.map(l => l.dorsal);
    const orden = ['DNF', 'DNS', 'DSQ'];
    orden.forEach(estado => {
        const conEstado = Object.keys(estadosCorredor).filter(d => estadosCorredor[d] === estado);
        conEstado.forEach(dorsal => {
            const c = corredores.find(x => x.dorsal === dorsal);
            if (c) datos.push(['', c.dorsal, normalizarTexto(c.nombre), normalizarTexto(c.categoria) || '-', estado]);
        });
    });
    corredores.filter(c => !dorsalesLlegados.includes(c.dorsal) && !estadosCorredor[c.dorsal]).forEach(c => {
        datos.push(['', c.dorsal, normalizarTexto(c.nombre), normalizarTexto(c.categoria) || '-', 'DNS']);
    });

    if (esModoVueltas()) {
        datos.forEach(row => { const v = llegadas.find(x => x.dorsal === row[1]); const nv = v ? v.vueltas : contarPasos(row[1]); row.splice(4, 0, nv ? String(nv) : ''); });
    }
    doc.autoTable({
        startY: 34,
        head: [esModoVueltas() ? ['Pos', 'Numero', 'Nombre Participante', 'Categoria', 'Vueltas', 'Tiempo'] : ['Pos', 'Numero', 'Nombre Participante', 'Categoria', 'Tiempo']],
        body: datos,
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [40, 40, 40], textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [245, 245, 245] },
        columnStyles: { 0: { halign: 'center', cellWidth: 12 }, 1: { halign: 'center', cellWidth: 16 }, 4: { cellWidth: esModoVueltas() ? 16 : 28 }, 5: { cellWidth: 28 } }
    });

    doc.save(`clasificacion_general_${nombre.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`);
    mostrarNotificacion('PDF General generado', 'exito');
    } catch(e) { alert('Error PDF General: ' + e.message); }
}

// --- Generar PDF por Categoria ---
function generarPDFPorCategoria() {
    try {
    if (llegadas.length === 0) { mostrarNotificacion('No hay resultados', 'error'); return; }
    if (!window.jspdf) { alert('Error: la libreria jsPDF no se cargo. Necesitas conexion a internet.'); return; }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('portrait', 'mm', 'letter');
    const nombre = inputNombreCarrera.value || 'Carrera';

    // Titulo primera pagina
    doc.setFontSize(18);
    doc.setTextColor(200, 0, 0);
    doc.setFont(undefined, 'bold');
    doc.text(normalizarTexto(nombre.toUpperCase()), doc.internal.pageSize.getWidth() / 2, 20, { align: 'center' });
    doc.setFontSize(12);
    doc.setTextColor(0, 0, 0);
    doc.text('RESULTADOS FINALES', doc.internal.pageSize.getWidth() / 2, 28, { align: 'center' });

    let startY = 36;

    // Agrupar por categoria
    const categorias = {};
    llegadas.forEach(l => { const cat = l.categoria || 'Sin categoria'; if (!categorias[cat]) categorias[cat] = []; categorias[cat].push(l); });

    // Agregar DNF por categoria
    const dnfPorCat = {};
    Object.keys(estadosCorredor).forEach(dorsal => {
        if (estadosCorredor[dorsal] === 'DNF') {
            const c = corredores.find(x => x.dorsal === dorsal);
            if (c) {
                const cat = c.categoria || 'Sin categoria';
                if (!dnfPorCat[cat]) dnfPorCat[cat] = [];
                dnfPorCat[cat].push(c);
            }
        }
    });

    const catKeys = Object.keys(categorias).sort();
    catKeys.forEach((cat, catIdx) => {
        const grupo = categorias[cat].slice().sort(cmpCategoria);

        // Verificar si hay espacio, si no, nueva pagina
        const filasNecesarias = grupo.length + (dnfPorCat[cat] ? dnfPorCat[cat].length : 0) + 3;
        if (startY + (filasNecesarias * 6) > 260) {
            doc.addPage();
            startY = 20;
        }

        // Titulo de categoria
        doc.setFontSize(11);
        doc.setTextColor(0, 0, 0);
        doc.setFont(undefined, 'bold');
        doc.text(normalizarTexto(cat.toUpperCase()), 14, startY);
        startY += 2;

        // Datos
        const datos = grupo.map((l, i) => [i + 1, l.dorsal, normalizarTexto(l.nombre), ...(esModoVueltas() ? [String(vueltasDe(l))] : []), l.tiempoRealFormateado]);

        // Agregar DNF de esta categoria
        if (dnfPorCat[cat]) {
            dnfPorCat[cat].forEach(c => {
                datos.push(['', c.dorsal, normalizarTexto(c.nombre), ...(esModoVueltas() ? [String(contarPasos(c.dorsal) || '')] : []), 'DNF']);
            });
        }

        doc.autoTable({
            startY: startY,
            head: [esModoVueltas() ? ['Pos', 'Numero', 'Nombre Participante', 'Vueltas', 'Tiempo'] : ['Pos', 'Numero', 'Nombre Participante', 'Tiempo']],
            body: datos,
            styles: { fontSize: 8, cellPadding: 1.5 },
            headStyles: { fillColor: [40, 40, 40], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7 },
            alternateRowStyles: { fillColor: [245, 245, 245] },
            columnStyles: { 0: { halign: 'center', cellWidth: 12 }, 1: { halign: 'center', cellWidth: 16 }, 3: { cellWidth: esModoVueltas() ? 16 : 28 }, 4: { cellWidth: 28 } },
            margin: { left: 14, right: 14 }
        });

        startY = doc.lastAutoTable.finalY + 8;
    });

    doc.save(`resultados_por_categoria_${nombre.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`);
    mostrarNotificacion('PDF por Categoria generado', 'exito');
    } catch(e) { alert('Error PDF Categoria: ' + e.message); }
}


// --- Importar CSV ---
function descargarPlantilla() {
    const p = 'Dorsal,Nombre,Equipo,Categoria,Evento,Sexo,Cedula,UCI_ID\n1,Juan Perez,Equipo Rojo,Elite,Reto,M,101110111,10012345678\n2,Maria Garcia,Equipo Azul,Sub-23,Reto,F,202220222,\n3,Carlos Lopez,Club Verde,Master,Endurance,M,,10098765432\n4,Ana Martinez,Club Ciclista,Elite F,Endurance,F,,\n';
    const blob = new Blob([p], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
    link.download = 'plantilla_corredores.csv'; link.click();
    mostrarNotificacion('Plantilla descargada', 'info');
}

function procesarArchivoCSV(event) {
    const archivo = event.target.files[0];
    if (!archivo) return;
    const ext = archivo.name.split('.').pop().toLowerCase();
    if (ext === 'xlsx' || ext === 'xls') { mostrarNotificacion('Guarda como CSV desde Excel primero', 'error'); inputArchivoCSV.value = ''; return; }

    // Intentar leer como UTF-8 primero, si tiene caracteres rotos, reintentar con Latin-1
    const reader = new FileReader();
    reader.onload = function(e) {
        let texto = e.target.result;
        // Detectar si tiene caracteres rotos de UTF-8 mal interpretado
        if (texto.includes('\ufffd') || texto.includes('Ã') || texto.includes('Ã­') || texto.includes('Ã±') || texto.includes('Ã³')) {
            // Reintentar con ISO-8859-1 (Latin-1)
            const reader2 = new FileReader();
            reader2.onload = function(e2) {
                procesarTextoCSV(e2.target.result);
            };
            reader2.readAsText(archivo, 'ISO-8859-1');
        } else {
            procesarTextoCSV(texto);
        }
    };
    reader.readAsText(archivo, 'UTF-8');
    inputArchivoCSV.value = '';
}

function procesarTextoCSV(texto) {
    const importados = parsearCSV(texto);
    if (importados.length === 0) { mostrarNotificacion('No se encontraron corredores', 'error'); return; }
    mostrarPrevisualizacion(importados);
}

function parsearCSV(texto) {
    const lineas = texto.split(/\r?\n/).filter(l => l.trim());
    if (lineas.length < 2) return [];
    let sep = ',';
    if (lineas[0].includes(';')) sep = ';';
    else if (lineas[0].includes('\t')) sep = '\t';
    const enc = lineas[0].split(sep).map(h => h.trim().toLowerCase().replace(/['"]/g, ''));
    const iD = enc.findIndex(h => h.includes('dorsal') || h.includes('numero') || h.includes('num') || h === '#');
    const iN = enc.findIndex(h => h.includes('nombre') || h.includes('corredor') || h.includes('name'));
    const iE = enc.findIndex(h => h.includes('equipo') || h.includes('team') || h.includes('club'));
    const iC = enc.findIndex(h => h.includes('categoria') || h.includes('category') || h.includes('cat'));
    const iEv = enc.findIndex(h => h.includes('evento') || h.includes('event') || h.includes('modalidad'));
    const iCed = enc.findIndex(h => h.includes('cedula') || h.includes('identificacion') || h === 'id');
    const iUci = enc.findIndex(h => h.includes('uci'));
    let cedulasNotacion = 0;
    const iSexo = enc.findIndex(h => h === 'sexo' || h === 'sex' || h === 'genero' || h === 'género' || h === 'gender');
    const iLic = enc.findIndex(h => h.includes('licencia') || h.includes('lic') || h.includes('federacion'));

    const resultados = [];
    const inicio = (iD !== -1 && iN !== -1) ? 1 : 0;
    for (let i = inicio; i < lineas.length; i++) {
        const cols = parsearLineaCSV(lineas[i], sep);
        if (cols.length < 2) continue;
        let dorsal, nombre, equipo, categoria, evento, licencia, sexo, cedula = '', uci = '';
        if (iD !== -1 && iN !== -1) {
            dorsal = (cols[iD] || '').trim(); nombre = (cols[iN] || '').trim();
            equipo = iE !== -1 ? (cols[iE] || '').trim() : '';
            categoria = iC !== -1 ? (cols[iC] || '').trim() : '';
            evento = iEv !== -1 ? (cols[iEv] || '').trim() : '';
            licencia = iLic !== -1 ? (cols[iLic] || '').trim() : '';
            sexo = iSexo !== -1 ? normalizarSexo(cols[iSexo]) : '';
            if (iCed !== -1) { if (esNotacionCientifica(cols[iCed])) cedulasNotacion++; cedula = limpiarId(cols[iCed]); }
            if (iUci !== -1) { if (esNotacionCientifica(cols[iUci])) cedulasNotacion++; uci = limpiarId(cols[iUci]); }
        } else {
            dorsal = cols[0].trim(); nombre = cols[1].trim();
            equipo = cols[2] ? cols[2].trim() : '';
            categoria = cols[3] ? cols[3].trim() : '';
            evento = cols[4] ? cols[4].trim() : '';
            licencia = cols[5] ? cols[5].trim() : '';
            sexo = cols[6] ? normalizarSexo(cols[6]) : '';
            cedula = limpiarId(cols[7]);
            uci = limpiarId(cols[8]);
        }
        if (!dorsal || !nombre || isNaN(dorsal)) continue;
        resultados.push({ dorsal, nombre, equipo, categoria, evento, licencia, sexo, cedula, uci });
    }
    resultados.cedulasNotacion = cedulasNotacion;
    return resultados;
}

function parsearLineaCSV(linea, sep) {
    const r = []; let actual = ''; let q = false;
    for (let i = 0; i < linea.length; i++) {
        const c = linea[i];
        if (c === '"' || c === "'") q = !q;
        else if (c === sep && !q) { r.push(actual.trim()); actual = ''; }
        else actual += c;
    }
    r.push(actual.trim()); return r;
}

function mostrarPrevisualizacion(importados) {
    const cats = [...new Set(importados.map(c => c.categoria).filter(c => c))];
    const evts = [...new Set(importados.map(c => c.evento).filter(e => e))];
    let tabla = importados.map(c => `<tr><td>${c.dorsal}</td><td>${c.nombre}</td><td>${c.equipo||'-'}</td><td>${c.categoria||'-'}</td><td>${c.evento||'-'}</td><td>${c.licencia||'-'}</td><td>${c.sexo||'-'}</td></tr>`).join('');
    let info = ''; if (importados.cedulasNotacion) info += `<span style="color:#f39c12">Aviso: ${importados.cedulasNotacion} cedula(s)/UCI ID en notacion cientifica se ignoraron. En Excel formatea esas columnas como Texto.</span><br>`; if (cats.length) info += `Categorias: <span>${cats.join(', ')}</span><br>`; if (evts.length) info += `Eventos: <span>${evts.join(', ')}</span>`;
    const tiene = corredores.length > 0;
    const modal = document.createElement('div'); modal.className = 'modal-overlay'; modal.id = 'modal-importar';
    modal.innerHTML = `<div class="modal-content"><h3>Vista previa</h3>
        <p class="modal-info"><span>${importados.length}</span> corredores encontrados. ${info}</p>
        <table class="modal-tabla"><thead><tr><th>Dorsal</th><th>Nombre</th><th>Equipo</th><th>Cat.</th><th>Evento</th><th>Lic.</th><th>Sexo</th></tr></thead><tbody>${tabla}</tbody></table>
        <div class="modal-botones">
            <button class="btn btn-cancelar-import" onclick="cerrarModal()">Cancelar</button>
            ${tiene ? `<button class="btn btn-reemplazar-import" onclick="confirmarImportacion('reemplazar')">REEMPLAZAR</button>` : ''}
            <button class="btn btn-confirmar-import" onclick="confirmarImportacion('agregar')">AGREGAR</button>
        </div></div>`;
    document.body.appendChild(modal);
    window._imp = importados;
}

function cerrarModal() { const m = document.getElementById('modal-importar'); if (m) m.remove(); window._imp = null; }

function confirmarImportacion(modo) {
    const nuevos = window._imp; if (!nuevos) return;
    if (modo === 'reemplazar') { corredores = []; llegadas = []; pasos = []; }
    let ok = 0, dup = 0;
    nuevos.forEach(c => {
        if (corredores.find(x => x.dorsal === c.dorsal)) { dup++; }
        else { corredores.push({ dorsal: c.dorsal, nombre: c.nombre, equipo: c.equipo, categoria: c.categoria, evento: c.evento, licencia: c.licencia || '', sexo: c.sexo || '', cedula: c.cedula || '', uci: c.uci || '' }); ok++; }
    });
    const evtsDetectados = [...new Set(nuevos.map(c => c.evento).filter(e => e))];
    if (evtsDetectados.length && !inputEventos.value) inputEventos.value = evtsDetectados.join(', ');
    renderizarTodo(); cerrarModal();
    let msg = modo === 'reemplazar' ? `${ok} cargados.` : `${ok} agregados.`;
    if (dup) msg += ` (${dup} duplicados omitidos)`;
    mostrarNotificacion(msg, 'exito');
}


// --- Eliminar llegada erronea ---
function eliminarLlegada() {
    const dorsal = document.getElementById('dorsal-corregir').value.trim();
    if (!dorsal) { mostrarNotificacion('Ingresa un dorsal', 'error'); return; }
    if (esModoVueltas()) {
        const propios = pasos.filter(p => p.dorsal === dorsal);
        if (!propios.length) { mostrarNotificacion(`#${dorsal} no tiene vueltas registradas`, 'error'); return; }
        if (!confirm(`Eliminar la ultima vuelta (vuelta ${propios.length}) de #${dorsal}?`)) return;
        const ultimoP = propios.reduce((x, y) => (y.tiempo > x.tiempo ? y : x));
        pasos.splice(pasos.indexOf(ultimoP), 1);
        recalcularLlegadasDesdePasos();
        document.getElementById('dorsal-corregir').value = '';
        renderizarTabla(); renderizarPendientes(); renderizarResultadosCategoria(); renderizarPremiacion(); renderizarUltimasVueltas();
        mostrarNotificacion(`Vuelta ${propios.length} de #${dorsal} eliminada`, 'info');
        return;
    }
    const idx = llegadas.findIndex(l => l.dorsal === dorsal);
    if (idx === -1) { mostrarNotificacion(`#${dorsal} no tiene llegada registrada`, 'error'); return; }
    if (!confirm(`Eliminar llegada de #${dorsal} ${llegadas[idx].nombre}?`)) return;
    llegadas.splice(idx, 1);
    // Recalcular posiciones
    llegadas.forEach((l, i) => { l.posicion = i + 1; });
    document.getElementById('dorsal-corregir').value = '';
    renderizarTabla(); renderizarPendientes(); renderizarResultadosCategoria(); renderizarPremiacion();
    mostrarNotificacion(`Llegada de #${dorsal} eliminada`, 'info');
}

// --- Modificar tiempo de un corredor ---
function modificarTiempo() {
    const dorsal = document.getElementById('dorsal-mod-tiempo').value.trim();
    const nuevoTiempoStr = document.getElementById('nuevo-tiempo').value.trim();
    if (!dorsal || !nuevoTiempoStr) { mostrarNotificacion('Ingresa dorsal y nuevo tiempo', 'error'); return; }
    const llegada = llegadas.find(l => l.dorsal === dorsal);
    if (!llegada) { mostrarNotificacion(`#${dorsal} no tiene llegada registrada`, 'error'); return; }
    // Parsear tiempo HH:MM:SS.mmm o MM:SS.mmm
    const nuevoMs = parsearTiempoStr(nuevoTiempoStr);
    if (nuevoMs === null) { mostrarNotificacion('Formato invalido. Usa HH:MM:SS.mmm o MM:SS.mmm', 'error'); return; }

    if (esModoVueltas()) {
        const propios = pasos.filter(p => p.dorsal === dorsal).sort((x, y) => x.tiempo - y.tiempo);
        const ultimoP = propios[propios.length - 1];
        const anteriorP = propios.length > 1 ? propios[propios.length - 2] : null;
        if (anteriorP && nuevoMs <= anteriorP.tiempo) { mostrarNotificacion('El tiempo debe ser mayor que el de la vuelta anterior', 'error'); return; }
        ultimoP.tiempo = nuevoMs;
        recalcularLlegadasDesdePasos();
        document.getElementById('dorsal-mod-tiempo').value = '';
        document.getElementById('nuevo-tiempo').value = '';
        renderizarTabla(); renderizarResultadosCategoria(); renderizarPremiacion(); renderizarUltimasVueltas();
        mostrarNotificacion(`Ultima vuelta de #${dorsal} actualizada a ${formatearTiempo(nuevoMs)}`, 'exito');
        return;
    }

    llegada.tiempo = nuevoMs;
    llegada.tiempoFormateado = formatearTiempo(nuevoMs);
    const desfase = getDesfaseCategoria(llegada.categoria, llegada.evento);
    llegada.tiempoReal = nuevoMs - desfase;
    llegada.tiempoRealFormateado = formatearTiempo(llegada.tiempoReal);

    document.getElementById('dorsal-mod-tiempo').value = '';
    document.getElementById('nuevo-tiempo').value = '';
    renderizarTabla(); renderizarResultadosCategoria(); renderizarPremiacion();
    mostrarNotificacion(`Tiempo de #${dorsal} actualizado a ${llegada.tiempoFormateado}`, 'exito');
}

function parsearTiempoStr(str) {
    // Acepta HH:MM:SS.mmm, HH:MM:SS, MM:SS.mmm, MM:SS
    const partes = str.split(':');
    let h = 0, m = 0, s = 0, ms = 0;
    if (partes.length === 3) {
        h = parseInt(partes[0]) || 0;
        m = parseInt(partes[1]) || 0;
        const sp = partes[2].split('.');
        s = parseInt(sp[0]) || 0;
        ms = parseInt((sp[1] || '0').padEnd(3, '0').slice(0, 3)) || 0;
    } else if (partes.length === 2) {
        m = parseInt(partes[0]) || 0;
        const sp = partes[1].split('.');
        s = parseInt(sp[0]) || 0;
        ms = parseInt((sp[1] || '0').padEnd(3, '0').slice(0, 3)) || 0;
    } else {
        return null;
    }
    return h * 3600000 + m * 60000 + s * 1000 + ms;
}

// --- Lista de Salida y Estados (DNS/DNF/DSQ) ---
function importarListaSalida() {
    document.getElementById('archivo-salida').click();
}

function procesarListaSalida(event) {
    const archivo = event.target.files[0];
    if (!archivo) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        const lineas = e.target.result.split(/\r?\n/).filter(l => l.trim());
        const dorsales = [];
        lineas.forEach(l => {
            // Buscar numeros en cada linea (puede ser CSV con dorsal en primera columna o solo numeros)
            const nums = l.match(/\d+/);
            if (nums) dorsales.push(nums[0]);
        });
        if (dorsales.length === 0) { mostrarNotificacion('No se encontraron dorsales en el archivo', 'error'); return; }

        // Verificar cuantos coinciden con corredores registrados
        const validos = dorsales.filter(d => corredores.find(c => c.dorsal === d));
        corredoresQueSalieron = validos;

        // Marcar como DNS los que no salieron
        corredores.forEach(c => {
            if (!validos.includes(c.dorsal) && !estadosCorredor[c.dorsal]) {
                estadosCorredor[c.dorsal] = 'DNS';
            }
        });

        renderizarPendientes(); renderizarBotonesRapidos(); renderizarEstados();
        mostrarNotificacion(`Lista de salida: ${validos.length} corredores partieron (${corredores.length - validos.length} DNS)`, 'exito');
    };
    reader.readAsText(archivo, 'UTF-8');
    event.target.value = '';
}

// Modo por vueltas: DNF / DSQ / -X LAP se permiten con vueltas registradas; DNS no.
function aplicarEstadoVueltas(dorsal, estado) {
    const corredor = corredores.find(c => c.dorsal === dorsal);
    if (!corredor) { mostrarNotificacion(`No existe dorsal #${dorsal}`, 'error'); return; }
    const n = contarPasos(dorsal);
    if (estado === 'DNS' && n > 0) { mostrarNotificacion(`#${dorsal} ya tiene ${n} vuelta${n > 1 ? 's' : ''}: no puede ser DNS. Usa DNF.`, 'error'); return; }
    let x = 0;
    if (estado === 'LAP') {
        if (n === 0) { mostrarNotificacion(`#${dorsal} no tiene vueltas: usa DNS o DNF`, 'error'); return; }
        const info = infoCategoria(corredor.evento, corredor.categoria);
        x = info ? info.vueltasLider - n : 0;
        if (x < 1) { mostrarNotificacion(`#${dorsal} no tiene vueltas de diferencia con el lider de su categoria`, 'error'); return; }
    }
    estadosCorredor[dorsal] = estado;
    recalcularLlegadasDesdePasos();
    const inp = document.getElementById('dorsal-estado'); if (inp) inp.value = '';
    renderizarTabla(); renderizarPendientes(); renderizarEstados(); renderizarPremiacion(); renderizarBotonesRapidos();
    const txt = estado === 'LAP' ? `-${x} lap` : estado;
    mostrarNotificacion(`#${dorsal} ${corredor.nombre} marcado ${txt}${n && estado !== 'LAP' ? ` (${n} vuelta${n > 1 ? 's' : ''})` : ''}`, 'info');
}
function marcarLapRapido(dorsal) { aplicarEstadoVueltas(dorsal, 'LAP'); }

function marcarEstado(estado) {
    const dorsal = document.getElementById('dorsal-estado').value.trim();
    if (!dorsal) { mostrarNotificacion('Ingresa un dorsal', 'error'); return; }
    if (esModoVueltas()) { aplicarEstadoVueltas(dorsal, estado); return; }
    const corredor = corredores.find(c => c.dorsal === dorsal);
    if (!corredor) { mostrarNotificacion(`No existe dorsal #${dorsal}`, 'error'); return; }
    if (llegadas.find(l => l.dorsal === dorsal)) { mostrarNotificacion(`#${dorsal} ya cruzo la meta, no se puede marcar`, 'error'); return; }

    estadosCorredor[dorsal] = estado;
    document.getElementById('dorsal-estado').value = '';
    renderizarPendientes(); renderizarBotonesRapidos(); renderizarEstados();
    mostrarNotificacion(`#${dorsal} ${corredor.nombre} marcado como ${estado}`, 'info');
}

function quitarEstado(dorsal) {
    delete estadosCorredor[dorsal];
    if (esModoVueltas()) { recalcularLlegadasDesdePasos(); renderizarTabla(); renderizarPremiacion(); }
    if (corredoresQueSalieron && !corredoresQueSalieron.includes(dorsal)) {
        corredoresQueSalieron.push(dorsal);
    }
    renderizarPendientes(); renderizarBotonesRapidos(); renderizarEstados();
    mostrarNotificacion(`Estado removido de #${dorsal}`, 'info');
}

function renderizarEstados() {
    const container = document.getElementById('lista-estados');
    const conEstado = Object.keys(estadosCorredor);
    if (conEstado.length === 0) {
        container.innerHTML = '<p class="placeholder-text">No hay corredores marcados</p>';
        return;
    }
    container.innerHTML = conEstado.map(dorsal => {
        const corredor = corredores.find(c => c.dorsal === dorsal);
        const nombre = corredor ? corredor.nombre : 'Desconocido';
        const estado = estadosCorredor[dorsal];
        const claseEstado = estado === 'DNS' ? 'estado-dns' : estado === 'DNF' ? 'estado-dnf' : estado === 'LAP' ? 'estado-lap' : 'estado-dsq';
        const nv = esModoVueltas() ? contarPasos(dorsal) : 0;
        let etiqueta = estado;
        if (estado === 'LAP') {
            const infoE = corredor ? infoCategoria(corredor.evento, corredor.categoria) : null;
            etiqueta = `-${infoE ? Math.max(0, infoE.vueltasLider - nv) : '?'} lap`;
        }
        return `<div class="estado-item ${claseEstado}">
            <span class="estado-badge">${etiqueta}</span>
            <span>#${dorsal} ${nombre}${nv ? ` &middot; ${nv} vuelta${nv > 1 ? 's' : ''}` : ''}</span>
            <button class="btn-eliminar" onclick="quitarEstado('${dorsal}')">X</button>
        </div>`;
    }).join('');
}

// --- Event Listeners ---
btnAgregarCorredor.addEventListener('click', agregarCorredor);
btnIniciar.addEventListener('click', iniciarCronometro);
btnPausar.addEventListener('click', pausarCronometro);
btnReiniciar.addEventListener('click', reiniciarCronometro);
btnRegistrarLlegada.addEventListener('click', () => registrarLlegada());
btnExportar.addEventListener('click', exportarCSV);
inputArchivoCSV.addEventListener('change', procesarArchivoCSV);
[inputNombreCorredor, inputEquipo, inputCategoriaCorredor, inputEventoCorredor].forEach(el => {
    el.addEventListener('keypress', e => { if (e.key === 'Enter') agregarCorredor(); });
});
inputDorsalLlegada.addEventListener('keypress', e => { if (e.key === 'Enter') registrarLlegada(); });

// --- localStorage ---
function armarEstado() {
    return {
        eventoId, tipoEvento, formatoEvento, pasos, configVueltas, porcentajeCorte,
        nombreCarrera: inputNombreCarrera.value, distancia: inputDistancia.value,
        eventos: inputEventos.value, corredores, llegadas, salidasDesfase,
        estadosCorredor, corredoresQueSalieron
    };
}

function guardarDatos() {
    if (window.__noGuardar) return; // se esta cargando otro evento desde la nube
    if (!eventoId) eventoId = generarIdEvento();
    localStorage.setItem('cronometro-ciclismo', JSON.stringify(armarEstado()));
}

function cargarDatos() {
    const d = localStorage.getItem('cronometro-ciclismo');
    if (d) {
        const p = JSON.parse(d);
        eventoId = p.eventoId || null;
        formatoEvento = p.formatoEvento === 'serie' ? 'serie' : 'unica';
        tipoEvento = ['Atletismo', 'XCM', 'XCC', 'XCO', 'XCE'].indexOf(p.tipoEvento) !== -1 ? p.tipoEvento : 'XCM';
        inputNombreCarrera.value = p.nombreCarrera || '';
        inputDistancia.value = p.distancia || '';
        inputEventos.value = p.eventos || '';
        corredores = p.corredores || [];
        llegadas = p.llegadas || [];
        pasos = p.pasos || [];
        configVueltas = p.configVueltas || {};
        porcentajeCorte = (p.porcentajeCorte >= 1 && p.porcentajeCorte <= 100) ? p.porcentajeCorte : 80;
        salidasDesfase = p.salidasDesfase || {};
        estadosCorredor = p.estadosCorredor || {};
        corredoresQueSalieron = p.corredoresQueSalieron || null;
        if (esModoVueltas() && pasos.length) recalcularLlegadasDesdePasos();
        // Recalcular tiempoReal para llegadas que no lo tengan (compat. version anterior)
        llegadas.forEach(l => {
            if (l.tiempoReal === undefined || l.tiempoReal === null) {
                const desfase = getDesfaseCategoria(l.categoria);
                l.tiempoReal = l.tiempo - desfase;
            }
            if (!l.tiempoRealFormateado) {
                l.tiempoRealFormateado = formatearTiempo(l.tiempoReal);
            }
        });
        renderizarTodo();
        renderizarEstados();
    }
}

setInterval(guardarDatos, 5000);
cargarDatos();
aplicarTipoEvento();
aplicarFormatoEvento();
window.addEventListener('beforeunload', guardarDatos);
