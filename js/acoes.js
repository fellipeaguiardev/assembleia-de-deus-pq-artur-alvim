/* ============================================================
   AÇÕES — os "onclick" do site sem código inline (AUD-10)
   ------------------------------------------------------------
   O Content-Security-Policy só consegue barrar um script injetado se o
   site não usar código dentro do HTML (onclick="…", 'unsafe-inline').
   Por isso o HTML do site público escreve as ações em atributos de dados:

     <button data-onclick="openPodcastModal(this.dataset.id)">
     <input data-oninput="harpaFilter(this.value)">
     <form data-onsubmit="event.preventDefault();this.querySelector('input').blur()">

   e um ouvinte só, no document, lê o texto e chama a função. O texto NÃO
   é executado como JavaScript: é lido por um analisador pequeno, que só
   entende uma lista de chamadas separadas por ";", com:
     - funções do site (declaradas com "function", em qualquer js/*.js);
     - this (o elemento do atributo), event, document;
     - membros e métodos: this.dataset.id, this.closest('.x').dataset.id;
     - textos ('…' ou "…"), números, true/false/null e { chave: valor }.
   Nada de if, =, operadores ou funções de seta: o que precisar disso vira
   uma função com nome. Funções nativas (eval, fetch, setTimeout…) e
   membros perigosos (innerHTML, src, href, location, cookie…) são recusados.

   Eventos: click, input, change, submit e keydown sobem até o document
   (o atributo do elemento mais de dentro roda primeiro; event.stopPropagation()
   para a subida, como antes); load e error (imagens) são pegos na descida.
   O ouvinte do document é registrado antes dos outros (este arquivo carrega
   antes de site.js), então um preventDefault() aqui vale para eles.

   Também carregado no Node (scripts/verificar.mjs) para conferir que todo
   atributo data-on… do código é entendido pelo analisador.
   ============================================================ */
