import { Op } from 'sequelize';
import { MasterClass, MasterClassRegistration, Order, User } from '../models/index.js';
import ApiError from '../utils/ApiError.js';
import { buildZip } from '../utils/zip.js';
import {
  IN_STATES,
  loadSeller,
  buildInvoiceData,
  buildMasterClassInvoiceData,
  masterClassInvoiceDoc,
  fetchLogo,
  renderInvoicePdf,
  invoiceFileName
} from './invoiceService.js';

/**
 * GST exports for a date range (invoice date, India time):
 *   - invoice register (one row per invoice) - the sales register your CA files from
 *   - GSTR-1 helper sheets: B2CS, B2CL, HSN/SAC summary (Table 12), documents issued (Table 13)
 *   - every invoice PDF, in a ZIP together with the sheets
 * All sales are B2C (the checkout does not collect the buyer's GSTIN).
 */

const IST = '+05:30';
const MAX_DAYS = 370;
const MAX_ZIP_INVOICES = 3000;
/** Inter-state B2C invoices above this value go to B2CL instead of B2CS (Rs. 1 lakh since 1 Aug 2024). */
export const B2CL_LIMIT = 100000;
/** Orders whose invoice no longer counts as a sale: reported in Table 13 as cancelled, left out of the totals. */
const CANCELLED = new Set(['cancelled', 'failed']);

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Validates ?from=YYYY-MM-DD&to=YYYY-MM-DD (both inclusive, India time). */
export const parseRange = (from, to) => {
  if (!DATE_RE.test(String(from || '')) || !DATE_RE.test(String(to || ''))) {
    throw ApiError.badRequest('Choose a start date and an end date.');
  }
  const start = new Date(`${from}T00:00:00.000${IST}`);
  const end = new Date(`${to}T23:59:59.999${IST}`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw ApiError.badRequest('That date is not valid.');
  if (start > end) throw ApiError.badRequest('The start date must be on or before the end date.');
  if ((end - start) / 86400000 > MAX_DAYS) throw ApiError.badRequest('Choose at most one year at a time.');
  return { from, to, start, end };
};

const istParts = (date) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })
      .formatToParts(new Date(date))
      .map((p) => [p.type, p.value])
  );
  const month = String(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(parts.month) + 1).padStart(2, '0');
  return { ...parts, monthNumber: month };
};
/** 05-10-2026 */
const dmy = (date) => {
  const p = istParts(date);
  return `${p.day}-${p.monthNumber}-${p.year}`;
};
/** 05-Oct-2026 (format the GST offline tool expects) */
const dMonY = (date) => {
  const p = istParts(date);
  return `${p.day}-${p.month}-${p.year}`;
};

const stateByGstCode = (code) => Object.values(IN_STATES).find(([, c]) => c === code)?.[0] || '';
/** "20-Jharkhand", as GSTR-1 writes the place of supply. */
const placeOfSupply = (gstCode) => (gstCode ? `${gstCode}-${stateByGstCode(gstCode)}` : '');

/** Which invoices to report: everything, course orders only, or master class seats only. */
export const INVOICE_TYPES = ['all', 'course', 'master_class'];
export const parseInvoiceType = (type) => (INVOICE_TYPES.includes(type) ? type : 'all');
const TYPE_LABEL = { all: 'Courses and master classes', course: 'Courses', master_class: 'Master classes' };
const TYPE_FILE = { all: '', course: '_courses', master_class: '_master-classes' };

/**
 * Invoices issued in the range, oldest first, with the same figures that are printed on the PDFs:
 * course orders (series ATV/2627/) and master class seats (series ATV/MC/2627/).
 */
