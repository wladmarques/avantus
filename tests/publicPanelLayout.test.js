'use strict';

/**
 * Layout do painel público da central (Components V2).
 *
 * O painel é **um único card** dividido por separadores: cabeçalho com a marca
 * da VANTUS, status com o relógio do estado à direita, faixa monoespaçada com
 * os 4 indicadores, horário e rodapé com os botões alinhados à direita.
 * Como a API não permite aninhar containers nem colunas, os indicadores ficam
 * em um bloco de código com colunas alinhadas — o teste garante que essa
 * estrutura não volte a virar uma linha de texto corrida nem múltiplas caixas.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  buildPublicPanel,
  buildPublicPanelV2,
  buildPublicPanelClassic,
  statusArt,
  statusInfo,
  ART,
} = require('../src/dashboard/panels/publicPanel');
const { DEFAULT_SCHEDULE } = require('../src/config/settings');

const settings = { message_panel_title: 'ATENDIMENTO | VANTUS', wait_channel_id: '123' };

const state = (overrides = {}) => ({
  waiting: [],
  serving: [],
  staffCounts: { DISPONIVEL: 0 },
  ...overrides,
});

const OPEN = { open: true, nextOpen: null, schedule: DEFAULT_SCHEDULE };
const CLOSED = { open: false, nextOpen: 'hoje às 14:00', schedule: DEFAULT_SCHEDULE };

const build = (opts = {}) =>
  buildPublicPanelV2({
    settings,
    state: state(),
    schedule: OPEN,
    now: new Date('2026-10-30T14:00:00Z'),
    ...opts,
  }).payload;

/** Todos os containers (type 17) da mensagem. */
const containers = (payload) => payload.components.filter((c) => c.type === 17);

/** Texto de um container, achatado. */
const textOf = (container) =>
  (container.components ?? [])
    .flatMap((c) => (c.components ?? []).flatMap((inner) => (inner.type === 10 ? [inner.content] : [])))
    .concat(container.components.filter((c) => c.type === 10).map((c) => c.content))
    .join('\n');

/** Linhas da faixa de indicadores (sem as cercas do bloco de código). */
const indicatorRows = (container) => {
  const match = textOf(container).match(/```\n([\s\S]*?)```/);
  assert.ok(match, 'indicadores em bloco de código monoespaçado');
  return match[1].split('\n');
};

/** Seção cujo acessório é a thumbnail do relógio do estado. */
const statusSection = (box) =>
  box.components.find(
    (c) => c.type === 9 && /central-(fechada|sem-staff|disponivel)\.png/.test(c.accessory?.media?.url ?? ''),
  );

test('todas as informações ficam em um único card, dividido por separadores', () => {
  const payload = build({ state: state({ waiting: [1, 2], serving: [1], staffCounts: { DISPONIVEL: 1 } }) });
  const boxes = containers(payload);

  assert.equal(boxes.length, 1, 'um card só — nem status, corpo e rodapé em caixas separadas');
  const separators = boxes[0].components.filter((c) => c.type === 14);
  const dividers = separators.filter((c) => c.divider);
  assert.ok(separators.length >= 3, 'separadores dividem cabeçalho, status, bloco e rodapé');
  assert.equal(dividers.length, 1, 'uma divisória antes do rodapé (como a referência)');
  assert.ok(
    separators.some((c) => c.divider === false),
    'espaçamentos (separator sem divisória) organizam o interior do card',
  );
});

test('a faixa de indicadores alinha rótulo e valor em 4 colunas monoespaçadas', () => {
  const box = containers(
    build({ state: state({ waiting: [1, 2], serving: [1], staffCounts: { DISPONIVEL: 1 } }) }),
  )[0];
  const [dashes, labels, values] = indicatorRows(box);

  assert.equal(labels, 'NA FILA   STAFFS DISPONÍVEIS   EM ANDAMENTO   ESPERA MÉDIA');
  assert.deepEqual(values.trimEnd().split(/\s{3,}/), ['2', '1', '1', '0 min']);
  assert.equal((dashes.match(/▬+/g) || []).length, 4, 'um tracejo no topo de cada coluna');

  // Alinhamento: o valor começa exatamente onde começa o rótulo da coluna.
  ['NA FILA', 'STAFFS DISPONÍVEIS', 'EM ANDAMENTO', 'ESPERA MÉDIA'].forEach((label, index) => {
    const start = labels.indexOf(label);
    const value = values.trimEnd().split(/\s{3,}/)[index];
    assert.equal(values.indexOf(value, start), start, `coluna "${label}" alinhada`);
  });
});

