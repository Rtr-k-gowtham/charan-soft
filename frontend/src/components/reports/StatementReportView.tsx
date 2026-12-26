// src/components/reports/StatementReportView.tsx
import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api';
import { printHtmlElement } from '../../lib/printUtils';
import Button from '../ui/Button';
import { Download, Printer, RefreshCw, Search, Calendar, FileSpreadsheet } from 'lucide-react';

interface StatementLine {
  id: string;
  date: string;
  dateDisplay: string;
  product: string;
  units: string;
  qty: number;
  rate: number;
  amount: number;
  poNumber: string;
  status: string;
}

interface StatementGroup {
  groupKey: string;
  groupTitle: string;
  lines: StatementLine[];
  subtotal: number;
}

const fmtDec = (n: number) =>
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n || 0);

const formatDateShort = (raw?: string) => {
  if (!raw) return '—';
  const clean = raw.includes('T') ? raw.split('T')[0] : raw.split(' ')[0];
  const parts = clean.split('-');
  if (parts.length === 3) {
    return `${parts[2].padStart(2, '0')}.${parts[1].padStart(2, '0')}.${parts[0].slice(-2)}`;
  }
  return clean;
};

const formatDateFull = (d: Date) => {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
};

const escapeHtml = (str: string) =>
  String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export default function StatementReportView() {
  const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [groupBy, setGroupBy] = useState<'supplier' | 'category' | 'order'>('supplier');
  const [searchQuery, setSearchQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const fetchStatementData = async () => {
    setLoading(true);
    try {
      const res: any = await api.getPurchaseOrders();
      const list = Array.isArray(res) ? res : (res?.data || []);
      setPurchaseOrders(list);
    } catch (err) {
      console.error('Failed to load statement report data:', err);
      setPurchaseOrders([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatementData();
  }, []);

  const groups: StatementGroup[] = useMemo(() => {
    const map = new Map<string, StatementGroup>();

    purchaseOrders.forEach((po: any) => {
      const poStatus = String(po.status || 'Draft');
      if (statusFilter !== 'ALL' && poStatus.toLowerCase() !== statusFilter.toLowerCase()) {
        return;
      }

      const rawDate = po.po_date ? String(po.po_date).slice(0, 10) : '';
      if (fromDate && rawDate && rawDate < fromDate) return;
      if (toDate && rawDate && rawDate > toDate) return;

      let groupTitle = 'UNASSIGNED SUPPLIER';
      if (groupBy === 'supplier') {
        groupTitle = String(po.supplier_name || 'Direct Supplier').toUpperCase();
      } else if (groupBy === 'category') {
        groupTitle = String(po.category_name || 'General Purchase').toUpperCase();
      } else {
        groupTitle = String(
          po.production_order_number
            ? `ORDER ${po.production_order_number}`
            : (po.po_number || 'GENERAL PO')
        ).toUpperCase();
      }

      const items = Array.isArray(po.items) && po.items.length > 0
        ? po.items
        : [
            {
              id: `po_${po.id}`,
              item_description: po.category_name || po.po_number || 'Purchase Order Item',
              uom: 'PCS',
              quantity: 1,
              rate: Number(po.net_amount || 0),
              net_amount: Number(po.net_amount || 0),
            },
          ];

      items.forEach((it: any, idx: number) => {
        const productDesc = String(
          it.item_description || it.description || it.accessory_name || it.material_name || 'Item'
        ).trim();
        const units = String(it.uom || 'PCS');
        const qty = Number(it.quantity ?? it.qty ?? 0);
        const rate = Number(it.rate ?? 0);
        const amount = Number(it.net_amount ?? it.taxable_amount ?? qty * rate);

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const match =
            groupTitle.toLowerCase().includes(q) ||
            productDesc.toLowerCase().includes(q) ||
            String(po.po_number || '').toLowerCase().includes(q);
          if (!match) return;
        }

        if (!map.has(groupTitle)) {
          map.set(groupTitle, {
            groupKey: groupTitle,
            groupTitle,
            lines: [],
            subtotal: 0,
          });
        }

        const grp = map.get(groupTitle)!;
        grp.lines.push({
          id: `${po.id}_${it.id || idx}`,
          date: rawDate,
          dateDisplay: formatDateShort(rawDate),
          product: productDesc,
          units,
          qty,
          rate,
          amount,
          poNumber: String(po.po_number || ''),
          status: poStatus,
        });
        grp.subtotal += amount;
      });
    });

    return Array.from(map.values())
      .map(g => ({
        ...g,
        lines: [...g.lines].sort((a, b) => a.date.localeCompare(b.date)),
      }))
      .sort((a, b) => a.groupTitle.localeCompare(b.groupTitle));
  }, [purchaseOrders, groupBy, searchQuery, fromDate, toDate, statusFilter]);

  const grandTotal = useMemo(
    () => groups.reduce((sum, g) => sum + g.subtotal, 0),
    [groups]
  );

  const handlePrint = () => {
    const el = document.getElementById('printable-statement-report');
    if (el) {
      printHtmlElement(el, `Statement Report - ${formatDateFull(new Date())}`);
    }
  };

  // Export clean Excel (.xls) matching the exact grouped format so it prints identically from Excel
  const handleDownloadExcel = () => {
    if (groups.length === 0) return;

    const todayStr = formatDateFull(new Date());
    let rowsHtml = `
      <tr>
        <td colspan="4" style="font-family: 'Times New Roman', serif; font-size: 13pt; font-weight: bold; padding: 6px 4px;">CHERAN SOFT GOODS PVT LTD. — STATEMENT REPORT</td>
        <td colspan="2" align="right" style="font-family: 'Times New Roman', serif; font-size: 10.5pt; padding: 6px 4px;">${todayStr}</td>
      </tr>
      <tr><td colspan="6" style="height: 8px;"></td></tr>
    `;

    groups.forEach((grp) => {
      rowsHtml += `
        <tr>
          <td colspan="6" style="font-family: 'Times New Roman', serif; font-size: 11pt; font-weight: bold; padding: 10px 4px 4px 4px; text-transform: uppercase;">${escapeHtml(grp.groupTitle)}</td>
        </tr>
        <tr>
          <th align="left" style="font-family: 'Times New Roman', serif; font-size: 10pt; border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px;">Date</th>
          <th align="left" style="font-family: 'Times New Roman', serif; font-size: 10pt; border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px;">Product</th>
          <th align="center" style="font-family: 'Times New Roman', serif; font-size: 10pt; border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px;">Units</th>
          <th align="right" style="font-family: 'Times New Roman', serif; font-size: 10pt; border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px;">Qty</th>
          <th align="right" style="font-family: 'Times New Roman', serif; font-size: 10pt; border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px;">Rate</th>
          <th align="right" style="font-family: 'Times New Roman', serif; font-size: 10pt; border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px;">Amount</th>
        </tr>
      `;

      grp.lines.forEach((line) => {
        rowsHtml += `
          <tr>
            <td align="left" style="font-family: 'Times New Roman', serif; font-size: 10pt; padding: 3px 4px; mso-number-format:'\\@';">${escapeHtml(line.dateDisplay)}</td>
            <td align="left" style="font-family: 'Times New Roman', serif; font-size: 10pt; padding: 3px 4px;">${escapeHtml(line.product)}</td>
            <td align="center" style="font-family: 'Times New Roman', serif; font-size: 10pt; padding: 3px 4px;">${escapeHtml(line.units)}</td>
            <td align="right" style="font-family: 'Times New Roman', serif; font-size: 10pt; padding: 3px 4px; mso-number-format:'#,##0.00';">${line.qty.toFixed(2)}</td>
            <td align="right" style="font-family: 'Times New Roman', serif; font-size: 10pt; padding: 3px 4px; mso-number-format:'#,##0.00';">${line.rate.toFixed(2)}</td>
            <td align="right" style="font-family: 'Times New Roman', serif; font-size: 10pt; padding: 3px 4px; mso-number-format:'#,##0.00';">${line.amount.toFixed(2)}</td>
          </tr>
        `;
      });

      rowsHtml += `
        <tr>
          <td colspan="5" style="border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px;"></td>
          <td align="right" style="font-family: 'Times New Roman', serif; font-size: 10.5pt; font-weight: bold; border-top: 1px dotted #475569; border-bottom: 1px dotted #475569; padding: 4px; mso-number-format:'#,##0.00';">${grp.subtotal.toFixed(2)}</td>
        </tr>
        <tr><td colspan="6" style="height: 10px;"></td></tr>
      `;
    });

    rowsHtml += `
      <tr>
        <td colspan="5" align="right" style="font-family: 'Times New Roman', serif; font-size: 11pt; font-weight: bold; border-top: 2px solid #0f172a; border-bottom: 2px double #0f172a; padding: 6px 4px;">GRAND TOTAL</td>
        <td align="right" style="font-family: 'Times New Roman', serif; font-size: 11pt; font-weight: bold; border-top: 2px solid #0f172a; border-bottom: 2px double #0f172a; padding: 6px 4px; mso-number-format:'#,##0.00';">${grandTotal.toFixed(2)}</td>
      </tr>
    `;

    const htmlDoc = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
        <head>
          <meta charset="utf-8" />
          <!--[if gte mso 9]>
          <xml>
            <x:ExcelWorkbook>
              <x:ExcelWorksheets>
                <x:ExcelWorksheet>
                  <x:Name>Statement Report</x:Name>
                  <x:WorksheetOptions>
                    <x:DisplayGridlines/>
                    <x:Print>
                      <x:ValidPrinterInfo/>
                      <x:PaperSizeIndex>9</x:PaperSizeIndex>
                    </x:Print>
                  </x:WorksheetOptions>
                </x:ExcelWorksheet>
              </x:ExcelWorksheets>
            </x:ExcelWorkbook>
          </xml>
          <![endif]-->
        </head>
        <body>
          <table style="border-collapse: collapse; width: 100%;">
            <colgroup>
              <col style="width: 85px;" />
              <col style="width: 280px;" />
              <col style="width: 75px;" />
              <col style="width: 85px;" />
              <col style="width: 90px;" />
              <col style="width: 110px;" />
            </colgroup>
            ${rowsHtml}
          </table>
        </body>
      </html>
    `;

    const blob = new Blob([htmlDoc], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `Statement_Report_${new Date().toISOString().split('T')[0]}.xls`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Toolbar: Filters + Excel Download + Print */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search supplier, product, PO..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500"
            />
          </div>

          <select
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as any)}
            className="px-2.5 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none"
            title="Group Statement By"
          >
            <option value="supplier">Group by: Supplier</option>
            <option value="category">Group by: Category</option>
            <option value="order">Group by: Order</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none"
          >
            <option value="ALL">All Status</option>
            <option value="Ordered">Ordered Only</option>
            <option value="Draft">Draft Only</option>
          </select>

          <div className="flex items-center gap-1.5 text-xs text-slate-600">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              title="From Date"
            />
            <span className="text-slate-400">to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2 py-1 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              title="To Date"
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={fetchStatementData}
            className="text-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={handlePrint}
            disabled={groups.length === 0}
            className="text-xs font-semibold"
            icon={<Printer className="w-3.5 h-3.5" />}
          >
            Print A4
          </Button>
          <Button
            size="sm"
            onClick={handleDownloadExcel}
            disabled={groups.length === 0}
            className="text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs"
            icon={<FileSpreadsheet className="w-3.5 h-3.5" />}
          >
            Download Excel
          </Button>
        </div>
      </div>

      {/* Classic Formal Statement Sheet (Matches Photo Layout) */}
      <div className="bg-slate-100/70 p-2 sm:p-6 rounded-xl border border-slate-200 overflow-x-auto">
        <div
          id="printable-statement-report"
          className="bg-white mx-auto shadow-sm border border-slate-200 px-6 sm:px-10 py-8 text-slate-900"
          style={{
            maxWidth: '900px',
            minWidth: '680px',
            fontFamily: "'Times New Roman', Georgia, serif",
          }}
        >
          {/* Top Statement Header */}
          <div className="flex items-baseline justify-between mb-6 pb-2 border-b border-slate-300">
            <div>
              <h2 className="text-base font-bold tracking-wide uppercase text-slate-900">
                CHERAN SOFT GOODS PVT LTD.
              </h2>
              <p className="text-xs text-slate-600">
                {groupBy === 'supplier'
                  ? 'Supplier-Wise Purchase Statement'
                  : groupBy === 'category'
                    ? 'Category-Wise Purchase Statement'
                    : 'Order-Wise Purchase Statement'}
              </p>
            </div>
            <div className="text-right text-sm text-slate-800">
              {formatDateFull(new Date())}
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500 font-sans">
              Loading statement records...
            </div>
          ) : groups.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500 font-sans">
              No records found for the selected filters.
            </div>
          ) : (
            <div className="space-y-6">
              {groups.map((grp) => (
                <div key={grp.groupKey} className="break-inside-avoid">
                  {/* Group Heading */}
                  <div className="text-[13px] font-bold uppercase tracking-wide text-slate-900 mb-1">
                    {grp.groupTitle}
                  </div>

                  {/* Group Table */}
                  <table className="w-full border-collapse text-[12.5px]">
                    <thead>
                      <tr className="border-t border-b border-dotted border-slate-500 text-slate-800">
                        <th className="py-1 px-1 text-left font-normal w-[13%]">Date</th>
                        <th className="py-1 px-1 text-left font-normal w-[37%]">Product</th>
                        <th className="py-1 px-1 text-center font-normal w-[12%]">Units</th>
                        <th className="py-1 px-1 text-right font-normal w-[12%]">Qty</th>
                        <th className="py-1 px-1 text-right font-normal w-[12%]">Rate</th>
                        <th className="py-1 px-1 text-right font-normal w-[14%]">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grp.lines.map((line) => (
                        <tr key={line.id} className="text-slate-800 hover:bg-slate-50/70">
                          <td className="py-0.5 px-1 text-left whitespace-nowrap">{line.dateDisplay}</td>
                          <td className="py-0.5 px-1 text-left">{line.product}</td>
                          <td className="py-0.5 px-1 text-center">{line.units}</td>
                          <td className="py-0.5 px-1 text-right tabular-nums">{fmtDec(line.qty)}</td>
                          <td className="py-0.5 px-1 text-right tabular-nums">{fmtDec(line.rate)}</td>
                          <td className="py-0.5 px-1 text-right tabular-nums">{fmtDec(line.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-b border-dotted border-slate-500">
                        <td colSpan={5} className="py-1 px-1"></td>
                        <td className="py-1 px-1 text-right font-bold text-slate-900 tabular-nums">
                          {fmtDec(grp.subtotal)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              ))}

              {/* Grand Total Footer */}
              <div className="pt-2 border-t-2 border-b-4 border-double border-slate-800 flex items-center justify-between text-sm font-bold text-slate-900">
                <span className="uppercase tracking-wide">Grand Total</span>
                <span className="tabular-nums">{fmtDec(grandTotal)}</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
