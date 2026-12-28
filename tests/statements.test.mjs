// Testes da simplificação em abas: faturas do cartão e resumo do mês.
// Rode com: node --test "tests/*.test.mjs"
// As funções puras são extraídas do próprio index.html, então o teste cobre
// exatamente o código que vai para o site.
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

const categoryKey = html.match(/function categoryKey\(value\)\{[^}]+\}/)[0];
const receivables = sliceBetween('// <receivables-pure>', '// </receivables-pure>');
const statements = sliceBetween('// <statements-pure>', '// </statements-pure>');

const api = new Function(`
  ${categoryKey}
  ${receivables}
  ${statements}
  return { buildCardStatements, nextStatementToPay, createStatementPayment,
    linkPaymentToStatement, unlinkStatementPayment, summarizeMonth,
    cashBalanceSummary, statementDueLabel,
    categoryTotalsForPeriod, derivedStatementDueDate, statementKeyForItem };
`)();

const TODAY = '2026-12-27';
const cardItem = (over = {}) => ({
  date: '2026-12-05', description: 'Compra', category: 'Compras', type: 'out',
  amount: 100, card: true, cardName: 'Nubank', cardDueDate: '2027-01-15', ...over
});

test('exemplo aprovado: Gastei R$ 3.200, Saiu da conta R$ 2.700, fatura a pagar R$ 2.000', () => {
  const items = [
    { date: '2026-12-01', description: 'Salário', category: 'Salário', type: 'in', amount: 5000 },
    { date: '2026-12-03', description: 'Mercado', category: 'Alimentação', type: 'out', amount: 1200 },
    cardItem({ date: '2026-12-05', description: 'Notebook', amount: 2000 }),
    { date: '2026-12-10', description: 'Pagamento de fatura Nubank', category: 'Fatura cartão',
      type: 'card_payment', amount: 1500, card: true, cardName: 'Nubank',
      statementKey: 'name:nubank|2026-11', statementDueDate: '2026-11-15' }
  ];
  const summary = api.summarizeMonth(items, '2026-12');
  assert.equal(summary.received, 5000);
  assert.equal(summary.spent, 3200);
  assert.equal(summary.accountSpent, 1200);
  assert.equal(summary.cardSpent, 2000);
  assert.equal(summary.statementPayments, 1500);
  assert.equal(summary.cashOut, 2700);
  const { statements } = api.buildCardStatements(items, TODAY);
  const next = api.nextStatementToPay(statements);
  assert.equal(next.remaining, 2000);
  assert.equal(next.dueDate, '2027-01-15');
});

test('transferência não entra em Recebi, Gastei nem Saiu da conta; estorno reduz o Gastei', () => {
  const items = [
    { date: '2026-12-02', description: 'Para poupança', category: 'Transferências', type: 'transfer', amount: 900 },
    cardItem({ amount: 300 }),
    cardItem({ date: '2026-12-06', description: 'Estorno', type: 'in', amount: 50 })
  ];
  const summary = api.summarizeMonth(items, '2026-12');
  assert.equal(summary.received, 0);
  assert.equal(summary.spent, 250);
  assert.equal(summary.cashOut, 0);
  assert.deepEqual(api.categoryTotalsForPeriod(items, { months: ['2026-12'] }), [['Compras', 250]]);
});

test('agrupamento por cartão e vencimento, com vencimento derivado e parcela prevista', () => {
  const legacy = cardItem({ date: '2026-12-20', amount: 200, cardDueDate: undefined });
  assert.equal(api.derivedStatementDueDate(legacy), '2027-01-15');
  const items = [
    legacy,
    cardItem({ date: '2026-12-21', amount: 100 }),
    cardItem({ date: '2027-01-05', amount: 100, cardDueDate: '2027-02-15', projected: true, installmentNumber: 2, installmentTotal: 3 }),
    cardItem({ date: '2026-12-22', amount: 70, cardName: 'Inter', cardDueDate: '2027-01-10' })
  ];
  const { statements } = api.buildCardStatements(items, TODAY);
  assert.equal(statements.length, 3);
  const january = statements.find(s => s.cardName === 'Nubank' && s.dueMonth === '2027-01');
  assert.equal(january.total, 300);
  assert.equal(january.items.length, 2);
  const february = statements.find(s => s.dueMonth === '2027-02');
  assert.equal(february.projectedTotal, 100);
  assert.equal(february.group, 'upcoming');
});

