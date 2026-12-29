// Testes do Lote 1 ("quem me deve e quando paga").
// Rode com: node --test "tests/*.test.mjs"
// As funções puras são extraídas do próprio index.html (bloco <receivables-pure>),
// então o teste cobre exatamente o código que vai para o site.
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
const pure = sliceBetween('// <receivables-pure>', '// </receivables-pure>');
const parseDate = sliceBetween('function parseDate', 'function cleanBankDescription');
const validateBackup = sliceBetween('function validateBackup', 'function transactionRestoreKey');

const api = new Function(`
  ${categoryKey}
  ${pure}
  ${parseDate}
  ${validateBackup}
  return { isReceivable, isLegacyCardLoan, receivablePayments, receivablePaidAmount,
    receivableRemaining, receivableDueDate, receivableInfo, addReceivablePayment,
    summarizeReceivables, summarizeReceivablesByPerson, receivableAgenda, validateBackup,
    cleanReceivableDescription, receivablePersonKey, filterReceivables,
    buildReceivableTransaction, isValidIsoDate, receivableDeletionInfo, deleteReceivableTransaction };
`)();

const TODAY = '2026-12-27';
const legacyCard = { date: '2026-11-20', description: 'Tênis', category: 'Empréstimo', type: 'out', amount: 300, card: true, cardName: 'Nubank', borrower: 'Maria', cardDueDate: '2027-01-15', reimbursed: false };
const pixLoan = { date: '2026-12-01', description: 'Pix emprestado', category: 'Empréstimo', type: 'out', amount: 500, receivable: true, borrower: 'João', expectedRepaymentDate: '2026-12-20' };

test('legado de cartão continua sendo recebível, com vencimento da fatura como data', () => {
  assert.equal(api.isLegacyCardLoan(legacyCard), true);
  assert.equal(api.isReceivable(legacyCard), true);
  assert.equal(api.receivableDueDate(legacyCard), '2027-01-15');
  assert.equal(api.receivableInfo(legacyCard, TODAY).status, 'open');
});

test('recebível geral (Pix/espécie) e desmarcação explícita', () => {
  assert.equal(api.isReceivable(pixLoan), true);
  assert.equal(api.isReceivable({ ...legacyCard, receivable: false }), false);
  assert.equal(api.isReceivable({ ...pixLoan, type: 'in' }), false);
  assert.equal(api.isReceivable({ date: '2026-12-01', description: 'Mercado', category: 'Alimentação', type: 'out', amount: 100 }), false);
});

test('data combinada tem prioridade sobre vencimento da fatura e data do lançamento', () => {
  assert.equal(api.receivableDueDate({ ...legacyCard, expectedRepaymentDate: '2027-02-01' }), '2027-02-01');
  assert.equal(api.receivableDueDate({ ...pixLoan, expectedRepaymentDate: '', cardDueDate: '' }), '2026-12-01');
});

test('pagamento parcial: saldo restante, histórico e status parcial', () => {
  const updated = api.addReceivablePayment(pixLoan, { amount: 200, date: '2026-12-10', note: 'Pix' });
  assert.equal(api.receivablePaidAmount(updated), 200);
  assert.equal(api.receivableRemaining(updated), 300);
  assert.equal(updated.reimbursed, false);
  assert.equal(updated.repaidDate, '');
  assert.equal(api.receivablePayments(updated).length, 1);
  assert.equal(api.receivableInfo(updated, '2026-12-15').status, 'partial');
  // não altera o lançamento original
  assert.equal(pixLoan.receivablePayments, undefined);
});

test('quitação com pagamentos parciais marca reimbursed e repaidDate', () => {
  const partial = api.addReceivablePayment(pixLoan, { amount: 200, date: '2026-12-10' });
  const settled = api.addReceivablePayment(partial, { amount: 300, date: '2026-12-20', note: 'restante' });
  assert.equal(api.receivableRemaining(settled), 0);
  assert.equal(settled.reimbursed, true);
  assert.equal(settled.repaidDate, '2026-12-20');
  assert.equal(api.receivableInfo(settled, TODAY).status, 'paid');
  assert.equal(api.receivablePayments(settled).length, 2);
});