test('o cabeçalho usa a marca PNG e o título sem emoji', () => {
  const payload = build();
  const [header] = containers(payload)[0].components.filter((c) => c.type === 9);

  assert.equal(header.accessory.type, 11, 'acessório é a thumbnail da marca');
  assert.equal(header.accessory.media.url, `attachment://${ART.headset.file}`);
  assert.ok(header.accessory.description, 'imagem tem texto alternativo');
  assert.ok(header.components[0].content.includes('ATENDIMENTO | VANTUS'));
  assert.ok(!/🎧/.test(header.components[0].content), 'sem emoji: a imagem faz o papel de ícone');
  assert.ok(header.components[1].content.startsWith('-# '), 'contexto em texto secundário');
});

test('central fechada: sem indicadores (só cabeçalho, status, horário e rodapé)', () => {
  const payload = build({ schedule: CLOSED });
  const boxes = containers(payload);

  assert.equal(boxes.length, 1);
  assert.ok(!/NA FILA/.test(textOf(boxes[0])), 'sem faixa de indicadores fora do horário');
  assert.match(textOf(boxes[0]), /FORA DO HORÁRIO/);
  assert.match(textOf(boxes[0]), /HORÁRIO DE ATENDIMENTO/);
});

test('a caixa de status não repete palavras: rótulo, manchete e nota', () => {
  const [box] = containers(build({ state: state({ staffCounts: { DISPONIVEL: 2 } }) }));
  const section = statusSection(box);
  const texts = section.components.map((c) => c.content);

  assert.equal(texts[0], '-# 🟢 STATUS DA CENTRAL');
  assert.deepEqual(texts, ['-# 🟢 STATUS DA CENTRAL', '# DISPONÍVEL', '-# 2 staffs prontos para atender']);
  // "ATENDIMENTO" aparece no título do card, nunca na manchete.
  const headline = texts[1];
  assert.ok(!/ATENDIMENTO/.test(headline), 'a manchete não repete a palavra do título');
});

test('as manchetes são só o estado (sem repetir ATENDIMENTO)', () => {
  assert.equal(statusInfo({ open: true, availableStaff: 1 }).headline, 'DISPONÍVEL');
  assert.equal(statusInfo({ open: true, availableStaff: 0 }).headline, 'AGUARDANDO STAFF');
  assert.equal(statusInfo({ open: false, nextOpen: null }).headline, 'FORA DO HORÁRIO');
  assert.equal(statusInfo({ open: false, manual: true }).headline, 'CENTRAL FECHADA');
});

test('as notas não repetem o estado que já está na manchete', () => {
  assert.equal(statusInfo({ open: false, nextOpen: 'hoje às 12:00' }).note, 'Reabre hoje às 12:00');
  assert.ok(!/fora do hor/i.test(statusInfo({ open: false, nextOpen: 'amanhã' }).note));
  assert.equal(statusInfo({ open: false, manual: true }).note, 'Fechada pela administração');
  assert.ok(!/dispon[íi]vel/i.test(statusInfo({ open: true, availableStaff: 3 }).note));
  assert.equal(statusInfo({ open: true, availableStaff: 1 }).note, '1 staff pronto para atender');
  assert.equal(statusInfo({ open: true, availableStaff: 3 }).note, '3 staffs prontos para atender');
});

test('o status usa o relógio como imagem à direita (section + thumbnail)', () => {
  const [box] = containers(build({ state: state({ staffCounts: { DISPONIVEL: 1 } }) }));
  const section = statusSection(box);

  assert.ok(section, 'a seção de status tem a thumbnail do relógio');
  assert.equal(section.accessory.type, 11, 'acessório é thumbnail');
  assert.equal(section.accessory.media.url, `attachment://${ART.disponivel.file}`);
  assert.ok(section.accessory.description, 'imagem tem texto alternativo');
  assert.ok(section.components.length <= 3, 'a section aceita no máximo 3 text displays');
});

test('a arte acompanha o estado da central', () => {
  assert.equal(statusArt({ open: false, availableStaff: 3 }).file, 'central-fechada.png');
  assert.equal(statusArt({ open: true, availableStaff: 0 }).file, 'central-sem-staff.png');
  assert.equal(statusArt({ open: true, availableStaff: 2 }).file, 'central-disponivel.png');
});