export const loadInvoices = async ({ start, end }, type = 'all') => {
  const seller = await loadSeller();
  const inRange = { invoice_number: { [Op.ne]: null }, invoice_issued_at: { [Op.between]: [start, end] } };
  const sort = [['invoice_issued_at', 'ASC'], ['id', 'ASC']];
  const orders = type === 'master_class' ? [] : await Order.findAll({ where: inRange, order: sort });
  const seats = type === 'course' ? [] : await MasterClassRegistration.findAll({ where: inRange, order: sort });
  const classes = new Map(
    (await MasterClass.findAll({ where: { id: [...new Set(seats.map((s) => s.master_class_id))] }, attributes: ['id', 'title', 'start_at', 'timezone'] }))
      .map((c) => [Number(c.id), c])
  );
  const invoices = [];
  for (const order of orders) invoices.push({ order, data: await buildInvoiceData(order, seller) });
  for (const seat of seats) {
    invoices.push({ order: masterClassInvoiceDoc(seat), data: await buildMasterClassInvoiceData(seat, seller, classes.get(Number(seat.master_class_id)) || null) });
  }
  invoices.sort((a, b) => new Date(a.order.invoice_issued_at) - new Date(b.order.invoice_issued_at) || String(a.order.invoice_number).localeCompare(String(b.order.invoice_number)));
  return { seller, invoices };
};

/** One row per invoice (pure: easy to test). */
export const registerRows = (invoices, seller) =>
  invoices.map(({ order, data }) => {
    const posCode = data.buyer.stateCode || seller.stateCode;
    const cancelled = CANCELLED.has(order.status);
    return {
      invoice_number: order.invoice_number,
      invoice_date: dmy(order.invoice_issued_at),
      invoice_date_gst: dMonY(order.invoice_issued_at),
      invoice_for: order.source === 'master_class' ? 'Master class' : 'Course',
      issued_at: order.invoice_issued_at,
      order_number: order.order_number,
      source: order.source,
      order_status: order.status,
      cancelled,
      customer_name: data.buyer.name,
      customer_email: data.buyer.email,
      customer_phone: data.buyer.phone,
      customer_city: data.buyer.city,
      customer_state: data.buyer.state || stateByGstCode(posCode),
      place_of_supply: placeOfSupply(posCode),
      supply_type: data.intraState ? 'Intra-state' : 'Inter-state',
      intra_state: data.intraState,
      invoice_type: 'B2C',
      sac: seller.sac,
      rate: seller.rate,
      taxable: data.totals.taxable,
      cgst: data.totals.cgst,
      sgst: data.totals.sgst,
      igst: data.totals.igst,
      tax: data.totals.tax,
      total: data.totals.total,
      items: data.lines.map((l) => l.short || l.title.split('\n')[0]).join('; ')
    };
  });

const sumRows = (rows) => {
  const t = { count: rows.length, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0, total: 0 };
  for (const r of rows) for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'tax', 'total']) t[k] += r[k];
  for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'tax', 'total']) t[k] = round2(t[k]);
  return t;
};

/** Invoice series in the range (e.g. ATV/2627/) with first/last number and numbers missing in between. */
export const documentSeries = (rows) => {
  const groups = new Map();
  for (const r of rows) {
    const m = /^(.*\/)(\d+)$/.exec(r.invoice_number);
    const base = m ? m[1] : r.invoice_number;
    const seq = m ? Number(m[2]) : null;
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push({ ...r, seq });
  }
  return [...groups.entries()].map(([base, list]) => {
    const sorted = list.filter((r) => r.seq !== null).sort((a, b) => a.seq - b.seq);
    const seen = new Set(sorted.map((r) => r.seq));
    const gaps = [];
    if (sorted.length) {
      for (let n = sorted[0].seq; n <= sorted[sorted.length - 1].seq && gaps.length < 200; n += 1) if (!seen.has(n)) gaps.push(n);
    }
    const width = sorted[0] ? String(sorted[0].invoice_number).length - base.length : 4;
    const number = (n) => `${base}${String(n).padStart(width, '0')}`;
    return {
      series: base,
      invoice_for: list[0].invoice_for,
      from: sorted[0]?.invoice_number || list[0].invoice_number,
      to: sorted[sorted.length - 1]?.invoice_number || list[list.length - 1].invoice_number,
      total: list.length,
      cancelled: list.filter((r) => r.cancelled).length,
      gaps: gaps.map(number)
    };
  });
};

