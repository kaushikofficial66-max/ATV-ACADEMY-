/**
 * GST invoice exports: date range, register rows, GSTR-1 tables, invoice series gaps, CSV and ZIP.
 * Pure functions only - no database needed:  node --test tests/gstReport.test.js
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { parseRange, registerRows, gstr1Tables, documentSeries, toCsv, registerCsv, B2CL_LIMIT } from '../services/gstReportService.js';
import { splitGst } from '../services/invoiceService.js';
import { buildZip } from '../utils/zip.js';

const SELLER = { name: 'Antariksh TV', gstin: '20ABCDE1234F1Z5', stateCode: '20', rate: 18, sac: '999293' };

/** A fake { order, data } pair as loadInvoices returns it. */
const invoice = ({ no, at, total, state = '20', status = 'paid' }) => {
  const intraState = state === SELLER.stateCode;
  const t = splitGst(total, SELLER.rate, intraState);
  return {
    order: { invoice_number: no, invoice_issued_at: new Date(at), order_number: `WC-${no.slice(-4)}`, source: 'woocommerce', status },
    data: {
      intraState,
      buyer: { name: 'Student', email: 's@example.com', phone: '', city: '', state: '', stateCode: state },
      lines: [{ title: 'Premiere Pro Live\nIncludes: x', short: 'Premiere Pro Live', ...t }],
      totals: t
    }
  };
};

test('date range is inclusive and in India time', () => {
  const r = parseRange('2026-10-01', '2026-10-31');
  assert.equal(r.start.toISOString(), '2026-09-30T18:30:00.000Z');
  assert.equal(r.end.toISOString(), '2026-10-31T18:29:59.999Z');
  assert.throws(() => parseRange('2026-10-31', '2026-10-01'), /start date/);
  assert.throws(() => parseRange('2026-10', '2026-10-31'), /start date and an end date/);
  assert.throws(() => parseRange('2025-01-01', '2026-10-31'), /one year/);
});

test('register rows carry the GST split and the place of supply', () => {
  const rows = registerRows(
    [
      invoice({ no: 'ATV/2627/0001', at: '2026-10-01T04:00:00Z', total: 1180 }),
      invoice({ no: 'ATV/2627/0002', at: '2026-10-02T04:00:00Z', total: 2360, state: '27' })
    ],
    SELLER
  );
  assert.deepEqual([rows[0].taxable, rows[0].cgst, rows[0].sgst, rows[0].igst], [1000, 90, 90, 0]);
  assert.equal(rows[0].place_of_supply, '20-Jharkhand');
  assert.equal(rows[0].invoice_date, '01-10-2026');
  assert.deepEqual([rows[1].taxable, rows[1].igst, rows[1].supply_type], [2000, 360, 'Inter-state']);
  assert.equal(rows[1].place_of_supply, '27-Maharashtra');
  assert.equal(rows[1].items, 'Premiere Pro Live');
});

test('GSTR-1 tables: B2CS by state, big inter-state invoices in B2CL, cancelled left out', () => {
  const rows = registerRows(
    [
      invoice({ no: 'ATV/2627/0001', at: '2026-10-01T04:00:00Z', total: 1180 }),
      invoice({ no: 'ATV/2627/0002', at: '2026-10-02T04:00:00Z', total: 1180 }),
      invoice({ no: 'ATV/2627/0003', at: '2026-10-03T04:00:00Z', total: 2360, state: '27' }),
      invoice({ no: 'ATV/2627/0004', at: '2026-10-04T04:00:00Z', total: B2CL_LIMIT + 18000, state: '07' }),
      invoice({ no: 'ATV/2627/0006', at: '2026-10-05T04:00:00Z', total: 1180, status: 'cancelled' })
    ],
    SELLER
  );
  const t = gstr1Tables(rows, SELLER);
  assert.deepEqual(t.b2cs.map((r) => [r['Place Of Supply'], r['Taxable Value'], r['Invoices (info)']]), [
    ['20-Jharkhand', '2000.00', 2],
    ['27-Maharashtra', '2000.00', 1]
  ]);
  assert.equal(t.b2cl.length, 1);
  assert.equal(t.b2cl[0]['Place Of Supply'], '07-Delhi');
  assert.equal(t.b2cl[0]['Invoice date'], '04-Oct-2026');
  assert.equal(t.hsn[0].HSN, '999293');
  assert.equal(t.hsn[0]['Taxable Value'], (2000 + 2000 + 100000).toFixed(2));
  assert.deepEqual(t.docs, [{ 'Nature of Document': 'Invoices for outward supply', 'Sr. No. From': 'ATV/2627/0001', 'Sr. No. To': 'ATV/2627/0006', 'Total Number': 5, Cancelled: 1 }]);
  assert.deepEqual(documentSeries(rows)[0].gaps, ['ATV/2627/0005']);
});

