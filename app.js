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
let eventoId = null;      // identificador unico del evento (para separarlo al conectar con Supabase)

function generarIdEvento() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'ev-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
// XCC, XCO y XCE se corren por vueltas; Atletismo y XCM (una sola llegada) siguen igual.
function esModoVueltas() { return ['XCC', 'XCO', 'XCE'].indexOf(tipoEvento) !== -1; }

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
const btnAgregarCorredor = document.getElementById('btn-agregar-corredor');
const selectTipoEvento = document.getElementById('tipo-evento');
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
    clearInterval(cronometroInterval);
    corredores = []; llegadas = []; salidasDesfase = {};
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
    selectTipoEvento.value = tipoEvento;
    document.getElementById('badge-tipo-evento').textContent = tipoEvento;
    document.getElementById('ayuda-tipo-evento').textContent = esModoVueltas()
        ? 'Modo por vueltas (XCC / XCO / XCE): en preparacion. Por ahora la carrera funciona igual que en XCM.'
        : 'Una sola llegada por corredor; clasificacion por tiempo.';
}
selectTipoEvento.addEventListener('change', function () {
    tipoEvento = selectTipoEvento.value;
    aplicarTipoEvento();
    guardarDatos();
});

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
    if (!dorsal || !nombre) { mostrarNotificacion('Dorsal y nombre son obligatorios', 'error'); return; }
    if (corredores.find(c => c.dorsal === dorsal)) { mostrarNotificacion(`Dorsal #${dorsal} ya existe`, 'error'); return; }
    corredores.push({ dorsal, nombre, equipo, categoria, evento, licencia, sexo });
    renderizarCorredores(); renderizarBotonesRapidos(); renderizarPendientes();
    actualizarDatalists(); renderizarSalidas();
    inputDorsal.value = ''; inputNombreCorredor.value = ''; inputEquipo.value = '';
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

    corredor.nombre = nuevoNombre || corredor.nombre;
    corredor.equipo = nuevoEquipo;
    corredor.categoria = nuevaCategoria;
    corredor.evento = nuevoEvento;
    corredor.licencia = (nuevaLicencia.toLowerCase() === 'si' || nuevaLicencia.toLowerCase() === 'sí') ? 'Si' : 'No';
    corredor.sexo = normalizarSexo(nuevoSexo);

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

    document.getElementById('buscar-dorsal').value = '';
    renderizarCorredores(); renderizarTabla(); renderizarPendientes();
    actualizarDatalists(); renderizarSalidas();
    renderizarResultadosCategoria(); renderizarPremiacion();
    mostrarNotificacion(`Corredor #${dorsal} ${corredor.nombre} eliminado completamente`, 'info');
}