test('status da fatura: aberta, parcial, paga e atrasada', () => {
  const open = api.buildCardStatements([cardItem({ amount: 400 })], TODAY).statements[0];
  assert.equal(open.status, 'open');
  const overdue = api.buildCardStatements(
    [cardItem({ date: '2026-11-05', amount: 400, cardDueDate: '2026-12-15' })], TODAY).statements[0];
  assert.equal(overdue.status, 'overdue');
  assert.equal(overdue.group, 'overdue');
  const partialItems = [cardItem({ amount: 400 })];
  const partialPayment = api.createStatementPayment(
    api.buildCardStatements(partialItems, TODAY).statements[0],
    { amount: 150, date: '2026-12-20', paymentAccount: 'Conta principal' });
  const partial = api.buildCardStatements([...partialItems, partialPayment], TODAY).statements[0];
  assert.equal(partial.status, 'partial');
  assert.equal(partial.remaining, 250);
  const fullPayment = api.createStatementPayment(partial,
    { amount: 250, date: '2026-12-21', paymentAccount: 'Conta principal' });
  const paid = api.buildCardStatements([...partialItems, partialPayment, fullPayment], TODAY).statements[0];
  assert.equal(paid.status, 'paid');
  assert.equal(paid.remaining, 0);
  assert.equal(paid.group, 'paid');
});

test('baixa parcial e total entram no Saiu da conta sem entrar no Gastei', () => {
  const items = [
    { date: '2026-12-03', description: 'Mercado', category: 'Alimentação', type: 'out', amount: 1200 },
    cardItem({ amount: 2000 })
  ];
  const statement = api.buildCardStatements(items, TODAY).statements[0];
  const partial = api.createStatementPayment(statement,
    { amount: 500, date: '2026-12-20', paymentAccount: 'Conta principal' });
  let summary = api.summarizeMonth([...items, partial], '2026-12');
  assert.equal(summary.spent, 3200);
  assert.equal(summary.cashOut, 1700);
  const rest = api.createStatementPayment(
    api.buildCardStatements([...items, partial], TODAY).statements[0],
    { amount: 1500, date: '2026-12-22', paymentAccount: 'Conta principal' });
  summary = api.summarizeMonth([...items, partial, rest], '2026-12');
  assert.equal(summary.spent, 3200);
  assert.equal(summary.cashOut, 3200);
  assert.throws(() => api.createStatementPayment(statement,
    { amount: 2000.01, date: '2026-12-20' }), /passa do restante/);
});

test('desfazer a baixa reabre a fatura e tira a linha do Saiu da conta', () => {
  const items = [cardItem({ amount: 800 })];
  const statement = api.buildCardStatements(items, TODAY).statements[0];
  const payment = api.createStatementPayment(statement,
    { amount: 800, date: '2026-12-20', paymentAccount: 'Conta principal' });
  const paid = api.buildCardStatements([...items, payment], TODAY).statements[0];
  assert.equal(paid.status, 'paid');
  const reopened = api.buildCardStatements(items, TODAY).statements[0];
  assert.equal(reopened.status, 'open');
  assert.equal(reopened.remaining, 800);
  assert.equal(api.summarizeMonth(items, '2026-12').cashOut, 0);
});

