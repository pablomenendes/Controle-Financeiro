// Testes dos cartões personalizados (cor, finais, bandeira, nome exibido).
// Rode com: node --test "tests/*.test.mjs"
// As funções puras são extraídas do próprio index.html (bloco
// <card-visual-pure>), então o teste cobre exatamente o código do site.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');

function sliceBetween(start, end) {
  const a = html.indexOf(start);
  const b = html.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `trecho não encontrado: ${start}`);
  return html.slice(a, b);
}

const pure = sliceBetween('// <card-visual-pure>', '// </card-visual-pure>');

const api = new Function(`
  ${pure}
  return { CARD_COLOR_PRESETS, CARD_BRANDS, normalizeCardColor, isValidCardColor,
    cardColorLabel, cardGradient, cardContrastRatio, cardForeground,
    defaultCardColor, validateCardLast4, normalizeCardBrand,
    cardPersonalization, statementMatchesCard, filterStatementsByCard };
`)();

test('paleta pronta tem roxo, azul, preto/grafite e rótulos', () => {
  const labels = api.CARD_COLOR_PRESETS.map(p => p.label);
  for (const label of ['Roxo', 'Azul', 'Preto', 'Grafite', 'Verde', 'Vermelho', 'Laranja', 'Rosa']) {
    assert.ok(labels.includes(label), `falta a cor ${label}`);
  }
  for (const preset of api.CARD_COLOR_PRESETS) {
    assert.ok(api.isValidCardColor(preset.color), preset.color);
    assert.equal(api.cardColorLabel(preset.color), preset.label);
  }
});

test('cor válida aceita #rrggbb e #rgb; inválida é rejeitada', () => {
  assert.equal(api.normalizeCardColor('#7C3AED'), '#7c3aed');
  assert.equal(api.normalizeCardColor(' #abc '), '#aabbcc');
  assert.equal(api.normalizeCardColor('roxo'), '');
  assert.equal(api.normalizeCardColor('#12345'), '');
  assert.equal(api.normalizeCardColor('red; background:url(x)'), '');
  assert.equal(api.normalizeCardColor(''), '');
  assert.equal(api.normalizeCardColor(null), '');
});

test('gradiente rico parte da cor escolhida e escurece/clareia as pontas', () => {
  const gradient = api.cardGradient('#2563eb');
  assert.match(gradient, /^linear-gradient\(125deg,/);
  assert.ok(gradient.includes('#2563eb'));
  // cor inválida cai para o roxo padrão, sem quebrar o CSS
  assert.ok(api.cardGradient('lixo').includes('#7c3aed'));
});

test('texto contrasta com a cor do cartão (claro em cor escura, escuro em cor clara)', () => {
  assert.equal(api.cardForeground('#111827').text, '#ffffff');
  assert.equal(api.cardForeground('#7c3aed').text, '#ffffff');
  assert.equal(api.cardForeground('#facc15').text, '#0f172a');
  assert.equal(api.cardForeground('#ffffff').text, '#0f172a');
  for (const preset of api.CARD_COLOR_PRESETS) {
    const fg = api.cardForeground(preset.color);
    assert.ok(api.cardContrastRatio(fg.text, preset.color) >= 3,
      `${preset.label}: contraste baixo`);
  }
});

test('cartão antigo sem personalização ganha cor padrão estável pelo nome', () => {
  const old = { id: 'a1', name: 'Nubank', kind: 'card', openingBalance: 0 };
  const first = api.cardPersonalization(old);
  const again = api.cardPersonalization({ ...old, id: 'outro-id' });
  assert.equal(first.isDefaultColor, true);
  assert.equal(first.color, again.color); // não depende do id nem da ordem
  assert.equal(first.color, api.defaultCardColor(old));
  assert.equal(first.displayName, 'Nubank');
  assert.equal(first.last4, '');
  assert.equal(first.brand, '');
  // acento/caixa não mudam a cor padrão
  assert.equal(api.defaultCardColor({ name: 'Cartão Azul' }),
    api.defaultCardColor({ name: 'cartao azul' }));
});

test('personalização salva é respeitada (cor, finais, bandeira, nome exibido)', () => {
  const card = {
    id: 'c1', name: 'Nubank', kind: 'card', cardColor: '#7C3AED',
    cardLast4: '1234', cardBrand: 'mastercard', cardDisplayName: 'Pablo M.'
  };
  const style = api.cardPersonalization(card);
  assert.equal(style.color, '#7c3aed');
  assert.equal(style.colorLabel, 'Roxo');
  assert.equal(style.isDefaultColor, false);
  assert.equal(style.last4, '1234');
  assert.equal(style.brand, 'Mastercard');
  assert.equal(style.displayName, 'Pablo M.');
  // campos sobrevivem a backup/sync: são JSON puro na conta
  assert.deepEqual(JSON.parse(JSON.stringify(card)), card);
});

test('finais: opcional, só dígitos, no máximo 4 (nunca o número completo)', () => {
  assert.deepEqual(api.validateCardLast4(''), { valid: true, value: '' });
  assert.deepEqual(api.validateCardLast4(null), { valid: true, value: '' });
  assert.deepEqual(api.validateCardLast4('1234'), { valid: true, value: '1234' });
  assert.deepEqual(api.validateCardLast4(' 42 '), { valid: true, value: '42' });
  assert.equal(api.validateCardLast4('12345').valid, false);
  assert.equal(api.validateCardLast4('4111111111111111').valid, false);
  assert.equal(api.validateCardLast4('12a4').valid, false);
  assert.equal(api.validateCardLast4('12 34').valid, false);
});

test('bandeira opcional normaliza as conhecidas e aceita outra', () => {
  assert.equal(api.normalizeCardBrand(''), '');
  assert.equal(api.normalizeCardBrand('visa'), 'Visa');
  assert.equal(api.normalizeCardBrand('ELO'), 'Elo');
  assert.equal(api.normalizeCardBrand('Hipercard'), 'Hipercard');
  assert.equal(api.normalizeCardBrand('Outra'), 'Outra');
  assert.equal(api.normalizeCardBrand('  Minha bandeira  '), 'Minha bandeira');
});

test('filtro por cartão: por id, por nome legado e "todos" sem filtro', () => {
  const nubank = { id: 'c1', name: 'Nubank', kind: 'card' };
  const azul = { id: 'c2', name: 'Cartão Azul', kind: 'card' };
  const statements = [
    { key: 'id:c1|2027-01', cardKey: 'id:c1', cardAccountId: 'c1', cardName: 'Nubank' },
    { key: 'name:nubank|2026-12', cardKey: 'name:nubank', cardAccountId: null, cardName: 'Nubank' },
    { key: 'id:c2|2027-01', cardKey: 'id:c2', cardAccountId: 'c2', cardName: 'Cartão Azul' },
    { key: 'name:cartao azul|2026-12', cardKey: 'name:cartao azul', cardAccountId: null, cardName: 'Cartão Azul' }
  ];
  assert.equal(api.filterStatementsByCard(statements, nubank).length, 2);
  assert.equal(api.filterStatementsByCard(statements, azul).length, 2);
  assert.equal(api.filterStatementsByCard(statements, null).length, 4);
  assert.equal(api.statementMatchesCard(statements[2], nubank), false);
  assert.equal(api.statementMatchesCard(null, nubank), false);
});