function exportarBaseDatos() {
    if (corredores.length === 0) { mostrarNotificacion('No hay corredores registrados', 'error'); return; }
    const nombre = inputNombreCarrera.value || 'Carrera';
    let csv = 'Dorsal,Nombre,Equipo,Categoria,Evento,Licencia,Sexo\n';
    corredores.forEach(c => {
        csv += `${c.dorsal},"${c.nombre}","${c.equipo || ''}","${c.categoria || ''}","${c.evento || ''}","${c.licencia || 'No'}","${c.sexo || ''}"\n`;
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
        llegadas = [];
        renderizarTabla(); renderizarResultadosCategoria(); renderizarPremiacion();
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
    carreraEnCurso = false; carreraPausada = false; llegadas = [];
    tiempoDisplay.textContent = '00:00:00.000';
    btnIniciar.disabled = false; btnPausar.disabled = true;
    btnReiniciar.disabled = true; btnRegistrarLlegada.disabled = true;
    renderizarTabla(); renderizarPendientes(); renderizarBotonesRapidos();
    renderizarResultadosCategoria(); renderizarPremiacion();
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
    llegadas.sort((a, b) => a.tiempo - b.tiempo);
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
    if (llegadas.length === 0 && Object.keys(estadosCorredor).length === 0) {
        cuerpoTabla.innerHTML = '<tr><td colspan="10" class="tabla-vacia">No hay llegadas registradas</td></tr>';
        return;
    }
    const primerTiempo = llegadas.length > 0 ? llegadas[0].tiempo : 0;
    let html = llegadas.map((l, i) => {
        const dif = i === 0 ? '-' : `+${formatearTiempo(l.tiempo - primerTiempo)}`;
        return `<tr>
            <td>${l.posicion}</td><td>#${l.dorsal}</td><td>${l.nombre}</td>
            <td>${l.equipo || '-'}</td><td>${l.categoria || '-'}</td><td>${l.evento || '-'}</td>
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
                <td>${c.equipo || '-'}</td><td>${c.categoria || '-'}</td><td>${c.evento || '-'}</td>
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
            <td>${c.equipo || '-'}</td><td>${c.categoria || '-'}</td><td>${c.evento || '-'}</td>
            <td>${c.licencia || 'No'}</td>
            <td colspan="3" style="text-align:center;font-weight:bold;">DNS</td>
        </tr>`;
    });

    cuerpoTabla.innerHTML = html || '<tr><td colspan="10" class="tabla-vacia">No hay llegadas registradas</td></tr>';
}

// --- Pendientes (contador real: salieron - llegaron - DNF/DSQ) ---
function renderizarPendientes() {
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
        const grupo = (llegadasPorCat[cat] || []).slice().sort((a, b) => a.tiempoReal - b.tiempoReal);
        const necesarios = Math.min(5, totalPorCat[cat]);
        if (!(grupo.length >= necesarios && necesarios > 0)) return;
        resultado.push({ cat, top5: grupo.slice(0, 5) });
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
    lista.forEach(({ cat, top5 }) => {
        const primerReal = top5[0].tiempoReal;
        html += `<div class="premiacion-card"><h3>${cat}${sufijo} <span class="estado-premiacion">LISTA PARA PREMIAR</span></h3>
            <div class="tabla-container"><table>
            <thead><tr><th>Pos.</th><th>Dorsal</th><th>Nombre</th><th>Equipo</th><th>T. Real</th><th>Dif.</th></tr></thead><tbody>`;
        top5.forEach((l, i) => {
            const dif = i === 0 ? '-' : `+${formatearTiempo(l.tiempoReal - primerReal)}`;
            html += `<tr><td>${i+1}</td><td>#${l.dorsal}</td><td>${l.nombre}</td><td>${l.equipo||'-'}</td><td>${l.tiempoRealFormateado}</td><td>${dif}</td></tr>`;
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
    let csv = 'Posicion,Dorsal,Nombre,Equipo,Categoria,Evento,Tiempo Crono,Tiempo Real,Dif General,Pos Categoria,Dif Categoria\n';
    const primerTiempo = llegadas[0].tiempo;
    const posCatCont = {}; const primerRealCat = {};
    llegadas.forEach(l => { const cat = l.categoria || 'Sin cat'; if (!primerRealCat[cat]) primerRealCat[cat] = l.tiempoReal; });

    llegadas.forEach((l, i) => {
        const cat = l.categoria || 'Sin cat';
        posCatCont[cat] = (posCatCont[cat] || 0) + 1;
        const difGen = i === 0 ? '-' : `+${formatearTiempo(l.tiempo - primerTiempo)}`;
        const difCat = posCatCont[cat] === 1 ? '-' : `+${formatearTiempo(l.tiempoReal - primerRealCat[cat])}`;
        csv += `${l.posicion},${l.dorsal},"${l.nombre}","${l.equipo||''}","${l.categoria||''}","${l.evento||''}",${l.tiempoFormateado},${l.tiempoRealFormateado},${difGen},${posCatCont[cat]},${difCat}\n`;
    });
    // DNF, DNS, DSQ al final (en ese orden)
    const dorsalesLlegados = llegadas.map(l => l.dorsal);
    const orden = ['DNF', 'DNS', 'DSQ'];
    orden.forEach(estado => {
        const conEstado = Object.keys(estadosCorredor).filter(d => estadosCorredor[d] === estado);
        conEstado.forEach(dorsal => {
            const c = corredores.find(x => x.dorsal === dorsal);
            if (!c) return;
            csv += `,${c.dorsal},"${c.nombre}","${c.equipo||''}","${c.categoria||''}","${c.evento||''}",${estado},${estado},-,-,-\n`;
        });
    });
    // Corredores sin registro (ni tiempo ni estado) -> marcar como DNS
    corredores.filter(c => !dorsalesLlegados.includes(c.dorsal) && !estadosCorredor[c.dorsal]).forEach(c => {
        csv += `,${c.dorsal},"${c.nombre}","${c.equipo||''}","${c.categoria||''}","${c.evento||''}",DNS,DNS,-,-,-\n`;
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
        const grupo = categorias[cat].slice().sort((a, b) => a.tiempoReal - b.tiempoReal);
        const primerReal = grupo[0].tiempoReal;
        csv += `\n--- ${cat} (${grupo.length} corredores) ---\n`;
        csv += 'Pos,Dorsal,Nombre,Equipo,Evento,Tiempo Real,Diferencia\n';
        grupo.forEach((l, i) => {
            const dif = i === 0 ? '-' : `+${formatearTiempo(l.tiempoReal - primerReal)}`;
            csv += `${i+1},${l.dorsal},"${l.nombre}","${l.equipo||''}","${l.evento||''}",${l.tiempoRealFormateado},${dif}\n`;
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
            const subGrupo = catsDentro[cat].slice().sort((a, b) => a.tiempoReal - b.tiempoReal);
            const primerReal = subGrupo[0].tiempoReal;
            csv += `\n--- ${cat} (${subGrupo.length}) ---\n`;
            csv += 'Pos,Dorsal,Nombre,Equipo,Tiempo Real,Diferencia\n';
            subGrupo.forEach((l, i) => {
                const dif = i === 0 ? '-' : `+${formatearTiempo(l.tiempoReal - primerReal)}`;
                csv += `${i+1},${l.dorsal},"${l.nombre}","${l.equipo||''}",${l.tiempoRealFormateado},${dif}\n`;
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
    lista.forEach(({ cat, top5 }) => {
        const primerReal = top5[0].tiempoReal;
        csv += `\n--- ${cat} (LISTA PARA PREMIAR) ---\n`;
        csv += 'Pos,Dorsal,Nombre,Equipo,Sexo,Tiempo Real,Diferencia\n';
        top5.forEach((l, i) => {
            const dif = i === 0 ? '-' : `+${formatearTiempo(l.tiempoReal - primerReal)}`;
            const sx = sexoDe[l.dorsal] !== undefined ? sexoDe[l.dorsal] : (l.sexo || '');
            csv += `${i+1},${l.dorsal},"${l.nombre}","${l.equipo||''}",${sx},${l.tiempoRealFormateado},${dif}\n`;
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

    doc.autoTable({
        startY: 34,
        head: [['Pos', 'Numero', 'Nombre Participante', 'Categoria', 'Tiempo']],
        body: datos,
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [40, 40, 40], textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [245, 245, 245] },
        columnStyles: { 0: { halign: 'center', cellWidth: 12 }, 1: { halign: 'center', cellWidth: 16 }, 4: { cellWidth: 28 } }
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
        const grupo = categorias[cat].slice().sort((a, b) => a.tiempoReal - b.tiempoReal);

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
        const datos = grupo.map((l, i) => [i + 1, l.dorsal, normalizarTexto(l.nombre), l.tiempoRealFormateado]);

        // Agregar DNF de esta categoria
        if (dnfPorCat[cat]) {
            dnfPorCat[cat].forEach(c => {
                datos.push(['', c.dorsal, normalizarTexto(c.nombre), 'DNF']);
            });
        }

        doc.autoTable({
            startY: startY,
            head: [['Pos', 'Numero', 'Nombre Participante', 'Tiempo']],
            body: datos,
            styles: { fontSize: 8, cellPadding: 1.5 },
            headStyles: { fillColor: [40, 40, 40], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 7 },
            alternateRowStyles: { fillColor: [245, 245, 245] },
            columnStyles: { 0: { halign: 'center', cellWidth: 12 }, 1: { halign: 'center', cellWidth: 16 }, 3: { cellWidth: 28 } },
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
    const p = 'Dorsal,Nombre,Equipo,Categoria,Evento,Sexo\n1,Juan Perez,Equipo Rojo,Elite,Reto,M\n2,Maria Garcia,Equipo Azul,Sub-23,Reto,F\n3,Carlos Lopez,Club Verde,Master,Endurance,M\n4,Ana Martinez,Club Ciclista,Elite F,Endurance,F\n';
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
    const iSexo = enc.findIndex(h => h === 'sexo' || h === 'sex' || h === 'genero' || h === 'género' || h === 'gender');
    const iLic = enc.findIndex(h => h.includes('licencia') || h.includes('lic') || h.includes('federacion'));

    const resultados = [];
    const inicio = (iD !== -1 && iN !== -1) ? 1 : 0;
    for (let i = inicio; i < lineas.length; i++) {
        const cols = parsearLineaCSV(lineas[i], sep);
        if (cols.length < 2) continue;
        let dorsal, nombre, equipo, categoria, evento, licencia, sexo;
        if (iD !== -1 && iN !== -1) {
            dorsal = (cols[iD] || '').trim(); nombre = (cols[iN] || '').trim();
            equipo = iE !== -1 ? (cols[iE] || '').trim() : '';
            categoria = iC !== -1 ? (cols[iC] || '').trim() : '';
            evento = iEv !== -1 ? (cols[iEv] || '').trim() : '';
            licencia = iLic !== -1 ? (cols[iLic] || '').trim() : '';
            sexo = iSexo !== -1 ? normalizarSexo(cols[iSexo]) : '';
        } else {
            dorsal = cols[0].trim(); nombre = cols[1].trim();
            equipo = cols[2] ? cols[2].trim() : '';
            categoria = cols[3] ? cols[3].trim() : '';
            evento = cols[4] ? cols[4].trim() : '';
            licencia = cols[5] ? cols[5].trim() : '';
            sexo = cols[6] ? normalizarSexo(cols[6]) : '';
        }
        if (!dorsal || !nombre || isNaN(dorsal)) continue;
        resultados.push({ dorsal, nombre, equipo, categoria, evento, licencia, sexo });
    }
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
    let info = ''; if (cats.length) info += `Categorias: <span>${cats.join(', ')}</span><br>`; if (evts.length) info += `Eventos: <span>${evts.join(', ')}</span>`;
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
    if (modo === 'reemplazar') { corredores = []; llegadas = []; }
    let ok = 0, dup = 0;
    nuevos.forEach(c => {
        if (corredores.find(x => x.dorsal === c.dorsal)) { dup++; }
        else { corredores.push({ dorsal: c.dorsal, nombre: c.nombre, equipo: c.equipo, categoria: c.categoria, evento: c.evento, licencia: c.licencia || '', sexo: c.sexo || '' }); ok++; }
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

function marcarEstado(estado) {
    const dorsal = document.getElementById('dorsal-estado').value.trim();
    if (!dorsal) { mostrarNotificacion('Ingresa un dorsal', 'error'); return; }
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
        const claseEstado = estado === 'DNS' ? 'estado-dns' : estado === 'DNF' ? 'estado-dnf' : 'estado-dsq';
        return `<div class="estado-item ${claseEstado}">
            <span class="estado-badge">${estado}</span>
            <span>#${dorsal} ${nombre}</span>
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
function guardarDatos() {
    if (!eventoId) eventoId = generarIdEvento();
    localStorage.setItem('cronometro-ciclismo', JSON.stringify({
        eventoId, tipoEvento,
        nombreCarrera: inputNombreCarrera.value, distancia: inputDistancia.value,
        eventos: inputEventos.value, corredores, llegadas, salidasDesfase,
        estadosCorredor, corredoresQueSalieron
    }));
}

function cargarDatos() {
    const d = localStorage.getItem('cronometro-ciclismo');
    if (d) {
        const p = JSON.parse(d);
        eventoId = p.eventoId || null;
        tipoEvento = ['Atletismo', 'XCM', 'XCC', 'XCO', 'XCE'].indexOf(p.tipoEvento) !== -1 ? p.tipoEvento : 'XCM';
        inputNombreCarrera.value = p.nombreCarrera || '';
        inputDistancia.value = p.distancia || '';
        inputEventos.value = p.eventos || '';
        corredores = p.corredores || [];
        llegadas = p.llegadas || [];
        salidasDesfase = p.salidasDesfase || {};
        estadosCorredor = p.estadosCorredor || {};
        corredoresQueSalieron = p.corredoresQueSalieron || null;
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
window.addEventListener('beforeunload', guardarDatos);