test('validações do pagamento: zero, acima do saldo, data inválida e já quitado', () => {
  assert.throws(() => api.addReceivablePayment(pixLoan, { amount: 0, date: TODAY }), /maior que zero/);
  assert.throws(() => api.addReceivablePayment(pixLoan, { amount: -10, date: TODAY }), /maior que zero/);
  assert.throws(() => api.addReceivablePayment(pixLoan, { amount: 500.01, date: TODAY }), /saldo restante/);
  assert.throws(() => api.addReceivablePayment(pixLoan, { amount: 10, date: '2026-02-30' }), /data do pagamento/);
  assert.throws(() => api.addReceivablePayment(pixLoan, { amount: 10, date: '' }), /data do pagamento/);
  const settled = api.addReceivablePayment(pixLoan, { amount: 500, date: TODAY });
  assert.throws(() => api.addReceivablePayment(settled, { amount: 1, date: TODAY }), /já está quitado/);
});

test('legado já reembolsado (sem histórico) conta como pago integral', () => {
  const paid = { ...legacyCard, reimbursed: true, repaidDate: '2026-12-15' };
  assert.equal(api.receivablePaidAmount(paid), 300);
  assert.equal(api.receivableRemaining(paid), 0);
  assert.equal(api.receivableInfo(paid, TODAY).status, 'paid');
});

test('status: atrasado, vence hoje e parcial atrasado', () => {
  assert.equal(api.receivableInfo(pixLoan, TODAY).status, 'overdue'); // combinou 20/12
  assert.equal(api.receivableInfo({ ...pixLoan, expectedRepaymentDate: TODAY }, TODAY).status, 'due-today');
  const partialLate = api.addReceivablePayment(pixLoan, { amount: 100, date: '2026-12-10' });
  const info = api.receivableInfo(partialLate, TODAY);
  assert.equal(info.status, 'overdue');
  assert.equal(info.partial, true);
  assert.equal(info.remaining, 400);
});

test('resumo geral: aberto, atrasado, próximos 30 dias e já recebido', () => {
  const items = [
    pixLoan, // 500 atrasado
    { ...pixLoan, description: 'Hoje', amount: 100, expectedRepaymentDate: TODAY },
    { ...pixLoan, description: 'Em 10 dias', amount: 200, expectedRepaymentDate: '2027-01-06', receivablePayments: [{ amount: 50, date: '2026-12-26' }] },
    { ...pixLoan, description: 'Longe', amount: 900, expectedRepaymentDate: '2027-06-01' },
    { ...legacyCard, reimbursed: true, repaidDate: '2026-12-15' }, // 300 recebido
    { date: TODAY, description: 'Mercado', category: 'Alimentação', type: 'out', amount: 80 } // não é recebível
  ];
  const summary = api.summarizeReceivables(items, TODAY);
  assert.equal(summary.openRemaining, 500 + 100 + 150 + 900);
  assert.equal(summary.overdueRemaining, 500);
  assert.equal(summary.overdueCount, 1);
  assert.equal(summary.next30Remaining, 100 + 150); // hoje + próximos 30, sem o atrasado
  assert.equal(summary.receivedTotal, 50 + 300);
  assert.equal(summary.paidCount, 1);
});