/** GSTR-1 helper tables built from the register rows (cancelled invoices left out of the value tables). */
export const gstr1Tables = (rows, seller) => {
  const live = rows.filter((r) => !r.cancelled);
  const isB2cl = (r) => !r.intra_state && r.total > B2CL_LIMIT;

  const b2cl = live.filter(isB2cl).map((r) => ({
    'Invoice Number': r.invoice_number,
    'Invoice date': r.invoice_date_gst,
    'Invoice Value': r.total.toFixed(2),
    'Place Of Supply': r.place_of_supply,
    'Applicable % of Tax Rate': '',
    Rate: r.rate,
    'Taxable Value': r.taxable.toFixed(2),
    'Cess Amount': '0.00',
    'E-Commerce GSTIN': ''
  }));

  const b2csMap = new Map();
  for (const r of live.filter((x) => !isB2cl(x))) {
    const key = `${r.place_of_supply}|${r.rate}`;
    const g = b2csMap.get(key) || { pos: r.place_of_supply, rate: r.rate, taxable: 0, cgst: 0, sgst: 0, igst: 0, count: 0 };
    g.taxable += r.taxable;
    g.cgst += r.cgst;
    g.sgst += r.sgst;
    g.igst += r.igst;
    g.count += 1;
    b2csMap.set(key, g);
  }
  const b2cs = [...b2csMap.values()]
    .sort((a, b) => a.pos.localeCompare(b.pos))
    .map((g) => ({
      Type: 'OE',
      'Place Of Supply': g.pos,
      'Applicable % of Tax Rate': '',
      Rate: g.rate,
      'Taxable Value': round2(g.taxable).toFixed(2),
      'Cess Amount': '0.00',
      'E-Commerce GSTIN': '',
      // not part of the GST tool's columns: handy to check against the register
      'Invoices (info)': g.count,
      'CGST (info)': round2(g.cgst).toFixed(2),
      'SGST (info)': round2(g.sgst).toFixed(2),
      'IGST (info)': round2(g.igst).toFixed(2)
    }));

  const t = sumRows(live);
  const hsn = live.length
    ? [{
        HSN: seller.sac,
        Description: 'Online live classes / courses / master classes',
        UQC: 'NA',
        'Total Quantity': 0,
        'Total Value': t.total.toFixed(2),
        Rate: seller.rate,
        'Taxable Value': t.taxable.toFixed(2),
        'Integrated Tax Amount': t.igst.toFixed(2),
        'Central Tax Amount': t.cgst.toFixed(2),
        'State/UT Tax Amount': t.sgst.toFixed(2),
        'Cess Amount': '0.00'
      }]
    : [];

  const docs = documentSeries(rows).map((s) => ({
    'Nature of Document': 'Invoices for outward supply',
    'Sr. No. From': s.from,
    'Sr. No. To': s.to,
    'Total Number': s.total,
    Cancelled: s.cancelled
  }));

  return { b2cs, b2cl, hsn, docs };
};

/** Paid orders in the range that never got an invoice number (invoices were switched off, or issuing failed). */
const ordersWithoutInvoice = async ({ start, end }) => {
  const where = { status: { [Op.in]: ['paid', 'refunded'] }, invoice_number: null, created_at: { [Op.between]: [start, end] } };
  const [count, rows] = await Promise.all([
    Order.count({ where }),
    Order.findAll({
      where,
      attributes: ['id', 'order_number', 'total_amount', 'status', 'created_at'],
      include: [{ model: User, as: 'user', attributes: ['first_name', 'last_name', 'email'] }],
      order: [['created_at', 'ASC']],
      limit: 50
    })
  ]);
  return { count, orders: rows };
};

