// Buscador de esmaltes (Prodesco y Tecniglaze, los mismos que en los tableros) y
// pastas (pastas.json). Al tocar uno se abre su ficha. Se monta en cada
// [data-buscador] de la página (la lupa de Mis creaciones) y, con
// buscadorCatalogo.montar(), en el menú flotante de la versión para compartir.
// Dentro: .campo-busqueda input, .cerrar-buscador, .estado-busqueda y
// .resultados-catalogo; lo abre el botón con aria-controls = su id.

(() => {
  const $ = (sel) => document.querySelector(sel);
  const MAXIMO = 20; // por grupo; si hay más, que afine
  const sinAcentos = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

  function h(etiqueta, props = {}, ...hijos) {
    const el = document.createElement(etiqueta);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else el.setAttribute(k, v);
    }
    el.append(...hijos.flat().filter((x) => x != null && x !== false));
    return el;
  }

  // ---------- Catálogos ----------
  let catalogos = null;
  let pastasCargadas = null;
  const preparar = (esmaltes, pastas) => ({
    esmaltes: esmaltes.map((e) => ({ ...e, texto: sinAcentos(`${e.codigo} ${e.nombre} ${e.marca} ${e.serie}`) })),
    pastas: pastas.map((p) => ({ ...p, texto: sinAcentos(`${p.nombre} ${p.marca} ${p.tipo} ${p.descripcion}`) })),
  });
  function cargar() {
    pastasCargadas ??= fetch("pastas.json").then((r) => r.json()).catch(() => []);
    catalogos ??= Promise.all([cargarEsmaltes(), pastasCargadas]).then(([esmaltes, pastas]) => preparar(esmaltes, pastas));
    return catalogos;
  }
  // Los esmaltes, como en los tableros: lo guardado en el móvil y, por detrás, la lista nueva
  async function cargarEsmaltes() {
    const lista = window.catalogoEsmaltes.guardada();
    const nueva = window.catalogoEsmaltes.pedir();
    if (window.catalogoEsmaltes.completo(lista)) {
      // cuando llegue la nueva, se busca otra vez con ella
      nueva.then(async (l) => { catalogos = Promise.resolve(preparar(l, await pastasCargadas)); pintarTodos(); }).catch(() => {});
      return lista;
    }
    return nueva.catch(() => lista ?? []);
  }

  // ---------- Tus piezas con cada esmalte ----------
  // La muestra de la tienda no siempre se parece a cómo queda: si has usado un
  // esmalte en alguna de tus piezas (Mis piezas, en este móvil), salen sus fotos.
  // Se cruza por el enlace del catálogo, la marca y el código, o el nombre.
  let usos = null;
  const clavesDe = (x) => [
    x.url && `url:${x.url}`,
    x.codigo && `cod:${sinAcentos(x.marca || "Prodesco")}:${sinAcentos(x.codigo)}`,
    x.nombre && `nom:${sinAcentos([x.codigo, x.nombre].filter(Boolean).join(" "))}`,
  ].filter(Boolean);
  async function leerPiezas() {
    try {
      // Solo si la base ya existe: abrir una que no existe la crearía vacía
      if (!(await indexedDB.databases()).some((b) => b.name === "elalmacen-piezas")) return [];
      const db = await new Promise((ok, mal) => { const r = indexedDB.open("elalmacen-piezas"); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
      try {
        if (!db.objectStoreNames.contains("piezas")) return [];
        return await new Promise((ok, mal) => { const r = db.transaction("piezas").objectStore("piezas").getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error); });
      } finally { db.close(); }
    } catch { return []; }
  }
  function cargarUsos() {
    usos ??= leerPiezas().then((piezas) => {
      const mapa = new Map();
      for (const pieza of piezas) {
        for (const capa of pieza.capas ?? []) {
          for (const clave of clavesDe(capa)) {
            const lista = mapa.get(clave) ?? [];
            if (!lista.includes(pieza)) lista.push(pieza);
            mapa.set(clave, lista);
          }
        }
      }
      return mapa;
    });
    return usos;
  }
  const piezasDe = (mapa, e) => [...new Set(clavesDe(e).flatMap((k) => mapa.get(k) ?? []))];
  // Las fotos son Blob: se les da una dirección y se sueltan al volver a pintar
  let urlsFotos = [];
  const urlFoto = (foto) => {
    if (typeof foto === "string") return foto;
    if (!(foto instanceof Blob)) return null;
    const url = URL.createObjectURL(foto);
    urlsFotos.push(url);
    return url;
  };
  const fotoDe = (pieza) => pieza.fotos?.map(urlFoto).find(Boolean);

  // Todas las palabras tienen que estar; primero lo que empieza por lo que escribes
  function buscar(lista, consulta, campoNombre) {
    const palabras = sinAcentos(consulta).split(/\s+/).filter(Boolean);
    const primera = palabras[0];
    return lista
      .filter((x) => palabras.every((p) => x.texto.includes(p)))
      .map((x) => ({ x, puntos: sinAcentos(campoNombre(x)).startsWith(primera) ? 0 : sinAcentos(campoNombre(x)).includes(primera) ? 1 : 2 }))
      .sort((a, b) => a.puntos - b.puntos)
      .map(({ x }) => x);
  }

  // ---------- Resultados ----------
  const montados = [];
  const pintarTodos = () => montados.forEach((r) => pintar(r));
  async function pintar(raiz) {
    const campo = raiz.querySelector(".campo-busqueda input");
    const consulta = campo.value.trim();
    const estado = raiz.querySelector(".estado-busqueda");
    const caja = raiz.querySelector(".resultados-catalogo");
    if (consulta.length < 2) {
      urlsFotos.forEach(URL.revokeObjectURL);
      urlsFotos = [];
      caja.replaceChildren();
      estado.textContent = "Busca entre los esmaltes de Prodesco y Tecniglaze y las pastas de SIO-2, Vicar, La Bisbal…";
      return;
    }
    estado.textContent = "Buscando…";
    const [{ esmaltes, pastas }, mapaUsos] = await Promise.all([cargar(), cargarUsos()]);
    if (consulta !== campo.value.trim()) return; // ya has escrito otra cosa
    // Los que has usado en tus piezas, primero
    const e = buscar(esmaltes, consulta, (x) => `${x.codigo} ${x.nombre}`)
      .map((x, i) => ({ x, i, usadas: piezasDe(mapaUsos, x) }))
      .sort((a, b) => (b.usadas.length > 0) - (a.usadas.length > 0) || a.i - b.i)
      .map(({ x, usadas }) => Object.assign(x, { usadas }));
    const p = buscar(pastas, consulta, (x) => x.nombre);
    urlsFotos.forEach(URL.revokeObjectURL); // las fotos de la búsqueda anterior
    urlsFotos = [];
    estado.textContent = e.length || p.length ? "" : `No encuentro «${consulta}». Prueba con el código o una parte del nombre.`;
    const grupo = (titulo, lista, fila) => lista.length && h("section", { class: "grupo-resultados" },
      h("h2", {}, titulo, h("small", {}, ` ${lista.length}`)),
      h("ul", {}, lista.slice(0, MAXIMO).map(fila)),
      lista.length > MAXIMO && h("p", { class: "mas" }, `Y ${lista.length - MAXIMO} más: escribe algo más para afinar.`));
    caja.replaceChildren(...[
      grupo("Esmaltes", e, (x) => h("li", {}, h("button", { type: "button", class: `resultado${x.usadas.length ? " usado" : ""}`, onclick: () => fichaEsmalte(x) },
        h("img", { src: x.miniatura || x.muestra, alt: "", loading: "lazy" }),
        h("span", {}, h("strong", {}, [x.codigo, x.nombre].filter(Boolean).join(" ")), h("small", {}, `${x.marca} · ${x.serie}`),
          x.usadas.length > 0 && h("span", { class: "en-tus-piezas" },
            h("span", { class: "miniaturas-piezas" }, x.usadas.map(fotoDe).filter(Boolean).slice(0, 3).map((src) => h("img", { src, alt: "" }))),
            x.usadas.length === 1 ? "En 1 de tus piezas" : `En ${x.usadas.length} de tus piezas`))))),
      grupo("Pastas", p, (x) => h("li", {}, h("button", { type: "button", class: "resultado", onclick: () => fichaPasta(x) },
        window.selloMarca ? window.selloMarca(x.marca) : null,
        h("span", {}, h("strong", {}, x.nombre), h("small", {}, [x.marca, x.tipo, x.coccion].filter(Boolean).join(" · ")))))),
    ].filter(Boolean));
  }

  // ---------- Fichas ----------
  const num = (n) => Number(n).toLocaleString("es-ES");
  const dato = (nombre, valor) => (valor || valor === 0 ? [h("dt", {}, nombre), h("dd", {}, String(valor))] : []);
  // «Añadir a la lista de la compra» (lista-compra-datos.js)
  const aLaLista = (cosa) => window.listaCompra && h("button", { type: "button", class: "boton a-la-lista", onclick: (ev) => {
    const nueva = window.listaCompra.anadir(cosa);
    ev.currentTarget.textContent = nueva ? "En la lista de la compra ✓" : "Ya estaba en la lista ✓";
    ev.currentTarget.disabled = true;
    const faltan = window.listaCompra.pendientes();
    const cuenta = document.getElementById("cuenta-compra");
    if (cuenta) cuenta.textContent = faltan === 1 ? "Te falta 1 cosa" : `Te faltan ${faltan} cosas`;
  } }, "Añadir a la lista de la compra");
  const enlaceTienda = (url, marca) => url && h("a", { class: "boton secundario", href: url, target: "_blank", rel: "noopener" }, `Ver en ${marca} ↗`);

  // ---------- Ver una pieza en grande (para enseñarla) ----------
  // Sus fotos una a una; abajo, pequeño, el enlace para editarla
  function verPieza(pieza) {
    const fotos = (pieza.fotos ?? []).map(urlFoto).filter(Boolean);
    let i = 0;
    const visor = h("dialog", { class: "visor-pieza", "aria-label": pieza.nombre || "Pieza" });
    const img = h("img", { alt: "" });
    const contador = h("span", { class: "contador-visor" });
    const pintarFoto = () => {
      img.src = fotos[i] ?? "";
      img.alt = fotos.length ? `${pieza.nombre || "Pieza"}: foto ${i + 1} de ${fotos.length}` : "";
      contador.textContent = fotos.length > 1 ? `${i + 1} / ${fotos.length}` : "";
    };
    const paso = (n) => { i = (i + n + fotos.length) % fotos.length; pintarFoto(); };
    const cerrar = () => { visor.close(); visor.remove(); };
    visor.append(
      h("button", { type: "button", class: "cerrar-visor", "aria-label": "Cerrar", onclick: cerrar }, "✕"),
      h("div", { class: "foto-visor" },
        fotos.length ? img : h("p", { class: "sin-foto-visor" }, "Esta pieza aún no tiene fotos"),
        fotos.length > 1 && h("button", { type: "button", class: "paso-visor anterior", "aria-label": "Foto anterior", onclick: () => paso(-1) }, "←"),
        fotos.length > 1 && h("button", { type: "button", class: "paso-visor siguiente", "aria-label": "Foto siguiente", onclick: () => paso(1) }, "←")),
      h("div", { class: "pie-visor" },
        h("span", {}, h("strong", {}, pieza.nombre || "Pieza sin nombre"), contador),
        h("a", { class: "editar-visor", href: `piezas.html#/pieza/${encodeURIComponent(pieza.id)}` }, "Editar pieza")));
    // Tocar fuera de la foto cierra; deslizar cambia de foto
    visor.addEventListener("click", (ev) => { if (ev.target === visor) cerrar(); });
    visor.addEventListener("close", () => visor.remove());
    visor.addEventListener("keydown", (ev) => { if (ev.key === "ArrowLeft" && fotos.length > 1) paso(-1); if (ev.key === "ArrowRight" && fotos.length > 1) paso(1); });
    let x0 = null;
    visor.addEventListener("pointerdown", (ev) => { x0 = ev.clientX; });
    visor.addEventListener("pointerup", (ev) => { if (x0 != null && fotos.length > 1 && Math.abs(ev.clientX - x0) > 50) paso(ev.clientX < x0 ? 1 : -1); x0 = null; });
    pintarFoto();
    document.body.append(visor);
    visor.showModal();
  }

  // La ficha: la de la página si la hay; si no, se crea
  function dialogo() {
    let ficha = $("#ficha-catalogo");
    if (!ficha) {
      ficha = h("dialog", { id: "ficha-catalogo", class: "ficha-catalogo", "aria-labelledby": "titulo-ficha-catalogo" },
        h("button", { type: "button", class: "cerrar-ficha", "aria-label": "Cerrar" }, "✕"), h("div", { id: "contenido-catalogo" }));
      document.body.append(ficha);
    }
    if (!ficha.dataset.listo) {
      ficha.dataset.listo = "1";
      ficha.querySelector(".cerrar-ficha").addEventListener("click", () => ficha.close());
      ficha.addEventListener("click", (ev) => ev.target === ficha && ficha.close());
    }
    return ficha;
  }
  function abrirFicha(...contenido) {
    const ficha = dialogo();
    ficha.querySelector("#contenido-catalogo").replaceChildren(...contenido.flat().filter(Boolean));
    ficha.showModal();
    ficha.scrollTop = 0;
  }

  function fichaEsmalte(e) {
    const usadas = e.usadas ?? [];
    abrirFicha(
      // Si lo has usado: primero cómo te ha quedado a ti, luego la muestra de la tienda
      usadas.length > 0 && h("section", { class: "asi-quedo" },
        h("h3", {}, "Así te ha quedado"),
        h("div", { class: "fotos-asi-quedo" }, usadas.map((p) => h("button", { type: "button", onclick: () => verPieza(p), "aria-label": `Ver en grande: ${p.nombre || "pieza sin nombre"}` },
          fotoDe(p) ? h("img", { src: fotoDe(p), alt: "" }) : h("span", { class: "sin-foto-pieza" }, "Sin foto"),
          h("span", {}, p.nombre || "Pieza sin nombre"))))),
      h("img", { class: `muestra-ficha${usadas.length ? " pequena" : ""}`, src: e.muestra || e.miniatura, alt: `Muestra de ${e.nombre}` }),
      usadas.length > 0 && h("p", { class: "pie-muestra" }, "Muestra de la tienda"),
      h("h2", { id: "titulo-ficha-catalogo" }, e.nombre),
      h("dl", { class: "datos-ficha" }, ...dato("Marca", e.marca), ...dato("Serie", e.serie), ...dato("Código", e.codigo)),
      e.plomo && h("p", { class: "nota-plomo" }, "Lleva plomo: no lo uses en piezas para comer o beber."),
      h("div", { class: "acciones-ficha" },
        aLaLista({ tipo: "esmalte", nombre: [e.codigo, e.nombre].filter(Boolean).join(" "), marca: e.marca, detalle: e.serie, url: e.url, miniatura: e.miniatura }),
        enlaceTienda(e.url, e.marca)));
  }

  function fichaPasta(p) {
    const contracciones = (p.cocciones ?? []).map((c) => `${num(c.contraccion)} % a ${c.temperatura} ºC`).join(" · ");
    const calcula = p.secado != null && p.cocciones?.length;
    abrirFicha(
      h("p", { class: "marca-ficha" }, window.selloMarca ? window.selloMarca(p.marca) : null, p.marca),
      h("h2", { id: "titulo-ficha-catalogo" }, p.nombre),
      p.descripcion && h("p", {}, p.descripcion),
      h("dl", { class: "datos-ficha" },
        ...dato("Tipo", p.tipo),
        ...dato("Cocción", p.coccion),
        ...dato("Chamota", p.chamota),
        ...dato("Contracción al secar", p.secado != null ? `${num(p.secado)} %` : null),
        ...dato("Contracción al cocer", contracciones),
        ...dato("Porosidad", p.porosidad != null ? `${num(p.porosidad)} %` : null),
        ...dato("Dónde comprarla", p.tienda && p.tienda !== p.marca ? p.tienda : null)),
      h("div", { class: "acciones-ficha" },
        aLaLista({ tipo: "pasta", nombre: p.nombre, marca: p.marca ?? "SIO-2", detalle: [p.tipo, p.coccion].filter(Boolean).join(" · "), url: p.url }),
        calcula && h("a", { class: "boton", href: `medidas.html?pasta=${encodeURIComponent(p.id)}` }, "Calcular medidas con esta pasta"),
        enlaceTienda(p.url, p.tienda || p.marca)));
  }

  // ---------- Montar ----------
  // Con lupa se abre y se cierra (la lupa de Mis creaciones esconde el buscador;
  // en el menú flotante, la pastilla pasa a ser el campo). Sin lupa está siempre
  // abierto y la ✕ solo borra lo escrito.
  function montar(raiz) {
    if (!raiz || raiz.dataset.montado) return;
    raiz.dataset.montado = "1";
    montados.push(raiz);
    const campo = raiz.querySelector(".campo-busqueda input");
    const cerrar = raiz.querySelector(".cerrar-buscador");
    const lupa = raiz.id ? document.querySelector(`[aria-controls="${raiz.id}"]`) : null;
    const menu = raiz.closest(".menu-flotante");
    function mostrar(abierto) {
      if (!lupa) {
        campo.value = "";
        pintar(raiz);
        cerrar.hidden = true;
        return campo.focus();
      }
      raiz.hidden = !abierto;
      menu?.classList.toggle("buscando", abierto);
      lupa.setAttribute("aria-expanded", String(abierto));
      if (abierto) { campo.focus(); cargar(); }
      else { campo.value = ""; pintar(raiz); lupa.focus(); }
    }
    lupa?.addEventListener("click", () => mostrar(raiz.hidden));
    cerrar.addEventListener("click", () => mostrar(false));
    if (!lupa) {
      cerrar.hidden = true;
      campo.addEventListener("focus", cargar, { once: true }); // el catálogo, en cuanto vas a escribir
    }
    let espera;
    campo.addEventListener("input", () => {
      if (!lupa) cerrar.hidden = !campo.value;
      clearTimeout(espera);
      espera = setTimeout(() => pintar(raiz), 150);
    });
    raiz.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !$("#ficha-catalogo")?.open) mostrar(false); });
    // En el menú flotante, tocar fuera lo cierra
    if (menu) document.addEventListener("click", (ev) => { if (!raiz.hidden && !menu.contains(ev.target) && !ev.target.closest("#ficha-catalogo")) mostrar(false); });
  }

  document.querySelectorAll("[data-buscador]").forEach(montar);
  window.buscadorCatalogo = { montar };
})();