test('course and master class invoices are separate series', () => {
  const mc = invoice({ no: 'ATV/MC/2627/0001', at: '2026-10-03T04:00:00Z', total: 499 });
  mc.order.source = 'master_class';
  const rows = registerRows(
    [
      invoice({ no: 'ATV/2627/0001', at: '2026-10-01T04:00:00Z', total: 1180 }),
      invoice({ no: 'ATV/2627/0002', at: '2026-10-02T04:00:00Z', total: 1180 }),
      mc
    ],
    SELLER
  );
  assert.deepEqual(rows.map((r) => r.invoice_for), ['Course', 'Course', 'Master class']);
  const series = documentSeries(rows);
  assert.deepEqual(series.map((x) => [x.series, x.invoice_for, x.from, x.to, x.total, x.gaps.length]), [
    ['ATV/2627/', 'Course', 'ATV/2627/0001', 'ATV/2627/0002', 2, 0],
    ['ATV/MC/2627/', 'Master class', 'ATV/MC/2627/0001', 'ATV/MC/2627/0001', 1, 0]
  ]);
  assert.equal(gstr1Tables(rows, SELLER).docs.length, 2, 'two rows in GSTR-1 table 13');
  assert.match(registerCsv(rows), /Invoice For/);
});

test('CSV is Excel friendly and blocks formula injection', () => {
  const csv = toCsv([{ a: 'x,y', b: '=HYPERLINK("bad")', c: 'plain' }]);
  assert.ok(csv.startsWith('﻿a,b,c\r\n'));
  assert.ok(csv.includes('"x,y","=HYPERLINK(""bad"")",plain'));
  const register = registerCsv(registerRows([invoice({ no: 'ATV/2627/0001', at: '2026-10-01T04:00:00Z', total: 1180 })], SELLER));
  assert.match(register, /TOTAL \(1 invoices, cancelled excluded\)/);
});

test('ZIP holds every file, readable back', () => {
  const pdf = Buffer.from('%PDF-1.4 fake');
  const text = 'Invoice No,Total\r\n'.repeat(20);
  const zip = buildZip([{ name: 'invoices/a.pdf', data: pdf }, { name: 'register.csv', data: text }]);
  const eocd = zip.length - 22;
  assert.equal(zip.readUInt32LE(eocd), 0x06054b50);
  assert.equal(zip.readUInt16LE(eocd + 10), 2);
  // walk the local headers and unpack each entry
  const out = {};
  let p = 0;
  while (zip.readUInt32LE(p) === 0x04034b50) {
    const method = zip.readUInt16LE(p + 8);
    const crc = zip.readUInt32LE(p + 14);
    const size = zip.readUInt32LE(p + 18);
    const nameLen = zip.readUInt16LE(p + 26);
    const name = zip.slice(p + 30, p + 30 + nameLen).toString();
    const body = zip.slice(p + 30 + nameLen, p + 30 + nameLen + size);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    assert.equal(zlib.crc32(data) >>> 0, crc);
    out[name] = data.toString();
    p += 30 + nameLen + size;
  }
  assert.equal(out['invoices/a.pdf'], pdf.toString());
  assert.equal(out['register.csv'], text);
});