test('pagamento antigo inequívoco vincula sozinho; ambíguo fica sem vínculo', () => {
  const november = cardItem({ date: '2026-10-05', amount: 1500, cardDueDate: '2026-11-15' });
  const oldPayment = { date: '2026-11-14', description: 'Pagamento de fatura', category: 'Fatura cartão',
    type: 'card_payment', amount: 1500, card: true, cardName: 'Nubank' };
  const linked = api.buildCardStatements([november, oldPayment], TODAY);
  assert.equal(linked.statements[0].status, 'paid');
  assert.equal(linked.statements[0].payments[0].auto, true);
  assert.equal(linked.unlinkedPayments.length, 0);

  const october = cardItem({ date: '2026-09-05', amount: 1500, cardDueDate: '2026-10-15' });
  const ambiguous = api.buildCardStatements([october, november, oldPayment], TODAY);
  assert.equal(ambiguous.unlinkedPayments.length, 1);
  assert.equal(ambiguous.unlinkedPayments[0].reason, 'ambiguous');
  assert.ok(ambiguous.statements.every(s => s.remaining === 1500));

  // Vínculo manual resolve, e desvincular não deixa o automático revincular.
  const target = ambiguous.statements.find(s => s.dueMonth === '2026-11');
  const manual = api.linkPaymentToStatement(oldPayment, target);
  const resolved = api.buildCardStatements([october, november, manual], TODAY);
  assert.equal(resolved.statements.find(s => s.dueMonth === '2026-11').status, 'paid');
  const unlinked = api.unlinkStatementPayment(manual);
  const afterUnlink = api.buildCardStatements([november, unlinked], TODAY);
  assert.equal(afterUnlink.unlinkedPayments.length, 1);
  assert.equal(afterUnlink.statements[0].remaining, 1500);
});

test('pagamento parcial antigo com uma única fatura aberta vincula sozinho', () => {
  const items = [
    cardItem({ date: '2026-11-05', amount: 2000, cardDueDate: '2026-12-15' }),
    { date: '2026-12-14', description: 'Pagamento de fatura', category: 'Fatura cartão',
      type: 'card_payment', amount: 500, card: true, cardName: 'Nubank' }
  ];
  const { statements, unlinkedPayments } = api.buildCardStatements(items, TODAY);
  assert.equal(unlinkedPayments.length, 0);
  assert.equal(statements[0].status, 'overdue');
  assert.equal(statements[0].paidAmount, 500);
  assert.equal(statements[0].remaining, 1500);
});

test('itens de outras pessoas: quanto é meu, quanto é deles e quanto ainda devem', () => {
  const items = [
    cardItem({ amount: 1200, description: 'Mercado do mês' }),
    cardItem({ amount: 800, description: 'Tênis', category: 'Empréstimo', receivable: true,
      borrower: 'Maria', expectedRepaymentDate: '2027-01-15',
      receivablePayments: [{ amount: 300, date: '2026-12-20', note: 'Pix' }] })
  ];
  const statement = api.buildCardStatements(items, TODAY).statements[0];
  assert.equal(statement.total, 2000);
  assert.equal(statement.othersTotal, 800);
  assert.equal(statement.othersRemaining, 500);
  assert.equal(statement.mineTotal, 1200);
});

test('Sobrou/Faltou é Recebi menos Saiu da conta, sem confundir com Gastei', () => {
  const items = [
    { date: '2026-12-01', description: 'Salário', category: 'Salário', type: 'in', amount: 5000 },
    { date: '2026-12-03', description: 'Mercado', category: 'Alimentação', type: 'out', amount: 1200 },
    cardItem({ date: '2026-12-05', description: 'Notebook', amount: 2000 }),
    { date: '2026-12-10', description: 'Pagamento de fatura', category: 'Fatura cartão',
      type: 'card_payment', amount: 1500, card: true, cardName: 'Nubank' }
  ];
  const summary = api.summarizeMonth(items, '2026-12');
  assert.equal(summary.spent, 3200);
  assert.deepEqual(api.cashBalanceSummary(summary),
    { amount: 2300, positive: true, label: 'Sobrou' });
  assert.deepEqual(api.cashBalanceSummary({ received: 1000, cashOut: 1450.5 }),
    { amount: -450.5, positive: false, label: 'Faltou' });
  assert.deepEqual(api.cashBalanceSummary({ received: 0, cashOut: 0 }),
    { amount: 0, positive: true, label: 'Sobrou' });
});

test('vencimento da fatura em linguagem simples: hoje, amanhã, em X dias, atrasada', () => {
  assert.equal(api.statementDueLabel('2026-12-27', TODAY), 'vence hoje');
  assert.equal(api.statementDueLabel('2026-12-28', TODAY), 'vence amanhã');
  assert.equal(api.statementDueLabel('2027-01-15', TODAY), 'vence em 19 dias');
  assert.equal(api.statementDueLabel('2026-12-26', TODAY), 'venceu ontem');
  assert.equal(api.statementDueLabel('2026-12-15', TODAY), 'venceu há 12 dias');
  assert.equal(api.statementDueLabel('', TODAY), '');
});