test('resumo por pessoa: total, próximo vencimento, atraso e agrupamento por nome', () => {
  const items = [
    pixLoan, // João, 500, atrasado
    { ...pixLoan, borrower: 'joao', description: 'Outra', amount: 100, expectedRepaymentDate: '2027-01-10' },
    { ...legacyCard, borrower: 'Maria' }, // 300, vence 2027-01-15
    { ...legacyCard, borrower: 'Maria', description: 'Quitado', amount: 50, reimbursed: true, repaidDate: '2026-12-01' }
  ];
  const people = api.summarizeReceivablesByPerson(items, TODAY);
  assert.equal(people.length, 2);
  assert.equal(people[0].person, 'João'); // atrasado primeiro
  assert.equal(people[0].totalRemaining, 600);
  assert.equal(people[0].openCount, 2);
  assert.equal(people[0].hasOverdue, true);
  assert.equal(people[0].nextDueDate, '2026-12-20');
  assert.equal(people[1].person, 'Maria');
  assert.equal(people[1].totalRemaining, 300);
  assert.equal(people[1].receivedTotal, 50);
  assert.equal(people[1].nextDueDate, '2027-01-15');
});

test('agenda agrupa por urgência e deixa pagos por último', () => {
  const items = [
    { ...pixLoan, description: 'Longe', expectedRepaymentDate: '2027-06-01' },
    { ...legacyCard, reimbursed: true, repaidDate: '2026-12-15' },
    pixLoan, // atrasado
    { ...pixLoan, description: 'Hoje', expectedRepaymentDate: TODAY },
    { ...pixLoan, description: 'Semana', expectedRepaymentDate: '2027-01-02' },
    { ...pixLoan, description: 'Mês', expectedRepaymentDate: '2027-01-20' }
  ];
  const agenda = api.receivableAgenda(items, TODAY);
  assert.deepEqual(agenda.map(g => g.key), ['overdue', 'today', 'next7', 'next30', 'later', 'paid']);
  assert.equal(agenda[0].items[0].description, 'Pix emprestado');
});

test('backup aceita recebível com pagamento parcial e preserva os campos', () => {
  const backup = {
    app: 'ControleFinanceiro', schemaVersion: 7,
    data: { transactions: [{ ...pixLoan, receivablePayments: [{ amount: 200, date: '2026-12-10', note: 'Pix' }] }] }
  };
  const validated = api.validateBackup(backup);
  const [item] = validated.data.transactions;
  assert.equal(item.receivable, true);
  assert.equal(item.expectedRepaymentDate, '2026-12-20');
  assert.equal(item.receivablePayments.length, 1);
  assert.equal(api.receivableRemaining(item), 300);
});

test('backup rejeita pagamentos acima do total e pagamento inválido', () => {
  const over = { schemaVersion: 7, data: { transactions: [{ ...pixLoan, receivablePayments: [{ amount: 600, date: '2026-12-10' }] }] } };
  assert.throws(() => api.validateBackup(over), /passam do valor total/);
  const bad = { schemaVersion: 7, data: { transactions: [{ ...pixLoan, receivablePayments: [{ amount: 0, date: '2026-12-10' }] }] } };
  assert.throws(() => api.validateBackup(bad), /pagamento 1/);
  const badDate = { schemaVersion: 7, data: { transactions: [{ ...pixLoan, expectedRepaymentDate: 'não é data' }] } };
  assert.throws(() => api.validateBackup(badDate), /data combinada/);
});

test('descrição exibida não duplica a parcela', () => {
  assert.equal(
    api.cleanReceivableDescription({ description: 'Loja Exemplo — Parcela 3/3 · Parcela 3/3' }),
    'Loja Exemplo · Parcela 3/3');
  assert.equal(
    api.cleanReceivableDescription({ description: 'Loja Exemplo — Parcela 1/2', installmentNumber: 1, installmentTotal: 2 }),
    'Loja Exemplo · Parcela 1/2');
  assert.equal(
    api.cleanReceivableDescription({ description: 'Tênis', installmentNumber: 2, installmentTotal: 4 }),
    'Tênis · Parcela 2/4');
  assert.equal(api.cleanReceivableDescription({ description: 'Pix emprestado' }), 'Pix emprestado');
  assert.equal(api.cleanReceivableDescription({ description: '' }), 'Lançamento');
});