/** Numbers shown on the admin page before downloading. */
export const invoiceSummary = async (range, type = 'all') => {
  const { seller, invoices } = await loadInvoices(range, type);
  const rows = registerRows(invoices, seller);
  const live = rows.filter((r) => !r.cancelled);
  const refunded = live.filter((r) => r.order_status === 'refunded');
  return {
    from: range.from,
    to: range.to,
    type,
    seller: { name: seller.name, gstin: seller.gstin, state_code: seller.stateCode, state: stateByGstCode(seller.stateCode), rate: seller.rate, sac: seller.sac },
    totals: sumRows(live),
    intra_state: sumRows(live.filter((r) => r.intra_state)),
    inter_state: sumRows(live.filter((r) => !r.intra_state)),
    b2cl_count: live.filter((r) => !r.intra_state && r.total > B2CL_LIMIT).length,
    cancelled: rows.length - live.length,
    refunded: { ...sumRows(refunded), invoices: refunded.map((r) => ({ invoice_number: r.invoice_number, order_number: r.order_number, total: r.total })) },
    series: documentSeries(rows),
    without_invoice: type === 'master_class' ? { count: 0, orders: [] } : await ordersWithoutInvoice(range)
  };
};

// ---------------------------------------------------------------------------- CSV
const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\r\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** UTF-8 with BOM + CRLF so Excel opens it with the right characters. */
export const toCsv = (rows, headers = rows.length ? Object.keys(rows[0]) : []) =>
  `﻿${[headers.map(csvCell).join(','), ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(','))].join('\r\n')}\r\n`;

const REGISTER_COLUMNS = [
  ['Invoice No', 'invoice_number'],
  ['Invoice Date', 'invoice_date'],
  ['Invoice For', 'invoice_for'],
  ['Order No', 'order_number'],
  ['Order Source', 'source'],
  ['Order Status', 'order_status'],
  ['Customer Name', 'customer_name'],
  ['Customer Email', 'customer_email'],
  ['Customer Phone', 'customer_phone'],
  ['City', 'customer_city'],
  ['State', 'customer_state'],
  ['Place of Supply', 'place_of_supply'],
  ['Supply Type', 'supply_type'],
  ['Invoice Type', 'invoice_type'],
  ['SAC', 'sac'],
  ['GST Rate %', 'rate'],
  ['Taxable Value', 'taxable'],
  ['CGST', 'cgst'],
  ['SGST', 'sgst'],
  ['IGST', 'igst'],
  ['Total GST', 'tax'],
  ['Invoice Value', 'total'],
  ['Items', 'items']
];
const MONEY = new Set(['taxable', 'cgst', 'sgst', 'igst', 'tax', 'total']);

export const registerCsv = (rows) => {
  const table = rows.map((r) => Object.fromEntries(REGISTER_COLUMNS.map(([label, key]) => [label, MONEY.has(key) ? r[key].toFixed(2) : r[key]])));
  const live = rows.filter((r) => !r.cancelled);
  const t = sumRows(live);
  table.push(Object.fromEntries(REGISTER_COLUMNS.map(([label, key]) => [label, key === 'invoice_number' ? `TOTAL (${t.count} invoices, cancelled excluded)` : MONEY.has(key) ? t[key].toFixed(2) : ''])));
  return toCsv(table, REGISTER_COLUMNS.map(([label]) => label));
};

const fileStem = (range, type = 'all') => `${range.from}_to_${range.to}${TYPE_FILE[type] || ''}`;

const readme = (range, seller, rows, summaryTables, type = 'all') => `GST invoices ${range.from} to ${range.to} (invoice date, India time)
Invoices: ${TYPE_LABEL[type]}${type === 'all' ? '' : ' only. For GSTR-1 / 3B use the "All" download, which has every sale.'}
Seller: ${seller.name}${seller.gstin ? ` | GSTIN ${seller.gstin}` : ' | GSTIN not set in Settings > Invoice'}
Generated: ${new Date().toISOString()}

invoices/                 every invoice PDF, same as emailed to the student
invoice-register.csv      one row per invoice (sales register), with a total row
gstr1-b2cs.csv            GSTR-1 table 7: B2C (small) summed by place of supply and rate
gstr1-b2cl.csv            GSTR-1 table 5: inter-state B2C invoices above Rs. 1,00,000 (${summaryTables.b2cl.length})
gstr1-hsn.csv             GSTR-1 table 12: HSN/SAC summary (B2C)
gstr1-docs.csv            GSTR-1 table 13: invoice numbers issued
refunds.csv               invoices whose order was refunded: issue / report credit notes for these

Invoices: ${rows.length} (cancelled: ${rows.filter((r) => r.cancelled).length})
All prices are GST-inclusive; taxable value and tax are worked back from the amount paid.
Columns marked "(info)" are for checking only and are not part of the GST offline tool format.
`;

