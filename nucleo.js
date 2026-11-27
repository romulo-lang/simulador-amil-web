/* Núcleo de cálculo do Simulador RFP AMIL — versão web.
 * Tradução fiel do código desktop (Python): simulador/escala/{calculo,premissas,otimizacao}.py e rfp.py.
 * Funciona no navegador (window.Nucleo) e no Node (require), para o teste de equivalência com o desktop.
 */
(function (raiz) {
  "use strict";

  const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
  const HORAS_SEMANA = 168;
  const PENALIDADE_DESCOBERTA = 1000;
  const PESO_PLANTAO = 1e-3, PESO_POSICAO = 1e-6, PESO_HORARIO = 1e-8;
  const CASAS_TOLERANCIA = 6;
  const INICIO_REGUA = 7;

  // ------------------------------------------------------------------ horários
  const pad2 = (n) => String(n).padStart(2, "0");
  function duracao(inicio, fim) {
    const d = (((fim - inicio) % 24) + 24) % 24;
    return d === 0 ? 24 : d;
  }
  function horasCobertas(inicio, fim) {
    const r = [];
    for (let k = 0; k < duracao(inicio, fim); k++) r.push(inicio + k);
    return r;
  }
  function rotuloIntervalo(inicio, fim) {
    const fimTxt = (fim % 24 === 0 && inicio === 0) ? "24" : pad2(fim % 24);
    return `${pad2(inicio)}–${fimTxt}`;
  }
  const atravessa = (inicio, fim) => inicio + duracao(inicio, fim) > 24;
  function horario(inicio, fim, padrao = true) {
    inicio = Number(inicio); fim = Number(fim);
    return {
      inicio, fim: fim % 24 === 0 && inicio === 0 ? fim : fim, padrao,
      id: `${pad2(inicio)}-${pad2(fim % 24)}`,
      duracao: duracao(inicio, fim),
      rotulo: rotuloIntervalo(inicio, fim) + (atravessa(inicio, fim) ? " (+1)" : ""),
    };
  }
  const rotuloMinimos = (pos) =>
    pos.minimos.filter((r) => r.quantidade > 0).map((r) => `${r.quantidade} × ${rotuloIntervalo(r.inicio, r.fim)}`)
      .join(", ") || "sem mínimo";

  // ------------------------------------------------------------------ premissas
  function premissasPadrao(dados, grupo) {
    const horarios = dados.horarios_padrao.map(([i, f]) => horario(i, f, true));
    const ids = horarios.map((h) => h.id);
    let posicoes = (dados.posicoes_padrao[grupo] || []).map((p) => ({
      nome: p.nome, conta_produtividade: !!p.conta_produtividade,
      minimos: (p.minimos || []).map(([q, i, f]) => ({ quantidade: q, inicio: i, fim: f })),
      horarios: ids.slice(),
    }));
    if (!posicoes.length) posicoes = [{ nome: "Médico", conta_produtividade: true, minimos: [], horarios: ids.slice() }];
    return { horarios, posicoes };
  }
  function adicionarHorario(prem, inicio, fim) {
    const novo = horario(Number(inicio) % 24, Number(fim) % 24, false);
    if (novo.duracao === 24) throw new Error("Não existe plantão de 24h: o fim deve ser diferente do início.");
    if (prem.horarios.some((h) => h.id === novo.id)) throw new Error(`O horário ${novo.rotulo} já existe.`);
    prem.horarios.push(novo);
    prem.horarios.sort((a, b) => a.inicio - b.inicio || a.duracao - b.duracao);
    return novo;
  }
  function removerHorario(prem, id) {
    prem.horarios = prem.horarios.filter((h) => h.id !== id);
    prem.posicoes.forEach((p) => { p.horarios = p.horarios.filter((x) => x !== id); });
  }

  // ------------------------------------------------------------------ demanda e médicos
  const soma = (a) => a.reduce((s, x) => s + x, 0);
  const soma2 = (m) => soma(m.map(soma));
  function volumeMensal(media, diasPorMes) { return soma2(media) * diasPorMes / 7; }
  function arred(x, casas) { const f = 10 ** casas; return Math.round(x * f) / f; }
  function medicosNecessarios(fichas, produtividade) {
    if (produtividade == null || !isFinite(produtividade) || produtividade <= 0)
      throw new Error("A produtividade esperada deve ser maior que zero.");
    return fichas.map((l) => l.map((v) => Math.ceil(arred(v / produtividade, CASAS_TOLERANCIA))));
  }
  function picoMatriz(m) {
    let best = [0, 0, -Infinity];
    for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) if (m[d][h] > best[2]) best = [d, h, m[d][h]];
    return best;
  }

  // ------------------------------------------------------------------ otimizador (HiGHS)
  const cobertura = (h, dia) => horasCobertas(h.inicio, h.fim).map((o) => (dia * 24 + o) % HORAS_SEMANA);
  function minimoPorHora(pos) {
    const req = new Array(HORAS_SEMANA).fill(0);
    for (const r of pos.minimos) {
      if (r.quantidade <= 0) continue;
      for (let d = 0; d < 7; d++) for (const t of cobertura({ inicio: r.inicio, fim: r.fim }, d))
        req[t] = Math.max(req[t], r.quantidade);
    }
    return req;
  }
  const zeros = () => Array.from({ length: 7 }, () => new Array(24).fill(0));

  function otimizarEscala(highs, medicos, prem, diasPorMes) {
    const necessidade = medicos.flat();
    const posicoes = prem.posicoes;
    const porId = Object.fromEntries(prem.horarios.map((h) => [h.id, h]));
    const ordemHorario = Object.fromEntries(prem.horarios.map((h, i) => [h.id, i]));
    const variaveis = [];
    posicoes.forEach((pos, pi) => pos.horarios.forEach((hid) => {
      const h = porId[hid];
      if (h) for (let d = 0; d < 7; d++) variaveis.push([pi, h, d]);
    }));
    const minreq = posicoes.map(minimoPorHora);
    const produtiva = posicoes.map((p) => p.conta_produtividade);
    const linhasDem = [];
    for (let t = 0; t < HORAS_SEMANA; t++) if (necessidade[t] > 0) linhasDem.push(t);
    const linhasMin = [];
    posicoes.forEach((_, pi) => { for (let t = 0; t < HORAS_SEMANA; t++) if (minreq[pi][t] > 0) linhasMin.push([pi, t]); });
    const ofertaPorPos = Object.fromEntries(posicoes.map((p) => [p.nome, zeros()]));
    let plantoes = [], status = "ótimo";
    const avisos = [];

    if (linhasDem.length + linhasMin.length > 0) {
      const idxDem = new Map(linhasDem.map((t, i) => [t, i]));
      const idxMin = new Map(linhasMin.map(([pi, t], i) => [pi * 1000 + t, linhasDem.length + i]));
      const m = linhasDem.length + linhasMin.length;
      const termos = Array.from({ length: m }, () => []);
      const obj = [];
      variaveis.forEach(([pi, h, d], j) => {
        const c = h.duracao + PESO_PLANTAO + PESO_POSICAO * pi + PESO_HORARIO * ordemHorario[h.id];
        obj.push(`${c.toFixed(10)} x${j}`);
        for (const t of cobertura(h, d)) {
          if (produtiva[pi] && idxDem.has(t)) termos[idxDem.get(t)].push(`x${j}`);
          const k = pi * 1000 + t;
          if (idxMin.has(k)) termos[idxMin.get(k)].push(`x${j}`);
        }
      });
      const lb = linhasDem.map((t) => necessidade[t]).concat(linhasMin.map(([pi, t]) => minreq[pi][t]));
      for (let i = 0; i < m; i++) obj.push(`${PENALIDADE_DESCOBERTA} s${i}`);
      const linhas = ["Minimize", " obj: " + quebrar(obj.join(" + ")), "Subject To"];
      for (let i = 0; i < m; i++) linhas.push(` c${i}: ` + quebrar(termos[i].concat([`s${i}`]).join(" + ")) + ` >= ${lb[i]}`);
      linhas.push("Bounds");
      variaveis.forEach((_, j) => linhas.push(` x${j} >= 0`));
      for (let i = 0; i < m; i++) linhas.push(` s${i} >= 0`);
      if (variaveis.length) {
        linhas.push("General");
        linhas.push(" " + quebrar(variaveis.map((_, j) => `x${j}`).join(" ")));
      }
      linhas.push("End");
      const r = highs.solve(linhas.join("\n"), { mip_rel_gap: 1e-9, time_limit: 10, presolve: "on" });
      if (!r.Columns || (r.Status !== "Optimal" && r.Status !== "Time limit reached"))
        throw new Error(`O otimizador não encontrou solução (${r.Status}).`);
      if (r.Status !== "Optimal") {
        status = "limite de tempo";
        avisos.push("Tempo limite de 10s atingido: mostrando a melhor escala encontrada.");
      }
      variaveis.forEach(([pi, h, d], j) => {
        const col = r.Columns[`x${j}`];
        const q = col ? Math.round(col.Primal) : 0;
        if (q > 0) {
          plantoes.push({ dia: d, posicao: posicoes[pi].nome, posicao_idx: pi, horario: h, quantidade: q, horas: q * h.duracao });
          for (const t of cobertura(h, d)) ofertaPorPos[posicoes[pi].nome][Math.floor(t / 24)][t % 24] += q;
        }
      });
      plantoes.sort((a, b) => a.dia - b.dia || a.posicao_idx - b.posicao_idx || a.horario.inicio - b.horario.inicio
        || b.horario.duracao - a.horario.duracao);
    }
    return montar(prem, plantoes, necessidade, ofertaPorPos, minreq, diasPorMes, status, avisos);
  }
  function quebrar(s) { // linhas do formato LP não devem ser gigantes
    const partes = s.split(" "); const out = []; let atual = "";
    for (const p of partes) { if ((atual + " " + p).length > 200) { out.push(atual); atual = p; } else atual = atual ? atual + " " + p : p; }
    if (atual) out.push(atual);
    return out.join("\n   ");
  }

  function montar(prem, plantoes, necessidade, ofertaPorPos, minreq, diasPorMes, status, avisos) {
    const posicoes = prem.posicoes;
    const ofertaProd = zeros(), ofertaTotal = zeros();
    posicoes.forEach((p) => {
      const o = ofertaPorPos[p.nome];
      for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) {
        ofertaTotal[d][h] += o[d][h];
        if (p.conta_produtividade) ofertaProd[d][h] += o[d][h];
      }
    });
    const nec = Array.from({ length: 7 }, (_, d) => necessidade.slice(d * 24, d * 24 + 24));
    let piso = 0;
    for (let t = 0; t < HORAS_SEMANA; t++) {
      let minProd = 0, minExtra = 0;
      posicoes.forEach((p, i) => { if (p.conta_produtividade) minProd += minreq[i][t]; else minExtra += minreq[i][t]; });
      piso += Math.max(necessidade[t], minProd) + minExtra;
    }
    const horasPorDia = new Array(7).fill(0);
    plantoes.forEach((p) => { horasPorDia[p.dia] += p.horas; });
    const horasSemana = soma(horasPorDia);
    const horasPorPosicao = Object.fromEntries(posicoes.map((p) => [p.nome, 0]));
    plantoes.forEach((p) => { horasPorPosicao[p.posicao] += p.horas; });
    const descobertas = [];
    for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) {
      const falta = nec[d][h] - ofertaProd[d][h];
      if (falta > 0) descobertas.push([d, h, falta]);
    }
    const minimosDescobertos = [];
    posicoes.forEach((p, i) => {
      for (let t = 0; t < HORAS_SEMANA; t++) {
        const falta = minreq[i][t] - ofertaPorPos[p.nome][Math.floor(t / 24)][t % 24];
        if (falta > 0) minimosDescobertos.push([p.nome, Math.floor(t / 24), t % 24, falta]);
      }
    });
    const res = {
      premissas: prem, plantoes, necessidade: nec, ofertaProdutiva: ofertaProd, ofertaTotal, ofertaPorPosicao: ofertaPorPos,
      piso, diasPorMes, status, avisos: avisos.slice(), horasPorDia, horasSemana, horasMes: horasSemana * diasPorMes / 7,
      nPlantoes: soma(plantoes.map((p) => p.quantidade)), horasPorPosicao, descobertas, minimosDescobertos,
      eficiencia: horasSemana ? piso / horasSemana : 0,
      folga: ofertaProd.map((l, d) => l.map((v, h) => v - nec[d][h])),
      plantoesDoDia: (d) => plantoes.filter((p) => p.dia === d),
    };
    if (!posicoes.some((p) => p.conta_produtividade) && soma(necessidade) > 0)
      res.avisos.push("Nenhuma posição conta produtividade: o mapa médico não pode ser atendido.");
    if (descobertas.length) {
      const txt = descobertas.slice(0, 8).map(([d, h]) => `${DIAS[d].slice(0, 3)} ${pad2(h)}h`).join(", ");
      const mais = descobertas.length > 8 ? ` e mais ${descobertas.length - 8}` : "";
      const horas = new Set(descobertas.map((x) => x[1]));
      const cand = prem.horarios.filter((h) => horasCobertas(h.inicio, h.fim).some((o) => horas.has(o % 24)));
      const sug = cand.length ? "Libere nas posições que contam produtividade um horário como " + cand.slice(0, 3).map((h) => h.rotulo).join(", ") + "."
        : "Crie um horário que cubra essas horas em “Gerenciar horários”.";
      res.avisos.push(`${descobertas.length} hora(s) sem cobertura suficiente: ${txt}${mais}. ${sug}`);
    }
    if (minimosDescobertos.length) {
      const nomes = [...new Set(minimosDescobertos.map((x) => x[0]))].sort();
      res.avisos.push(`Escala mínima não atendida em ${minimosDescobertos.length} hora(s) (${nomes.join(", ")}): nenhum horário permitido da posição cobre essas horas.`);
    }
    return res;
  }

  // ------------------------------------------------------------------ simulação do hospital
  function simularHospital(highs, dados, hosp, premissas) {
    const dpm = dados.dias_por_mes;
    const setores = {}, semDados = [], erros = [];
    for (const s of dados.setores) {
      const media = hosp.medias[s.codigo];
      const volume = volumeMensal(media, dpm);
      const item = { codigo: s.codigo, nome: s.nome, media, volume, nDias: soma(hosp.ocorrencias) };
      setores[s.codigo] = item;
      if (volume <= 0) { semDados.push(s.codigo); continue; }
      try {
        const prod = premissas.produtividade[s.codigo];
        item.produtividade = prod;
        item.medicos = medicosNecessarios(media, prod);
        item.escala = otimizarEscala(highs, item.medicos, premissas.escala[s.codigo], dpm);
        item.produtividade24h = item.escala.horasMes > 0 ? volume / item.escala.horasMes : null;
        const prodHoras = premissas.escala[s.codigo].posicoes.filter((p) => p.conta_produtividade)
          .reduce((a, p) => a + (item.escala.horasPorPosicao[p.nome] || 0), 0) * dpm / 7;
        item.produtividade24hSemExtras = prodHoras > 0 ? volume / prodHoras : null;
      } catch (e) { erros.push(`${s.nome}: ${e.message}`); }
    }
    return { hospital: hosp, setores, semDados, erros };
  }

  function resumoHoras(sim, dados) {
    const posicoes = [], porDia = {}, porHorario = {};
    for (const s of dados.setores) {
      const it = sim.setores[s.codigo];
      if (!it || !it.escala) continue;
      const ep = it.escala;
      for (const pos of ep.premissas.posicoes) {
        const oferta = ep.ofertaPorPosicao[pos.nome].flat();
        posicoes.push({
          setor: s.nome, posicao: pos.nome, conta: pos.conta_produtividade,
          plantoes: soma(ep.plantoes.filter((p) => p.posicao === pos.nome).map((p) => p.quantidade)),
          horasSemana: ep.horasPorPosicao[pos.nome] || 0,
          horasMes: (ep.horasPorPosicao[pos.nome] || 0) * dados.dias_por_mes / 7,
          pico: Math.max(...oferta), minimo: Math.min(...oferta),
        });
      }
      porDia[s.nome] = ep.horasPorDia.slice();
      const tipos = {};
      ep.plantoes.slice().sort((a, b) => a.horario.inicio - b.horario.inicio || b.horario.duracao - a.horario.duracao)
        .forEach((p) => { const t = tipos[p.horario.rotulo] || (tipos[p.horario.rotulo] = [0, 0]); t[0] += p.quantidade; t[1] += p.horas; });
      porHorario[s.nome] = tipos;
    }
    return { posicoes, porDia, porHorario, diasPorMes: dados.dias_por_mes };
  }

  // régua 07h → 07h da escala gráfica
  const horasDaJanela = (dia) => Array.from({ length: 24 }, (_, k) => [(dia + Math.floor((INICIO_REGUA + k) / 24)) % 7, (INICIO_REGUA + k) % 24]);
  const serieDaJanela = (m, dia) => horasDaJanela(dia).map(([d, h]) => m[d][h]);
  function linhasDoDia(ep, dia) {
    const linhas = [];
    ep.premissas.posicoes.forEach((pos, pi) => {
      const dele = ep.plantoesDoDia(dia).filter((p) => p.posicao === pos.nome).sort((a, b) =>
        (a.horario.inicio < INICIO_REGUA) - (b.horario.inicio < INICIO_REGUA) || a.horario.inicio - b.horario.inicio
        || b.horario.duracao - a.horario.duracao);
      let n = 0;
      for (const p of dele) {
        const ini = p.horario.inicio - INICIO_REGUA;
        for (let q = 0; q < p.quantidade; q++) linhas.push({ posicao: pos.nome, posicaoIdx: pi, ordem: ++n, plantao: p, inicio: ini, fim: ini + p.horario.duracao });
      }
    });
    return linhas;
  }

  const api = {
    DIAS, INICIO_REGUA, pad2, horario, rotuloIntervalo, rotuloMinimos, duracao, premissasPadrao, adicionarHorario,
    removerHorario, volumeMensal, medicosNecessarios, picoMatriz, minimoPorHora, otimizarEscala, simularHospital,
    resumoHoras, horasDaJanela, serieDaJanela, linhasDoDia, soma, soma2,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else raiz.Nucleo = api;
})(typeof window !== "undefined" ? window : globalThis);