test('filtro por pessoa e busca na agenda de recebimentos', () => {
  const items = [
    { ...pixLoan, borrower: 'Ana', description: 'Mercado' },
    { ...pixLoan, borrower: 'Bruno', description: 'Farmácia' },
    { ...legacyCard, borrower: 'Ana', description: 'Tênis — Parcela 2/4' },
    { ...pixLoan, borrower: '', description: 'Sem nome' }
  ];
  assert.equal(api.filterReceivables(items, { personKey: api.receivablePersonKey('Ana') }).length, 2);
  assert.equal(api.filterReceivables(items, { personKey: api.receivablePersonKey('') }).length, 1);
  assert.equal(api.filterReceivables(items, { search: 'farmacia' }).length, 1);
  assert.equal(api.filterReceivables(items, { search: 'ana tenis' }).length, 1);
  assert.equal(api.filterReceivables(items, {}).length, 4);
  assert.equal(api.filterReceivables(items, { personKey: api.receivablePersonKey('Ana'), search: 'mercado' }).length, 1);
});

test('caminho direto da aba monta recebível Pix/conta reconhecido, sem pagamento', () => {
  const item = api.buildReceivableTransaction({
    borrower: ' Ana ', description: 'Pix do aluguel', amount: 250.5,
    date: '2026-12-27', expectedRepaymentDate: '2027-01-10',
    sourceKind: 'account', accountId: 'acc-1', accountName: 'Conta corrente'
  });
  assert.equal(api.isReceivable(item), true);
  assert.equal(item.borrower, 'Ana');
  assert.equal(item.category, 'Empréstimo');
  assert.equal(item.type, 'out');
  assert.equal(item.card, false);
  assert.equal(item.accountId, 'acc-1');
  assert.equal(api.receivableDueDate(item), '2027-01-10');
  assert.equal(api.receivableRemaining(item), 250.5);
  assert.deepEqual(item.receivablePayments, []);
  // descrição vazia ganha um texto claro, sem travar o lançamento
  const semDescricao = api.buildReceivableTransaction({
    borrower: 'Bruno', amount: 80, date: '2026-12-27',
    expectedRepaymentDate: '2027-01-05', sourceKind: 'cash'
  });
  assert.equal(semDescricao.description, 'Empréstimo para Bruno');
  assert.equal(semDescricao.accountId, null);
});

test('caminho direto no cartão guarda fatura separada da data combinada', () => {
  const item = api.buildReceivableTransaction({
    borrower: 'Ana', description: 'Compra dividida', amount: 400,
    date: '2026-12-20', expectedRepaymentDate: '2027-02-01',
    sourceKind: 'card', cardName: 'Cartão Exemplo', cardAccountId: 'card-1',
    cardDueDate: '2027-01-15'
  });
  assert.equal(item.card, true);
  assert.equal(item.cardName, 'Cartão Exemplo');
  assert.equal(item.cardAccountId, 'card-1');
  assert.equal(item.cardDueDate, '2027-01-15');
  assert.equal(api.receivableDueDate(item), '2027-02-01'); // combinada manda na agenda
  assert.equal(item.accountId, null);
});

test('caminho direto valida pessoa, valor e datas apontando o campo', () => {
  const base = { borrower: 'Ana', amount: 100, date: '2026-12-27', expectedRepaymentDate: '2027-01-10' };
  const fieldOf = input => {
    try { api.buildReceivableTransaction(input); } catch (error) { return error.field; }
    return null;
  };
  assert.equal(fieldOf({ ...base, borrower: '  ' }), 'borrower');
  assert.equal(fieldOf({ ...base, amount: 0 }), 'amount');
  assert.equal(fieldOf({ ...base, amount: -5 }), 'amount');
  assert.equal(fieldOf({ ...base, date: '2026-02-30' }), 'date');
  assert.equal(fieldOf({ ...base, expectedRepaymentDate: '' }), 'expectedRepaymentDate');
  assert.equal(fieldOf({ ...base, sourceKind: 'card', cardName: '', cardDueDate: '2027-01-15' }), 'cardName');
  assert.equal(fieldOf({ ...base, sourceKind: 'card', cardName: 'X', cardDueDate: 'não é data' }), 'cardDueDate');
  assert.equal(api.isValidIsoDate('2026-12-27'), true);
  assert.equal(api.isValidIsoDate('2026-13-01'), false);
});