/** CSV only, or a ZIP with every PDF + all the sheets. */
export const buildInvoiceExport = async (range, format = 'zip', type = 'all') => {
  const { seller, invoices } = await loadInvoices(range, type);
  const rows = registerRows(invoices, seller);
  const stem = fileStem(range, type);
  if (format === 'csv') {
    return { fileName: `invoice-register_${stem}.csv`, contentType: 'text/csv; charset=utf-8', body: Buffer.from(registerCsv(rows), 'utf8') };
  }
  if (!invoices.length) throw ApiError.badRequest('No invoices were issued in these dates.');
  if (invoices.length > MAX_ZIP_INVOICES) throw ApiError.badRequest(`That is ${invoices.length} invoices: choose shorter dates (at most ${MAX_ZIP_INVOICES} PDFs per download).`);

  const tables = gstr1Tables(rows, seller);
  const logo = await fetchLogo(seller.logoUrl);
  const files = [];
  for (const { order, data } of invoices) {
    data.logo = logo;
    files.push({ name: `invoices/${invoiceFileName(order)}`, data: await renderInvoicePdf(order, data) });
  }
  const refunds = rows.filter((r) => r.order_status === 'refunded' && !r.cancelled)
    .map((r) => ({ 'Invoice No': r.invoice_number, 'Invoice Date': r.invoice_date, 'Order No': r.order_number, Customer: r.customer_name, 'Place of Supply': r.place_of_supply, 'Taxable Value': r.taxable.toFixed(2), CGST: r.cgst.toFixed(2), SGST: r.sgst.toFixed(2), IGST: r.igst.toFixed(2), 'Invoice Value': r.total.toFixed(2) }));
  files.push(
    { name: 'invoice-register.csv', data: registerCsv(rows) },
    { name: 'gstr1-b2cs.csv', data: toCsv(tables.b2cs, ['Type', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN', 'Invoices (info)', 'CGST (info)', 'SGST (info)', 'IGST (info)']) },
    { name: 'gstr1-b2cl.csv', data: toCsv(tables.b2cl, ['Invoice Number', 'Invoice date', 'Invoice Value', 'Place Of Supply', 'Applicable % of Tax Rate', 'Rate', 'Taxable Value', 'Cess Amount', 'E-Commerce GSTIN']) },
    { name: 'gstr1-hsn.csv', data: toCsv(tables.hsn, ['HSN', 'Description', 'UQC', 'Total Quantity', 'Total Value', 'Rate', 'Taxable Value', 'Integrated Tax Amount', 'Central Tax Amount', 'State/UT Tax Amount', 'Cess Amount']) },
    { name: 'gstr1-docs.csv', data: toCsv(tables.docs, ['Nature of Document', 'Sr. No. From', 'Sr. No. To', 'Total Number', 'Cancelled']) },
    { name: 'refunds.csv', data: toCsv(refunds, ['Invoice No', 'Invoice Date', 'Order No', 'Customer', 'Place of Supply', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Invoice Value']) },
    { name: 'README.txt', data: readme(range, seller, rows, tables, type) }
  );
  return { fileName: `GST-invoices_${stem}.zip`, contentType: 'application/zip', body: buildZip(files) };
};

export default { parseRange, parseInvoiceType, invoiceSummary, buildInvoiceExport, registerRows, gstr1Tables, documentSeries, toCsv };
