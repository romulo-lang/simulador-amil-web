/* Simulador RFP AMIL — interface web. Cálculo em nucleo.js (equivalente à versão desktop).
 * Premissas (produtividade, posições, escala mínima, horários) ficam no localStorage deste navegador. Sem custo. */
(async function () {
  "use strict";
  const N = window.Nucleo, DIAS = N.DIAS;
  const st = { dados: null, highs: null, idx: 0, prem: null, sim: null, dia: {}, aba: "hospital",
               consolidado: null, consolidadoSujo: true, abertos: new Set(), painel: new Set() };
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n, c = 1) => Number(n).toLocaleString("pt-BR", { minimumFractionDigits: c, maximumFractionDigits: c });
  const CHAVE = (nome) => "rfp-amil:v1:" + nome;

  // ------------------------------------------------------------------ cores
  const CALOR = [[0, [44, 123, 182]], [.25, [171, 217, 233]], [.5, [255, 255, 191]], [.75, [253, 174, 97]], [1, [215, 25, 28]]];
  const VERDES = [[0, [237, 248, 233]], [.35, [161, 217, 155]], [.7, [65, 171, 93]], [1, [0, 90, 50]]];
  function interp(paradas, t) {
    t = isFinite(t) ? Math.max(0, Math.min(1, t)) : 0;
    for (let i = 1; i < paradas.length; i++) {
      const [t0, c0] = paradas[i - 1], [t1, c1] = paradas[i];
      if (t <= t1) { const f = t1 === t0 ? 0 : (t - t0) / (t1 - t0); return c0.map((a, k) => Math.round(a + (c1[k] - a) * f)); }
    }
    return paradas[paradas.length - 1][1];
  }
  const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
  const corTexto = (c) => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 150 ? "#111" : "#fff");
  const gradiente = (p) => `linear-gradient(90deg, ${p.map(([t, c]) => `${rgb(c)} ${t * 100}%`).join(", ")})`;
  const CORES_SETOR = ["#1d9e75", "#d85a30", "#378add"];
  const CORES_POS_PROD = [["#5DCAA5", "#085041"], ["#85B7EB", "#0C447C"], ["#F0997B", "#712B13"], ["#ED93B1", "#72243E"], ["#97C459", "#27500A"]];
  const CORES_POS_EXTRA = [["#AFA9EC", "#3C3489"], ["#B4B2A9", "#444441"]];
  function corFolga(f) {
    if (f < 0) return ["#F09595", "#791F1F"];
    if (f === 0) return ["#F1EFE8", "#444441"];
    if (f === 1) return ["#B5D4F4", "#0C447C"];
    return ["#85B7EB", "#0C447C"];
  }
  function coresPosicoes(prem) {
    const r = {}; let ip = 0, ie = 0;
    prem.posicoes.forEach((p) => { r[p.nome] = p.conta_produtividade ? CORES_POS_PROD[ip++ % 5] : CORES_POS_EXTRA[ie++ % 2]; });
    return r;
  }

  // ------------------------------------------------------------------ premissas (localStorage)
  function padroes() {
    const d = st.dados;
    return { produtividade: Object.fromEntries(d.setores.map((s) => [s.codigo, s.produtividade_padrao])),
             escala: Object.fromEntries(d.setores.map((s) => [s.codigo, N.premissasPadrao(d, s.codigo)])) };
  }
  function carregarPremissas(nome) {
    const p = padroes();
    let salvo = null;
    try { salvo = JSON.parse(localStorage.getItem(CHAVE(nome)) || "null"); } catch (e) { salvo = null; }
    if (!salvo) return p;
    for (const s of st.dados.setores) {
      const g = s.codigo;
      if (salvo.produtividade && isFinite(salvo.produtividade[g]) && salvo.produtividade[g] > 0) p.produtividade[g] = +salvo.produtividade[g];
      const e = salvo.escala && salvo.escala[g];
      if (e && Array.isArray(e.horarios) && Array.isArray(e.posicoes)) {
        try {
          const horarios = e.horarios.map(([i, f, pad]) => N.horario(i, f, !!pad));
          const ids = new Set(horarios.map((h) => h.id));
          p.escala[g] = { horarios, posicoes: e.posicoes.map((x) => ({
            nome: String(x.nome), conta_produtividade: !!x.conta,
            minimos: (x.minimos || []).map(([q, i, f]) => ({ quantidade: +q, inicio: +i, fim: +f })),
            horarios: (x.horarios || []).filter((id) => ids.has(id)) })) };
        } catch (err) { /* mantém o padrão */ }
      }
    }
    return p;
  }
  function salvarPremissas() {
    const p = st.prem, nome = st.dados.hospitais[st.idx].nome;
    const obj = { produtividade: p.produtividade, escala: {} };
    for (const [g, e] of Object.entries(p.escala)) {
      obj.escala[g] = { horarios: e.horarios.map((h) => [h.inicio, h.fim, h.padrao]),
                        posicoes: e.posicoes.map((x) => ({ nome: x.nome, conta: x.conta_produtividade,
                          minimos: x.minimos.map((r) => [r.quantidade, r.inicio, r.fim]), horarios: x.horarios })) };
    }
    try { localStorage.setItem(CHAVE(nome), JSON.stringify(obj)); } catch (e) { /* navegador sem armazenamento */ }
    st.consolidadoSujo = true;
  }

  // ------------------------------------------------------------------ componentes
  function tabelaCalor(m, o) {
    const casas = o.casas ?? 1, flat = m.flat(), vmin = Math.min(...flat), vmax = Math.max(...flat), amp = (vmax - vmin) || 1;
    const pico = o.pico ? N.picoMatriz(m) : null;
    let h = `<div class="rolagem"><table class="mapa"><tr><th class="dia"></th>${Array.from({ length: 24 }, (_, k) => `<th>${N.pad2(k)}h</th>`).join("")}<th class="tot">${o.totCol || "Total"}</th></tr>`;
    for (let d = 0; d < 7; d++) {
      h += `<tr><th class="dia">${DIAS[d]}</th>`;
      for (let k = 0; k < 24; k++) {
        const v = m[d][k];
        const cor = o.corCelula ? o.corCelula(d, k) : rgb(interp(o.paleta, (v - vmin) / amp));
        const txt = o.corCelula ? o.corTxt(d, k) : corTexto(interp(o.paleta, (v - vmin) / amp));
        const ePico = pico && pico[0] === d && pico[1] === k;
        const dica = o.dica ? o.dica(d, k) : `${DIAS[d]} ${N.pad2(k)}h – ${fmt(v, casas)} ${o.unidade || ""}`;
        h += `<td${ePico ? ' class="pico"' : ""} style="background:${cor};color:${txt}" title="${esc(dica)}">${fmt(v, casas)}</td>`;
      }
      h += `<td class="tot">${fmt(N.soma(m[d]), casas)}</td></tr>`;
    }
    h += `<tr class="tot"><th class="dia">${o.totLin || "Total hora"}</th>`;
    for (let k = 0; k < 24; k++) h += `<td>${fmt(N.soma(m.map((l) => l[k])), casas)}</td>`;
    h += `<td>${fmt(N.soma2(m), casas)}</td></tr></table></div>`;
    return h;
  }

  function legendaContinua(min, max, paleta, rotulo) {
    return `<div class="legenda">${rotulo} <span>${fmt(min)}</span><span class="barra-leg" style="background:${gradiente(paleta)}"></span><span>${fmt(max)}</span></div>`;
  }
  function legendaDiscreta(min, max) {
    const itens = [];
    for (let v = min; v <= max && itens.length < 16; v++) itens.push(`<span class="quad" style="background:${rgb(interp(VERDES, (v - min) / ((max - min) || 1)))}"></span> ${v}`);
    return `<div class="legenda">Médicos simultâneos: ${itens.join(" &nbsp;")}</div>`;
  }

  // ------------------------------------------------------------------ escala gráfica (SVG)
  function svgDia(it, dia) {
    const ep = it.escala, W = 1200, ESQ = 170, DIR = 12, px = (W - ESQ - DIR) / 24, LINHA = 22, ALT_F = 130;
    const x = (k) => ESQ + k * px;
    const janela = N.horasDaJanela(dia), fichas = N.serieDaJanela(it.media, dia);
    const ofe = N.serieDaJanela(ep.ofertaProdutiva, dia), nec = N.serieDaJanela(ep.necessidade, dia);
    const capac = ofe.map((v) => v * it.produtividade), maxV = Math.max(...fichas, ...capac, 1);
    const linhas = N.linhasDoDia(ep, dia), cores = coresPosicoes(ep.premissas);
    const topo = 22, base = topo + ALT_F, sy = (v) => base - v / maxV * (ALT_F - 18);
    let s = "", y;
    s += `<text x="4" y="${topo + 12}" font-size="12" font-weight="600" fill="#1f2933">Fichas/h</text><text x="4" y="${topo + 27}" font-size="11" fill="#52606d">média prevista</text>`;
    fichas.forEach((v, k) => {
      const [d, h] = janela[k];
      s += `<rect x="${x(k) + 2}" y="${sy(v)}" width="${px - 4}" height="${base - sy(v)}" fill="#FAC775"><title>${DIAS[d]} ${N.pad2(h)}h · ${fmt(v)} fichas previstas · capacidade ${ofe[k]} médico(s) × ${fmt(it.produtividade)} = ${fmt(capac[k])}</title></rect>`;
      s += `<text x="${x(k) + px / 2}" y="${sy(v) - 3}" font-size="10" text-anchor="middle" fill="#633806">${fmt(v)}</text>`;
    });
    let caminho = "";
    capac.forEach((v, k) => { caminho += `${k ? "L" : "M"}${x(k)},${sy(v)}L${x(k + 1)},${sy(v)}`; });
    s += `<path d="${caminho}" fill="none" stroke="#185FA5" stroke-width="1.6" stroke-dasharray="5 3"/>`;
    s += `<line x1="${ESQ}" y1="${base}" x2="${W - DIR}" y2="${base}" stroke="#b8c2cc"/>`;
    y = base + 26;
    const nLinhas = linhas.length + ep.premissas.posicoes.length, fim = y + nLinhas * LINHA + 44;
    for (let k = 0; k <= 24; k++) {
      s += `<line x1="${x(k)}" y1="${y}" x2="${x(k)}" y2="${fim}" stroke="#e3e6ea" stroke-width=".6"/>`;
      if (k < 24) s += `<text x="${x(k) + 3}" y="${y - 6}" font-size="10.5" fill="#6b7280">${N.pad2((7 + k) % 24)}h</text>`;
    }
    const xm = x(17);
    s += `<line x1="${xm}" y1="${topo - 4}" x2="${xm}" y2="${fim}" stroke="#8a8f98" stroke-dasharray="4 3"/><text x="${xm + 4}" y="${topo + 8}" font-size="10" fill="#8a8f98">meia-noite</text>`;
    ep.premissas.posicoes.forEach((pos, pi) => {
      s += `<text x="4" y="${y + 15}" font-size="12" font-weight="600" fill="#1f2933">${esc(pos.nome)}${pos.conta_produtividade ? "" : " (extra)"}</text>`;
      y += LINHA;
      const dele = linhas.filter((l) => l.posicaoIdx === pi);
      if (!dele.length) s += `<text x="${ESQ + 6}" y="${y - 7}" font-size="11" fill="#8a8f98">sem plantões neste dia</text>`;
      for (const l of dele) {
        const [fundo, txt] = cores[pos.nome], h = l.plantao.horario;
        const x0 = x(Math.max(l.inicio, 0)), x1 = x(Math.min(l.fim, 24));
        s += `<text x="14" y="${y + 15}" font-size="11" fill="#52606d">Médico ${l.ordem}</text>`;
        s += `<rect x="${x0 + 1}" y="${y + 3}" width="${Math.max(x1 - x0 - 2, 2)}" height="${LINHA - 6}" rx="4" fill="${fundo}"><title>${esc(pos.nome)} – médico ${l.ordem} · plantão ${h.rotulo} (${h.duracao}h)</title></rect>`;
        s += `<text x="${x0 + 7}" y="${y + 15}" font-size="11" fill="${txt}">${h.rotulo} · ${h.duracao}h${l.inicio < 0 ? " ◂" : ""}</text>`;
        y += LINHA;
      }
    });
    y += 6;
    s += `<text x="4" y="${y + 14}" font-size="12" font-weight="600" fill="#1f2933">Cobertura</text><text x="4" y="${y + 29}" font-size="11" fill="#52606d">escalados / necessários</text>`;
    for (let k = 0; k < 24; k++) {
      const [fundo, txt] = corFolga(ofe[k] - nec[k]), [d, h] = janela[k];
      s += `<rect x="${x(k) + .5}" y="${y + 2}" width="${px - 1}" height="32" rx="2" fill="${fundo}"><title>${DIAS[d]} ${N.pad2(h)}h · escalados ${ofe[k]} · necessários ${nec[k]} · folga ${ofe[k] - nec[k]}</title></rect>`;
      s += `<text x="${x(k) + px / 2}" y="${y + 15}" font-size="10.5" text-anchor="middle" fill="${txt}">${ofe[k]}</text><text x="${x(k) + px / 2}" y="${y + 29}" font-size="10.5" text-anchor="middle" fill="${txt}">${nec[k]}</text>`;
    }
    return `<svg class="gantt" viewBox="0 0 ${W} ${y + 40}" role="img" aria-label="Escala de ${DIAS[dia]}">${s}</svg>`;
  }

  function svgSemana(it) {
    const ep = it.escala, W = 1200, ESQ = 170, DIR = 12, px = (W - ESQ - DIR) / 24, cores = coresPosicoes(ep.premissas);
    const x = (k) => ESQ + k * px, maxF = Math.max(...it.media.flat(), 1);
    let s = "", y = 20;
    for (let k = 0; k < 24; k++) s += `<text x="${x(k) + 3}" y="14" font-size="10.5" fill="#6b7280">${N.pad2((7 + k) % 24)}h</text>`;
    for (let d = 0; d < 7; d++) {
      const linhas = N.linhasDoDia(ep, d), alt = 20 + 30 + Math.max(linhas.length, 1) * 7 + 14;
      if (d % 2 === 0) s += `<rect x="0" y="${y}" width="${ESQ - 4}" height="${alt}" fill="#f6f8fa"/>`;
      s += `<g style="cursor:pointer" data-dia="${d}"><rect x="0" y="${y}" width="${W}" height="${alt}" fill="transparent"><title>${DIAS[d]}: ${ep.horasPorDia[d]} h médicas – clique para detalhar</title></rect>`;
      s += `<text x="6" y="${y + 16}" font-size="12" font-weight="600" fill="#1f2933">${DIAS[d]}</text><text x="6" y="${y + 31}" font-size="11" fill="#52606d">${ep.horasPorDia[d]} h médicas</text>`;
      const f = N.serieDaJanela(it.media, d), base = y + 48;
      f.forEach((v, k) => { const hh = v / maxF * 26; s += `<rect x="${x(k) + 1.5}" y="${base - hh}" width="${px - 3}" height="${hh}" fill="#FAC775"/>`; });
      let yy = base + 4;
      for (const l of linhas) {
        const x0 = x(Math.max(l.inicio, 0)), x1 = x(Math.min(l.fim, 24));
        s += `<rect x="${x0 + 1}" y="${yy}" width="${Math.max(x1 - x0 - 2, 2)}" height="5" rx="2" fill="${cores[l.posicao][0]}"/>`;
        yy += 7;
      }
      s += `</g><line x1="0" y1="${y + alt}" x2="${W}" y2="${y + alt}" stroke="#d0d7de"/>`;
      y += alt;
    }
    s += `<line x1="${x(17)}" y1="18" x2="${x(17)}" y2="${y}" stroke="#8a8f98" stroke-dasharray="4 3"/>`;
    return `<svg class="gantt" viewBox="0 0 ${W} ${y + 6}" role="img" aria-label="Escala da semana">${s}</svg>`;
  }

  function legendaEscala(it) {
    const cores = coresPosicoes(it.escala.premissas);
    const q = (c, b) => `<span class="quad" style="background:${c}${b ? ";border-color:" + b : ""}"></span>`;
    return `<div class="legenda">${q("#FAC775")} fichas previstas/h &nbsp; <span style="color:#185FA5"><b>- - -</b></span> capacidade (escalados × ${fmt(it.produtividade)})
      ${it.escala.premissas.posicoes.map((p) => `&nbsp; ${q(cores[p.nome][0])} ${esc(p.nome)}${p.conta_produtividade ? "" : " (extra)"}`).join("")}
      &nbsp; ${q("#F1EFE8", "#B4B2A9")} folga 0 &nbsp; ${q("#B5D4F4")} +1 &nbsp; ${q("#85B7EB")} +2 ou mais &nbsp; ${q("#F09595")} descoberta</div>`;
  }

  // ------------------------------------------------------------------ editor de premissas
  function editorPremissas(g) {
    const prem = st.prem.escala[g];
    const linhas = prem.posicoes.map((p, i) => {
      const regras = p.minimos.map((r, j) => `<div class="regra"><input type="number" min="0" max="50" value="${r.quantidade}" data-acao="min-q" data-g="${g}" data-i="${i}" data-j="${j}"> ×
        <input type="number" min="0" max="23" value="${r.inicio}" data-acao="min-i" data-g="${g}" data-i="${i}" data-j="${j}">h às
        <input type="number" min="1" max="24" value="${r.fim || 24}" data-acao="min-f" data-g="${g}" data-i="${i}" data-j="${j}">h
        <button class="btn mini" data-acao="min-del" data-g="${g}" data-i="${i}" data-j="${j}" title="Remover regra">✕</button></div>`).join("");
      const chave = `h:${g}:${i}`;
      const marc = prem.horarios.map((h) => `<label><input type="checkbox" data-acao="hor" data-g="${g}" data-i="${i}" data-h="${h.id}" ${p.horarios.includes(h.id) ? "checked" : ""}> ${h.rotulo} · ${h.duracao}h</label>`).join("");
      return `<tr><td><input type="text" value="${esc(p.nome)}" data-acao="nome" data-g="${g}" data-i="${i}"></td>
        <td><label><input type="checkbox" data-acao="conta" data-g="${g}" data-i="${i}" ${p.conta_produtividade ? "checked" : ""}> ${p.conta_produtividade ? "Sim" : "Não (extra)"}</label></td>
        <td>${regras || '<span class="nota">sem mínimo</span>'}<button class="btn mini" data-acao="min-add" data-g="${g}" data-i="${i}">+ regra</button></td>
        <td><details class="horarios" data-chave="${chave}" ${st.abertos.has(chave) ? "open" : ""}><summary>${p.horarios.length} de ${prem.horarios.length} horários ▾</summary><div class="lista">${marc}</div></details></td>
        <td style="white-space:nowrap"><button class="btn mini" data-acao="sobe" data-g="${g}" data-i="${i}" title="Subir">↑</button>
          <button class="btn mini" data-acao="desce" data-g="${g}" data-i="${i}" title="Descer">↓</button>
          <button class="btn mini" data-acao="pos-del" data-g="${g}" data-i="${i}" title="Remover posição">✕</button></td></tr>`;
    }).join("");
    const painel = st.painel.has(g) ? `<div class="painel-horarios"><b>Horários de plantão</b> – os criados por você podem ser excluídos.<div>${
      prem.horarios.map((h) => `<span class="tag">${h.rotulo} · ${h.duracao}h${h.padrao ? "" : ` <button class="btn mini" data-acao="hor-del" data-g="${g}" data-h="${h.id}">✕</button>`}</span>`).join("")}</div>
      <div class="botoes">Novo horário: das <input type="number" min="0" max="23" value="6" id="novo-i-${g}" style="width:56px">h às
        <input type="number" min="0" max="24" value="12" id="novo-f-${g}" style="width:56px">h <button class="btn" data-acao="hor-add" data-g="${g}">Adicionar</button>
        <span class="nota">Se “às” for menor que “das”, termina no dia seguinte. Não existe plantão de 24h.</span></div></div>` : "";
    return `<div class="premissas"><b>Premissas da escala</b> <span class="nota">– posições, escala mínima (vale todos os dias), se contam produtividade e horários permitidos. Salvas só neste navegador.</span>
      <div class="rolagem"><table class="prem"><tr><th style="min-width:180px">Posição</th><th>Conta produtividade</th><th>Escala mínima</th><th>Horários permitidos</th><th></th></tr>${linhas}</table></div>
      <div class="botoes"><button class="btn" data-acao="pos-add" data-g="${g}">+ Adicionar posição</button>
        <button class="btn" data-acao="painel" data-g="${g}">${st.painel.has(g) ? "Fechar horários" : "Gerenciar horários…"}</button>
        <button class="btn" data-acao="restaurar" data-g="${g}" style="margin-left:auto">Restaurar padrão do setor</button></div>${painel}</div>`;
  }

  // ------------------------------------------------------------------ página do hospital
  function secaoSetor(it) {
    const s = st.dados.setores.find((x) => x.codigo === it.codigo), hosp = st.dados.hospitais[st.idx];
    let h = `<div class="faixa">${esc(s.nome)}<small>mapa de calor médio, médicos necessários e escala projetada</small></div>`;
    if (st.sim.semDados.includes(it.codigo))
      return h + `<div class="vazio">${esc(hosp.nome)} não tem atendimentos de ${esc(s.nome)} no histórico (${esc(hosp.periodo)}). O setor fica fora da escala e do resumo de horas.</div>`;
    const media = it.media, [pd, ph, pv] = N.picoMatriz(media), semana = N.soma2(media);
    h += `<div class="bloco"><h3>Mapa de calor médio <span>– média de atendimentos por dia da semana e hora (histórico de ${it.nDias} dias)</span></h3>
      ${tabelaCalor(media, { paleta: CALOR, pico: true, unidade: "atendimentos" })}
      <div class="linha-resumo"><div>Semana típica: <b>${fmt(semana)}</b> atendimentos · média mensal (× 30,4375/7): <b>${fmt(it.volume, 0)}</b>/mês · média diária: <b>${fmt(semana / 7)}</b><br>
      Pico: <b>${DIAS[pd]} às ${N.pad2(ph)}h</b> com <b>${fmt(pv)}</b> atendimentos/hora (borda preta)</div>${legendaContinua(Math.min(...media.flat()), Math.max(...media.flat()), CALOR, "Atendimentos/h:")}</div></div>`;
    if (!it.escala) return h + `<div class="bloco avisos erro">${esc(st.sim.erros.join(" "))}</div>`;
    const med = it.medicos, [md, mh, mv] = N.picoMatriz(med), mf = med.flat(), ep = it.escala;
    const medHoraSem = N.soma(mf), ocup = medHoraSem ? N.soma(media.flat()) / (medHoraSem * it.produtividade) : 0;
    const p24 = it.produtividade24h, p24s = it.produtividade24hSemExtras;
    h += `<div class="bloco"><h3>Mapa de calor médico <span>– médicos necessários por dia da semana e hora</span></h3>
      <div class="cab-medico"><b>Produtividade esperada</b> <input type="number" min="0.1" max="20" step="0.1" value="${it.produtividade}" data-acao="prod" data-g="${it.codigo}"> atendimentos/médico/hora
        <span class="p24">→ <b>Produtividade 24h: <b class="valor">${p24 == null ? "–" : fmt(p24, 2)}</b></b> atend./hora médica
        <span class="nota">(${fmt(it.volume, 0)} atendimentos/mês ÷ ${fmt(ep.horasMes)} h médicas/mês)${p24s != null && Math.abs(p24s - p24) > .005 ? ` · sem as posições extras: ${fmt(p24s, 2)}` : ""}</span></span>
        <div class="nota" style="flex-basis:100%">Médicos por hora = atendimentos ÷ produtividade esperada, arredondado sempre para cima. Produtividade 24h = atendimentos do mês ÷ horas médicas do mês na escala projetada.</div></div>
      ${tabelaCalor(med, { casas: 0, paleta: VERDES, pico: true, totCol: "Médico-hora/dia", totLin: "Médicos-hora", unidade: "médicos" })}
      <div class="linha-resumo"><div>Médico-hora semanal: <b>${fmt(medHoraSem, 0)}</b> · mensal equivalente: <b>${fmt(medHoraSem * st.dados.dias_por_mes / 7)}</b><br>
      Pico: <b>${mv}</b> médicos simultâneos (${DIAS[md]} às ${N.pad2(mh)}h) · mínimo: <b>${Math.min(...mf)}</b> · ocupação média: <b>${fmt(ocup * 100)}%</b></div>${legendaDiscreta(Math.min(...mf), Math.max(...mf))}</div></div>`;
    const porPos = Object.entries(ep.horasPorPosicao).map(([n, v]) => `${esc(n)}: <b>${fmt(v, 0)} h</b>`).join(" · ");
    const dia = st.dia[it.codigo] ?? 0;
    const chips = `<div class="chips"><b>Escala gráfica</b>${["Semana", ...DIAS.map((d) => d.slice(0, 3))].map((t, k) =>
      `<button data-acao="dia" data-g="${it.codigo}" data-dia="${k - 1}" class="${dia === k - 1 ? "ativo" : ""}">${t}</button>`).join("")}
      <span class="info">${dia >= 0 ? `${DIAS[dia]} 07h → ${DIAS[(dia + 1) % 7]} 07h · ${fmt(N.soma(N.serieDaJanela(media, dia)), 0)} fichas previstas · <b>${ep.horasPorDia[dia]} h médicas</b> · ${N.soma(ep.plantoesDoDia(dia).map((p) => p.quantidade))} plantões`
        : `<b>${ep.horasSemana} h médicas</b> na semana · ${ep.nPlantoes} plantões · clique num dia para detalhar`}</span></div>`;
    h += `<div class="bloco"><h3>Escala projetada <span>– menor número de horas médicas que atende o mapa médico e as escalas mínimas</span></h3>
      ${editorPremissas(it.codigo)}
      ${ep.avisos.length ? `<div class="avisos erro">${ep.avisos.map((a) => "⚠ " + esc(a)).join("<br>")}</div>` : ""}
      <div class="resumo-escala">Horas médicas na semana: <b>${fmt(ep.horasSemana, 0)}</b> · mês equivalente: <b>${fmt(ep.horasMes)}</b> · plantões na semana: <b>${ep.nPlantoes}</b><br>
        Horas por dia (seg→dom): ${ep.horasPorDia.join(" · ")} · por posição: ${porPos}<br>
        Piso teórico: <b>${fmt(ep.piso, 0)} h</b> · eficiência: <b>${fmt(ep.eficiencia * 100)}%</b> <span class="nota">(o que passa do piso é a sobra inevitável dos horários permitidos)</span></div>
      ${chips}<div class="rolagem">${dia >= 0 ? svgDia(it, dia) : svgSemana(it)}</div>${legendaEscala(it)}
      <h3 style="margin-top:14px">Mapa de cobertura <span>– médicos escalados que contam produtividade; a cor mostra a folga</span></h3>
      ${tabelaCalor(ep.ofertaProdutiva, { casas: 0, totCol: "Médico-hora/dia", totLin: "Médicos-hora",
        corCelula: (d, k) => corFolga(ep.folga[d][k])[0], corTxt: (d, k) => corFolga(ep.folga[d][k])[1],
        dica: (d, k) => `${DIAS[d]} ${N.pad2(k)}h – escalados ${ep.ofertaProdutiva[d][k]} · necessários ${ep.necessidade[d][k]} · folga ${ep.folga[d][k]}` })}
      </div>`;
    return h;
  }

  function secaoResumo() {
    const r = N.resumoHoras(st.sim, st.dados), hosp = st.dados.hospitais[st.idx];
    const tot = { pl: N.soma(r.posicoes.map((p) => p.plantoes)), hs: N.soma(r.posicoes.map((p) => p.horasSemana)), hm: N.soma(r.posicoes.map((p) => p.horasMes)) };
    const setores = [...new Set(r.posicoes.map((p) => p.setor))];
    const kpi = (rot, v, s) => `<div class="kpi"><div class="r">${rot}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
    let h = `<div class="faixa">Resumo de horas<small>horas que serão executadas por setor e por posição</small></div><div class="bloco">
      <div class="kpis">${kpi("Horas médicas por mês", fmt(tot.hm, 0), "todas as posições")}${kpi("Horas médicas por semana", fmt(tot.hs, 0), "semana típica")}${kpi("Plantões por semana", tot.pl, "plantões na semana")}
      ${setores.map((s) => { const ps = r.posicoes.filter((p) => p.setor === s), hm = N.soma(ps.map((p) => p.horasMes));
        return kpi(`${s} – horas/mês`, fmt(hm, 0), `${fmt(tot.hm ? hm / tot.hm * 100 : 0, 0)}% do total · pico de ${Math.max(0, ...ps.filter((p) => p.conta).map((p) => p.pico))} médico(s)`); }).join("")}</div>
      <h3>Horas por setor e posição</h3><div class="rolagem"><table class="tab"><tr><th>Setor</th><th style="text-align:left">Posição</th><th style="text-align:left">Tipo</th><th>Plantões/semana</th><th>Horas/semana</th><th>Horas/mês</th><th>% das horas</th><th>Pico simultâneo</th><th>Mínimo simultâneo</th></tr>`;
    setores.forEach((s, i) => {
      const ps = r.posicoes.filter((p) => p.setor === s);
      ps.forEach((p) => { h += `<tr><td class="esq" style="color:${CORES_SETOR[i % 3]};font-weight:600">${esc(s)}</td><td class="esq">${esc(p.posicao)}</td><td class="esq">${p.conta ? "Conta produtividade" : "Extra (mínimo)"}</td><td>${p.plantoes}</td><td>${fmt(p.horasSemana, 0)}</td><td>${fmt(p.horasMes)}</td><td>${fmt(tot.hm ? p.horasMes / tot.hm * 100 : 0)}%</td><td>${p.pico}</td><td>${p.minimo}</td></tr>`; });
      const a = N.soma(ps.map((p) => p.plantoes)), b = N.soma(ps.map((p) => p.horasSemana)), c = N.soma(ps.map((p) => p.horasMes));
      h += `<tr class="sub"><td class="esq">Subtotal ${esc(s)}</td><td></td><td></td><td>${a}</td><td>${fmt(b, 0)}</td><td>${fmt(c)}</td><td>${fmt(tot.hm ? c / tot.hm * 100 : 0)}%</td><td></td><td></td></tr>`;
    });
    h += `<tr class="total"><td class="esq">Total do hospital</td><td></td><td></td><td>${tot.pl}</td><td>${fmt(tot.hs, 0)}</td><td>${fmt(tot.hm)}</td><td>100%</td><td></td><td></td></tr></table></div>`;
    const totDia = new Array(7).fill(0);
    let dias = `<table class="tab"><tr><th>Setor</th>${DIAS.map((d) => `<th>${d.slice(0, 3)}</th>`).join("")}<th>Semana</th><th>Média/dia</th></tr>`;
    setores.forEach((s) => { const v = r.porDia[s]; v.forEach((x, d) => { totDia[d] += x; });
      dias += `<tr><td class="esq"><b>${esc(s)}</b></td>${v.map((x) => `<td>${x}</td>`).join("")}<td><b>${N.soma(v)}</b></td><td>${fmt(N.soma(v) / 7)}</td></tr>`; });
    dias += `<tr class="sub"><td class="esq">Total</td>${totDia.map((x) => `<td>${x}</td>`).join("")}<td>${N.soma(totDia)}</td><td>${fmt(N.soma(totDia) / 7)}</td></tr></table>`;
    const tipos = [...new Set(setores.flatMap((s) => Object.keys(r.porHorario[s])))];
    let hor = `<table class="tab"><tr><th>Horário</th>${setores.map((s) => `<th>${esc(s)} – plantões</th><th>horas/mês</th>`).join("")}</tr>`;
    tipos.forEach((t) => { hor += `<tr><td class="esq"><b>${t}</b></td>${setores.map((s) => { const v = r.porHorario[s][t]; return v ? `<td>${v[0]}</td><td>${fmt(v[1] * r.diasPorMes / 7)}</td>` : "<td>–</td><td>–</td>"; }).join("")}</tr>`; });
    hor += "</table>";
    h += `<div class="duas" style="margin-top:12px"><div><h3>Horas por dia da semana</h3><div class="rolagem">${dias}</div></div><div><h3>Plantões por tipo de horário (por semana)</h3><div class="rolagem">${hor}</div></div></div>`;
    const maxH = Math.max(1, ...r.posicoes.map((p) => p.horasMes));
    let barras = "", y = 8;
    r.posicoes.forEach((p) => { const i = setores.indexOf(p.setor), w = 760 * p.horasMes / maxH;
      barras += `<text x="290" y="${y + 16}" font-size="12.5" text-anchor="end" fill="#1f2933">${esc(p.setor)} – ${esc(p.posicao)}</text><rect x="300" y="${y + 3}" width="760" height="20" rx="4" fill="${CORES_SETOR[i % 3]}22"/><rect x="300" y="${y + 3}" width="${Math.max(w, 3)}" height="20" rx="4" fill="${CORES_SETOR[i % 3]}"/><text x="1070" y="${y + 17}" font-size="12.5" font-weight="600" fill="#1f2933">${fmt(p.horasMes, 0)} h/mês</text>`; y += 32; });
    h += `<h3 style="margin-top:12px">Horas médicas por mês – setor e posição</h3><svg class="gantt" viewBox="0 0 1180 ${y + 8}" style="min-width:700px">${barras}</svg>
      <p class="nota">Horas pelo dia de início do plantão; mês = semana × 30,4375 ÷ 7. Pico e mínimo simultâneo = maior e menor número de médicos da posição na mesma hora da semana. ${esc(hosp.nome)}.</p></div>`;
    return h;
  }

  function topo() {
    const hosp = st.dados.hospitais[st.idx], partes = [`<b>${esc(hosp.nome)}</b> · histórico ${esc(hosp.periodo)}`];
    for (const s of st.dados.setores) {
      const it = st.sim.setores[s.codigo];
      if (st.sim.semDados.includes(s.codigo)) { partes.push(`${esc(s.nome)}: <i>sem atendimentos</i>`); continue; }
      partes.push(`${esc(s.nome)}: <b>${fmt(it.volume, 0)}</b> atend./mês · produtividade ${fmt(it.produtividade)}/h` +
        (it.escala ? ` · escala <b>${fmt(it.escala.horasMes, 0)}</b> h/mês · produtividade 24h <b>${fmt(it.produtividade24h, 2)}</b>` : ""));
    }
    $("#resumo-topo").innerHTML = partes.join(" &nbsp;|&nbsp; ");
  }

  function renderHospital() {
    const sec = $("#aba-hospital");
    sec.innerHTML = st.dados.setores.map((s) => secaoSetor(st.sim.setores[s.codigo])).join("") + secaoResumo();
    topo();
  }

  function recalcular() {
    const hosp = st.dados.hospitais[st.idx];
    st.sim = N.simularHospital(st.highs, st.dados, hosp, st.prem);
    renderHospital();
    if (st.aba === "diagnostico") renderDiagnostico();
  }
  let timer = null;
  function agendar() {
    $("#aba-hospital").classList.add("ocupado");
    clearTimeout(timer);
    timer = setTimeout(() => { try { recalcular(); } finally { $("#aba-hospital").classList.remove("ocupado"); } }, 60);
  }
  function trocarHospital(i) {
    st.idx = i;
    st.prem = carregarPremissas(st.dados.hospitais[i].nome);
    try { localStorage.setItem("rfp-amil:hospital", st.dados.hospitais[i].nome); } catch (e) { /* ok */ }
    agendar();
  }

  // ------------------------------------------------------------------ eventos da página do hospital
  function aoMudar(ev) {
    const el = ev.target, a = el.dataset.acao;
    if (!a) return;
    const g = el.dataset.g, i = +el.dataset.i, j = +el.dataset.j, prem = g ? st.prem.escala[g] : null;
    if (a === "prod") { const v = parseFloat(String(el.value).replace(",", ".")); if (!(v > 0)) { el.value = st.prem.produtividade[g]; return; } st.prem.produtividade[g] = Math.min(20, v); }
    else if (a === "nome") { let n = el.value.trim() || "Posição"; if (prem.posicoes.some((p, k) => k !== i && p.nome === n)) n += " (2)"; prem.posicoes[i].nome = n; }
    else if (a === "conta") prem.posicoes[i].conta_produtividade = el.checked;
    else if (a === "hor") { const p = prem.posicoes[i]; p.horarios = el.checked ? [...new Set([...p.horarios, el.dataset.h])] : p.horarios.filter((x) => x !== el.dataset.h);
      p.horarios = prem.horarios.map((h) => h.id).filter((id) => p.horarios.includes(id)); }
    else if (a.startsWith("min-")) { const r = prem.posicoes[i].minimos[j], v = Math.round(+el.value);
      if (a === "min-q") r.quantidade = Math.max(0, Math.min(50, v || 0)); if (a === "min-i") r.inicio = Math.max(0, Math.min(23, v || 0)); if (a === "min-f") r.fim = Math.max(1, Math.min(24, v || 24)); }
    else return;
    salvarPremissas(); agendar();
  }
  function aoClicar(ev) {
    const alvoDia = ev.target.closest("g[data-dia]");
    if (alvoDia) { const sec = ev.target.closest(".bloco"); const b = sec && sec.querySelector("[data-acao=dia]"); if (b) { st.dia[b.dataset.g] = +alvoDia.dataset.dia; renderHospital(); } return; }
    const el = ev.target.closest("button[data-acao]");
    if (!el) return;
    const a = el.dataset.acao, g = el.dataset.g, i = +el.dataset.i, j = +el.dataset.j, prem = g ? st.prem.escala[g] : null;
    if (a === "dia") { st.dia[g] = +el.dataset.dia; renderHospital(); return; }
    if (a === "painel") { st.painel.has(g) ? st.painel.delete(g) : st.painel.add(g); renderHospital(); return; }
    if (a === "min-add") prem.posicoes[i].minimos.push({ quantidade: 1, inicio: 7, fim: 19 });
    else if (a === "min-del") prem.posicoes[i].minimos.splice(j, 1);
    else if (a === "sobe" && i > 0) [prem.posicoes[i - 1], prem.posicoes[i]] = [prem.posicoes[i], prem.posicoes[i - 1]];
    else if (a === "desce" && i < prem.posicoes.length - 1) [prem.posicoes[i + 1], prem.posicoes[i]] = [prem.posicoes[i], prem.posicoes[i + 1]];
    else if (a === "pos-del") { if (!confirm(`Remover a posição “${prem.posicoes[i].nome}”?`)) return; prem.posicoes.splice(i, 1); }
    else if (a === "pos-add") { const nomes = new Set(prem.posicoes.map((p) => p.nome)); let n = 1; while (nomes.has(`Nova posição ${n}`)) n++;
      prem.posicoes.push({ nome: `Nova posição ${n}`, conta_produtividade: true, minimos: [], horarios: prem.horarios.map((h) => h.id) }); }
    else if (a === "hor-add") { try { const h = N.adicionarHorario(prem, $(`#novo-i-${g}`).value, $(`#novo-f-${g}`).value); prem.posicoes.forEach((p) => p.horarios.push(h.id)); }
      catch (e) { alert(e.message); return; } }
    else if (a === "hor-del") N.removerHorario(prem, el.dataset.h);
    else if (a === "restaurar") { if (!confirm("Voltar as posições e horários deste setor ao padrão?")) return;
      st.prem.escala[g] = N.premissasPadrao(st.dados, g); st.prem.produtividade[g] = st.dados.setores.find((s) => s.codigo === g).produtividade_padrao; }
    else return;
    salvarPremissas(); agendar();
  }

  // ------------------------------------------------------------------ consolidado
  function calcularConsolidado() {
    st.consolidado = st.dados.hospitais.map((h, i) => i === st.idx ? st.sim : N.simularHospital(st.highs, st.dados, h, carregarPremissas(h.nome)));
    st.consolidadoSujo = false;
  }
  function renderConsolidado() {
    const sec = $("#aba-consolidado");
    if (st.consolidadoSujo || !st.consolidado) { sec.innerHTML = '<div class="bloco">Calculando os hospitais…</div>'; calcularConsolidado(); }
    const setores = st.dados.setores, sims = st.consolidado, tot = {};
    let h = `<div class="faixa">Consolidado do RFP AMIL<small>${sims.length} hospitais – ${setores.map((s) => s.nome).join(", ")}</small></div><div class="bloco">
      <div class="botoes nao-imprime" style="margin:0 0 10px"><button class="btn primario" data-acao="excel-consolidado">Exportar consolidado (Excel)</button>
      <span class="nota">Cada hospital usa as premissas salvas neste navegador (ou o padrão, se você não alterou).</span></div>
      <h3>Horas médicas por hospital</h3><div class="rolagem"><table class="tab"><tr><th>Hospital</th>${setores.map((s) => `<th>Horas/mês ${esc(s.nome)}</th>`).join("")}<th>Horas/mês total</th><th>Plantões/semana</th>${setores.map((s) => `<th>Produtividade 24h ${esc(s.nome.split(" ")[0])}</th>`).join("")}</tr>`;
    const totais = { horas: 0, pl: 0 };
    sims.forEach((s) => {
      let linha = 0, pl = 0;
      const cels = setores.map((x) => { const it = s.setores[x.codigo]; const v = it && it.escala ? it.escala.horasMes : 0; linha += v; pl += it && it.escala ? it.escala.nPlantoes : 0; tot[x.codigo] = (tot[x.codigo] || 0) + v; return `<td>${v ? fmt(v) : "–"}</td>`; });
      totais.horas += linha; totais.pl += pl;
      h += `<tr><td class="esq"><b>${esc(s.hospital.nome)}</b></td>${cels.join("")}<td><b>${fmt(linha)}</b></td><td>${pl}</td>${setores.map((x) => { const it = s.setores[x.codigo]; return `<td>${it && it.produtividade24h ? fmt(it.produtividade24h, 2) : "–"}</td>`; }).join("")}</tr>`;
    });
    h += `<tr class="total"><td class="esq">Total do RFP</td>${setores.map((x) => `<td>${fmt(tot[x.codigo] || 0)}</td>`).join("")}<td>${fmt(totais.horas)}</td><td>${totais.pl}</td>${setores.map(() => "<td></td>").join("")}</tr></table></div>
      <h3 style="margin-top:14px">Detalhe por posição</h3><div class="rolagem"><table class="tab"><tr><th>Hospital</th><th style="text-align:left">Setor</th><th style="text-align:left">Posição</th><th>Plantões/semana</th><th>Horas/semana</th><th>Média de horas/mês</th></tr>`;
    sims.forEach((s) => {
      const r = N.resumoHoras(s, st.dados);
      h += `<tr class="hosp"><td class="esq" colspan="6">${esc(s.hospital.nome)}${s.semDados.length ? ` <span class="nota">(sem atendimentos: ${s.semDados.map((g) => setores.find((x) => x.codigo === g).nome).join(", ")})</span>` : ""}</td></tr>`;
      r.posicoes.forEach((p) => { h += `<tr><td></td><td class="esq">${esc(p.setor)}</td><td class="esq">${esc(p.posicao)}${p.conta ? "" : " (extra)"}</td><td>${p.plantoes}</td><td>${fmt(p.horasSemana, 0)}</td><td>${fmt(p.horasMes)}</td></tr>`; });
      h += `<tr class="sub"><td class="esq">Subtotal</td><td></td><td></td><td>${N.soma(r.posicoes.map((p) => p.plantoes))}</td><td>${fmt(N.soma(r.posicoes.map((p) => p.horasSemana)), 0)}</td><td>${fmt(N.soma(r.posicoes.map((p) => p.horasMes)))}</td></tr>`;
    });
    h += `<tr class="total"><td class="esq">Total do RFP</td><td></td><td></td><td>${totais.pl}</td><td></td><td>${fmt(totais.horas)}</td></tr></table></div></div>`;
    sec.innerHTML = h;
  }

  // ------------------------------------------------------------------ diagnóstico e método
  function renderDiagnostico() {
    const d = st.dados.hospitais[st.idx], setores = st.dados.setores;
    const NM = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
    const linhas = d.meses.map(([a, m], i) => `<tr><td class="esq">${NM[m - 1]}/${a}</td>${setores.map((s) => `<td>${fmt(d.mensal[s.codigo][i], 0)}</td>`).join("")}</tr>`).join("");
    $("#aba-diagnostico").innerHTML = `<div class="faixa">Diagnóstico – ${esc(d.nome)}</div><div class="bloco">
      <p>Arquivo de origem: <b>${esc(d.arquivo)}</b> · período <b>${esc(d.periodo)}</b> (${d.meses.length} meses) · totais acumulados por mês × dia da semana × hora (sem datas individuais).</p>
      <div class="duas"><div><h3>Atendimentos por mês</h3><table class="tab"><tr><th>Mês</th>${setores.map((s) => `<th>${esc(s.nome)}</th>`).join("")}</tr>${linhas}
        <tr class="sub"><td class="esq">Total</td>${setores.map((s) => `<td>${fmt(N.soma(d.mensal[s.codigo]), 0)}</td>`).join("")}</tr></table></div>
      <div><h3>Ocorrências de cada dia da semana no período</h3><table class="tab"><tr>${DIAS.map((x) => `<th>${x.slice(0, 3)}</th>`).join("")}</tr><tr>${d.ocorrencias.map((o) => `<td>${o}</td>`).join("")}</tr></table>
        <p class="nota">Mapa médio = soma de cada dia da semana e hora ÷ nº de ocorrências desse dia no período.</p>
        <h3>Especialidades fora do escopo</h3><p>${Object.entries(d.ignoradas).map(([k, v]) => `${esc(k)} (${fmt(v, 0)})`).join(", ") || "nenhuma"}</p></div></div>
      <h3>Avisos</h3><ul>${d.avisos.map((a) => `<li>${esc(a)}</li>`).join("") || "<li>Nenhum aviso.</li>"}</ul>
      <p class="nota">Como o arquivo não traz datas, feriados e dias parciais ficam diluídos na média dos 12 meses.</p></div>`;
  }
  function renderSobre() {
    $("#aba-sobre").innerHTML = `<div class="faixa">Como funciona</div><div class="bloco">
      <ol><li><b>Mapa de calor médio</b>: para cada dia da semana e hora, soma dos atendimentos de todos os meses ÷ nº de vezes que aquele dia ocorre no período.</li>
      <li><b>Médicos necessários</b> = atendimentos ÷ produtividade esperada, arredondado sempre para cima.</li>
      <li><b>Escala projetada</b>: combinação de plantões permitidos com o <b>menor total de horas médicas</b> que cobre os médicos necessários nas posições que contam produtividade e cumpre as escalas mínimas. No empate, menos plantões (mais longos). A semana é contínua: um 19–07 de domingo cobre a madrugada de segunda. Não existe plantão de 24h.</li>
      <li><b>Produtividade 24h</b> (indicador AMIL) = atendimentos do mês do setor ÷ horas médicas do mês na escala projetada.</li></ol>
      <p><b>Premissas</b>: produtividade, posições, escala mínima e horários que você alterar ficam salvos <b>só neste navegador</b>; ninguém mais vê. Use “Restaurar padrão do setor” para voltar ao padrão:</p>
      <table class="tab" style="max-width:820px"><tr><th>Setor</th><th style="text-align:left">Posição padrão</th><th style="text-align:left">Conta produtividade</th><th style="text-align:left">Escala mínima</th></tr>
      ${st.dados.setores.map((s) => (st.dados.posicoes_padrao[s.codigo] || []).map((p) => `<tr><td class="esq">${esc(s.nome)}</td><td class="esq">${esc(p.nome)}</td><td class="esq">${p.conta_produtividade ? "Sim" : "Não (extra)"}</td><td class="esq">${p.minimos.map(([q, i, f]) => `${q} × ${N.rotuloIntervalo(i, f)}`).join(", ")}</td></tr>`).join("")).join("")}</table>
      <p class="nota">Produtividade padrão: ${st.dados.setores.map((s) => `${esc(s.nome)} ${fmt(s.produtividade_padrao)}/h`).join(" · ")}. O cálculo roda no seu navegador (otimizador HiGHS) e dá os mesmos resultados da versão desktop do simulador.</p></div>`;
  }

  // ------------------------------------------------------------------ exportações
  function baixarExcel(nomeArquivo, abas) {
    if (!window.XLSX) { alert("O componente de Excel ainda está carregando. Tente de novo em alguns segundos."); return; }
    const wb = XLSX.utils.book_new();
    for (const [nome, linhas] of abas) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(linhas), nome.slice(0, 31));
    XLSX.writeFile(wb, nomeArquivo);
  }
  const hoje = () => new Date().toISOString().slice(0, 10);
  function excelHospital() {
    const hosp = st.dados.hospitais[st.idx], r = N.resumoHoras(st.sim, st.dados), abas = [];
    const res = [["Simulador RFP AMIL – " + hosp.nome], ["Histórico " + hosp.periodo], [], ["Setor", "Posição", "Tipo", "Plantões/semana", "Horas/semana", "Horas/mês", "Pico simultâneo", "Mínimo simultâneo"]];
    r.posicoes.forEach((p) => res.push([p.setor, p.posicao, p.conta ? "Conta produtividade" : "Extra (mínimo)", p.plantoes, p.horasSemana, +p.horasMes.toFixed(1), p.pico, p.minimo]));
    res.push([], ["Setor", "Atendimentos/mês", "Produtividade esperada", "Horas/mês da escala", "Produtividade 24h"]);
    for (const s of st.dados.setores) { const it = st.sim.setores[s.codigo]; if (it.escala) res.push([s.nome, +it.volume.toFixed(1), it.produtividade, +it.escala.horasMes.toFixed(1), +it.produtividade24h.toFixed(3)]); }
    abas.push(["Resumo de horas", res]);
    const cabH = ["Dia", ...Array.from({ length: 24 }, (_, k) => N.pad2(k) + "h"), "Total"];
    for (const s of st.dados.setores) {
      const it = st.sim.setores[s.codigo];
      if (!it.escala) continue;
      abas.push([`${s.codigo} - Mapa médio`, [cabH, ...it.media.map((l, d) => [DIAS[d], ...l.map((v) => +v.toFixed(2)), +N.soma(l).toFixed(1)])]]);
      abas.push([`${s.codigo} - Médicos`, [cabH, ...it.medicos.map((l, d) => [DIAS[d], ...l, N.soma(l)])]]);
      const esc_ = [["Dia", "Posição", "Horário", "Médicos", "Horas/plantão", "Horas totais"]];
      it.escala.plantoes.forEach((p) => esc_.push([DIAS[p.dia], p.posicao, p.horario.rotulo, p.quantidade, p.horario.duracao, p.horas]));
      esc_.push([], ["Total semana", "", "", it.escala.nPlantoes, "", it.escala.horasSemana]);
      abas.push([`${s.codigo} - Escala`, esc_]);
    }
    baixarExcel(`RFP AMIL - ${hosp.nome} - ${hoje()}.xlsx`, abas);
  }
  function excelConsolidado() {
    if (st.consolidadoSujo || !st.consolidado) calcularConsolidado();
    const setores = st.dados.setores;
    const res = [["Hospital", ...setores.map((s) => "Horas/mês " + s.nome), "Horas/mês total", "Plantões/semana", ...setores.map((s) => "Produtividade 24h " + s.nome)]];
    const det = [["Hospital", "Setor", "Posição", "Plantões/semana", "Horas/semana", "Média de horas/mês"]];
    st.consolidado.forEach((s) => {
      const hm = setores.map((x) => s.setores[x.codigo].escala ? +s.setores[x.codigo].escala.horasMes.toFixed(1) : 0);
      res.push([s.hospital.nome, ...hm, +N.soma(hm).toFixed(1), N.soma(setores.map((x) => s.setores[x.codigo].escala ? s.setores[x.codigo].escala.nPlantoes : 0)),
        ...setores.map((x) => s.setores[x.codigo].produtividade24h ? +s.setores[x.codigo].produtividade24h.toFixed(3) : "")]);
      N.resumoHoras(s, st.dados).posicoes.forEach((p) => det.push([s.hospital.nome, p.setor, p.posicao, p.plantoes, p.horasSemana, +p.horasMes.toFixed(1)]));
    });
    baixarExcel(`RFP AMIL - Consolidado - ${hoje()}.xlsx`, [["Resumo por hospital", res], ["Detalhe por posição", det]]);
  }
  function prepararImpressao() {
    const blocos = [];
    for (const s of st.dados.setores) {
      const it = st.sim.setores[s.codigo];
      if (!it.escala) continue;
      DIAS.forEach((d, k) => blocos.push(`<div class="bloco quebra"><h3>${esc(s.nome)} – escala gráfica: ${d} · ${it.escala.horasPorDia[k]} h médicas</h3>${svgDia(it, k)}${legendaEscala(it)}</div>`));
    }
    $("#impressao").innerHTML = st.aba === "hospital" ? blocos.join("") : "";
  }

  // ------------------------------------------------------------------ início
  try {
    const [dados, highs] = await Promise.all([
      fetch("dados.json").then((r) => { if (!r.ok) throw new Error("dados.json não encontrado"); return r.json(); }),
      Module({ locateFile: (f) => "vendor/" + f }),
    ]);
    st.dados = dados; st.highs = highs;
  } catch (e) {
    $("#carregando").innerHTML = `<div>Não foi possível carregar o simulador.</div><div style="font-size:13px">${esc(e.message)}</div>`;
    return;
  }
  const sel = $("#hospital");
  sel.innerHTML = st.dados.hospitais.map((h, i) => `<option value="${i}">${esc(h.nome)}</option>`).join("");
  let inicial = 0;
  try { const salvo = localStorage.getItem("rfp-amil:hospital"); const k = st.dados.hospitais.findIndex((h) => h.nome === salvo); if (k >= 0) inicial = k; } catch (e) { /* ok */ }
  sel.value = inicial;
  sel.addEventListener("change", () => { trocarHospital(+sel.value); if (st.aba === "diagnostico") renderDiagnostico(); });
  document.querySelectorAll(".abas button[data-aba]").forEach((b) => b.addEventListener("click", () => {
    st.aba = b.dataset.aba;
    document.querySelectorAll(".abas button[data-aba]").forEach((x) => x.classList.toggle("ativa", x === b));
    ["hospital", "consolidado", "diagnostico", "sobre"].forEach((a) => { $("#aba-" + a).hidden = a !== st.aba; });
    if (st.aba === "consolidado") setTimeout(renderConsolidado, 10);
    if (st.aba === "diagnostico") renderDiagnostico();
    if (st.aba === "sobre") renderSobre();
  }));
  const hospSec = $("#aba-hospital");
  hospSec.addEventListener("change", aoMudar);
  hospSec.addEventListener("click", aoClicar);
  hospSec.addEventListener("toggle", (ev) => { const d = ev.target; if (d.dataset && d.dataset.chave) d.open ? st.abertos.add(d.dataset.chave) : st.abertos.delete(d.dataset.chave); }, true);
  $("#aba-consolidado").addEventListener("click", (ev) => { if (ev.target.closest("[data-acao=excel-consolidado]")) excelConsolidado(); });
  $("#btn-excel").addEventListener("click", () => (st.aba === "consolidado" ? excelConsolidado() : excelHospital()));
  $("#btn-pdf").addEventListener("click", () => { prepararImpressao(); window.print(); });
  window.addEventListener("beforeprint", prepararImpressao);
  st.idx = inicial;
  st.prem = carregarPremissas(st.dados.hospitais[inicial].nome);
  recalcular();
  $("#carregando").remove();
})();