// --- Exclusão de registro do "Quem me deve" ---
test('confirmação nomeia pessoa, descrição, valor e consequência; cancelar não apaga', () => {
  const items = [pixLoan, legacyCard];
  const info = api.receivableDeletionInfo(pixLoan, true);
  assert.equal(info.canDelete, true);
  assert.match(info.message, /João/);
  assert.match(info.message, /Pix emprestado/);
  assert.match(info.message, /R\$ 500,00/);
  assert.match(info.message, /sai do Quem me deve e também do Gastei do mês/);
  assert.match(info.message, /Não tem desfazer/);
  // Cancelar = não confirmar: a lista segue intacta.
  assert.equal(items.length, 2);
  assert.equal(items[0], pixLoan);
  // Cartão avisa que sai da fatura também.
  assert.match(api.receivableDeletionInfo(legacyCard, true).message, /fatura do cartão Nubank e do Gastei do mês/);
  // Diálogo: Cancelar é o foco padrão e clique no fundo cancela.
  assert.match(html, /deleteReceivableCancel'\).focus\(\)/);
  assert.match(html, /deleteReceivableDialog'\).addEventListener\('click'/);
});

test('confirmar apaga o lançamento e recalcula agenda, resumo e pessoa', () => {
  const other = { ...pixLoan, borrower: 'Ana', description: 'Mercado', amount: 120 };
  const items = [pixLoan, other, { date: '2026-12-02', description: 'Padaria', category: 'Alimentação', type: 'out', amount: 40 }];
  const next = api.deleteReceivableTransaction(items, 0, true);
  assert.equal(next.length, 2);
  assert.equal(items.length, 3); // original intacto
  const summary = api.summarizeReceivables(next, TODAY);
  assert.equal(summary.openRemaining, 120);
  assert.equal(summary.openCount, 1);
  const people = api.summarizeReceivablesByPerson(next, TODAY);
  assert.deepEqual(people.map(person => person.person), ['Ana']); // João some do resumo
  assert.equal(api.receivableAgenda(next, TODAY).flatMap(group => group.items).length, 1);
  // Índice inválido/não-recebível não apaga nada.
  assert.throws(() => api.deleteReceivableTransaction(items, 2, true), /não encontrado/);
  assert.throws(() => api.deleteReceivableTransaction(items, 99, true), /não encontrado/);
});

test('registro com pagamento parcial avisa na confirmação que o histórico some', () => {
  const partial = api.addReceivablePayment(pixLoan, { amount: 200, date: '2026-12-10', note: 'Pix' });
  const info = api.receivableDeletionInfo(partial, true);
  assert.equal(info.paymentCount, 1);
  assert.equal(info.paidAmount, 200);
  assert.match(info.message, /já há 1 pagamento\(s\) registrado\(s\)/);
  assert.match(info.message, /R\$ 200,00/);
  assert.match(info.message, /histórico some junto/);
  const next = api.deleteReceivableTransaction([partial], 0, true);
  assert.equal(next.length, 0);
  assert.equal(api.summarizeReceivables(next, TODAY).receivedTotal, 0);
});

test('acesso restrito não vê nem consegue excluir', () => {
  assert.equal(api.receivableDeletionInfo(pixLoan, false).canDelete, false);
  assert.throws(() => api.deleteReceivableTransaction([pixLoan], 0, false), /não pode excluir/);
  // Botão só dentro do bloco canEdit e ação com guarda de acesso.
  assert.match(html, /data-delete-loan=/);
  assert.match(html, /if\(!receivableAddCanEdit\(\)\)return;/);
  assert.match(html, /deleteReceivableTransaction\(transactions,index,receivableAddCanEdit\(\)\)/);
});