test('as imagens são enviadas junto com a mensagem e existem no pacote', () => {
  const payload = build();
  assert.equal(payload.files.length, 2, 'relógio do estado + marca do cabeçalho');
  assert.ok(payload.files.some((file) => file.endsWith('central-sem-staff.png')), 'arte do estado atual');
  assert.ok(payload.files.some((file) => file.endsWith(ART.headset.file)), 'marca do cabeçalho');
  for (const file of payload.files) {
    assert.ok(fs.existsSync(file), `arquivo inexistente: ${file}`);
    assert.ok(file.endsWith('.png'));
  }

  for (const art of Object.values(ART)) {
    const file = require('node:path').join(__dirname, '..', 'assets', art.file);
    assert.ok(fs.existsSync(file), `arte ausente: ${art.file} (rode npm run art)`);
  }
});

test('o horário fica no card, abaixo dos indicadores', () => {
  const boxes = containers(build());
  assert.match(textOf(boxes[0]), /HORÁRIO DE ATENDIMENTO/);
  assert.match(textOf(boxes[0]), /Seg–Sex/);
  const components = boxes[0].components;
  const stripIndex = components.findIndex((c) => c.type === 10 && c.content.includes('```'));
  const scheduleIndex = components.findIndex((c) => c.type === 10 && c.content.includes('HORÁRIO'));
  assert.ok(stripIndex > -1 && scheduleIndex > stripIndex, 'horário depois da faixa de indicadores');
  assert.ok(
    components.slice(stripIndex, scheduleIndex).some((c) => c.type === 14),
    'um separador entre indicadores e horário',
  );
});

test('o rodapé mantém os dois botões alinhados à direita', () => {
  const payload = build();
  const footerSections = containers(payload)[0].components.filter(
    (c) => c.type === 9 && c.accessory?.type === 2,
  );

  assert.equal(footerSections.length, 2, 'um botão por linha de contexto');
  assert.equal(footerSections[0].accessory.custom_id, 'pub:join');
  assert.equal(footerSections[0].accessory.style, 3, 'botão principal verde (como a referência)');
  assert.equal(footerSections[0].accessory.disabled, true, 'sem staff disponível o botão fica desabilitado');
  assert.equal(footerSections[1].accessory.custom_id, 'pub:evaluate');
  assert.equal(footerSections[1].accessory.style, 2, 'avaliação na superfície neutra');
});

test('com staff disponível o botão de entrada libera', () => {
  const footer = containers(build({ state: state({ staffCounts: { DISPONIVEL: 1 } }) }))[0];
  const join = footer.components.find((c) => c.type === 9 && c.accessory?.custom_id === 'pub:join');
  assert.equal(join.accessory.disabled, false);
});

test('o card tem barra colorida pelo estado da central', () => {
  const available = containers(build({ state: state({ staffCounts: { DISPONIVEL: 1 } }) }))[0];
  assert.equal(available.accent_color, 0x22c55e, 'verde: aberta e disponível');

  const waiting = containers(build())[0];
  assert.equal(waiting.accent_color, 0xf0b429, 'âmbar: aberta sem staff');

  const closed = containers(build({ schedule: CLOSED }))[0];
  assert.equal(closed.accent_color, 0xff2200, 'vermelho da marca: fechada');
});

test('nenhum container é aninhado (a API não permite)', () => {
  const payload = build({ state: state({ staffCounts: { DISPONIVEL: 1 } }) });
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    if (node.type === 17) {
      for (const child of node.components ?? []) {
        assert.notEqual(child.type, 17, 'container dentro de container');
      }
    }
    walk(node.components);
  };
  walk(payload.components);
});

test('layout clássico mantém os campos e ganha a mesma arte', () => {
  const built = buildPublicPanel({
    style: 'classic',
    settings,
    state: state({ staffCounts: { DISPONIVEL: 2 } }),
    schedule: { ...OPEN, todayWindow: { text: '12:00 às 00:00' } },
    todayWindow: { text: '12:00 às 00:00' },
  });
  const embed = built.payload.embeds[0];

  assert.ok(embed.fields.some((field) => field.name === 'NA FILA'));
  assert.equal(embed.thumbnail.url, `attachment://${ART.disponivel.file}`);
  assert.equal(built.payload.files.length, 1, 'clássico não usa a marca do cabeçalho');
});