(function (g) {
  const EVENTOS_SOBEM = ["click", "input", "change", "submit", "keydown"];
  const EVENTOS_DESCEM = ["load", "error"];

  // Membros que nunca podem ser lidos nem chamados por uma ação.
  const PROIBIDOS = new Set([
    "__proto__", "prototype", "constructor", "call", "apply", "bind",
    "innerHTML", "outerHTML", "insertAdjacentHTML", "srcdoc", "src", "href", "action", "formAction",
    "write", "writeln", "setAttribute", "setAttributeNS", "setHTMLUnsafe", "createContextualFragment",
    "location", "cookie", "domain", "defaultView", "ownerDocument", "localStorage", "sessionStorage",
    "eval", "open", "fetch", "importNode", "adoptNode", "execCommand",
  ]);

  // Nomes globais que uma ação nunca chama, mesmo quando trocados por uma versão do
  // site (ex.: o fetch "só leitura" do computador) e por isso não parecem nativos.
  const NOMES_PROIBIDOS = new Set([
    "eval", "Function", "fetch", "XMLHttpRequest", "WebSocket", "EventSource", "Worker", "SharedWorker",
    "setTimeout", "setInterval", "requestAnimationFrame", "requestIdleCallback", "queueMicrotask",
    "open", "postMessage", "importScripts", "alert", "confirm", "prompt",
  ]);

  // ---------- Analisador ----------
  function tokens(txt) {
    const out = [];
    let i = 0;
    while (i < txt.length) {
      const c = txt[i];
      if (/\s/.test(c)) {
        i++;
      } else if (/[A-Za-z_$]/.test(c)) {
        const m = /^[A-Za-z_$][\w$]*/.exec(txt.slice(i))[0];
        out.push({ t: "id", v: m });
        i += m.length;
      } else if (/[0-9]/.test(c) || (c === "-" && /[0-9.]/.test(txt[i + 1] || ""))) {
        const m = /^-?(\d+(\.\d+)?|\.\d+)/.exec(txt.slice(i));
        if (!m) throw new Error(`Número inválido em "${txt}"`);
        out.push({ t: "num", v: Number(m[0]) });
        i += m[0].length;
      } else if (c === "'" || c === '"') {
        let j = i + 1;
        let s = "";
        while (j < txt.length && txt[j] !== c) {
          if (txt[j] === "\\") {
            const n = txt[j + 1];
            if (n === "u") {
              s += String.fromCharCode(parseInt(txt.slice(j + 2, j + 6), 16));
              j += 6;
              continue;
            }
            s += { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" }[n] ?? n;
            j += 2;
            continue;
          }
          s += txt[j++];
        }
        if (j >= txt.length) throw new Error(`Texto sem fim em "${txt}"`);
        out.push({ t: "str", v: s });
        i = j + 1;
      } else if ("().,;{}:".includes(c)) {
        out.push({ t: c });
        i++;
      } else {
        throw new Error(`Caractere "${c}" não aceito em ação: "${txt}"`);
      }
    }
    return out;
  }

  function analisar(txt) {
    const tk = tokens(String(txt));
    let p = 0;
    const ver = (t) => tk[p] && tk[p].t === t;
    const comer = (t) => {
      if (!ver(t)) throw new Error(`Esperava "${t}" em "${txt}"`);
      return tk[p++];
    };
    function primario() {
      const k = tk[p];
      if (!k) throw new Error(`Ação incompleta: "${txt}"`);
      if (k.t === "num" || k.t === "str") return p++, { k: "lit", v: k.v };
      if (k.t === "id") {
        p++;
        if (k.v === "true" || k.v === "false") return { k: "lit", v: k.v === "true" };
        if (k.v === "null") return { k: "lit", v: null };
        if (NOMES_PROIBIDOS.has(k.v)) throw new Error(`Nome não permitido: ${k.v}`);
        return { k: "nome", v: k.v };
      }
      if (k.t === "{") {
        p++;
        const campos = [];
        while (!ver("}")) {
          const chave = tk[p] && (tk[p].t === "id" || tk[p].t === "str") ? tk[p++].v : comer("id");
          comer(":");
          campos.push([chave, expr()]);
          if (!ver("}")) comer(",");
        }
        comer("}");
        return { k: "obj", campos };
      }
      throw new Error(`Não entendi "${k.v ?? k.t}" em "${txt}"`);
    }
    function expr() {
      let e = primario();
      for (;;) {
        if (ver(".")) {
          p++;
          const nome = comer("id").v;
          if (PROIBIDOS.has(nome)) throw new Error(`Membro não permitido: ${nome}`);
          e = { k: "membro", alvo: e, nome };
        } else if (ver("(")) {
          p++;
          const args = [];
          while (!ver(")")) {
            args.push(expr());
            if (!ver(")")) comer(",");
          }
          comer(")");
          e = { k: "chamada", fn: e, args };
        } else return e;
      }
    }
    const lista = [];
    while (p < tk.length) {
      if (ver(";")) {
        p++;
        continue;
      }
      const e = expr();
      if (e.k !== "chamada") throw new Error(`Cada parte da ação precisa ser uma chamada: "${txt}"`);
      lista.push(e);
      if (p < tk.length) comer(";");
    }
    return lista;
  }

  // ---------- Execução ----------
  const nativa = (f) => /\{\s*\[native code\]\s*\}\s*$/.test(Function.prototype.toString.call(f));

  function global(nome) {
    const f = NOMES_PROIBIDOS.has(nome) ? undefined : g[nome];
    if (typeof f !== "function" || nativa(f)) throw new Error(`Função "${nome}" não existe no site`);
    return f;
  }

  function valor(e, ctx) {
    switch (e.k) {
      case "lit":
        return e.v;
      case "obj":
        return Object.fromEntries(e.campos.map(([k, v]) => [k, valor(v, ctx)]));
      case "nome":
        if (e.v === "this") return ctx.el;
        if (e.v === "event") return ctx.ev;
        if (e.v === "document") return g.document;
        return global(e.v);
      case "membro": {
        const alvo = valor(e.alvo, ctx);
        if (alvo == null) throw new Error(`Não dá para ler "${e.nome}" de ${alvo}`);
        return alvo[e.nome];
      }
      case "chamada": {
        const args = e.args.map((a) => valor(a, ctx));
        if (e.fn.k === "membro") {
          const alvo = valor(e.fn.alvo, ctx);
          const f = alvo == null ? undefined : alvo[e.fn.nome];
          if (typeof f !== "function") throw new Error(`"${e.fn.nome}" não é uma função`);
          return f.apply(alvo, args);
        }
        const f = valor(e.fn, ctx);
        if (typeof f !== "function") throw new Error("Chamada de algo que não é função");
        return f(...args);
      }
    }
    throw new Error("Ação inválida");
  }

  const memoria = new Map();
  function rodar(txt, el, ev) {
    let lista = memoria.get(txt);
    if (!lista) memoria.set(txt, (lista = analisar(txt)));
    for (const e of lista) valor(e, { el, ev });
  }

  function disparar(ev) {
    const attr = "data-on" + ev.type;
    // load/error não sobem: vale só o próprio elemento (uma imagem), como antes.
    const caminho = EVENTOS_DESCEM.includes(ev.type) ? [ev.target] : typeof ev.composedPath === "function" ? ev.composedPath() : [ev.target];
    for (const el of caminho) {
      if (!el || el.nodeType !== 1) continue;
      const txt = el.getAttribute(attr);
      if (txt == null) continue;
      try {
        rodar(txt, el, ev);
      } catch (err) {
        console.error(`[ação ${attr}="${txt}"]`, err);
      }
      if (ev.cancelBubble) {
        // Pararam a subida: os outros ouvintes do document também não rodam (como antes).
        ev.stopImmediatePropagation();
        return;
      }
    }
  }

  if (g.document && g.document.addEventListener) {
    EVENTOS_SOBEM.forEach((t) => g.document.addEventListener(t, disparar));
    EVENTOS_DESCEM.forEach((t) => g.document.addEventListener(t, disparar, true));
  }

  g.ACOES = Object.freeze({ analisar, rodar, PROIBIDOS, NOMES_PROIBIDOS, EVENTOS: [...EVENTOS_SOBEM, ...EVENTOS_DESCEM] });
})(typeof globalThis !== "undefined" ? globalThis : this);
