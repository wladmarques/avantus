'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestEnv, addMember, panelText, panelButtonIds, panelCards } = require('./helpers');

test('painel público moderno (Components V2) expõe indicadores e é atualizado na fila', async (t) => {
  // Sem staff disponível: central visível, entrada na fila bloqueada.
  const env = await createTestEnv({ staff: false });
  t.after(env.cleanup);
  addMember(env.gateway, '900000000000003001');
  env.gateway.iconUrl = 'https://cdn.discordapp.com/icons/1/abc.png';

  const channelId = env.services.settings.get('public_channel_id');
  const published = await env.services.panels.publish(env.guildId, 'public', channelId);
  assert.equal(published.format, 'v2');

  const message = env.gateway.channelMessages.at(-1);
  assert.equal(message.payload.flags, 32768, 'usa MessageFlags.IsComponentsV2');
  assert.equal(message.payload.embeds, undefined, 'V2 não mistura embeds');

  // Um único card com separadores: cabeçalho, status, indicadores, horário e
  // rodapé vivem no mesmo container (a API não permite aninhar containers).
  const boxes = panelCards(message.payload).filter((box) => box.type === 17);
  assert.equal(boxes.length, 1, 'todas as informações em um card');
  assert.ok(
    boxes[0].components.some((c) => c.type === 14),
    'separadores dividem as partes do card',
  );

  const text = panelText(message.payload);
  assert.match(text, /## ATENDIMENTO \| VANTUS/);
  assert.ok(!/🎧 ATENDIMENTO/.test(text), 'título sem emoji: a marca é a imagem do cabeçalho');
  assert.match(text, /STATUS DA CENTRAL/, 'rótulo do bloco de status (como a referência)');
  assert.match(text, /AGUARDANDO STAFF/, 'sem staff: aguardando alguém da equipe');
  // Indicadores em faixa monoespaçada com colunas alinhadas.
  const strip = (text.match(/```\n([\s\S]*?)```/) ?? [])[1];
  assert.ok(strip, 'faixa de indicadores em bloco de código');
  const [, stripLabels, stripValues] = strip.split('\n');
  assert.deepEqual(stripLabels.split(/\s{3,}/), [
    'NA FILA',
    'STAFFS DISPONÍVEIS',
    'EM ANDAMENTO',
    'ESPERA MÉDIA',
  ]);
  assert.deepEqual(stripValues.trimEnd().split(/\s{3,}/), ['0', '0', '0', '0 min']);
  assert.match(text, /HORÁRIO DE ATENDIMENTO/);
  assert.match(text, /Seg–Sex/);
  assert.match(text, /12:00 às 02:00/);
  assert.match(text, /Fila por canal de voz/);
  assert.match(text, /Você será movido automaticamente/);

  // As imagens do painel (relógio do estado + marca do cabeçalho) viajam com a mensagem.
  assert.equal(message.payload.files.length, 2);
  assert.ok(
    message.payload.files.some((file) => file.endsWith('central-sem-staff.png')),
    'arte do estado atual',
  );
  assert.ok(
    message.payload.files.some((file) => file.endsWith('central-headset.png')),
    'marca do cabeçalho',
  );

  // Visual limpo: botão principal + avaliação sempre acessível
  assert.deepEqual(panelButtonIds(message.payload), ['pub:join', 'pub:evaluate']);

  // Cor do card: barra pelo estado (âmbar aberta sem staff).
  assert.equal(boxes[0].accent_color, 0xf0b429, 'âmbar: aberta sem staff');

  // O status usa o relógio grande à direita (section + thumbnail).
  const statusSection = boxes[0].components.find(
    (component) =>
      component.type === 9 && /^attachment:\/\/central-(fechada|sem-staff|disponivel)\.png$/.test(component.accessory?.media?.url ?? ''),
  );
  assert.ok(statusSection, 'seção de status com a thumbnail do relógio');
  assert.equal(statusSection.accessory.type, 11, 'acessório é a thumbnail do relógio');
  // O cabeçalho carrega a marca da VANTUS como acessório.
  const headerSection = boxes[0].components.find(
    (component) => component.type === 9 && component.accessory?.media?.url === 'attachment://central-headset.png',
  );
  assert.ok(headerSection, 'cabeçalho com a marca PNG');

  // Rodapé: texto à esquerda e botão principal à direita
  const footerSection = boxes.at(-1).components.find(
    (component) => component.type === 9 && component.accessory?.type === 2,
  );
  assert.ok(footerSection, 'seção com botão como accessory');
  assert.equal(footerSection.accessory.custom_id, 'pub:join');
  assert.equal(footerSection.accessory.style, 3, 'botão principal verde, como a referência (Success)');
  assert.equal(
    footerSection.accessory.disabled,
    true,
    'sem staff em serviço o botão Entrar na Fila fica desabilitado',
  );
  assert.match(text, /Entrada na fila indisponível: sem staff em serviço/);

  // Com staff em serviço a entrada é liberada e o painel volta a atualizar normalmente.
  await env.services.staff.setStatus({
    guildId: env.guildId,
    userId: '910000000000003901',
    status: 'DISPONIVEL',
    updatedBy: 'sistema',
    manual: false,
  });
  await env.services.panels.refresh(env.guildId);

  const reopened = env.gateway.channelMessages.find((item) => item.id === message.id);
  const reopenedBoxes = panelCards(reopened.payload).filter((box) => box.type === 17);
  const reopenedSection = reopenedBoxes.at(-1).components.find(
    (component) => component.type === 9 && component.accessory?.type === 2,
  );
  assert.equal(reopenedSection.accessory.disabled, false, 'com staff o botão volta a funcionar');
  assert.equal(reopenedBoxes[0].accent_color, 0x22c55e, 'status verde: disponível');
  assert.ok(
    reopened.payload.files.some((file) => file.endsWith('central-disponivel.png')),
    'arte muda com o estado',
  );

  await env.services.queue.join({ guildId: env.guildId, userId: '900000000000003001', displayName: 'Teste' });
  await env.services.panels.refresh(env.guildId);

  const updated = env.gateway.channelMessages.find((item) => item.id === message.id);
  const updatedStrip = (panelText(updated.payload).match(/```\n([\s\S]*?)```/) ?? [])[1];
  assert.ok(updatedStrip, 'faixa de indicadores continua no card');
  const [, , updatedValues] = updatedStrip.split('\n');
  assert.equal(updatedValues.trimEnd().split(/\s{3,}/)[0], '1', 'NA FILA atualiza para 1');
});

test('status muda para DISPONÍVEL quando há staff livre', async (t) => {
  const env = await createTestEnv({ staff: false });
  t.after(env.cleanup);

  await env.services.staff.setStatus({
    guildId: env.guildId,
    userId: '910000000000003900',
    status: 'DISPONIVEL',
    updatedBy: 'sistema',
    manual: false,
  });

  const { payload } = env.services.panels.buildPayload(env.guildId, 'public');
  const text = panelText(payload);
  assert.match(text, /# DISPONÍVEL/);
  assert.match(text, /1 staff pronto para atender/);
});

test('estilo clássico continua disponível em embed', async (t) => {
  const env = await createTestEnv({ settings: { panel_style: 'classic' } });
  t.after(env.cleanup);

  const published = await env.services.panels.publish(env.guildId, 'public', env.services.settings.get('public_channel_id'));
  assert.equal(published.format, 'embed');

  const message = env.gateway.channelMessages.at(-1);
  assert.ok(message.payload.embeds?.length, 'payload em embed');
  assert.match(panelText(message.payload), /ATENDIMENTO \| VANTUS/);
  assert.deepEqual(panelButtonIds(message.payload), [
    'pub:join',
    'pub:leave',
    'pub:status',
    'pub:evaluate',
  ]);
});

test('trocar o estilo recria a mensagem sem duplicar o painel', async (t) => {
  const env = await createTestEnv({ settings: { panel_style: 'classic' } });
  t.after(env.cleanup);
  const channelId = env.services.settings.get('public_channel_id');

  const first = await env.services.panels.publish(env.guildId, 'public', channelId);
  assert.equal(first.format, 'embed');

  await env.services.settings.set('panel_style', 'modern');
  const second = await env.services.panels.publish(env.guildId, 'public', channelId);

  assert.equal(second.format, 'v2');
  assert.equal(env.gateway.deletedMessages.length, 1, 'mensagem antiga removida');
  const publicMessages = env.gateway.channelMessages.filter((item) => item.channelId === channelId);
  assert.equal(publicMessages.length, 2, 'uma antiga (apagada) + uma nova');
});

test('fallback: se o Discord recusar Components V2, publica o painel clássico', async (t) => {
  const env = await createTestEnv();
  t.after(env.cleanup);
  const channelId = env.services.settings.get('public_channel_id');

  const original = env.gateway.sendChannelMessage.bind(env.gateway);
  let attempts = 0;
  env.gateway.sendChannelMessage = async (guildId, channel, payload) => {
    attempts += 1;
    if (payload.flags === 32768) {
      const error = new Error('Invalid Form Body (components)');
      error.code = 50035;
      throw error;
    }
    return original(guildId, channel, payload);
  };

  const result = await env.services.panels.publish(env.guildId, 'public', channelId);
  assert.equal(result.format, 'embed');
  assert.equal(attempts, 2);
  assert.ok(env.gateway.channelMessages.at(-1).payload.embeds?.length);
});

test('painel da staff lista a fila com protocolo, entrada e espera', async (t) => {
  const env = await createTestEnv();
  t.after(env.cleanup);
  addMember(env.gateway, '900000000000003002');
  addMember(env.gateway, '900000000000003003');

  await env.services.queue.join({ guildId: env.guildId, userId: '900000000000003002', displayName: 'Primeiro' });
  await env.services.queue.join({ guildId: env.guildId, userId: '900000000000003003', displayName: 'Segundo' });

  const channelId = env.services.settings.get('staff_channel_id');
  await env.services.panels.publish(env.guildId, 'staff', channelId);
  const embed = env.gateway.channelMessages.at(-1).payload.embeds[0];

  assert.match(embed.title, /PAINEL DA EQUIPE/);
  assert.match(embed.description, /#01 — Primeiro/);
  assert.match(embed.description, /#02 — Segundo/);
  assert.match(embed.description, /Protocolo: `#0001`/);
  assert.match(embed.description, /Espera:/);
});

test('reconstruir painel apaga a mensagem antiga e publica uma nova', async (t) => {
  const env = await createTestEnv();
  t.after(env.cleanup);
  const channelId = env.services.settings.get('public_channel_id');

  const first = await env.services.panels.publish(env.guildId, 'public', channelId);
  const rebuilt = await env.services.panels.rebuild(env.guildId, 'public', channelId);

  assert.equal(env.gateway.deletedMessages.length, 1);
  assert.equal(env.gateway.channelMessages.length, 2);
  assert.notEqual(first.message_id, rebuilt.message_id);
});

test('painel indica central fechada fora do horário', async (t) => {
  const env = await createTestEnv();
  t.after(env.cleanup);
  await env.services.central.close({ guildId: env.guildId, actorId: '1', actorTag: 'Admin' });

  const { payload } = env.services.panels.buildPayload(env.guildId, 'public');
  const text = panelText(payload);
  assert.match(text, /CENTRAL FECHADA/, 'fechada pela administração');
  assert.match(text, /Fechada pela administração/);
  assert.match(text, /HORÁRIO DE ATENDIMENTO/);
  // O ponto de estado acompanha o rótulo STATUS DA CENTRAL (como a referência).
  assert.match(text, /🔴 STATUS DA CENTRAL/, 'ponto vermelho do estado fechado');
  assert.ok(!/NA FILA/.test(text), 'fora do horário não mostra os indicadores');
});
