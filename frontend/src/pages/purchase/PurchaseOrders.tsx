// src/pages/purchase/PurchaseOrders.tsx
import React, { useEffect, useState, useMemo } from 'react';
import { useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';
import { PurchaseOrder, Supplier, Category, PurchaseOrderItem, Material, POTemplateTerm } from '../../types';
import PageHeader from '../../components/ui/PageHeader';
import DataTable, { Column } from '../../components/ui/DataTable';
import { getCalendarDaysDiff, getDeliveryCountdown, CountdownBadge } from '../../lib/dateUtils';
import Drawer from '../../components/ui/Drawer';
import Button from '../../components/ui/Button';
import FormField from '../../components/ui/FormField';
import SearchableSelect, { SelectOption } from '../../components/ui/SearchableSelect';
import Modal from '../../components/ui/Modal';
import DynamicPOTemplate from '../../components/purchase/DynamicPOTemplate';
import UnorderedBOMItemsSection, { UnorderedItem } from '../../components/purchase/UnorderedBOMItemsSection';
import { printHtmlElement } from '../../lib/printUtils';
import { getBuyerAvatarDataUri } from '../../lib/avatarService';
import { 
  Plus, 
  Eye, 
  Trash2, 
  RefreshCw, 
  ArrowLeft, 
  CreditCard, 
  ExternalLink,
  Package,
  Receipt,
  Building2,
  Calendar,
  Layers,
  FileSpreadsheet,
  Printer,
  Sliders,
  CheckCircle2,
  AlertCircle,
  Pencil,
  Lock,
  Save,
  Send,
  FileText,
  ChevronUp,
  ChevronDown,
  Ban,
  RotateCcw,
  Sparkles,
  XCircle
} from 'lucide-react';

const fmt = (n: number) => new Intl.NumberFormat('en-IN').format(n);
const fmtCur = (n: number) => '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(n);

const UOM_OPTIONS: SelectOption[] = [
  { value: 'KG', label: 'KG (Kilograms)' },
  { value: 'MTR', label: 'MTR (Meters)' },
  { value: 'M', label: 'M (Meters)' },
  { value: 'PCS', label: 'PCS (Pieces)' },
  { value: 'ROLL', label: 'ROLL (Rolls)' },
  { value: 'CONE', label: 'CONE (Cones)' },
  { value: 'SET', label: 'SET (Sets)' },
  { value: 'BOX', label: 'BOX (Boxes)' },
];

// Dynamic column width and minimum dimension helper for category table columns (compact layout to prevent desktop overflow)
function getCategoryColumnWidth(field: any): { width: string; minWidth: string } {
  const name = (field.field_name || '').toLowerCase();
  if (name === 's_no' || name === 'sl_no') return { width: '38px', minWidth: '32px' };
  if (name === 'order_no') return { width: '80px', minWidth: '70px' };
  if (name.includes('code') || name === 'item_code' || name === 'material_code') return { width: '85px', minWidth: '72px' };
  if (name.includes('description') || name.includes('accessory')) return { width: '180px', minWidth: '150px' };
  if (name === 'material_id' || name === 'material') return { width: '170px', minWidth: '140px' };
  if (name === 'design' || name === 'spec') return { width: '75px', minWidth: '65px' };
  if (name === 'size') return { width: '65px', minWidth: '55px' };
  if (name === 'model') return { width: '75px', minWidth: '65px' };
  if (name === 'length') return { width: '70px', minWidth: '60px' };
  if (name === 'thickness') return { width: '70px', minWidth: '60px' };
  if (name === 'color') return { width: '75px', minWidth: '65px' };
  if (name === 'qty' || name === 'quantity') return { width: '70px', minWidth: '60px' };
  if (name === 'kgs' || name === 'weight' || name === 'weight_kg') return { width: '70px', minWidth: '60px' };
  if (name === 'uom') return { width: '65px', minWidth: '55px' };
  if (name === 'rate' || name.includes('price')) return { width: '75px', minWidth: '65px' };
  if (name === 'tax_percent') return { width: '55px', minWidth: '48px' };
  if (name === 'taxable_amount') return { width: '80px', minWidth: '70px' };
  if (name === 'tax_amount') return { width: '75px', minWidth: '65px' };
  if (name === 'net_amount') return { width: '85px', minWidth: '75px' };
  return { width: '75px', minWidth: '65px' };
}

function calcItem(item: any): any {
  const qty = Number(item.quantity !== undefined ? item.quantity : (item.qty || 0)) || 0;
  const rate = Number(item.rate || 0);
  const taxPct = Number(item.tax_percent !== undefined ? item.tax_percent : 5);
  const taxable = Math.round(qty * rate * 100) / 100;
  const taxAmt = Math.round(taxable * (taxPct / 100) * 100) / 100;
  const net = Math.round((taxable + taxAmt) * 100) / 100;
  const desc = item.item_description || item.description || item.accessory_name || item.name || '';
  return {
    ...item,
    quantity: qty,
    qty: qty,
    rate,
    tax_percent: taxPct,
    taxable_amount: taxable,
    tax_amount: taxAmt,
    net_amount: net,
    item_description: desc,
    description: desc,
    accessory_name: item.accessory_name || desc,
    size: item.size || '',
    model: item.model || '',
    length: item.length || '',
    thickness: item.thickness || '',
  };
}

// Subcomponent: Terms & Conditions Editor for PO Create and Edit views
interface POTermsEditorProps {
  terms: POTemplateTerm[];
  onChange: (terms: POTemplateTerm[]) => void;
  onDirty?: () => void;
  categoryName?: string;
  isReadOnly?: boolean;
}

function POTermsEditor({ terms, onChange, onDirty, categoryName, isReadOnly }: POTermsEditorProps) {
  const [open, setOpen] = useState(true);

  const handleAddTerm = () => {
    const newIdx = terms.length + 1;
    const newTerm: POTemplateTerm = {
      term_key: `term_${Date.now()}`,
      title: `Custom Condition ${newIdx}`,
      content: '',
      display_order: newIdx,
      is_active: 1,
    };
    onChange([...terms, newTerm]);
    if (onDirty) onDirty();
  };

  const handleUpdate = (idx: number, field: keyof POTemplateTerm, val: any) => {
    const next = [...terms];
    next[idx] = { ...next[idx], [field]: val };
    onChange(next);
    if (onDirty) onDirty();
  };

  const handleDelete = (idx: number) => {
    const next = terms.filter((_, i) => i !== idx).map((t, i) => ({ ...t, display_order: i + 1 }));
    onChange(next);
    if (onDirty) onDirty();
  };

  const handleMove = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= terms.length) return;
    const next = [...terms];
    const temp = next[idx];
    next[idx] = next[target];
    next[target] = temp;
    onChange(next.map((t, i) => ({ ...t, display_order: i + 1 })));
    if (onDirty) onDirty();
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl shadow-xs overflow-hidden">
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
        <div className="flex items-center gap-2.5">
          <FileText className="w-4 h-4 text-brand-600" />
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                Purchase Order Terms & Conditions
              </h3>
              <span className="px-2 py-0.5 text-[10px] font-bold bg-brand-50 text-brand-700 border border-brand-200 rounded">
                {terms.filter(t => t.is_active == 1 || t.is_active === true).length} of {terms.length} Active
              </span>
              {categoryName && (
                <span className="text-[11px] text-slate-400 font-normal">
                  (Category: <strong className="text-slate-600">{categoryName}</strong>)
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Contractual terms that will be printed on the official PO document. You can modify clauses specifically for this PO.
            </p>
          </div>
        </div>

        {!isReadOnly && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAddTerm}
              className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-brand-700 bg-brand-50 hover:bg-brand-100 border border-brand-200 rounded-lg transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Clause
            </button>
            <button
              type="button"
              onClick={() => setOpen(o => !o)}
              className="text-xs text-slate-400 hover:text-slate-600 px-2 py-1 cursor-pointer"
            >
              {open ? 'Collapse' : 'Expand'}
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="p-4 space-y-3">
          {terms.length === 0 ? (
            <div className="text-center py-6 border border-dashed border-slate-200 rounded-lg">
              <FileText className="w-8 h-8 text-slate-300 mx-auto mb-1" />
              <p className="text-xs text-slate-500 font-medium">No terms & conditions loaded for this category.</p>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={handleAddTerm}
                  className="mt-2 text-xs text-brand-600 hover:underline font-bold cursor-pointer"
                >
                  + Add a custom clause
                </button>
              )}
            </div>
          ) : (
            terms.map((term, idx) => (
              <div
                key={term.id || term.term_key || idx}
                className={`p-3 rounded-lg border transition-all ${
                  (term.is_active == 1 || term.is_active === true) ? 'bg-white border-slate-200 shadow-2xs' : 'bg-slate-50 border-slate-200 opacity-60'
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    {!isReadOnly && (
                      <input
                        type="checkbox"
                        checked={Boolean(term.is_active == 1 || term.is_active === true)}
                        onChange={e => handleUpdate(idx, 'is_active', e.target.checked ? 1 : 0)}
                        className="w-4 h-4 accent-brand-600 rounded cursor-pointer"
                        title={term.is_active ? 'Active on PO' : 'Disabled'}
                      />
                    )}
                    <span className="font-mono text-xs text-slate-400 font-bold px-1.5 py-0.5 bg-slate-100 rounded">
                      #{idx + 1}
                    </span>
                    {!isReadOnly ? (
                      <input
                        type="text"
                        value={term.title}
                        onChange={e => handleUpdate(idx, 'title', e.target.value)}
                        placeholder="Term Title (e.g. Payment Terms)"
                        className="flex-1 max-w-sm px-2.5 py-1 text-xs font-bold border border-slate-200 rounded focus:outline-none focus:border-brand-500 bg-white"
                      />
                    ) : (
                      <span className="font-bold text-xs text-slate-800">{term.title}</span>
                    )}
                  </div>

                  {!isReadOnly && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMove(idx, -1)}
                        className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded hover:bg-slate-100 cursor-pointer"
                        title="Move Up"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === terms.length - 1}
                        onClick={() => handleMove(idx, 1)}
                        className="p-1 text-slate-400 hover:text-slate-700 disabled:opacity-30 rounded hover:bg-slate-100 cursor-pointer"
                        title="Move Down"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(idx)}
                        className="p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 cursor-pointer"
                        title="Delete Clause"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {!isReadOnly ? (
                  <textarea
                    value={term.content}
                    onChange={e => handleUpdate(idx, 'content', e.target.value)}
                    rows={2}
                    placeholder="Enter contractual clause details..."
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded focus:outline-none focus:border-brand-500 text-slate-700 font-sans"
                  />
                ) : (
                  <p className="text-xs text-slate-600 whitespace-pre-wrap pl-6">{term.content}</p>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default function PurchaseOrders() {
  const navigate = useNavigate();
  const location = useLocation();
  const { id: routeId } = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const [pos, setPOs] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [productionOrders, setProductionOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewPO, setViewPO] = useState<PurchaseOrder | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [printPO, setPrintPO] = useState<PurchaseOrder | null>(null);
  const [templateData, setTemplateData] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Unordered BOM Items & Excluded Materials Tracking
  const [unorderedModalOpen, setUnorderedModalOpen] = useState(false);
  const [pendingUnorderedCount, setPendingUnorderedCount] = useState<number>(0);
  const [excludedMaterials, setExcludedMaterials] = useState<any[]>([]);
  const [editExcludedMaterials, setEditExcludedMaterials] = useState<any[]>([]);

  // Additional PO / Add Items State
  const [additionalPOModalOpen, setAdditionalPOModalOpen] = useState(false);
  const [additionalPOSupplierId, setAdditionalPOSupplierId] = useState<string>('');
  const [additionalPOCategoryId, setAdditionalPOCategoryId] = useState<string>('');
  const [additionalPODeliveryDate, setAdditionalPODeliveryDate] = useState<string>('');
  const [additionalPORemarks, setAdditionalPORemarks] = useState<string>('');
  const [additionalPOItems, setAdditionalPOItems] = useState<any[]>([]);
  const [loadingAdditionalMaterials, setLoadingAdditionalMaterials] = useState<boolean>(false);
  const [savingAdditionalPO, setSavingAdditionalPO] = useState<boolean>(false);
  const [additionalPOError, setAdditionalPOError] = useState<string>('');
  const [additionalPOTargetPO, setAdditionalPOTargetPO] = useState<PurchaseOrder | null>(null);

  // Approval state
  const [approveModalOpen, setApproveModalOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approvalSuccess, setApprovalSuccess] = useState('');
  const [approvalError, setApprovalError] = useState('');

  const canApprove = Boolean(
    user?.permissions?.includes('all') ||
    user?.permissions?.includes('po.approve') ||
    ['ADMIN', 'MANAGER', 'PURCHASE', 'PURCHASE_MGR', 'SYSTEM ADMINISTRATOR', 'OPERATIONS MANAGER'].includes(user?.role?.toUpperCase() || '') ||
    user?.role_name?.toUpperCase().includes('ADMIN') ||
    user?.role_name?.toUpperCase().includes('PURCHASE') ||
    user?.role_name?.toUpperCase().includes('MANAGER')
  );

  // Create form state
  const [form, setForm] = useState({ 
    supplier_id: '', 
    category_id: '', 
    production_order_id: '',
    po_date: new Date().toISOString().split('T')[0], 
    delivery_due_date: '', 
    remarks: '' 
  });
  
  const [items, setItems] = useState<any[]>([
    { order_no: 'ORD-001', item_description: '', quantity: 0, uom: 'KG', rate: 0, tax_percent: 5, taxable_amount: 0, tax_amount: 0, net_amount: 0 }
  ]);

  // Category Terms state for Create PO
  const [poTerms, setPoTerms] = useState<POTemplateTerm[]>([]);
  const [poTermsDirty, setPoTermsDirty] = useState(false);
  const [pendingCategoryId, setPendingCategoryId] = useState<string | null>(null);
  const [confirmCatChangeOpen, setConfirmCatChangeOpen] = useState(false);

  // Edit mode state (Task 2)
  const [editPO, setEditPO] = useState<PurchaseOrder | null>(null);
  const [editForm, setEditForm] = useState({ 
    supplier_id: '', 
    category_id: '', 
    production_order_id: '',
    po_date: new Date().toISOString().split('T')[0], 
    delivery_due_date: '', 
    remarks: '' 
  });
  const [editItems, setEditItems] = useState<any[]>([]);
  const [editPOTerms, setEditPOTerms] = useState<POTemplateTerm[]>([]);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [editCategoryFieldsLoading, setEditCategoryFieldsLoading] = useState(false);

  // Cancel PO state
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelPO, setCancelPO] = useState<PurchaseOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');

  // Reissue PO state
  const [reissueModalOpen, setReissueModalOpen] = useState(false);
  const [reissuePO, setReissuePO] = useState<PurchaseOrder | null>(null);
  const [reissuing, setReissuing] = useState(false);
  const [reissueError, setReissueError] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [poData, supData, catDataRaw, matData, tData, prodOrderData] = await Promise.all([
        api.getPurchaseOrders().catch(() => []),
        api.getSuppliers().catch(() => []),
        api.getCategories().catch(() => []),
        api.getMaterials().catch(() => []),
        api.getPOTemplateSettings().catch(() => null),
        api.getProductionOrders().catch(() => []),
      ]);
      setPOs((poData || []) as PurchaseOrder[]);
      setProductionOrders((prodOrderData || []) as any[]);
      const loadedSups = (supData || []) as Supplier[];
      setSuppliers(loadedSups);

      let loadedCats = (catDataRaw || []) as Category[];
      if ((!loadedCats || loadedCats.length === 0) && (tData as any)?.categories?.length) {
        loadedCats = (tData as any).categories;
      }
      setCategories(loadedCats);

      let loadedMats = (matData || []) as Material[];
      if (!loadedMats || loadedMats.length === 0) {
        loadedMats = [
          { id: 1, name: 'Cotton Fabric 100% Grey', code: 'MAT-FAB-001', category_id: 1, category_name: 'Fabric', uom: 'MTR', purchase_rate: 160, tax_percent: 5, current_stock: 500, min_stock_level: 100, status: 'active', spec: '40s Combed Cotton' },
          { id: 2, name: 'Cotton Satin 300TC', code: 'MAT-FAB-002', category_id: 1, category_name: 'Fabric', uom: 'MTR', purchase_rate: 295, tax_percent: 5, current_stock: 450, min_stock_level: 80, status: 'active', spec: '60s Satin Weave' },
          { id: 3, name: 'Linen Fabric Raw', code: 'MAT-FAB-003', category_id: 1, category_name: 'Fabric', uom: 'MTR', purchase_rate: 320, tax_percent: 5, current_stock: 200, min_stock_level: 50, status: 'active', spec: 'Pure Linen 180 GSM' },
          { id: 4, name: 'Canvas Heavy Fabric', code: 'MAT-FAB-004', category_id: 1, category_name: 'Fabric', uom: 'MTR', purchase_rate: 210, tax_percent: 5, current_stock: 300, min_stock_level: 60, status: 'active', spec: '10oz Duck Canvas' },
          { id: 5, name: 'Cotton Yarn 30s Cone', code: 'MAT-YRN-001', category_id: 1, category_name: 'Yarn', uom: 'CONE', purchase_rate: 240, tax_percent: 5, current_stock: 600, min_stock_level: 100, status: 'active', spec: '30s Carded Weaving Yarn' },
          { id: 6, name: 'Cotton Yarn 40s Cone', code: 'MAT-YRN-002', category_id: 1, category_name: 'Yarn', uom: 'CONE', purchase_rate: 280, tax_percent: 5, current_stock: 550, min_stock_level: 100, status: 'active', spec: '40s Combed Hosiery Yarn' },
          { id: 7, name: 'Sewing Thread 3 Ply', code: 'MAT-SEW-001', category_id: 8, category_name: 'Sewing', uom: 'CONE', purchase_rate: 65, tax_percent: 12, current_stock: 300, min_stock_level: 50, status: 'active', spec: 'Polyester Core Spun' },
          { id: 8, name: 'Overlock Thread', code: 'MAT-SEW-002', category_id: 8, category_name: 'Sewing', uom: 'CONE', purchase_rate: 55, tax_percent: 12, current_stock: 250, min_stock_level: 40, status: 'active', spec: 'Textured Polyester' },
          { id: 9, name: 'YKK Nylon Coil Zipper #5', code: 'MAT-ACC-001', category_id: 8, category_name: 'Accessory', uom: 'PCS', purchase_rate: 18.5, tax_percent: 18, current_stock: 1200, min_stock_level: 200, status: 'active', spec: '16 Inch Invisible Zipper' },
          { id: 10, name: 'Poly Horn Buttons 18L', code: 'MAT-ACC-002', category_id: 8, category_name: 'Accessory', uom: 'PCS', purchase_rate: 0.85, tax_percent: 12, current_stock: 5000, min_stock_level: 500, status: 'active', spec: '4-Hole Dyed To Match' },
          { id: 11, name: 'Polyester Fiber Fill', code: 'MAT-FIL-001', category_id: 5, category_name: 'Filling', uom: 'KG', purchase_rate: 115, tax_percent: 12, current_stock: 800, min_stock_level: 150, status: 'active', spec: 'Conjugated Siliconized Fiber' },
          { id: 12, name: 'Polyfill Microfiber', code: 'MAT-FIL-002', category_id: 5, category_name: 'Filling', uom: 'KG', purchase_rate: 145, tax_percent: 12, current_stock: 600, min_stock_level: 100, status: 'active', spec: '0.9D Super Soft Microfiber' },
          { id: 13, name: 'Woven Brand Main Label', code: 'MAT-PKG-001', category_id: 8, category_name: 'Labels', uom: 'PCS', purchase_rate: 2.2, tax_percent: 12, current_stock: 3000, min_stock_level: 500, status: 'active', spec: 'Damask High Density' },
          { id: 14, name: 'Wash Care Satin Label', code: 'MAT-PKG-002', category_id: 8, category_name: 'Labels', uom: 'PCS', purchase_rate: 1.5, tax_percent: 12, current_stock: 2500, min_stock_level: 500, status: 'active', spec: 'Printed Satin 30mm' },
        ];
      }
      setMaterials(loadedMats);
      if (tData) setTemplateData(tData);

      // Auto-prefill form with first supplier and first category if available
      setForm(prev => ({
        ...prev,
        supplier_id: prev.supplier_id || (loadedSups.length > 0 ? String(loadedSups[0].id) : ''),
        category_id: prev.category_id || (loadedCats.length > 0 ? String(loadedCats[0].id) : ''),
      }));

      // Fetch pending unordered BOM materials count
      api.getUnorderedItems().then((res: any) => {
        const list = Array.isArray(res) ? res : (res?.data || []);
        const pending = list.filter((it: any) => Number(it.remaining_unordered_quantity) > 0.001);
        setPendingUnorderedCount(pending.length);
      }).catch(() => {});
    } catch {
      setPOs([]);
      setSuppliers([]);
      setCategories([]);
      setMaterials([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  // Options for searchable selects
  const productionOrderOptions: SelectOption[] = useMemo(() => {
    return productionOrders.map((o: any) => ({
      value: String(o.id),
      label: `${o.order_number || `PO-${o.id}`}${o.title ? ` - ${o.title}` : ''}`,
      sublabel: `${o.customer_name ? `Customer: ${o.customer_name} | ` : ''}Status: ${o.status || 'Active'}${o.target_delivery_date ? ` | Due: ${o.target_delivery_date}` : ''}`.trim(),
      avatarUri: getBuyerAvatarDataUri(o),
    }));
  }, [productionOrders]);

  const supplierOptions: SelectOption[] = useMemo(() => {
    return suppliers.map(s => ({
      value: s.id,
      label: s.name,
      sublabel: s.phone ? `${s.phone}` : undefined,
    }));
  }, [suppliers]);

  const categoryOptions: SelectOption[] = useMemo(() => {
    return categories.map(c => ({
      value: c.id,
      label: c.name,
      sublabel: c.code || undefined,
    }));
  }, [categories]);

  // Split materials based on selected PO category
  const { matchingMaterials, otherMaterials } = useMemo(() => {
    if (!form.category_id || categories.length === 0 || materials.length === 0) {
      return { matchingMaterials: materials, otherMaterials: [] };
    }
    const selCat = categories.find(c => String(c.id) === String(form.category_id));
    if (!selCat) return { matchingMaterials: materials, otherMaterials: [] };
    const catName = (selCat.name || '').toLowerCase();

    const matching: Material[] = [];
    const others: Material[] = [];

    materials.forEach(m => {
      const mCat = (m.category_name || '').toLowerCase();
      let isMatch = false;

      if (catName.includes('weaving') && !catName.includes('process')) {
        isMatch = mCat.includes('fabric') || mCat.includes('yarn') || m.uom === 'MTR' || m.uom === 'KG' || m.uom === 'CONE';
      } else if (catName.includes('fabric') || catName.includes('weaving') || catName.includes('dyeing') || catName.includes('jiggar')) {
        isMatch = mCat.includes('fabric') || mCat.includes('yarn') || m.uom === 'MTR' || m.uom === 'KG';
      } else if (catName.includes('accessory') || catName.includes('trim')) {
        isMatch = mCat.includes('accessory') || mCat.includes('sewing') || mCat.includes('trim') || mCat.includes('label') || mCat.includes('pack');
      } else if (catName.includes('yarn')) {
        isMatch = mCat.includes('yarn') || m.uom === 'CONE';
      } else if (catName.includes('filling')) {
        isMatch = mCat.includes('filling') || mCat.includes('fiber');
      } else if (catName.includes('stitching') || catName.includes('stiching')) {
        isMatch = mCat.includes('fabric') || mCat.includes('sewing') || mCat.includes('accessory');
      }

      if (isMatch) {
        matching.push(m);
      } else {
        others.push(m);
      }
    });

    if (matching.length === 0) {
      return { matchingMaterials: materials, otherMaterials: [] };
    }

    return { matchingMaterials: matching, otherMaterials: others };
  }, [materials, form.category_id, categories]);

  // Material options for searchable dropdown in line items with prominent Material ID & Code
  const materialOptions: SelectOption[] = useMemo(() => {
    const list: SelectOption[] = [];
    matchingMaterials.forEach(m => {
      list.push({
        value: m.id,
        label: m.name,
        sublabel: `Material ID: #${m.id} | Code: ${m.code || '—'} | ${m.uom} | ₹${m.purchase_rate}${m.spec ? ` | ${m.spec}` : ''}`,
        group: otherMaterials.length > 0 ? 'Recommended for Category' : 'Materials Catalog',
      });
    });
    otherMaterials.forEach(m => {
      list.push({
        value: m.id,
        label: m.name,
        sublabel: `Material ID: #${m.id} | Code: ${m.code || '—'} | ${m.uom} | ₹${m.purchase_rate} | [${m.category_name || 'General'}]`,
        group: 'Other Materials',
      });
    });
    // Ensure any custom items currently in items or editItems are present in options
    [...items, ...editItems].forEach(it => {
      if (it.material_id && !list.some(opt => String(opt.value) === String(it.material_id))) {
        list.push({
          value: it.material_id,
          label: it.item_description || it.description || `Material #${it.material_id}`,
          sublabel: `Code: ${it.material_code || it.item_code || '—'} | ${it.uom || 'KG'}`,
          group: 'PO Materials',
        });
      }
    });
    return list;
  }, [matchingMaterials, otherMaterials, items, editItems]);

  const handleSelectMaterial = (idx: number, matId: string) => {
    if (!matId) {
      setItems(prev => {
        const next = [...prev];
        next[idx] = { 
          ...next[idx], 
          material_id: undefined,
          material_code: undefined,
          item_code: undefined,
          item_description: '',
          description: '',
          accessory_name: '',
        };
        return next;
      });
      return;
    }
    const selected = materials.find(m => String(m.id) === String(matId));
    if (!selected) return;

    setItems(prev => {
      const next = [...prev];
      const current = next[idx];
      const updated = calcItem({
        ...current,
        material_id: selected.id,
        material_code: selected.code,
        item_code: selected.code,
        code: selected.code,
        item_description: selected.name,
        description: selected.name,
        accessory_name: selected.name,
        uom: selected.uom || current.uom || 'KG',
        rate: Number(selected.purchase_rate) || 0,
        tax_percent: selected.tax_percent !== undefined ? Number(selected.tax_percent) : 5,
        spec: (selected as any).spec || current.spec || '',
      });
      next[idx] = updated;
      return next;
    });
  };

  const [categoryFieldsLoading, setCategoryFieldsLoading] = useState(false);

  // Fetch category fields directly from DB whenever category_id changes
  useEffect(() => {
    if (!form.category_id) return;
    const catId = Number(form.category_id);
    if (!catId || isNaN(catId)) return;

    let isMounted = true;
    setCategoryFieldsLoading(true);
    api.getCategory(catId)
      .then((catData: any) => {
        if (!isMounted || !catData) return;
        setCategories(prev => {
          const idx = prev.findIndex(c => c.id === catId);
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...catData };
            return next;
          }
          return [...prev, catData];
        });
      })
      .catch(err => {
        console.warn('Failed to fetch category fields from DB:', err);
      })
      .finally(() => {
        if (isMounted) setCategoryFieldsLoading(false);
      });

    return () => { isMounted = false; };
  }, [form.category_id]);

  // Load category fields for viewed PO dynamically from DB
  useEffect(() => {
    if (!viewPO || !viewPO.category_id) return;
    setApprovalError('');
    const catId = Number(viewPO.category_id);
    const existing = categories.find(c => c.id === catId);
    if (existing && existing.fields && existing.fields.length > 0) return;
    api.getCategory(catId)
      .then((catData: any) => {
        if (catData && catData.fields) {
          setCategories(prev => prev.map(c => c.id === catId ? { ...c, ...catData } : c));
        }
      })
      .catch(err => console.warn('Error loading view PO category fields:', err));
  }, [viewPO?.id, viewPO?.category_id]);

  // Ensure full PO line items and relationships are loaded for viewed PO
  useEffect(() => {
    if (!viewPO || (viewPO.items && viewPO.items.length > 0)) return;
    api.getPurchaseOrder(viewPO.id)
      .then((fullPO: any) => {
        if (fullPO && fullPO.items) {
          setViewPO(prev => prev ? ({ ...prev, ...fullPO }) : fullPO);
        }
      })
      .catch(err => console.warn('Error loading full PO details:', err));
  }, [viewPO?.id]);

  const refreshCategoryColumnsFromDB = async () => {
    if (!form.category_id) return;
    const catId = Number(form.category_id);
    if (!catId || isNaN(catId)) return;
    setCategoryFieldsLoading(true);
    try {
      const catData: any = await api.getCategory(catId);
      if (catData) {
        setCategories(prev => prev.map(c => c.id === catId ? { ...c, ...catData } : c));
      }
    } catch (e) {
      console.warn('Error refreshing category fields from DB:', e);
    } finally {
      setCategoryFieldsLoading(false);
    }
  };

  const selectedCategoryObj = useMemo(() => {
    return categories.find(c => String(c.id) === String(form.category_id)) || categories[0];
  }, [categories, form.category_id]);

  // Active category fields loaded 100% dynamically from the database (category_fields table)
  // Hidden fields: order_no is autogenerated in background and hidden in frontend
  const activeCategoryFields = useMemo(() => {
    let baseFields: any[] = [];
    if (selectedCategoryObj?.fields && Array.isArray(selectedCategoryObj.fields)) {
      baseFields = selectedCategoryObj.fields
        .filter((f: any) => f.is_visible !== false && f.is_visible !== 0 && f.is_visible !== '0' && f.field_name !== 'order_no' && f.field_name !== 'order_number');
    }
    const hasField = (name: string) => baseFields.some((f: any) => f.field_name === name);
    const extraFields: any[] = [];
    if (!hasField('size') && items.some((it: any) => it.size)) {
      extraFields.push({ field_name: 'size', field_label: 'Size', field_type: 'text', sort_order: 4.5 });
    }
    if (!hasField('model') && items.some((it: any) => it.model)) {
      extraFields.push({ field_name: 'model', field_label: 'Model', field_type: 'text', sort_order: 4.6 });
    }
    if (!hasField('length') && items.some((it: any) => it.length)) {
      extraFields.push({ field_name: 'length', field_label: 'Length', field_type: 'text', sort_order: 4.7 });
    }
    if (!hasField('thickness') && items.some((it: any) => it.thickness)) {
      extraFields.push({ field_name: 'thickness', field_label: 'Thickness', field_type: 'text', sort_order: 4.8 });
    }
    return [...baseFields, ...extraFields].sort((a: any, b: any) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  }, [selectedCategoryObj, items]);

  // Category object and dynamic fields for the viewed PO
  const viewCategoryObj = useMemo(() => {
    if (!viewPO) return null;
    return categories.find(c => String(c.id) === String(viewPO.category_id)) || null;
  }, [categories, viewPO]);

  const viewCategoryFields = useMemo(() => {
    let baseFields: any[] = [];
    if (viewCategoryObj?.fields && Array.isArray(viewCategoryObj.fields) && viewCategoryObj.fields.length > 0) {
      baseFields = viewCategoryObj.fields
        .filter((f: any) => f.is_visible !== false && f.is_visible !== 0 && f.is_visible !== '0' && f.field_name !== 'order_no' && f.field_name !== 'order_number');
    } else {
      // Fallback standard columns if category fields not loaded yet (order_no is autogenerated and hidden)
      baseFields = [
        { field_name: 's_no', field_label: 'S.No', field_type: 'number', sort_order: 1 },
        { field_name: 'item_description', field_label: 'Description', field_type: 'text', sort_order: 2 },
        { field_name: 'design', field_label: 'Design', field_type: 'text', sort_order: 3 },
        { field_name: 'size', field_label: 'Size', field_type: 'text', sort_order: 4 },
        { field_name: 'model', field_label: 'Model', field_type: 'text', sort_order: 5 },
        { field_name: 'length', field_label: 'Length', field_type: 'text', sort_order: 6 },
        { field_name: 'thickness', field_label: 'Thickness', field_type: 'text', sort_order: 7 },
        { field_name: 'color', field_label: 'Color', field_type: 'text', sort_order: 8 },
        { field_name: 'quantity', field_label: 'Qty', field_type: 'number', sort_order: 9 },
        { field_name: 'uom', field_label: 'UOM', field_type: 'select', sort_order: 10 },
        { field_name: 'rate', field_label: 'Rate', field_type: 'decimal', sort_order: 11 },
        { field_name: 'taxable_amount', field_label: 'Taxable Amount', field_type: 'calculated', sort_order: 12 },
        { field_name: 'tax_percent', field_label: 'TAX %', field_type: 'decimal', sort_order: 13 },
        { field_name: 'tax_amount', field_label: 'TAX Amount', field_type: 'calculated', sort_order: 14 },
        { field_name: 'net_amount', field_label: 'Net Amount', field_type: 'calculated', sort_order: 15 },
      ];
    }
    const hasField = (name: string) => baseFields.some((f: any) => f.field_name === name);
    const itms = viewPO?.items || [];
    const extraFields: any[] = [];
    if (!hasField('size') && itms.some((it: any) => it.size)) {
      extraFields.push({ field_name: 'size', field_label: 'Size', field_type: 'text', sort_order: 4.5 });
    }
    if (!hasField('model') && itms.some((it: any) => it.model)) {
      extraFields.push({ field_name: 'model', field_label: 'Model', field_type: 'text', sort_order: 4.6 });
    }
    if (!hasField('length') && itms.some((it: any) => it.length)) {
      extraFields.push({ field_name: 'length', field_label: 'Length', field_type: 'text', sort_order: 4.7 });
    }
    if (!hasField('thickness') && itms.some((it: any) => it.thickness)) {
      extraFields.push({ field_name: 'thickness', field_label: 'Thickness', field_type: 'text', sort_order: 4.8 });
    }
    return [...baseFields, ...extraFields].sort((a: any, b: any) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  }, [viewCategoryObj, viewPO]);

  // Calculated totals for viewed PO
  const viewTotals = useMemo(() => {
    if (!viewPO) return { taxable: 0, tax: 0, net: 0 };
    const itms = viewPO.items || [];
    if (itms.length > 0) {
      const taxable = itms.reduce((s, i: any) => s + (Number(i.taxable_amount) || (Number(i.quantity !== undefined ? i.quantity : (i.qty || 0)) * Number(i.rate || 0)) || 0), 0);
      const tax = itms.reduce((s, i: any) => {
        const lineTax = Number(i.tax_amount);
        if (!isNaN(lineTax) && lineTax > 0) return s + lineTax;
        const lineTaxable = Number(i.taxable_amount) || (Number(i.quantity !== undefined ? i.quantity : (i.qty || 0)) * Number(i.rate || 0));
        return s + (lineTaxable * (Number(i.tax_percent ?? 5) / 100));
      }, 0);
      const net = itms.reduce((s, i: any) => s + (Number(i.net_amount) || 0), 0) || (taxable + tax);
      return { taxable, tax, net };
    }
    return {
      taxable: Number(viewPO.subtotal || 0),
      tax: Number(viewPO.tax_amount || 0),
      net: Number(viewPO.net_amount || 0),
    };
  }, [viewPO]);

  // Handle PO Issuance (Draft -> Ordered)
  const additionalPOTotals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    additionalPOItems.forEach(it => {
      if (it.is_selected) {
        const q = Number(it.quantity) || 0;
        const r = Number(it.rate) || 0;
        const tPct = Number(it.tax_percent) || 5;
        const taxable = Math.round(q * r * 100) / 100;
        const taxAmt = Math.round(taxable * (tPct / 100) * 100) / 100;
        subtotal += taxable;
        tax += taxAmt;
      }
    });
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      tax: Math.round(tax * 100) / 100,
      net: Math.round((subtotal + tax) * 100) / 100,
      count: additionalPOItems.filter(it => it.is_selected).length,
    };
  }, [additionalPOItems]);

  const handleOpenAdditionalPO = async (po: PurchaseOrder) => {
    setAdditionalPOTargetPO(po);
    setAdditionalPOSupplierId(po.supplier_id ? String(po.supplier_id) : (suppliers[0]?.id ? String(suppliers[0].id) : ''));
    setAdditionalPOCategoryId(po.category_id ? String(po.category_id) : (categories[0]?.id ? String(categories[0].id) : ''));
    setAdditionalPODeliveryDate(po.delivery_due_date || new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0]);
    setAdditionalPORemarks(`Additional PO for Production Order ${po.production_order_number || po.production_order_id} (Related to PO ${po.po_number})`);
    setAdditionalPOError('');
    setAdditionalPOModalOpen(true);
    setLoadingAdditionalMaterials(true);

    try {
      const pOrdId = po.production_order_id;
      if (pOrdId) {
        const res: any = await api.getUnorderedItems(pOrdId);
        const list = Array.isArray(res) ? res : (res?.data || []);
        const mapped = list.map((it: any) => ({
          material_id: it.material_id,
          material_code: it.material_code,
          item_description: it.material_name,
          category_id: it.category_id,
          category_name: it.category_name,
          supplier_id: it.supplier_id,
          supplier_name: it.supplier_name,
          uom: it.uom || 'PCS',
          size: it.size,
          model: it.model,
          thickness: it.thickness,
          length: it.length,
          required_quantity: Number(it.required_quantity) || 0,
          previously_ordered_quantity: Number(it.previously_ordered_quantity) || 0,
          remaining_unordered_quantity: Number(it.remaining_unordered_quantity) || 0,
          quantity: Number(it.remaining_unordered_quantity) > 0 ? Number(it.remaining_unordered_quantity) : Number(it.required_quantity),
          rate: Number(it.unit_cost) || 0,
          tax_percent: 5,
          is_selected: Number(it.remaining_unordered_quantity) > 0.001,
        }));
        setAdditionalPOItems(mapped);
      } else {
        setAdditionalPOItems([]);
      }
    } catch (err: any) {
      setAdditionalPOError(err?.message || 'Failed to load materials for this production order');
    } finally {
      setLoadingAdditionalMaterials(false);
    }
  };

  const handleAddCustomAdditionalItem = () => {
    setAdditionalPOItems(prev => [
      ...prev,
      {
        material_id: null,
        material_code: '',
        item_description: '',
        uom: 'PCS',
        size: '',
        model: '',
        thickness: '',
        length: '',
        quantity: 1,
        rate: 0,
        tax_percent: 5,
        required_quantity: 0,
        previously_ordered_quantity: 0,
        remaining_unordered_quantity: 0,
        is_selected: true,
        is_custom: true,
      }
    ]);
  };

  const handleSaveAdditionalPO = async (status: 'Draft' | 'Ordered') => {
    if (!additionalPOTargetPO) return;
    const selected = additionalPOItems.filter(it => it.is_selected);
    if (selected.length === 0) {
      setAdditionalPOError('Please select at least one material to purchase.');
      return;
    }

    for (const it of selected) {
      const q = Number(it.quantity) || 0;
      if (q <= 0) {
        setAdditionalPOError(`Quantity for "${it.item_description || 'Material'}" must be greater than zero.`);
        return;
      }
    }

    if (!additionalPOSupplierId) {
      setAdditionalPOError('Please select a Supplier for the additional Purchase Order.');
      return;
    }
    if (!additionalPOCategoryId) {
      setAdditionalPOError('Please select a Purchase Category.');
      return;
    }

    setSavingAdditionalPO(true);
    setAdditionalPOError('');

    try {
      const itemsPayload = selected.map((it, idx) => {
        const qty = Number(it.quantity) || 0;
        const rate = Number(it.rate) || 0;
        const taxPct = Number(it.tax_percent) || 5;
        const taxable = Math.round(qty * rate * 100) / 100;
        const taxAmt = Math.round(taxable * (taxPct / 100) * 100) / 100;
        const net = Math.round((taxable + taxAmt) * 100) / 100;

        return {
          line_number: idx + 1,
          material_id: it.material_id || undefined,
          material_code: it.material_code || undefined,
          item_description: it.item_description,
          description: it.item_description,
          accessory_name: it.item_description,
          uom: it.uom || 'KG',
          size: it.size || undefined,
          model: it.model || undefined,
          thickness: it.thickness || undefined,
          length: it.length || undefined,
          quantity: qty,
          rate: rate,
          tax_percent: taxPct,
          taxable_amount: taxable,
          tax_amount: taxAmt,
          net_amount: net,
          order_no: additionalPOTargetPO.production_order_number || `ORD-${additionalPOTargetPO.production_order_id}`,
        };
      });

      const payload = {
        production_order_id: additionalPOTargetPO.production_order_id,
        production_order_number: additionalPOTargetPO.production_order_number,
        parent_po_id: additionalPOTargetPO.id,
        is_additional_po: true,
        allow_duplicate: true,
        supplier_id: Number(additionalPOSupplierId),
        category_id: Number(additionalPOCategoryId),
        delivery_due_date: additionalPODeliveryDate,
        remarks: additionalPORemarks,
        status: status,
        items: itemsPayload,
      };

      const res: any = await api.createPurchaseOrder(payload);
      const newPOId = res?.id || res?.data?.id;
      const newPONumber = res?.po_number || res?.data?.po_number || '';

      setAdditionalPOModalOpen(false);
      setApprovalSuccess(`Additional Purchase Order ${newPONumber} created successfully as ${status}! (Related to original PO: ${additionalPOTargetPO.po_number})`);
      
      await load();
      if (newPOId) {
        const fullNewPO: any = await api.getPurchaseOrder(newPOId);
        const loadedData = fullNewPO?.data || fullNewPO;
        setViewPO(loadedData);
        navigate(`/purchase/orders/${newPOId}`, { replace: true });
      }
    } catch (err: any) {
      setAdditionalPOError(err?.message || 'Failed to create additional Purchase Order');
    } finally {
      setSavingAdditionalPO(false);
    }
  };

  const handleIssuePO = async () => {
    if (!viewPO) return;
    setApproving(true);
    setApprovalError('');
    try {
      const res: any = await api.updatePurchaseOrderStatus(viewPO.id, 'Ordered');
      const updatedStatus = res?.data?.status || res?.status || 'Ordered';
      setViewPO(prev => prev ? ({ ...prev, status: updatedStatus, ordered_at: res?.data?.ordered_at || res?.ordered_at || prev.ordered_at }) : null);
      setApprovalSuccess(`Purchase Order ${viewPO.po_number} has been issued successfully as ${updatedStatus}!`);
      setApproveModalOpen(false);
      await load();
    } catch (err: unknown) {
      setApprovalError((err as Error).message || 'Failed to issue Purchase Order');
    } finally {
      setApproving(false);
    }
  };
  const handleApprovePO = handleIssuePO;

  const handleOpenCancelModal = (po: PurchaseOrder) => {
    setCancelPO(po);
    setCancelReason('');
    setCancelError('');
    setCancelModalOpen(true);
  };

  const handleConfirmCancel = async () => {
    if (!cancelPO) return;
    const trimmed = cancelReason.trim();
    if (!trimmed) {
      setCancelError('Please enter a required cancellation reason.');
      return;
    }
    setCancelling(true);
    setCancelError('');
    try {
      await api.cancelPurchaseOrder(cancelPO.id, trimmed);
      setApprovalSuccess(`Purchase Order ${cancelPO.po_number} has been cancelled successfully.`);
      setCancelModalOpen(false);
      await load();
      if (viewPO && viewPO.id === cancelPO.id) {
        const refreshed: any = await api.getPurchaseOrder(cancelPO.id);
        const data = refreshed?.data || refreshed;
        setViewPO(data);
      }
    } catch (err: unknown) {
      setCancelError((err as Error).message || 'Failed to cancel Purchase Order');
    } finally {
      setCancelling(false);
    }
  };

  const handleOpenReissueModal = (po: PurchaseOrder) => {
    setReissuePO(po);
    setReissueError('');
    setReissueModalOpen(true);
  };

  const handleConfirmReissue = async () => {
    if (!reissuePO) return;
    setReissuing(true);
    setReissueError('');
    try {
      // If we are currently in detailed edit view, save the pending edits first so the reissued PO reflects changes
      if (editPO && editPO.id === reissuePO.id) {
        const finalSupplierId = editForm.supplier_id || (suppliers.length > 0 ? String(suppliers[0].id) : '');
        const finalCategoryId = editForm.category_id || (categories.length > 0 ? String(categories[0].id) : '');
        const preparedEditItems = editItems.map((it, idx) => ({
          ...it,
          order_no: it.order_no || `ORD-${String(idx + 1).padStart(3, '0')}`,
        }));
        await api.updatePurchaseOrder(editPO.id, {
          supplier_id: finalSupplierId,
          category_id: finalCategoryId,
          production_order_id: editForm.production_order_id ? Number(editForm.production_order_id) : null,
          po_date: editForm.po_date,
          delivery_due_date: editForm.delivery_due_date,
          remarks: editForm.remarks,
          items: preparedEditItems,
          terms: editPOTerms,
        });
      }

      await api.reissuePurchaseOrder(reissuePO.id);
      setApprovalSuccess(`Purchase Order ${reissuePO.po_number} has been reissued successfully as Ordered!`);
      setReissueModalOpen(false);
      await load();
      if (viewPO && viewPO.id === reissuePO.id) {
        const refreshed: any = await api.getPurchaseOrder(reissuePO.id);
        const data = refreshed?.data || refreshed;
        setViewPO(data);
      }
      if (editPO && editPO.id === reissuePO.id) {
        setEditPO(null);
        if (location.state?.from) {
          navigate(location.state.from);
        } else if (editForm.production_order_id) {
          navigate(`/production/po/${editForm.production_order_id}`);
        } else {
          const refreshed: any = await api.getPurchaseOrder(reissuePO.id);
          const data = refreshed?.data || refreshed;
          setViewPO(data);
          navigate(`/purchase/orders/${reissuePO.id}`, { replace: true });
        }
      }
    } catch (err: unknown) {
      setReissueError((err as Error).message || 'Failed to reissue Purchase Order');
    } finally {
      setReissuing(false);
    }
  };

  const renderCancelModal = () => (
    <Modal
      open={cancelModalOpen}
      onClose={() => { if (!cancelling) setCancelModalOpen(false); }}
      title="Cancel Purchase Order"
      subtitle={cancelPO ? `PO: ${cancelPO.po_number}` : ''}
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button
            variant="secondary"
            disabled={cancelling}
            onClick={() => setCancelModalOpen(false)}
          >
            Go Back
          </Button>
          <Button
            variant="danger"
            loading={cancelling}
            icon={<Ban className="w-4 h-4" />}
            onClick={handleConfirmCancel}
            className="bg-rose-600 hover:bg-rose-700 text-white font-bold"
          >
            Cancel Purchase Order
          </Button>
        </div>
      }
    >
      <div className="space-y-3 py-2 text-xs text-slate-600">
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-950 leading-relaxed">
          <p className="font-semibold text-rose-950 mb-1">Confirm Purchase Order Cancellation</p>
          <p>
            Cancelling this PO will change its status from{' '}
            <strong className="text-emerald-800 font-semibold">{cancelPO?.status || 'Ordered'}</strong> to{' '}
            <strong className="text-rose-800 font-semibold">Cancelled</strong>.
          </p>
          <p className="mt-1 text-[11px] text-rose-700">
            It will be prevented from being treated as active for Material Receipts or Supplier Payments. Historical records and line items remain safely stored.
          </p>
        </div>

        {cancelError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 font-medium flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{cancelError}</span>
          </div>
        )}

        {cancelPO && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5 font-mono text-[11px]">
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">PO Number:</span>
              <span className="font-bold text-slate-800">{cancelPO.po_number}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Supplier:</span>
              <span className="text-slate-800 font-sans">{cancelPO.supplier_name || '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Current Status:</span>
              <span className="font-bold text-emerald-700 uppercase">{cancelPO.status}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Total Net Amount:</span>
              <span className="font-bold text-slate-800">{fmtCur(cancelPO.net_amount || 0)}</span>
            </div>
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1">
            Cancellation Reason <span className="text-red-500">*</span>
          </label>
          <textarea
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Enter a required cancellation reason (e.g. Specification changed by buyer, supplier price revision, incorrect quantities)..."
            rows={3}
            className="w-full text-xs p-2.5 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500 bg-white"
          />
        </div>
      </div>
    </Modal>
  );

  const renderReissueModal = () => (
    <Modal
      open={reissueModalOpen}
      onClose={() => { if (!reissuing) setReissueModalOpen(false); }}
      title="Reissue Purchase Order"
      subtitle={reissuePO ? `PO: ${reissuePO.po_number}` : ''}
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button
            variant="secondary"
            disabled={reissuing}
            onClick={() => setReissueModalOpen(false)}
          >
            Go Back
          </Button>
          <Button
            loading={reissuing}
            icon={<RotateCcw className="w-4 h-4" />}
            onClick={handleConfirmReissue}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
          >
            Confirm & Reissue PO
          </Button>
        </div>
      }
    >
      <div className="space-y-3 py-2 text-xs text-slate-600">
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-950 leading-relaxed">
          <p className="font-semibold text-emerald-950 mb-1">Confirm Reissuance</p>
          <p>
            Reissuing will validate the updated PO details and transition the status from{' '}
            <strong className="text-rose-800 font-semibold">Cancelled</strong> to{' '}
            <strong className="text-emerald-800 font-semibold">Ordered</strong>.
          </p>
          <p className="mt-1 text-[11px] text-emerald-700">
            Once reissued, this PO will immediately become active again for Material Receipts and Supplier Payments without creating duplicate PO numbers.
          </p>
        </div>

        {reissueError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 font-medium flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{reissueError}</span>
          </div>
        )}

        {reissuePO && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5 font-mono text-[11px]">
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">PO Number:</span>
              <span className="font-bold text-slate-800">{reissuePO.po_number}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Supplier:</span>
              <span className="text-slate-800 font-sans">{reissuePO.supplier_name || '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Item Count:</span>
              <span className="font-bold text-slate-800">{reissuePO.items?.length || 0} items</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500 font-sans">Updated Net Total:</span>
              <span className="font-bold text-emerald-700">{fmtCur(reissuePO.net_amount || 0)}</span>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );

  const createBlankItem = (targetIndex?: number) => {
    const idx = targetIndex !== undefined ? targetIndex : items.length;
    const row: Record<string, any> = {
      order_no: `ORD-${String(idx + 1).padStart(3, '0')}`,
      item_description: '',
      quantity: 0,
      uom: 'KG',
      rate: 0,
      tax_percent: 5,
      taxable_amount: 0,
      tax_amount: 0,
      net_amount: 0,
    };
    if (activeCategoryFields && activeCategoryFields.length > 0) {
      activeCategoryFields.forEach((f: any) => {
        if (f.default_value && row[f.field_name] === undefined) {
          row[f.field_name] = f.default_value;
        }
      });
    }
    return row;
  };

  const totals = {
    taxable: items.reduce((s, i) => s + (Number(i.taxable_amount) || 0), 0),
    tax: items.reduce((s, i) => s + (Number(i.tax_amount) || 0), 0),
    net: items.reduce((s, i) => s + (Number(i.net_amount) || 0), 0),
  };

  const handleItemChange = (idx: number, field: string, val: string | number | boolean) => {
    setItems(prev => {
      const next = [...prev];
      const updated: any = { ...next[idx], [field]: val };
      if (field === 'qty' || field === 'quantity') {
        updated.qty = Number(val) || 0;
        updated.quantity = Number(val) || 0;
      }
      if (field === 'description' || field === 'accessory_name') {
        updated.item_description = String(val);
        updated.accessory_name = String(val);
        updated.description = String(val);
      }
      next[idx] = calcItem(updated);
      return next;
    });
  };

  const handleCategoryChange = (newCatId: string) => {
    if (newCatId === form.category_id) return;
    if (poTermsDirty && poTerms.length > 0) {
      setPendingCategoryId(newCatId);
      setConfirmCatChangeOpen(true);
      return;
    }
    applyCategorySelection(newCatId);
  };

  const applyCategorySelection = (catId: string) => {
    setForm(f => ({ ...f, category_id: catId }));
    setPendingCategoryId(null);
    setConfirmCatChangeOpen(false);

    if (!catId) {
      setPoTerms([]);
      setPoTermsDirty(false);
      return;
    }

    const cat = categories.find(c => String(c.id) === String(catId));
    if (cat && cat.terms && cat.terms.length > 0) {
      const activeCatTerms = cat.terms
        .filter(t => t.is_active == 1 || t.is_active === true)
        .map((t, i) => ({ ...t, display_order: i + 1 }));
      setPoTerms(activeCatTerms);
      setPoTermsDirty(false);
    } else {
      api.getCategoryTerms(Number(catId))
        .then((terms: any) => {
          if (Array.isArray(terms) && terms.length > 0) {
            const activeCatTerms = terms
              .filter((t: any) => t.is_active == 1 || t.is_active === true)
              .map((t: any, i: number) => ({ ...t, display_order: i + 1 }));
            setPoTerms(activeCatTerms);
          } else {
            setPoTerms([]);
          }
          setPoTermsDirty(false);
        })
        .catch(() => {
          setPoTerms([]);
          setPoTermsDirty(false);
        });
    }
  };

  const handleOpenCreate = () => {
    const state = location.state as any;
    let initialCatId = '';
    if (state && (state.materials || state.production_order_id)) {
      initialCatId = state.category_id ? String(state.category_id) : (form.category_id || (categories.length > 0 ? String(categories[0].id) : ''));
      setForm(prev => ({
        ...prev,
        supplier_id: state.supplier_id ? String(state.supplier_id) : (prev.supplier_id || (suppliers.length > 0 ? String(suppliers[0].id) : '')),
        category_id: initialCatId,
        production_order_id: state.production_order_id ? String(state.production_order_id) : prev.production_order_id,
        delivery_due_date: state.target_delivery_date || prev.delivery_due_date || '',
        remarks: state.remarks || prev.remarks || '',
      }));

      if (Array.isArray(state.materials) && state.materials.length > 0) {
        const prefilled = state.materials.map((m: any, idx: number) => {
          const rawName = (m.item_description || m.name || m.description || '').replace(/\s*\[[A-Za-z0-9_-]+\]\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
          return calcItem({
            ...m,
            order_no: m.order_no || state.production_order_number || `ORD-${String(idx + 1).padStart(3, '0')}`,
            material_id: m.material_id,
            material_code: m.material_code,
            item_code: m.material_code,
            item_description: rawName,
            description: rawName,
            accessory_name: rawName,
            size: m.size || '',
            model: m.model || '',
            length: m.length || '',
            thickness: m.thickness || '',
            quantity: Number(m.quantity || m.total_required_qty) || 1,
            qty: Number(m.quantity || m.total_required_qty) || 1,
            uom: m.uom || 'KG',
            rate: Number(m.rate || m.unit_cost) || 0,
            tax_percent: Number(m.tax_percent) || 5,
          });
        });
        setItems(prefilled);
      }
    } else {
      initialCatId = form.category_id || (categories.length > 0 ? String(categories[0].id) : '');
      setForm(prev => ({
        ...prev,
        supplier_id: prev.supplier_id || (suppliers.length > 0 ? String(suppliers[0].id) : ''),
        category_id: initialCatId,
      }));
    }

    // Load category terms for the initial category
    if (initialCatId) {
      applyCategorySelection(initialCatId);
    } else {
      setPoTerms([]);
      setPoTermsDirty(false);
    }

    setError('');
    setCreateOpen(true);
  };

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('create') === 'true' || params.get('action') === 'create' || location.state?.materials) {
      handleOpenCreate();
    }
  }, [location.search, location.state, suppliers, categories]);

  const handleCreate = async (_status?: string) => {
    // Graceful resolution: if user didn't pick, auto-fallback to first available supplier / category
    const finalSupplierId = form.supplier_id || (suppliers.length > 0 ? String(suppliers[0].id) : '');
    const finalCategoryId = form.category_id || (categories.length > 0 ? String(categories[0].id) : '');

    if (!finalSupplierId && suppliers.length === 0) { 
      setError('Please add at least one supplier in Masters → Suppliers first.'); 
      return; 
    }
    if (!finalCategoryId && categories.length === 0) { 
      setError('Please add at least one PO category in Masters → Categories first.'); 
      return; 
    }
    if (items.length === 0 || !items[0].item_description) { 
      setError('Please enter at least one item description'); 
      return; 
    }
    setSaving(true); 
    setError('');
    try {
      const preparedItems = items.map((it, idx) => ({
        ...it,
        order_no: it.order_no || `ORD-${String(idx + 1).padStart(3, '0')}`,
      }));
      const isFromProductionPO = Boolean(
        location.state?.from || 
        location.state?.production_order_id || 
        form.production_order_id
      );
      const poStatus = _status || (isFromProductionPO ? 'Ordered' : 'Draft');
      const res = await api.createPurchaseOrder({
        ...form,
        supplier_id: finalSupplierId,
        category_id: finalCategoryId,
        production_order_id: form.production_order_id || null,
        status: poStatus,
        // An item deliberately returned by Unordered Materials Tracking must
        // create its own PO, even when supplier and category match an older PO.
        allow_duplicate: Boolean(location.state?.allow_duplicate || location.state?.is_additional_po),
        is_additional_po: Boolean(location.state?.is_additional_po),
        items: preparedItems,
        terms: poTerms,
        excluded_materials: excludedMaterials.length > 0 ? excludedMaterials : undefined,
      });
      const createdPO = (res as any)?.data || res;

      setCreateOpen(false);
      setExcludedMaterials([]);
      setPoTermsDirty(false);
      setForm({ 
        supplier_id: suppliers.length > 0 ? String(suppliers[0].id) : '', 
        category_id: categories.length > 0 ? String(categories[0].id) : '', 
        production_order_id: '',
        po_date: new Date().toISOString().split('T')[0], 
        delivery_due_date: '', 
        remarks: '' 
      });
      setItems([{ order_no: 'ORD-001', item_description: '', quantity: 0, uom: 'KG', rate: 0, tax_percent: 5, taxable_amount: 0, tax_amount: 0, net_amount: 0 }]);
      await load();

      if (location.state?.from) {
        navigate(location.state.from, {
          state: {
            successMessage: `Purchase Order ${createdPO?.po_number || ''} ${poStatus === 'Ordered' ? 'issued & locked' : 'saved as draft'} successfully!`
          }
        });
        return;
      }
      if (form.production_order_id) {
        navigate(`/production/po/${form.production_order_id}`, {
          state: {
            successMessage: `Purchase Order ${createdPO?.po_number || ''} ${poStatus === 'Ordered' ? 'issued & locked' : 'saved as draft'} successfully!`
          }
        });
        return;
      }
      if (createdPO?.id) {
        navigate(`/purchase/orders/${createdPO.id}`, {
          state: {
            successMessage: `Purchase Order ${createdPO?.po_number || ''} ${poStatus === 'Ordered' ? 'issued & locked' : 'saved as draft'} successfully!`
          }
        });
        return;
      }
      navigate('/purchase/orders', { replace: true });
    } catch (e: unknown) {
      setError((e as Error).message || 'Failed to create Purchase Order');
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  // EDIT PO LOGIC (TASK 2)
  // -------------------------------------------------------------------------
  // Dynamic category columns loader for editForm
  useEffect(() => {
    if (!editForm.category_id) return;
    const catId = Number(editForm.category_id);
    if (!catId || isNaN(catId)) return;
    const existing = categories.find(c => c.id === catId);
    if (existing && existing.fields && existing.fields.length > 0) return;

    let isMounted = true;
    setEditCategoryFieldsLoading(true);
    api.getCategory(catId)
      .then((catData: any) => {
        if (!isMounted || !catData) return;
        setCategories(prev => {
          const idx = prev.findIndex(c => c.id === catId);
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = { ...next[idx], ...catData };
            return next;
          }
          return [...prev, catData];
        });
      })
      .catch(err => {
        console.warn('Failed to fetch category fields for edit form:', err);
      })
      .finally(() => {
        if (isMounted) setEditCategoryFieldsLoading(false);
      });

    return () => { isMounted = false; };
  }, [editForm.category_id]);

  const editSelectedCategoryObj = useMemo(() => {
    return categories.find(c => String(c.id) === String(editForm.category_id)) || categories[0];
  }, [categories, editForm.category_id]);

  const editActiveCategoryFields = useMemo(() => {
    let baseFields: any[] = [];
    if (editSelectedCategoryObj?.fields && Array.isArray(editSelectedCategoryObj.fields)) {
      baseFields = editSelectedCategoryObj.fields
        .filter((f: any) => f.is_visible !== false && f.is_visible !== 0 && f.is_visible !== '0' && f.field_name !== 'order_no' && f.field_name !== 'order_number');
    }
    const hasField = (name: string) => baseFields.some((f: any) => f.field_name === name);
    const extraFields: any[] = [];
    if (!hasField('size') && editItems.some((it: any) => it.size)) {
      extraFields.push({ field_name: 'size', field_label: 'Size', field_type: 'text', sort_order: 4.5 });
    }
    if (!hasField('model') && editItems.some((it: any) => it.model)) {
      extraFields.push({ field_name: 'model', field_label: 'Model', field_type: 'text', sort_order: 4.6 });
    }
    if (!hasField('length') && editItems.some((it: any) => it.length)) {
      extraFields.push({ field_name: 'length', field_label: 'Length', field_type: 'text', sort_order: 4.7 });
    }
    if (!hasField('thickness') && editItems.some((it: any) => it.thickness)) {
      extraFields.push({ field_name: 'thickness', field_label: 'Thickness', field_type: 'text', sort_order: 4.8 });
    }
    return [...baseFields, ...extraFields].sort((a: any, b: any) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  }, [editSelectedCategoryObj, editItems]);

  const editTotals = useMemo(() => {
    const taxable = editItems.reduce((s, i) => s + (Number(i.taxable_amount) || 0), 0);
    const tax = editItems.reduce((s, i) => s + (Number(i.tax_amount) || 0), 0);
    const net = editItems.reduce((s, i) => s + (Number(i.net_amount) || 0), 0);
    return { taxable, tax, net };
  }, [editItems]);

  const handleEditItemChange = (idx: number, field: string, val: string | number | boolean) => {
    setEditItems(prev => {
      const next = [...prev];
      const updated: any = { ...next[idx], [field]: val };
      if (field === 'qty' || field === 'quantity') {
        updated.qty = Number(val) || 0;
        updated.quantity = Number(val) || 0;
      }
      if (field === 'description' || field === 'accessory_name') {
        updated.item_description = String(val);
        updated.accessory_name = String(val);
        updated.description = String(val);
      }
      next[idx] = calcItem(updated);
      return next;
    });
  };

  const handleSelectEditMaterial = (idx: number, matId: string | number) => {
    if (!matId) {
      setEditItems(prev => {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          material_id: undefined,
          material_code: undefined,
          item_code: undefined,
          item_description: '',
          description: '',
          accessory_name: '',
        };
        return next;
      });
      return;
    }
    const mat = materials.find(m => String(m.id) === String(matId));
    if (!mat) return;
    setEditItems(prev => {
      const next = [...prev];
      const current = next[idx] || {};
      const updated = {
        ...current,
        material_id: mat.id,
        material_code: mat.code,
        item_code: mat.code,
        code: mat.code,
        item_description: mat.name,
        description: mat.name,
        accessory_name: mat.name,
        uom: mat.uom || current.uom || 'KG',
        rate: mat.purchase_rate || current.rate || 0,
        tax_percent: mat.tax_percent !== undefined ? mat.tax_percent : (current.tax_percent ?? 5),
        spec: mat.spec || current.spec || '',
      };
      next[idx] = calcItem(updated);
      return next;
    });
  };

  const createBlankEditItem = (targetIndex?: number) => {
    const idx = targetIndex !== undefined ? targetIndex : editItems.length;
    const row: Record<string, any> = {
      order_no: `ORD-${String(idx + 1).padStart(3, '0')}`,
      item_description: '',
      quantity: 0,
      uom: 'KG',
      rate: 0,
      tax_percent: 5,
      taxable_amount: 0,
      tax_amount: 0,
      net_amount: 0,
    };
    if (editActiveCategoryFields && editActiveCategoryFields.length > 0) {
      editActiveCategoryFields.forEach((f: any) => {
        if (f.default_value && row[f.field_name] === undefined) {
          row[f.field_name] = f.default_value;
        }
      });
    }
    return row;
  };

  const refreshEditCategoryColumnsFromDB = async () => {
    if (!editForm.category_id) return;
    const catId = Number(editForm.category_id);
    if (!catId || isNaN(catId)) return;
    setEditCategoryFieldsLoading(true);
    try {
      const catData: any = await api.getCategory(catId);
      if (catData) {
        setCategories(prev => prev.map(c => c.id === catId ? { ...c, ...catData } : c));
      }
    } catch (e) {
      console.warn('Error refreshing category fields from DB:', e);
    } finally {
      setEditCategoryFieldsLoading(false);
    }
  };

  const handleOpenEdit = async (po: PurchaseOrder) => {
    const st = (po.status || '').toLowerCase();
    const canEdit = st === 'draft' || st === 'cancelled' || st === 'ordered';
    if (!canEdit) {
      alert(`Purchase Orders with status "${po.status}" cannot be edited.`);
      return;
    }
    setEditError('');
    setEditPO(po);
    setEditForm({
      supplier_id: String(po.supplier_id || ''),
      category_id: String(po.category_id || ''),
      production_order_id: String((po as any).production_order_id || ''),
      po_date: po.po_date || new Date().toISOString().split('T')[0],
      delivery_due_date: po.delivery_due_date || '',
      remarks: po.remarks || ''
    });

    let poItems = po.items || [];
    if (!poItems.length) {
      try {
        const fullPO: any = await api.getPurchaseOrder(po.id);
        if (fullPO && fullPO.items) {
          poItems = fullPO.items;
        }
      } catch (err) {
        console.warn('Failed to load full PO items for edit:', err);
      }
    }

    if (poItems.length > 0) {
      setEditItems(poItems.map((it: any, idx: number) => {
        let matId = it.material_id;
        if (!matId && (it.item_description || it.description)) {
          const dName = (it.item_description || it.description || '').trim().toLowerCase();
          const found = materials.find(m => (m.name || '').toLowerCase() === dName || (m.code && (m.code || '').toLowerCase() === dName));
          if (found) matId = found.id;
        }
        return calcItem({
          ...it,
          material_id: matId,
          order_no: it.order_no || `ORD-${String(idx + 1).padStart(3, '0')}`,
        });
      }));
    } else {
      setEditItems([
        { order_no: 'ORD-001', item_description: '', quantity: 0, uom: 'KG', rate: 0, tax_percent: 5, taxable_amount: 0, tax_amount: 0, net_amount: 0 }
      ]);
    }

    // Load saved terms snapshot belonging to this individual PO
    if (po.terms && Array.isArray(po.terms) && po.terms.length > 0) {
      setEditPOTerms(po.terms.map((t, i) => ({ ...t, display_order: t.display_order || (i + 1) })));
    } else {
      try {
        const fullPO: any = await api.getPurchaseOrder(po.id);
        if (fullPO && fullPO.terms && Array.isArray(fullPO.terms) && fullPO.terms.length > 0) {
          setEditPOTerms(fullPO.terms.map((t: any, i: number) => ({ ...t, display_order: t.display_order || (i + 1) })));
        } else {
          // Backward compatibility fallback
          const cat = categories.find(c => c.id === po.category_id);
          if (cat?.terms && cat.terms.length > 0) {
            setEditPOTerms(cat.terms.filter(t => t.is_active == 1).map((t, i) => ({ ...t, display_order: i + 1 })));
          } else {
            setEditPOTerms([]);
          }
        }
      } catch {
        setEditPOTerms([]);
      }
    }

    const catId = Number(po.category_id);
    if (catId) {
      const existing = categories.find(c => c.id === catId);
      if (!existing || !existing.fields || existing.fields.length === 0) {
        setEditCategoryFieldsLoading(true);
        api.getCategory(catId)
          .then((catData: any) => {
            if (catData && catData.fields) {
              setCategories(prev => prev.map(c => c.id === catId ? { ...c, ...catData } : c));
            }
          })
          .catch(e => console.warn('Error loading category fields for edit:', e))
          .finally(() => setEditCategoryFieldsLoading(false));
      }
    }

    setViewPO(null);
    setCreateOpen(false);
  };

  const handleSaveEdit = async () => {
    if (!editPO) return;
    const finalSupplierId = editForm.supplier_id || (suppliers.length > 0 ? String(suppliers[0].id) : '');
    const finalCategoryId = editForm.category_id || (categories.length > 0 ? String(categories[0].id) : '');

    if (!finalSupplierId && suppliers.length === 0) {
      setEditError('Please select a supplier.');
      return;
    }
    if (!finalCategoryId && categories.length === 0) {
      setEditError('Please select a category.');
      return;
    }
    if (editItems.length === 0 || !editItems[0].item_description) {
      setEditError('Please enter at least one item description');
      return;
    }

    setEditSaving(true);
    setEditError('');
    try {
      const preparedEditItems = editItems.map((it, idx) => ({
        ...it,
        order_no: it.order_no || `ORD-${String(idx + 1).padStart(3, '0')}`,
      }));
      await api.updatePurchaseOrder(editPO.id, {
        supplier_id: finalSupplierId,
        category_id: finalCategoryId,
        production_order_id: editForm.production_order_id ? Number(editForm.production_order_id) : null,
        po_date: editForm.po_date,
        delivery_due_date: editForm.delivery_due_date,
        remarks: editForm.remarks,
        items: preparedEditItems,
        terms: editPOTerms,
        excluded_materials: editExcludedMaterials.length > 0 ? editExcludedMaterials : undefined,
      });

      setEditExcludedMaterials([]);
      await load();
      if (viewPO && viewPO.id === editPO.id) {
        const refreshed: any = await api.getPurchaseOrder(editPO.id);
        const data = refreshed?.data || refreshed;
        setViewPO(data);
      }

      setApprovalSuccess(`Purchase Order ${editPO.po_number} updated successfully.`);
      if (location.state?.from) {
        navigate(location.state.from);
      } else if (editForm.production_order_id) {
        navigate(`/production/po/${editForm.production_order_id}`);
      } else {
        setEditPO(null);
        if (!viewPO) {
          navigate('/purchase/orders', { replace: true });
        }
      }
    } catch (e: unknown) {
      setEditError((e as Error).message || 'Failed to update Purchase Order');
    } finally {
      setEditSaving(false);
    }
  };

  // Persist a removed draft line immediately.  This keeps the PO detail,
  // category grouping and unordered-material ledger in agreement even if the
  // user leaves the edit screen without pressing the general Save button.
  const handleRemoveEditItem = async (idx: number) => {
    const removed = editItems[idx];
    if (!removed) return;

    if (editPO && removed.id) {
      setEditError('');
      try {
        await api.removePurchaseOrderItem(editPO.id, Number(removed.id));
        setEditItems(prev => prev.filter((_, itemIdx) => itemIdx !== idx));
        setEditExcludedMaterials(prev => prev.filter(item => item.id !== removed.id));
        await load();
      } catch (e: unknown) {
        setEditError((e as Error).message || 'Failed to remove this PO item.');
      }
      return;
    }

    // New, unsaved lines do not have a persisted audit record yet.
    setEditItems(prev => prev.filter((_, itemIdx) => itemIdx !== idx));
  };

  // Auto-open Edit or View based on URL route (/purchase/orders/:id/edit or :id) or query params (?edit=... / ?view=...)
  useEffect(() => {
    const isEditPath = location.pathname.endsWith('/edit') || location.pathname.includes('/edit');
    const editId = searchParams.get('edit') || (isEditPath ? routeId : null) || location.state?.editPOId;
    const viewId = searchParams.get('view') || (!isEditPath ? routeId : null) || location.state?.viewPOId;

    if (editId) {
      const numId = Number(editId);
      if (numId && (!editPO || editPO.id !== numId)) {
        api.getPurchaseOrder(numId)
          .then((res: any) => {
            const data = res?.data || res;
            if (data && data.id) {
              handleOpenEdit(data);
            }
          })
          .catch((err) => {
            console.warn('Failed to load PO for edit:', err);
          });
      }
    } else if (viewId) {
      const numId = Number(viewId);
      if (numId && (!viewPO || viewPO.id !== numId)) {
        api.getPurchaseOrder(numId)
          .then((res: any) => {
            const data = res?.data || res;
            if (data && data.id) {
              setViewPO(data);
            }
          })
          .catch((err) => {
            console.warn('Failed to load PO for view:', err);
          });
      }
    }

    if (location.state?.successMessage) {
      setApprovalSuccess(location.state.successMessage);
      window.history.replaceState({}, document.title);
    }
  }, [routeId, searchParams, location.pathname, location.state]);

  // PO List Columns with clear Status badges (Draft / Ordered) - fixed table layout, zero horizontal scroll
  const columns: Column<PurchaseOrder>[] = [
    { 
      key: 'po_number', 
      label: 'PO Number', 
      sortable: true, 
      width: '105px',
      render: (r: PurchaseOrder) => (
        <span className="font-semibold text-brand-700 hover:underline cursor-pointer font-mono text-xs whitespace-nowrap block truncate" onClick={() => setViewPO(r)} title={r.po_number}>
          {r.po_number}
        </span>
      ) 
    },
    { 
      key: 'supplier_name', 
      label: 'Supplier', 
      sortable: true,
      render: (r: PurchaseOrder) => (
        <span className="font-medium text-slate-800 truncate block text-xs" title={r.supplier_name}>
          {r.supplier_name}
        </span>
      )
    },
    { 
      key: 'category_name', 
      label: 'Category', 
      sortable: true, 
      width: '115px',
      render: (r: PurchaseOrder) => (
        <span className="text-slate-600 text-xs font-medium truncate block" title={r.category_name}>
          {r.category_name}
        </span>
      )
    },
    { 
      key: 'po_date', 
      label: 'PO Date', 
      sortable: true, 
      width: '85px',
      render: (r: PurchaseOrder) => <span className="text-slate-600 text-xs whitespace-nowrap block truncate">{r.po_date}</span>
    },
    { 
      key: 'delivery_due_date', 
      label: 'Delivery Due', 
      sortable: true, 
      width: '88px',
      render: (r: PurchaseOrder) => <span className="text-slate-500 whitespace-nowrap text-xs block truncate">{r.delivery_due_date || '—'}</span> 
    },
    {
      key: 'delivery_due_in',
      label: 'Delivery Due In',
      sortable: true,
      width: '105px',
      render: (r: PurchaseOrder) => <CountdownBadge info={getDeliveryCountdown(r.delivery_due_date)} />
    },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      width: '72px',
      align: 'center',
      render: (r: PurchaseOrder) => {
        const st = (r.status || '').toLowerCase();
        if (st === 'draft') {
          return (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
              Draft
            </span>
          );
        }
        if (st === 'cancelled') {
          return (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
              Cancelled
            </span>
          );
        }
        return (
          <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            Ordered
          </span>
        );
      }
    },
    {
      key: 'items_count',
      label: 'Items',
      width: '48px',
      align: 'center',
      render: (r: PurchaseOrder) => (
        <span className="text-xs bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded font-mono whitespace-nowrap">
          {r.items?.length || 0}
        </span>
      )
    },
    { 
      key: 'subtotal', 
      label: 'Taxable Amt', 
      sortable: true, 
      width: '88px',
      align: 'right',
      render: (r: PurchaseOrder) => <span className="font-mono text-slate-600 text-right block whitespace-nowrap text-xs truncate">{fmtCur(r.subtotal)}</span> 
    },
    { 
      key: 'tax_amount', 
      label: 'Tax Amt', 
      sortable: true, 
      width: '72px',
      align: 'right',
      render: (r: PurchaseOrder) => <span className="font-mono text-slate-600 text-right block whitespace-nowrap text-xs truncate">{fmtCur(r.tax_amount)}</span> 
    },
    { 
      key: 'net_amount', 
      label: 'Net Total', 
      sortable: true, 
      width: '88px',
      align: 'right',
      render: (r: PurchaseOrder) => <span className="font-mono font-bold text-slate-900 text-right block whitespace-nowrap text-xs truncate">{fmtCur(r.net_amount)}</span> 
    },
  ];

  // =========================================================================
  // FULL PAGE: CREATE PURCHASE ORDER VIEW
  // =========================================================================
  if (createOpen) {
    const isFromProductionPO = Boolean(
      location.state?.from || 
      location.state?.production_order_id || 
      form.production_order_id
    );

    const handleCancelOrBack = () => {
      if (location.state?.from) {
        navigate(location.state.from);
      } else if (form.production_order_id || location.state?.production_order_id) {
        navigate(`/production/po/${form.production_order_id || location.state?.production_order_id}`);
      } else {
        setCreateOpen(false);
        navigate('/purchase/orders', { replace: true });
      }
    };

    return (
      <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
        {/* Top Sticky Header */}
        <div className="bg-white border-b border-slate-200 px-3 sm:px-6 py-2.5 sm:py-3.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30 shadow-sm">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            <button
              onClick={handleCancelOrBack}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {isFromProductionPO ? 'Back to PO Stage' : 'Back to Orders'}
              </span>
              <span className="sm:hidden">Back</span>
            </button>
            <div className="h-5 w-px bg-slate-200 shrink-0 hidden sm:block" />
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-slate-800 leading-tight truncate">
                {isFromProductionPO ? 'Issue Purchase Order' : 'Create Purchase Order'}
              </h1>
              <p className="text-[10px] sm:text-[11px] text-slate-500 hidden sm:block">
                {isFromProductionPO
                  ? `Review materials and issue PO for Production Order ${location.state?.production_order_number || form.production_order_id || ''}`
                  : 'Full-page order creation with searchable dropdowns & material catalog'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <Button variant="secondary" size="xs" className="sm:text-xs" onClick={handleCancelOrBack}>
              Cancel
            </Button>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleCreate('Draft')}
              className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
              <span className="hidden sm:inline">Save as Draft</span>
              <span className="sm:hidden">Draft</span>
            </button>
            {isFromProductionPO ? (
              <Button
                loading={saving}
                size="sm"
                onClick={() => handleCreate('Ordered')}
                icon={<Send className="w-3.5 h-3.5" />}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
              >
                <span className="hidden sm:inline">Issue Purchase Order</span>
                <span className="sm:hidden">Issue PO</span>
              </Button>
            ) : (
              <Button loading={saving} size="sm" onClick={() => handleCreate('Draft')} icon={<Plus className="w-3.5 h-3.5" />}>
                <span className="hidden sm:inline">Create PO (Draft)</span>
                <span className="sm:hidden">Create</span>
              </Button>
            )}
          </div>
        </div>

        {/* Full Page Body */}
        <div className="max-w-7xl w-full mx-auto p-6 space-y-6">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
              {error}
            </div>
          )}

          {/* Section 1: Order Details */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Building2 className="w-4 h-4 text-brand-600" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">Order Header & Supplier</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <SearchableSelect
                label="Supplier"
                required
                value={form.supplier_id}
                onChange={val => setForm(f => ({ ...f, supplier_id: val }))}
                options={supplierOptions}
                placeholder="— Select Supplier with Search —"
                searchPlaceholder="Search supplier name or phone..."
              />

              <SearchableSelect
                label="PO Category"
                required
                value={form.category_id}
                onChange={val => handleCategoryChange(val)}
                options={categoryOptions}
                placeholder="— Select Category with Search —"
                searchPlaceholder="Search category..."
              />

              <SearchableSelect
                label="Production Order"
                value={form.production_order_id}
                onChange={val => setForm(f => ({ ...f, production_order_id: val }))}
                options={productionOrderOptions}
                placeholder="— Link to Production Order (Optional) —"
                searchPlaceholder="Search by order number or title..."
              />

              <FormField
                label="PO Date"
                type="date"
                required
                value={form.po_date}
                onChange={e => setForm(f => ({ ...f, po_date: e.target.value }))}
              />

              <FormField
                label="Delivery Due Date"
                type="date"
                value={form.delivery_due_date}
                onChange={e => setForm(f => ({ ...f, delivery_due_date: e.target.value }))}
              />
            </div>

            <div>
              <FormField
                as="textarea"
                label="Remarks / Terms & Notes"
                value={form.remarks}
                onChange={e => setForm(f => ({ ...f, remarks: e.target.value }))}
                placeholder="Enter any payment terms, transport notes or instructions..."
                rows={2}
              />
            </div>
          </div>

          {/* Section 2: Dynamic Category-Based Line Items Table */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-brand-600 shrink-0" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">PO Line Items</h2>
                    <span className="px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider bg-brand-50 text-brand-700 border border-brand-200 rounded">
                      {selectedCategoryObj?.name || 'Category'}: {activeCategoryFields.length} DB Columns Loaded
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Table columns and inputs are fetched dynamically from the database (<code>category_fields</code>) for: <strong className="text-slate-600">{selectedCategoryObj?.name || 'Selected Category'}</strong>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setItems(prev => [...prev, createBlankItem(prev.length)])}
                  className="flex items-center gap-1.5 text-xs bg-brand-600 hover:bg-brand-700 text-white px-3 py-1.5 rounded-lg font-medium shadow-sm transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Item Row
                </button>
              </div>
            </div>

            {activeCategoryFields.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 border-t border-slate-200">
                <FileSpreadsheet className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <h3 className="text-sm font-semibold text-slate-700">No Columns Configured in Database for this Category</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                  Category &quot;{selectedCategoryObj?.name || 'Selected'}&quot; has no fields registered in the <code>category_fields</code> table.
                </p>
                <div className="flex items-center justify-center gap-2 mt-4">
                  <button
                    type="button"
                    onClick={refreshCategoryColumnsFromDB}
                    disabled={categoryFieldsLoading}
                    className="flex items-center gap-1.5 text-xs bg-brand-600 hover:bg-brand-700 text-white px-3 py-1.5 rounded-lg font-medium shadow-sm"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${categoryFieldsLoading ? 'animate-spin' : ''}`} />
                    Re-fetch Columns from DB
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/masters/categories')}
                    className="flex items-center gap-1.5 text-xs bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-1.5 rounded-lg font-medium"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Configure in Masters → Categories
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse table-auto">
                  <thead>
                    <tr className="bg-slate-100/90 border-b border-slate-200 text-slate-700 font-bold">
                      {activeCategoryFields.map((f: any) => {
                        const isNum = f.field_type === 'number' || f.field_type === 'decimal' || f.field_name.includes('amount') || f.field_name.includes('rate') || f.field_name.includes('qty');
                        const isCenter = f.field_name === 's_no' || f.field_name === 'sl_no' || f.field_name === 'uom';
                        const colDim = getCategoryColumnWidth(f);
                        return (
                          <th
                            key={f.field_name}
                            style={{ width: colDim.width, minWidth: colDim.minWidth }}
                            className={`py-2 px-1.5 whitespace-nowrap ${isCenter ? 'text-center' : isNum ? 'text-right' : 'text-left'}`}
                          >
                            <div className={`flex items-center gap-1 ${isCenter ? 'justify-center' : isNum ? 'justify-end' : 'justify-start'}`}>
                              <span className="text-[10px] font-bold tracking-wider uppercase text-slate-700">{f.field_label}</span>
                              {f.is_required ? <span className="text-red-500 font-bold">*</span> : null}
                            </div>
                          </th>
                        );
                      })}
                      <th style={{ width: '40px', minWidth: '35px' }} className="py-2 px-1 text-center text-[10px] font-bold uppercase tracking-wider text-slate-700">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                  {items.map((it: any, idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                      {activeCategoryFields.map((f: any) => {
                        const key = f.field_name;
                        const colDim = getCategoryColumnWidth(f);

                        // 1. S.No
                        if (key === 's_no') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-center font-mono text-slate-400 font-bold text-xs">
                              {idx + 1}
                            </td>
                          );
                        }

                        // 2. Order No / Order No.
                        if (key === 'order_no') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.order_no || ''}
                                onChange={e => handleItemChange(idx, 'order_no', e.target.value)}
                                placeholder="Order #"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 3. Material ID / Material dedicated selector column
                        if (key === 'material_id' || key === 'material') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <SearchableSelect
                                value={it.material_id || ''}
                                onChange={val => handleSelectMaterial(idx, val)}
                                options={materialOptions}
                                placeholder="— Pick Material ID —"
                                searchPlaceholder="Search Material ID, Code (e.g. MAT-) or Name..."
                              />
                            </td>
                          );
                        }

                        // 3.1 Item Code / Material Code
                        if (key === 'item_code' || key === 'material_code' || key === 'code') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it[key] || it.material_code || it.item_code || it.code || ''}
                                onChange={e => handleItemChange(idx, key, e.target.value)}
                                placeholder="Code / ID"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 3.2 Description / Item Description / Accessory Name / Item Name (Single dropdown description only)
                        if (key === 'description' || key === 'item_description' || key === 'accessory_name' || key === 'item' || key === 'item_name') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <SearchableSelect
                                value={it.material_id || ''}
                                onChange={val => handleSelectMaterial(idx, val)}
                                options={materialOptions}
                                placeholder={`— Select ${f.field_label} —`}
                                searchPlaceholder="Search Material ID, Code or Name..."
                              />
                            </td>
                          );
                        }

                        // 4. Design
                        if (key === 'design') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.design || ''}
                                onChange={e => handleItemChange(idx, 'design', e.target.value)}
                                placeholder="Design"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5. Size
                        if (key === 'size') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.size || ''}
                                onChange={e => handleItemChange(idx, 'size', e.target.value)}
                                placeholder="Size"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5.1 Model
                        if (key === 'model') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.model || ''}
                                onChange={e => handleItemChange(idx, 'model', e.target.value)}
                                placeholder="Model"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5.2 Length
                        if (key === 'length') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.length || ''}
                                onChange={e => handleItemChange(idx, 'length', e.target.value)}
                                placeholder="Length"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5.3 Thickness
                        if (key === 'thickness') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.thickness || ''}
                                onChange={e => handleItemChange(idx, 'thickness', e.target.value)}
                                placeholder="Thickness"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 6. Color
                        if (key === 'color') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.color || ''}
                                onChange={e => handleItemChange(idx, 'color', e.target.value)}
                                placeholder="Color"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 7. Spec
                        if (key === 'spec') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.spec || ''}
                                onChange={e => handleItemChange(idx, 'spec', e.target.value)}
                                placeholder="Spec"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 8. Qty / Quantity
                        if (key === 'qty' || key === 'quantity') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it.quantity === 0 && !it.qty ? '' : (it.quantity ?? it.qty ?? '')}
                                onChange={e => handleItemChange(idx, 'quantity', e.target.value)}
                                placeholder="0"
                                min="0"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono font-bold bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 9. KGS / Weight
                        if (key === 'kgs' || key === 'weight') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it[key] ?? ''}
                                onChange={e => handleItemChange(idx, key, e.target.value)}
                                placeholder="0.00"
                                min="0"
                                step="0.01"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 10. UOM / Uom
                        if (key === 'uom') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <select
                                value={it.uom || 'MTR'}
                                onChange={e => handleItemChange(idx, 'uom', e.target.value)}
                                className="w-full h-7 px-1 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white font-medium shadow-sm"
                              >
                                {['MTR', 'KG', 'PCS', 'ROLL', 'CONE', 'SET', 'BOX', 'Gross'].map(u => (
                                  <option key={u} value={u}>{u}</option>
                                ))}
                              </select>
                            </td>
                          );
                        }

                        // 11. Rate
                        if (key === 'rate') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it.rate === 0 ? '' : it.rate}
                                onChange={e => handleItemChange(idx, 'rate', e.target.value)}
                                placeholder="0.00"
                                min="0"
                                step="0.01"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono font-semibold bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 12. Taxable Amount
                        if (key === 'taxable_amount') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-right font-mono text-slate-700 font-semibold whitespace-nowrap text-xs">
                              {fmtCur(it.taxable_amount || 0)}
                            </td>
                          );
                        }

                        // 13. TAX %
                        if (key === 'tax_percent') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it.tax_percent ?? 5}
                                onChange={e => handleItemChange(idx, 'tax_percent', e.target.value)}
                                min="0"
                                max="100"
                                step="0.5"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 14. TAX Amount
                        if (key === 'tax_amount') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-right font-mono text-slate-600 whitespace-nowrap text-xs">
                              {fmtCur(it.tax_amount || 0)}
                            </td>
                          );
                        }

                        // 15. Net Amount
                        if (key === 'net_amount') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap text-xs">
                              {fmtCur(it.net_amount || 0)}
                            </td>
                          );
                        }

                        // Fallback for any other custom column added online in DB or Masters
                        return (
                          <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                            {f.field_type === 'number' || f.field_type === 'decimal' ? (
                              <input
                                type="number"
                                step={f.field_type === 'decimal' ? '0.01' : '1'}
                                value={it[key] ?? ''}
                                onChange={e => handleItemChange(idx, key, e.target.value)}
                                placeholder={f.field_label}
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono bg-white shadow-sm"
                              />
                            ) : f.field_type === 'date' ? (
                              <input
                                type="date"
                                value={it[key] || ''}
                                onChange={e => handleItemChange(idx, key, e.target.value)}
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            ) : f.field_type === 'checkbox' ? (
                              <div className="flex justify-center items-center h-7">
                                <input
                                  type="checkbox"
                                  checked={!!it[key]}
                                  onChange={e => handleItemChange(idx, key, e.target.checked)}
                                  className="w-4 h-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500"
                                />
                              </div>
                            ) : (
                              <input
                                type="text"
                                value={it[key] || ''}
                                onChange={e => handleItemChange(idx, key, e.target.value)}
                                placeholder={f.field_label}
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm font-medium"
                              />
                            )}
                          </td>
                        );
                      })}

                      {/* Delete */}
                      <td style={{ width: '40px', minWidth: '35px' }} className="py-1.5 px-1 text-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const removed = items[idx];
                              if (removed && form.production_order_id) {
                                setExcludedMaterials(prev => [...prev, removed]);
                              }
                              setItems(prev => prev.filter((_, i) => i !== idx));
                            }}
                            className="p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors"
                            title="Remove line item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t-2 border-slate-200">
                  {(() => {
                    const taxableColIdx = activeCategoryFields.findIndex((f: any) => f.field_name === 'taxable_amount');
                    const hasTaxPct = activeCategoryFields.some((f: any) => f.field_name === 'tax_percent');
                    const hasTaxAmt = activeCategoryFields.some((f: any) => f.field_name === 'tax_amount');
                    const hasNetAmt = activeCategoryFields.some((f: any) => f.field_name === 'net_amount');
                    const leadSpan = taxableColIdx !== -1 ? taxableColIdx : Math.max(1, activeCategoryFields.length - (hasNetAmt ? 1 : 0));
                    return (
                      <tr className="font-semibold text-slate-700">
                        <td colSpan={leadSpan} className="py-2.5 px-3 text-right uppercase tracking-wider text-[11px] text-slate-500 font-bold">
                          Calculated Order Totals:
                        </td>
                        {taxableColIdx !== -1 && (
                          <td className="py-2.5 px-2 text-right font-mono text-slate-800 text-xs font-bold whitespace-nowrap">
                            {fmtCur(totals.taxable)}
                          </td>
                        )}
                        {hasTaxPct && <td />}
                        {hasTaxAmt && (
                          <td className="py-2.5 px-2 text-right font-mono text-slate-600 font-bold whitespace-nowrap text-xs">
                            {fmtCur(totals.tax)}
                          </td>
                        )}
                        {hasNetAmt && (
                          <td className="py-2.5 px-2 text-right font-mono font-bold text-brand-700 text-sm whitespace-nowrap">
                            {fmtCur(totals.net)}
                          </td>
                        )}
                        <td />
                      </tr>
                    );
                  })()}
                </tfoot>
              </table>
            </div>
            )}
          </div>

          {/* Category Terms & Conditions Editor */}
          <POTermsEditor
            terms={poTerms}
            onChange={setPoTerms}
            onDirty={() => setPoTermsDirty(true)}
            categoryName={selectedCategoryObj?.name}
          />

          {/* Section 3: Bottom Summary & Submit Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5 bg-white border border-slate-200 rounded-xl shadow-sm">
            <div className="text-xs text-slate-500">
              Total {items.length} item line{items.length !== 1 ? 's' : ''} • Tax Amount: <span className="font-mono font-semibold text-slate-700">{fmtCur(totals.tax)}</span>
            </div>

            <div className="flex items-center gap-3">
              <Button variant="secondary" onClick={handleCancelOrBack}>
                Cancel
              </Button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleCreate('Draft')}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg transition-colors disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-amber-700" />
                Save as Draft
              </button>
              <Button
                loading={saving}
                onClick={() => handleCreate('Ordered')}
                icon={<Send className="w-4 h-4" />}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
              >
                Issue Purchase Order ({fmtCur(totals.net)})
              </Button>
            </div>
          </div>
        </div>

        {/* Category Change Warning Modal */}
        <Modal
          open={confirmCatChangeOpen}
          onClose={() => {
            setConfirmCatChangeOpen(false);
            setPendingCategoryId(null);
          }}
          title="Replace Custom Terms & Conditions?"
        >
          <div className="space-y-4">
            <div className="p-3 bg-amber-50 text-amber-800 text-xs rounded-lg border border-amber-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">You have modified the Terms & Conditions for the current category.</p>
                <p className="mt-1 text-amber-700">
                  Switching category will discard your custom terms and automatically load the default terms configured for the newly selected category.
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600">
              Are you sure you want to proceed and switch category to <strong className="text-slate-800">{categories.find(c => String(c.id) === String(pendingCategoryId))?.name || 'the new category'}</strong>?
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <Button
                variant="secondary"
                onClick={() => {
                  setConfirmCatChangeOpen(false);
                  setPendingCategoryId(null);
                }}
              >
                Cancel (Keep Current Terms)
              </Button>
              <Button
                className="bg-amber-600 hover:bg-amber-700 text-white font-bold"
                onClick={() => {
                  if (pendingCategoryId) {
                    applyCategorySelection(pendingCategoryId);
                  }
                }}
              >
                Confirm & Replace Terms
              </Button>
            </div>
          </div>
        </Modal>
      </div>
    );
  }

  // =========================================================================
  // FULL PAGE: EDIT PURCHASE ORDER VIEW (TASK 2)
  // =========================================================================
  if (editPO) {
    return (
      <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
        {/* Top Sticky Header */}
        <div className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between sticky top-0 z-30 shadow-sm">
          <div className="flex items-center gap-4">
            <button
              onClick={() => {
                if (location.state?.from) {
                  navigate(location.state.from);
                } else if (editForm.production_order_id) {
                  navigate(`/production/po/${editForm.production_order_id}`);
                } else {
                  setEditPO(null);
                  navigate('/purchase/orders', { replace: true });
                }
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {location.state?.from || editForm.production_order_id ? 'Back to PO Stage' : 'Cancel & Back to Orders'}
            </button>
            <div className="h-5 w-px bg-slate-200" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold text-slate-800 leading-tight">
                  {(editPO.status || '').toLowerCase() === 'cancelled'
                    ? `Edit Cancelled PO: ${editPO.po_number}`
                    : `Edit Purchase Order: ${editPO.po_number}`}
                </h1>
                {(editPO.status || '').toLowerCase() === 'cancelled' ? (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
                    Cancelled (Editable)
                  </span>
                ) : (editPO.status || '').toLowerCase() === 'ordered' ? (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                    Ordered (Editable)
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                    Draft (Editable)
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                {(editPO.status || '').toLowerCase() === 'cancelled'
                  ? 'Update fields of this cancelled PO. Status remains Cancelled until you explicitly reissue it.'
                  : 'Edit supplier, category, dates, remarks, and line items • PO number is preserved'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                if (location.state?.from) {
                  navigate(location.state.from);
                } else if (editForm.production_order_id) {
                  navigate(`/production/po/${editForm.production_order_id}`);
                } else {
                  setEditPO(null);
                  navigate('/purchase/orders', { replace: true });
                }
              }}
            >
              Cancel
            </Button>
            <Button loading={editSaving} onClick={handleSaveEdit} icon={<Save className="w-4 h-4" />}>
              Save Changes ({fmtCur(editTotals.net)})
            </Button>
            {(editPO.status || '').toLowerCase() === 'cancelled' && (
              <Button
                variant="primary"
                onClick={() => handleOpenReissueModal(editPO)}
                icon={<RotateCcw className="w-4 h-4" />}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs"
                title="Save changes and reissue this Purchase Order as Ordered"
              >
                Reissue PO
              </Button>
            )}
          </div>
        </div>

        {/* Full Page Body */}
        <div className="max-w-7xl w-full mx-auto p-6 space-y-6">
          {editError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium flex items-center justify-between shadow-sm">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{editError}</span>
              </div>
              <button
                onClick={() => setEditError('')}
                className="text-xs text-red-600 hover:text-red-800 font-bold px-2 py-0.5"
              >
                ✕
              </button>
            </div>
          )}

          {/* Section 1: Order Header & Supplier */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Building2 className="w-4 h-4 text-brand-600" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">Order Header & Supplier</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-slate-600">PO Number (Locked)</label>
                <div className="w-full min-h-[34px] px-2.5 py-1.5 text-xs bg-slate-100 border border-slate-200 rounded-md text-slate-800 font-mono font-bold flex items-center gap-1.5 cursor-not-allowed">
                  <Lock className="w-3 h-3 text-slate-400" />
                  {editPO.po_number}
                </div>
              </div>

              <SearchableSelect
                label="Supplier"
                required
                value={editForm.supplier_id}
                onChange={val => setEditForm(f => ({ ...f, supplier_id: val }))}
                options={supplierOptions}
                placeholder="— Select Supplier —"
                searchPlaceholder="Search supplier name or phone..."
              />

              <SearchableSelect
                label="PO Category"
                required
                value={editForm.category_id}
                onChange={val => setEditForm(f => ({ ...f, category_id: val }))}
                options={categoryOptions}
                placeholder="— Select Category —"
                searchPlaceholder="Search category..."
              />

              <SearchableSelect
                label="Production Order"
                value={editForm.production_order_id}
                onChange={val => setEditForm(f => ({ ...f, production_order_id: val }))}
                options={productionOrderOptions}
                placeholder="— Link to Production Order —"
                searchPlaceholder="Search by order number or title..."
              />

              <FormField
                label="PO Date"
                type="date"
                required
                value={editForm.po_date}
                onChange={e => setEditForm(f => ({ ...f, po_date: e.target.value }))}
              />

              <FormField
                label="Delivery Due Date"
                type="date"
                value={editForm.delivery_due_date}
                onChange={e => setEditForm(f => ({ ...f, delivery_due_date: e.target.value }))}
              />
            </div>

            <div>
              <FormField
                as="textarea"
                label="Remarks / Terms & Notes"
                value={editForm.remarks}
                onChange={e => setEditForm(f => ({ ...f, remarks: e.target.value }))}
                placeholder="Enter any payment terms, transport notes or instructions..."
                rows={2}
              />
            </div>
          </div>

          {/* Section 2: Dynamic Category-Based Line Items Table */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-brand-600 shrink-0" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">PO Line Items</h2>
                    <span className="px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider bg-brand-50 text-brand-700 border border-brand-200 rounded">
                      {editSelectedCategoryObj?.name || 'Category'}: {editActiveCategoryFields.length} DB Columns Loaded
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Table columns and inputs are fetched dynamically from the database (<code>category_fields</code>) for: <strong className="text-slate-600">{editSelectedCategoryObj?.name || 'Selected Category'}</strong>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setEditItems(prev => [...prev, createBlankEditItem(prev.length)])}
                  className="flex items-center gap-1.5 text-xs bg-brand-600 hover:bg-brand-700 text-white px-3 py-1.5 rounded-lg font-medium shadow-sm transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Item Row
                </button>
              </div>
            </div>

            {editActiveCategoryFields.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 border-t border-slate-200">
                <FileSpreadsheet className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <h3 className="text-sm font-semibold text-slate-700">No Columns Configured in Database for this Category</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                  Category &quot;{editSelectedCategoryObj?.name || 'Selected'}&quot; has no fields registered in the <code>category_fields</code> table.
                </p>
                <div className="flex items-center justify-center gap-2 mt-4">
                  <button
                    type="button"
                    onClick={refreshEditCategoryColumnsFromDB}
                    disabled={editCategoryFieldsLoading}
                    className="flex items-center gap-1.5 text-xs bg-brand-600 hover:bg-brand-700 text-white px-3 py-1.5 rounded-lg font-medium shadow-sm"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${editCategoryFieldsLoading ? 'animate-spin' : ''}`} />
                    Re-fetch Columns from DB
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse table-auto">
                  <thead>
                    <tr className="bg-slate-100/90 border-b border-slate-200 text-slate-700 font-bold">
                      {editActiveCategoryFields.map((f: any) => {
                        const isNum = f.field_type === 'number' || f.field_type === 'decimal' || f.field_name.includes('amount') || f.field_name.includes('rate') || f.field_name.includes('qty');
                        const isCenter = f.field_name === 's_no' || f.field_name === 'sl_no' || f.field_name === 'uom';
                        const colDim = getCategoryColumnWidth(f);
                        return (
                          <th
                            key={f.field_name}
                            style={{ width: colDim.width, minWidth: colDim.minWidth }}
                            className={`py-2 px-1.5 whitespace-nowrap ${isCenter ? 'text-center' : isNum ? 'text-right' : 'text-left'}`}
                          >
                            <div className={`flex items-center gap-1 ${isCenter ? 'justify-center' : isNum ? 'justify-end' : 'justify-start'}`}>
                              <span className="text-[10px] font-bold tracking-wider uppercase text-slate-700">{f.field_label}</span>
                              {f.is_required ? <span className="text-red-500 font-bold">*</span> : null}
                            </div>
                          </th>
                        );
                      })}
                      <th style={{ width: '40px', minWidth: '35px' }} className="py-2 px-1 text-center text-[10px] font-bold uppercase tracking-wider text-slate-700">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                  {editItems.map((it: any, idx: number) => (
                    <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                      {editActiveCategoryFields.map((f: any) => {
                        const key = f.field_name;
                        const colDim = getCategoryColumnWidth(f);

                        // 1. S.No
                        if (key === 's_no') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-center font-mono text-slate-400 font-bold text-xs">
                              {idx + 1}
                            </td>
                          );
                        }

                        // 2. Order No
                        if (key === 'order_no') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.order_no || ''}
                                onChange={e => handleEditItemChange(idx, 'order_no', e.target.value)}
                                placeholder="Order #"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 3. Material ID
                        if (key === 'material_id' || key === 'material') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <SearchableSelect
                                value={it.material_id || ''}
                                onChange={val => handleSelectEditMaterial(idx, val)}
                                options={materialOptions}
                                placeholder="— Pick Material ID —"
                                searchPlaceholder="Search Material ID, Code or Name..."
                              />
                            </td>
                          );
                        }

                        // 3.1 Item Code / Material Code
                        if (key === 'item_code' || key === 'material_code' || key === 'code') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it[key] || it.material_code || it.item_code || it.code || ''}
                                onChange={e => handleEditItemChange(idx, key, e.target.value)}
                                placeholder="Code / ID"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 3.2 Description / Item Description / Accessory Name (Single dropdown description only)
                        if (key === 'description' || key === 'item_description' || key === 'accessory_name' || key === 'item' || key === 'item_name') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <SearchableSelect
                                value={it.material_id || ''}
                                onChange={val => handleSelectEditMaterial(idx, val)}
                                options={materialOptions}
                                placeholder={`— Select ${f.field_label} —`}
                                searchPlaceholder="Search Material ID, Code or Name..."
                              />
                            </td>
                          );
                        }

                        // 4. Design
                        if (key === 'design') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.design || ''}
                                onChange={e => handleEditItemChange(idx, 'design', e.target.value)}
                                placeholder="Design"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5. Size
                        if (key === 'size') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.size || ''}
                                onChange={e => handleEditItemChange(idx, 'size', e.target.value)}
                                placeholder="Size"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5.1 Model
                        if (key === 'model') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.model || ''}
                                onChange={e => handleEditItemChange(idx, 'model', e.target.value)}
                                placeholder="Model"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5.2 Length
                        if (key === 'length') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.length || ''}
                                onChange={e => handleEditItemChange(idx, 'length', e.target.value)}
                                placeholder="Length"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 5.3 Thickness
                        if (key === 'thickness') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.thickness || ''}
                                onChange={e => handleEditItemChange(idx, 'thickness', e.target.value)}
                                placeholder="Thickness"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 6. Color
                        if (key === 'color') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.color || ''}
                                onChange={e => handleEditItemChange(idx, 'color', e.target.value)}
                                placeholder="Color"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 7. Spec
                        if (key === 'spec') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="text"
                                value={it.spec || ''}
                                onChange={e => handleEditItemChange(idx, 'spec', e.target.value)}
                                placeholder="Spec"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 8. Qty / Quantity
                        if (key === 'qty' || key === 'quantity') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it.quantity === 0 && !it.qty ? '' : (it.quantity ?? it.qty ?? '')}
                                onChange={e => handleEditItemChange(idx, 'quantity', e.target.value)}
                                placeholder="0"
                                min="0"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono font-bold bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 9. KGS / Weight
                        if (key === 'kgs' || key === 'weight') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it[key] ?? ''}
                                onChange={e => handleEditItemChange(idx, key, e.target.value)}
                                placeholder="0.00"
                                min="0"
                                step="0.01"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 10. UOM
                        if (key === 'uom') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <select
                                value={it.uom || 'MTR'}
                                onChange={e => handleEditItemChange(idx, 'uom', e.target.value)}
                                className="w-full h-7 px-1 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white font-medium shadow-sm"
                              >
                                {['MTR', 'KG', 'PCS', 'ROLL', 'CONE', 'SET', 'BOX', 'Gross'].map(u => (
                                  <option key={u} value={u}>{u}</option>
                                ))}
                              </select>
                            </td>
                          );
                        }

                        // 11. Rate
                        if (key === 'rate') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it.rate === 0 ? '' : it.rate}
                                onChange={e => handleEditItemChange(idx, 'rate', e.target.value)}
                                placeholder="0.00"
                                min="0"
                                step="0.01"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono font-semibold bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 12. Taxable Amount
                        if (key === 'taxable_amount') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-right font-mono text-slate-700 font-semibold whitespace-nowrap text-xs">
                              {fmtCur(it.taxable_amount || 0)}
                            </td>
                          );
                        }

                        // 13. TAX %
                        if (key === 'tax_percent') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                              <input
                                type="number"
                                value={it.tax_percent ?? 5}
                                onChange={e => handleEditItemChange(idx, 'tax_percent', e.target.value)}
                                min="0"
                                max="100"
                                step="0.5"
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono bg-white shadow-sm"
                              />
                            </td>
                          );
                        }

                        // 14. TAX Amount
                        if (key === 'tax_amount') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-right font-mono text-slate-600 whitespace-nowrap text-xs">
                              {fmtCur(it.tax_amount || 0)}
                            </td>
                          );
                        }

                        // 15. Net Amount
                        if (key === 'net_amount') {
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5 text-right font-mono font-bold text-slate-900 whitespace-nowrap text-xs">
                              {fmtCur(it.net_amount || 0)}
                            </td>
                          );
                        }

                        // Custom dynamic field fallback
                        return (
                          <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-1.5 px-1.5">
                            {f.field_type === 'number' || f.field_type === 'decimal' ? (
                              <input
                                type="number"
                                step={f.field_type === 'decimal' ? '0.01' : '1'}
                                value={it[key] ?? ''}
                                onChange={e => handleEditItemChange(idx, key, e.target.value)}
                                placeholder={f.field_label}
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 text-right font-mono bg-white shadow-sm"
                              />
                            ) : f.field_type === 'date' ? (
                              <input
                                type="date"
                                value={it[key] || ''}
                                onChange={e => handleEditItemChange(idx, key, e.target.value)}
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm"
                              />
                            ) : f.field_type === 'checkbox' ? (
                              <div className="flex justify-center items-center h-7">
                                <input
                                  type="checkbox"
                                  checked={!!it[key]}
                                  onChange={e => handleEditItemChange(idx, key, e.target.checked)}
                                  className="w-4 h-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500"
                                />
                              </div>
                            ) : (
                              <input
                                type="text"
                                value={it[key] || ''}
                                onChange={e => handleEditItemChange(idx, key, e.target.value)}
                                placeholder={f.field_label}
                                className="w-full h-7 px-1.5 py-0.5 text-xs border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-brand-500 bg-white shadow-sm font-medium"
                              />
                            )}
                          </td>
                        );
                      })}

                      {/* Delete */}
                      <td style={{ width: '40px', minWidth: '35px' }} className="py-1.5 px-1 text-center">
                        {editItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveEditItem(idx)}
                            className="p-1 text-slate-400 hover:text-red-600 rounded hover:bg-red-50 transition-colors"
                            title="Remove line item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-50 border-t-2 border-slate-200">
                  {(() => {
                    const taxableColIdx = editActiveCategoryFields.findIndex((f: any) => f.field_name === 'taxable_amount');
                    const hasNetAmt = editActiveCategoryFields.some((f: any) => f.field_name === 'net_amount');
                    const leadSpan = taxableColIdx !== -1 ? taxableColIdx : Math.max(1, editActiveCategoryFields.length - (hasNetAmt ? 1 : 0));
                    return (
                      <tr className="font-semibold text-slate-700">
                        <td colSpan={leadSpan} className="py-2.5 px-3 text-right uppercase tracking-wider text-[11px] text-slate-500 font-bold">
                          Calculated Order Totals:
                        </td>
                        {taxableColIdx !== -1 && (
                          <td className="py-2.5 px-2 text-right font-mono text-slate-800 text-xs font-bold whitespace-nowrap">
                            {fmtCur(editTotals.taxable)}
                          </td>
                        )}
                        {editActiveCategoryFields.map((f: any, idx: number) => {
                          if (idx <= leadSpan && taxableColIdx !== -1) return null;
                          if (f.field_name === 'tax_amount') {
                            return (
                              <td key="foot_tax" className="py-2.5 px-2 text-right font-mono text-slate-800 text-xs font-bold whitespace-nowrap">
                                {fmtCur(editTotals.tax)}
                              </td>
                            );
                          }
                          if (f.field_name === 'net_amount') {
                            return (
                              <td key="foot_net" className="py-2.5 px-2 text-right font-mono text-brand-700 text-xs font-extrabold whitespace-nowrap">
                                {fmtCur(editTotals.net)}
                              </td>
                            );
                          }
                          return <td key={`foot_empty_${f.field_name}`} />;
                        })}
                        <td />
                      </tr>
                    );
                  })()}
                </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* Terms & Conditions Editor */}
          <POTermsEditor
            terms={editPOTerms}
            onChange={setEditPOTerms}
            categoryName={categories.find(c => String(c.id) === String(editForm.category_id))?.name}
          />

          {/* Section 3: Bottom Summary & Submit Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-5 bg-white border border-slate-200 rounded-xl shadow-sm">
            <div className="text-xs text-slate-500">
              Total {editItems.length} item line{editItems.length !== 1 ? 's' : ''} • Tax Amount: <span className="font-mono font-semibold text-slate-700">{fmtCur(editTotals.tax)}</span>
            </div>

            <div className="flex items-center gap-3">
              <Button
                variant="secondary"
                onClick={() => {
                  if (location.state?.from) {
                    navigate(location.state.from);
                  } else {
                    setEditPO(null);
                    navigate('/purchase/orders', { replace: true });
                  }
                }}
              >
                Cancel
              </Button>
              <Button loading={editSaving} onClick={handleSaveEdit} icon={<Save className="w-4 h-4" />}>
                Save Changes ({fmtCur(editTotals.net)})
              </Button>
              {(editPO.status || '').toLowerCase() === 'cancelled' && (
                <Button
                  variant="primary"
                  onClick={() => handleOpenReissueModal(editPO)}
                  icon={<RotateCcw className="w-4 h-4" />}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-xs"
                  title="Save changes and reissue this Purchase Order as Ordered"
                >
                  Reissue PO
                </Button>
              )}
            </div>
          </div>
        </div>
        {renderReissueModal()}
      </div>
    );
  }

  // =========================================================================
  // FULL PAGE: READ-ONLY PO DETAIL PAGE WITH APPROVAL
  // =========================================================================
  if (viewPO) {
    return (
      <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
        {/* Top Sticky Header */}
        <div className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 sticky top-0 z-30 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {/* Left: Back button & Title */}
            <div className="flex flex-col gap-2 min-w-0 w-full sm:w-auto">
              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => {
                    if (location.state?.from) {
                      navigate(location.state.from);
                    } else if ((viewPO as any).production_order_id) {
                      navigate(`/production/po/${(viewPO as any).production_order_id}`);
                    } else {
                      setViewPO(null);
                      setApprovalSuccess('');
                      setApprovalError('');
                      navigate('/purchase/orders', { replace: true });
                    }
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors shrink-0 min-h-[36px]"
                >
                  <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {location.state?.from || (viewPO as any).production_order_id ? 'Back to PO Stage' : 'Back to Orders'}
                  </span>
                </button>

                {/* Status Badge in mobile top row */}
                <span className={`sm:hidden inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold ${
                  (viewPO.status || '').toLowerCase() === 'draft'
                    ? 'bg-amber-100 text-amber-800 border border-amber-300'
                    : (viewPO.status || '').toLowerCase() === 'cancelled'
                    ? 'bg-rose-100 text-rose-800 border border-rose-300'
                    : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                }`}>
                  {(viewPO.status || '').toLowerCase() === 'draft' ? 'Draft' : (viewPO.status || '').toLowerCase() === 'cancelled' ? 'Cancelled' : 'Ordered'}
                </span>
              </div>

              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-sm sm:text-base font-bold text-slate-800 leading-tight">
                    PO: {viewPO.po_number}
                  </h1>
                  <span className={`hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    (viewPO.status || '').toLowerCase() === 'draft'
                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                      : (viewPO.status || '').toLowerCase() === 'cancelled'
                      ? 'bg-rose-100 text-rose-800 border border-rose-300'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  }`}>
                    {(viewPO.status || '').toLowerCase() === 'draft' ? 'Draft' : (viewPO.status || '').toLowerCase() === 'cancelled' ? 'Cancelled' : 'Ordered'}
                  </span>
                </div>

                {/* Readable stacked layout on mobile for Supplier & Category */}
                <div className="flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-2 text-[11px] text-slate-600 mt-1">
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="text-slate-400 font-medium">Supplier:</span>
                    <span className="font-semibold text-slate-800 truncate" title={viewPO.supplier_name || '—'}>
                      {viewPO.supplier_name || '—'}
                    </span>
                    {(viewPO as any).supplier_code && (
                      <span className="text-[10px] font-mono text-slate-400">({(viewPO as any).supplier_code})</span>
                    )}
                  </div>
                  <span className="hidden sm:inline text-slate-300">•</span>
                  <div className="flex items-center gap-1 min-w-0">
                    <span className="text-slate-400 font-medium">Category:</span>
                    <span className="font-semibold text-slate-800 truncate" title={viewPO.category_name || '—'}>
                      {viewPO.category_name || '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Actions */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
              {/* Create / View PRO button */}
              {(viewPO as any).production_order_id ? (
                <Button
                  variant="primary"
                  size="xs"
                  icon={<Layers className="w-3.5 h-3.5" />}
                  onClick={() => navigate(`/production/orders/${(viewPO as any).production_order_id}`)}
                  className="font-medium"
                >
                  View PRO
                </Button>
              ) : (
                <Button
                  variant="primary"
                  size="xs"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => navigate('/production/orders/new', {
                    state: {
                      from_po: viewPO.po_number,
                      po_id: viewPO.id,
                      supplier: viewPO.supplier_name,
                      category: viewPO.category_name,
                    }
                  })}
                  className="font-medium"
                >
                  Create PRO
                </Button>
              )}

              {Boolean((viewPO as any).production_order_id) && (
                <Button
                  size="xs"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => handleOpenAdditionalPO(viewPO)}
                  className="bg-brand-600 hover:bg-brand-700 text-white font-semibold shadow-xs"
                  title="Create a new additional Purchase Order for this production order"
                >
                  <span className="hidden sm:inline">+ Add Items / Create Additional PO</span>
                  <span className="sm:hidden">+ Additional PO</span>
                </Button>
              )}

              <Button
                variant="secondary"
                size="xs"
                icon={<Printer className="w-3.5 h-3.5" />}
                onClick={() => setPrintPO(viewPO)}
              >
                Print PDF
              </Button>

              {['draft', 'ordered'].includes((viewPO.status || '').toLowerCase()) && (
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<Pencil className="w-3.5 h-3.5" />}
                  onClick={() => handleOpenEdit(viewPO)}
                >
                  Edit PO
                </Button>
              )}

              {(viewPO.status || '').toLowerCase() === 'draft' && canApprove && (
                <Button
                  size="xs"
                  icon={<Send className="w-3.5 h-3.5" />}
                  onClick={() => setApproveModalOpen(true)}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                >
                  Issue PO
                </Button>
              )}

              {(viewPO.status || '').toLowerCase() === 'ordered' && (
                <Button
                  variant="danger"
                  size="xs"
                  icon={<Ban className="w-3.5 h-3.5" />}
                  onClick={() => handleOpenCancelModal(viewPO)}
                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200"
                >
                  Cancel PO
                </Button>
              )}

              {(viewPO.status || '').toLowerCase() === 'cancelled' && (
                <>
                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<Pencil className="w-3.5 h-3.5" />}
                    onClick={() => handleOpenEdit(viewPO)}
                  >
                    Edit Cancelled PO
                  </Button>
                  <Button
                    size="xs"
                    icon={<RotateCcw className="w-3.5 h-3.5" />}
                    onClick={() => handleOpenReissueModal(viewPO)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                  >
                    Reissue PO
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Full Page Body */}
        <div className="max-w-7xl w-full mx-auto p-6 space-y-6">
          {/* Success Banner */}
          {approvalSuccess && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 font-medium flex items-center justify-between shadow-sm">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{approvalSuccess}</span>
              </div>
              <button
                onClick={() => setApprovalSuccess('')}
                className="text-xs text-emerald-600 hover:text-emerald-800 font-bold px-2 py-0.5"
              >
                ✕
              </button>
            </div>
          )}

          {/* Error Banner */}
          {approvalError && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium flex items-center justify-between shadow-sm">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span>{approvalError}</span>
              </div>
              <button
                onClick={() => setApprovalError('')}
                className="text-xs text-red-600 hover:text-red-800 font-bold px-2 py-0.5"
              >
                ✕
              </button>
            </div>
          )}

          {/* Status Context Banner */}
          {(() => {
            const st = (viewPO.status || '').toLowerCase();
            if (st === 'draft') {
              return (
                <div className="p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm bg-amber-50/80 border-amber-200 text-amber-900">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-amber-500 animate-pulse" />
                    <div>
                      <span className="font-bold text-xs uppercase tracking-wide">Status: Draft</span>
                      <p className="text-[11px] mt-0.5 text-slate-600">
                        This Purchase Order is currently a Draft. Material receipts and supplier payments cannot be processed until approved.
                      </p>
                    </div>
                  </div>
                  {canApprove && (
                    <Button
                      icon={<Send className="w-3.5 h-3.5" />}
                      onClick={() => setApproveModalOpen(true)}
                      className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold"
                    >
                      Issue Purchase Order
                    </Button>
                  )}
                </div>
              );
            }
            if (st === 'cancelled') {
              return (
                <div className="p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm bg-rose-50/80 border-rose-200 text-rose-900">
                  <div className="flex items-start sm:items-center gap-3 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-rose-500 mt-1 sm:mt-0" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-xs uppercase tracking-wide text-rose-800">Status: Cancelled</span>
                        {viewPO.cancelled_at && (
                          <span className="text-[10px] bg-rose-100 text-rose-700 px-2 py-0.5 rounded font-mono">
                            Cancelled on {viewPO.cancelled_at} {viewPO.cancelled_by ? `by ${viewPO.cancelled_by}` : ''}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] mt-1 text-rose-700 font-medium break-words">
                        <strong className="text-rose-900">Reason:</strong> {viewPO.cancellation_reason || 'No reason provided'}
                      </p>
                      <p className="text-[10px] mt-0.5 text-slate-500">
                        This PO is inactive for material receipts and supplier payments. You can update its details and reissue it when corrections are completed.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Pencil className="w-3.5 h-3.5" />}
                      onClick={() => handleOpenEdit(viewPO)}
                    >
                      Edit Cancelled PO
                    </Button>
                    <Button
                      size="sm"
                      icon={<RotateCcw className="w-3.5 h-3.5" />}
                      onClick={() => handleOpenReissueModal(viewPO)}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                    >
                      Reissue PO
                    </Button>
                  </div>
                </div>
              );
            }
            return (
              <div className="p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm bg-emerald-50/80 border-emerald-200 text-emerald-900">
                <div className="flex items-center gap-2.5">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0 bg-emerald-500" />
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-xs uppercase tracking-wide">Status: Ordered</span>
                      {viewPO.reissued_at && (
                        <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded font-mono">
                          Reissued on {viewPO.reissued_at} {viewPO.reissued_by ? `by ${viewPO.reissued_by}` : ''}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] mt-0.5 text-slate-600">
                      This Purchase Order has been confirmed and ordered. It is active for Material Receipts and Supplier Payments.
                    </p>
                  </div>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  icon={<Ban className="w-3.5 h-3.5" />}
                  onClick={() => handleOpenCancelModal(viewPO)}
                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold"
                >
                  Cancel PO
                </Button>
              </div>
            );
          })()}

          {/* Section 1: Order Header & Supplier */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Building2 className="w-4 h-4 text-brand-600" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700">Order Header & Supplier</h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-slate-600">Supplier</label>
                <div className="w-full min-h-[34px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 font-semibold cursor-default">
                  {viewPO.supplier_name || '—'}
                  {(viewPO as any).supplier_code && (
                    <span className="text-[10px] text-slate-500 font-mono ml-1.5">({(viewPO as any).supplier_code})</span>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-slate-600">PO Category</label>
                <div className="w-full min-h-[34px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 font-semibold cursor-default">
                  {viewPO.category_name || '—'}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-slate-600">Production Order</label>
                <div className="w-full min-h-[34px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 font-semibold cursor-default flex items-center">
                  {(() => {
                    const poLinkedId = (viewPO as any).production_order_id;
                    const linkedPo = productionOrders.find(p => String(p.id) === String(poLinkedId));
                    const num = (viewPO as any).production_order_number || linkedPo?.order_number;
                    const title = (viewPO as any).production_order_title || linkedPo?.title;
                    if (num) {
                      return (
                        <span className="truncate" title={title ? `${num} - ${title}` : num}>
                          <span className="text-brand-700 font-bold font-mono mr-1.5">{num}</span>
                          {title && <span className="text-slate-500 font-normal">({title})</span>}
                        </span>
                      );
                    }
                    return <span className="text-slate-400 italic">None linked</span>;
                  })()}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-slate-600">PO Date</label>
                <div className="w-full min-h-[34px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 font-mono cursor-default">
                  {viewPO.po_date || '—'}
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[11px] font-medium text-slate-600">Delivery Due Date</label>
                <div className="w-full min-h-[34px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 font-mono cursor-default">
                  {viewPO.delivery_due_date || '—'}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] font-medium text-slate-600">Remarks / Terms & Notes</label>
              <div className="w-full min-h-[48px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 cursor-default whitespace-pre-line">
                {viewPO.remarks || '—'}
              </div>
            </div>
          </div>

          {/* Section 2: Dynamic Category-Based Line Items Table (Read-Only) */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/50">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-brand-600 shrink-0" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">PO Line Items</h2>
                    <span className="px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider bg-brand-50 text-brand-700 border border-brand-200 rounded">
                      {viewPO.category_name || 'Category'}: {viewCategoryFields.length} DB Columns Loaded
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Read-only saved line items and dynamic database values for: <strong className="text-slate-600">{viewPO.category_name || 'Purchase Order'}</strong>
                  </p>
                </div>
              </div>
            </div>

            {/* Mobile Line Items Cards (< sm) */}
            <div className="sm:hidden p-3 space-y-2.5">
              {(!viewPO.items || viewPO.items.length === 0) ? (
                <div className="py-6 text-center text-xs text-slate-400 italic">
                  No line items recorded for this purchase order.
                </div>
              ) : (
                viewPO.items.map((it: any, idx: number) => {
                  const desc = it.item_description || it.description || it.accessory_name || it.item_name || 'Line Item';
                  const code = it.item_code || it.material_code || it.code;
                  const qty = it.quantity || it.qty || it.kgs || it.weight || 0;
                  const rate = Number(it.rate || 0);
                  const net = Number(it.net_amount || (qty * rate));
                  const tax = Number(it.tax_amount || 0);

                  return (
                    <div key={idx} className="bg-slate-50/90 rounded-2xl p-3.5 space-y-2 border-0 shadow-2xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-800 leading-snug">
                            #{idx + 1} {desc}
                          </p>
                          {code && (
                            <span className="inline-block text-[10px] font-mono text-slate-500 bg-white px-1.5 py-0.2 rounded mt-0.5 shadow-2xs">
                              {code}
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-mono font-bold text-brand-700 bg-white px-2 py-0.5 rounded-lg shadow-2xs shrink-0">
                          {fmtCur(net)}
                        </span>
                      </div>

                      {/* Design / Color / Size chips if available */}
                      {(it.design || it.color || it.size) && (
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                          {it.design && (
                            <span className="bg-white px-2 py-0.5 rounded text-slate-600 shadow-2xs">
                              Design: {it.design}
                            </span>
                          )}
                          {it.color && (
                            <span className="bg-white px-2 py-0.5 rounded text-slate-600 shadow-2xs">
                              Color: {it.color}
                            </span>
                          )}
                          {it.size && (
                            <span className="bg-white px-2 py-0.5 rounded text-slate-600 shadow-2xs font-mono">
                              Size: {it.size}
                            </span>
                          )}
                        </div>
                      )}

                      {/* 3-Column metrics */}
                      <div className="grid grid-cols-3 gap-2 text-center pt-1 text-xs">
                        <div className="bg-white p-2 rounded-xl">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Quantity</span>
                          <span className="font-mono font-bold text-slate-800 text-[11px] block mt-0.5">
                            {qty} {it.uom || ''}
                          </span>
                        </div>
                        <div className="bg-white p-2 rounded-xl">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Rate</span>
                          <span className="font-mono font-bold text-slate-800 text-[11px] block mt-0.5">
                            {fmtCur(rate)}
                          </span>
                        </div>
                        <div className="bg-white p-2 rounded-xl">
                          <span className="text-[10px] uppercase font-bold text-slate-400 block">Tax</span>
                          <span className="font-mono text-slate-600 text-[11px] block mt-0.5">
                            {fmtCur(tax)} ({it.tax_percent ?? 5}%)
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Table (sm+) */}
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse table-auto">
                <thead>
                  <tr className="bg-slate-100/90 border-b border-slate-200 text-slate-700 font-bold">
                    {viewCategoryFields.map((f: any) => {
                      const isNum = f.field_type === 'number' || f.field_type === 'decimal' || f.field_name.includes('amount') || f.field_name.includes('rate') || f.field_name.includes('qty');
                      const isCenter = f.field_name === 's_no' || f.field_name === 'sl_no' || f.field_name === 'uom';
                      const colDim = getCategoryColumnWidth(f);
                      return (
                        <th
                          key={f.field_name}
                          style={{ width: colDim.width, minWidth: colDim.minWidth }}
                          className={`py-2 px-1.5 whitespace-nowrap ${isCenter ? 'text-center' : isNum ? 'text-right' : 'text-left'}`}
                        >
                          <div className={`flex items-center gap-1 ${isCenter ? 'justify-center' : isNum ? 'justify-end' : 'justify-start'}`}>
                            <span className="text-[10px] font-bold tracking-wider uppercase text-slate-700">{f.field_label}</span>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(!viewPO.items || viewPO.items.length === 0) ? (
                    <tr>
                      <td colSpan={viewCategoryFields.length} className="py-8 text-center text-slate-400">
                        No line items recorded for this purchase order.
                      </td>
                    </tr>
                  ) : (
                    viewPO.items.map((it: any, idx: number) => (
                      <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                        {viewCategoryFields.map((f: any) => {
                          const key = f.field_name;
                          const colDim = getCategoryColumnWidth(f);

                          // 1. S.No
                          if (key === 's_no' || key === 'sl_no') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-center font-mono text-slate-400 font-bold text-xs">
                                {idx + 1}
                              </td>
                            );
                          }

                          // 2. Order No
                          if (key === 'order_no') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 font-mono text-xs text-slate-700">
                                {it.order_no || '—'}
                              </td>
                            );
                          }

                          // 3. Item Code / Material ID
                          if (key === 'material_id' || key === 'material' || key === 'item_code' || key === 'material_code' || key === 'code') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 font-mono text-xs text-slate-600">
                                {it.item_code || it.material_code || it.code || it[key] || '—'}
                              </td>
                            );
                          }

                          // 4. Description / Item Description / Accessory Name
                          if (key === 'description' || key === 'item_description' || key === 'accessory_name' || key === 'item' || key === 'item_name') {
                            let dynVal = '';
                            if (it.dynamic_data) {
                              try {
                                const parsed = typeof it.dynamic_data === 'string' ? JSON.parse(it.dynamic_data) : it.dynamic_data;
                                dynVal = parsed[key] || parsed.accessory_name || parsed.item_description || parsed.description || '';
                              } catch (e) {}
                            }
                            const rawVal = it.accessory_name || it.item_description || it.description || it[key] || dynVal || it.item_name || '—';
                            const valDesc = typeof rawVal === 'string' ? rawVal.replace(/\s*\[[A-Za-z0-9_-]+\]\s*/g, ' ').replace(/\s{2,}/g, ' ').trim() : rawVal;
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 font-medium text-slate-800 text-xs">
                                {valDesc}
                              </td>
                            );
                          }

                          // 5. Design
                          if (key === 'design') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                                {it.design || '—'}
                              </td>
                            );
                          }

                          // 6. Size
                          if (key === 'size') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                                {it.size || '—'}
                              </td>
                            );
                          }

                          // 6.1 Model
                          if (key === 'model') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                                {it.model || '—'}
                              </td>
                            );
                          }

                          // 6.2 Length
                          if (key === 'length') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                                {it.length || '—'}
                              </td>
                            );
                          }

                          // 6.3 Thickness
                          if (key === 'thickness') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                                {it.thickness || '—'}
                              </td>
                            );
                          }

                          // 7. Color
                          if (key === 'color') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                                {it.color || '—'}
                              </td>
                            );
                          }

                          // 8. Spec
                          if (key === 'spec') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                                {it.spec || '—'}
                              </td>
                            );
                          }

                          // 9. Qty / Quantity
                          if (key === 'qty' || key === 'quantity') {
                            const qVal = it.quantity !== undefined ? it.quantity : (it.qty ?? 0);
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-right font-mono font-bold text-slate-900 text-xs">
                                {fmt(Number(qVal) || 0)}
                              </td>
                            );
                          }

                          // 10. KGS / Weight
                          if (key === 'kgs' || key === 'weight' || key === 'weight_kg') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-right font-mono text-slate-700 text-xs">
                                {it[key] !== undefined && it[key] !== null ? Number(it[key]).toLocaleString('en-IN') : '—'}
                              </td>
                            );
                          }

                          // 11. UOM
                          if (key === 'uom') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-center font-mono text-[11px] text-slate-600">
                                <span className="bg-slate-100 px-1.5 py-0.5 rounded">{it.uom || '—'}</span>
                              </td>
                            );
                          }

                          // 12. Rate
                          if (key === 'rate') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-right font-mono font-semibold text-slate-800 text-xs">
                                {fmtCur(Number(it.rate) || 0)}
                              </td>
                            );
                          }

                          // 13. Taxable Amount
                          if (key === 'taxable_amount') {
                            const taxableVal = it.taxable_amount !== undefined ? Number(it.taxable_amount) : (Number(it.quantity || it.qty || 0) * Number(it.rate || 0));
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-right font-mono font-semibold text-slate-800 text-xs">
                                {fmtCur(taxableVal || 0)}
                              </td>
                            );
                          }

                          // 14. TAX %
                          if (key === 'tax_percent') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-right font-mono text-slate-600 text-xs">
                                {it.tax_percent ?? 5}%
                              </td>
                            );
                          }

                          // 15. TAX Amount
                          if (key === 'tax_amount') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-right font-mono text-slate-600 text-xs">
                                {fmtCur(Number(it.tax_amount) || 0)}
                              </td>
                            );
                          }

                          // 16. Net Amount
                          if (key === 'net_amount') {
                            return (
                              <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-right font-mono font-bold text-brand-700 text-xs">
                                {fmtCur(Number(it.net_amount) || 0)}
                              </td>
                            );
                          }

                          // General dynamic fields
                          return (
                            <td key={key} style={{ width: colDim.width, minWidth: colDim.minWidth }} className="py-2 px-1.5 text-xs text-slate-700">
                              {it[key] !== undefined && it[key] !== null ? String(it[key]) : '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  {(() => {
                    const taxableColIdx = viewCategoryFields.findIndex((f: any) => f.field_name === 'taxable_amount');
                    const hasTaxPct = viewCategoryFields.some((f: any) => f.field_name === 'tax_percent');
                    const hasTaxAmt = viewCategoryFields.some((f: any) => f.field_name === 'tax_amount');
                    const hasNetAmt = viewCategoryFields.some((f: any) => f.field_name === 'net_amount');
                    const leadSpan = taxableColIdx !== -1 ? taxableColIdx : Math.max(1, viewCategoryFields.length - (hasNetAmt ? 1 : 0));
                    return (
                      <tr className="font-semibold text-slate-700 bg-slate-50/70 border-t border-slate-200">
                        <td colSpan={leadSpan} className="py-2.5 px-3 text-right uppercase tracking-wider text-[11px] text-slate-500 font-bold">
                          Calculated Order Totals:
                        </td>
                        {taxableColIdx !== -1 && (
                          <td className="py-2.5 px-2 text-right font-mono text-slate-800 text-xs font-bold whitespace-nowrap">
                            {fmtCur(viewTotals.taxable)}
                          </td>
                        )}
                        {hasTaxPct && <td />}
                        {hasTaxAmt && (
                          <td className="py-2.5 px-2 text-right font-mono text-slate-600 font-bold whitespace-nowrap text-xs">
                            {fmtCur(viewTotals.tax)}
                          </td>
                        )}
                        {hasNetAmt && (
                          <td className="py-2.5 px-2 text-right font-mono font-bold text-brand-700 text-sm whitespace-nowrap">
                            {fmtCur(viewTotals.net)}
                          </td>
                        )}
                      </tr>
                    );
                  })()}
                </tfoot>
              </table>
            </div>
          </div>

          {/* View Terms & Conditions Snapshot */}
          {viewPO.terms && viewPO.terms.length > 0 && (
            <POTermsEditor
              terms={viewPO.terms}
              onChange={() => {}}
              categoryName={viewPO.category_name}
              isReadOnly={true}
            />
          )}

          {/* Section 3: Bottom Summary & Approval Bar */}
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4 p-4 sm:p-5 bg-white border-0 rounded-2xl shadow-xs">
            <div className="text-xs text-slate-500 text-center sm:text-left">
              Total {(viewPO.items || []).length} item line{(viewPO.items || []).length !== 1 ? 's' : ''} • Tax Amount: <span className="font-mono font-semibold text-slate-700">{fmtCur(viewTotals.tax)}</span> • Net Amount: <span className="font-mono font-bold text-brand-700">{fmtCur(viewTotals.net)}</span>
            </div>

            <div className="flex items-center gap-2 flex-wrap justify-center sm:justify-end">
              {(viewPO as any).production_order_id ? (
                <Button
                  variant="primary"
                  icon={<Layers className="w-3.5 h-3.5" />}
                  onClick={() => navigate(`/production/orders/${(viewPO as any).production_order_id}`)}
                >
                  View PRO
                </Button>
              ) : (
                <Button
                  variant="primary"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  onClick={() => navigate('/production/orders/new', {
                    state: {
                      from_po: viewPO.po_number,
                      po_id: viewPO.id,
                      supplier: viewPO.supplier_name,
                      category: viewPO.category_name,
                    }
                  })}
                >
                  Create PRO
                </Button>
              )}
              {Boolean((viewPO as any).production_order_id) && (
                <Button
                  icon={<Plus className="w-4 h-4" />}
                  onClick={() => handleOpenAdditionalPO(viewPO)}
                  className="bg-brand-600 hover:bg-brand-700 text-white font-bold shadow-xs"
                  title="Create a new additional Purchase Order for this production order"
                >
                  + Add Items / Create Additional PO
                </Button>
              )}
              <Button
                variant="secondary"
                icon={<Printer className="w-3.5 h-3.5" />}
                onClick={() => setPrintPO(viewPO)}
              >
                Print / Save A4 PDF
              </Button>
              {['draft', 'ordered'].includes((viewPO.status || '').toLowerCase()) && (
                <Button
                  variant="secondary"
                  icon={<Pencil className="w-3.5 h-3.5" />}
                  onClick={() => handleOpenEdit(viewPO)}
                >
                  Edit PO
                </Button>
              )}
              {(viewPO.status || '').toLowerCase() === 'draft' && canApprove && (
                <Button
                  icon={<Send className="w-4 h-4" />}
                  onClick={() => setApproveModalOpen(true)}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
                >
                  Issue Purchase Order
                </Button>
              )}
              {(viewPO.status || '').toLowerCase() === 'ordered' && (
                <Button
                  variant="danger"
                  icon={<Ban className="w-3.5 h-3.5" />}
                  onClick={() => handleOpenCancelModal(viewPO)}
                  className="bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold"
                >
                  Cancel Purchase Order
                </Button>
              )}
              {(viewPO.status || '').toLowerCase() === 'cancelled' && (
                <>
                  <Button
                    variant="secondary"
                    icon={<Pencil className="w-3.5 h-3.5" />}
                    onClick={() => handleOpenEdit(viewPO)}
                  >
                    Edit Cancelled PO
                  </Button>
                  <Button
                    icon={<RotateCcw className="w-4 h-4" />}
                    onClick={() => handleOpenReissueModal(viewPO)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                  >
                    Reissue Purchase Order
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Issue PO Confirmation Dialog Modal */}
        <Modal
          open={approveModalOpen}
          onClose={() => { if (!approving) setApproveModalOpen(false); }}
          title="Issue Purchase Order"
          subtitle={`Confirm issuance for PO: ${viewPO.po_number}`}
          size="md"
          footer={
            <div className="flex items-center justify-end gap-2 w-full">
              <Button
                variant="secondary"
                disabled={approving}
                onClick={() => setApproveModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                loading={approving}
                icon={<Send className="w-4 h-4" />}
                onClick={handleIssuePO}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
              >
                Confirm & Issue PO
              </Button>
            </div>
          }
        >
          <div className="space-y-3 py-2 text-xs text-slate-600">
            <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg text-indigo-950 leading-relaxed">
              <p className="font-semibold text-indigo-950 mb-1">Are you sure you want to issue this Purchase Order?</p>
              <p>Issuing will change the status directly from <strong className="text-amber-800">Draft</strong> to <strong className="text-emerald-800">Ordered</strong>.</p>
              <p className="mt-1 text-[11px] text-indigo-700">Once issued, this PO will be confirmed, locked against edits, and active for Material Receipts and Supplier Payments.</p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1.5 font-mono text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">PO Number:</span>
                <span className="font-bold text-slate-800">{viewPO.po_number}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Supplier:</span>
                <span className="text-slate-800 font-sans">{viewPO.supplier_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Category:</span>
                <span className="text-slate-800 font-sans">{viewPO.category_name}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500 font-sans">Total Net Amount:</span>
                <span className="font-bold text-brand-700">{fmtCur(viewTotals.net)}</span>
              </div>
            </div>
          </div>
        </Modal>

        {/* Additional PO / Add Items Modal */}
        <Modal
          open={additionalPOModalOpen}
          onClose={() => { if (!savingAdditionalPO) setAdditionalPOModalOpen(false); }}
          title="+ Add Items / Create Additional Purchase Order"
          subtitle={`Create a new Purchase Order for Production Order: ${additionalPOTargetPO?.production_order_number || additionalPOTargetPO?.production_order_id || ''} (Parent PO: ${additionalPOTargetPO?.po_number || ''})`}
          size="4xl"
          footer={
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 w-full">
              <div className="text-xs text-slate-600 flex items-center gap-3">
                <span>Selected: <strong className="font-mono text-slate-900">{additionalPOTotals.count}</strong> item(s)</span>
                <span>• Subtotal: <strong className="font-mono text-slate-900">{fmtCur(additionalPOTotals.subtotal)}</strong></span>
                <span>• Net Total: <strong className="font-mono text-brand-700 text-sm">{fmtCur(additionalPOTotals.net)}</strong></span>
              </div>
              <div className="flex items-center justify-end gap-2 shrink-0">
                <Button
                  variant="secondary"
                  disabled={savingAdditionalPO}
                  onClick={() => setAdditionalPOModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="secondary"
                  loading={savingAdditionalPO}
                  icon={<Save className="w-4 h-4" />}
                  onClick={() => handleSaveAdditionalPO('Draft')}
                  className="border-slate-300 font-semibold text-slate-700"
                >
                  Save as Draft
                </Button>
                <Button
                  loading={savingAdditionalPO}
                  icon={<Send className="w-4 h-4" />}
                  onClick={() => handleSaveAdditionalPO('Ordered')}
                  className="bg-brand-600 hover:bg-brand-700 text-white font-bold"
                >
                  Issue New PO
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-4 py-1 text-xs">
            {/* Informational Guidance Note */}
            <div className="p-3 bg-brand-50 border border-brand-200 rounded-xl text-brand-950 flex items-start gap-2.5">
              <Sparkles className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
              <div className="text-xs">
                <strong className="text-brand-900">Separate New Purchase Order Record:</strong>
                <p className="mt-0.5 text-brand-800">
                  This form will generate a <strong>new, independent PO record</strong> linked to the same production order without altering original issued PO #{additionalPOTargetPO?.po_number}.
                </p>
              </div>
            </div>

            {additionalPOError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
                <span>{additionalPOError}</span>
              </div>
            )}

            {/* PO Header Fields: Supplier, Category, Delivery Date */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
              <FormField label="Supplier / Vendor *" required>
                <select
                  value={additionalPOSupplierId}
                  onChange={e => setAdditionalPOSupplierId(e.target.value)}
                  className="w-full text-xs p-2 border border-slate-300 rounded-lg bg-white font-medium focus:ring-1 focus:ring-brand-500"
                >
                  <option value="">-- Select Supplier --</option>
                  {suppliers.map(s => (
                    <option key={s.id} value={String(s.id)}>{s.name} ({s.code || 'SUP'})</option>
                  ))}
                </select>
              </FormField>

              <FormField label="Purchase Category *" required>
                <select
                  value={additionalPOCategoryId}
                  onChange={e => setAdditionalPOCategoryId(e.target.value)}
                  className="w-full text-xs p-2 border border-slate-300 rounded-lg bg-white font-medium focus:ring-1 focus:ring-brand-500"
                >
                  <option value="">-- Select Category --</option>
                  {categories.map(c => (
                    <option key={c.id} value={String(c.id)}>{c.name}</option>
                  ))}
                </select>
              </FormField>

              <FormField label="Target Delivery Due Date">
                <input
                  type="date"
                  value={additionalPODeliveryDate}
                  onChange={e => setAdditionalPODeliveryDate(e.target.value)}
                  className="w-full text-xs p-2 border border-slate-300 rounded-lg bg-white font-mono focus:ring-1 focus:ring-brand-500"
                />
              </FormField>
            </div>

            {/* Materials Selection Table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden shadow-2xs bg-white">
              <div className="p-3 bg-slate-100/90 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-brand-600" />
                  <span className="font-bold text-slate-800 text-xs">Eligible Production Materials & Requirements</span>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  icon={<Plus className="w-3 h-3" />}
                  onClick={handleAddCustomAdditionalItem}
                  className="text-xs"
                >
                  + Add Custom Item
                </Button>
              </div>

              {loadingAdditionalMaterials ? (
                <div className="p-8 text-center text-slate-500 flex flex-col items-center justify-center gap-2">
                  <RefreshCw className="w-5 h-5 text-brand-600 animate-spin" />
                  <span>Loading eligible production materials...</span>
                </div>
              ) : additionalPOItems.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs space-y-2">
                  <Package className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="font-medium text-slate-600">No specific pending BOM requirements found for this order.</p>
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    icon={<Plus className="w-3 h-3" />}
                    onClick={handleAddCustomAdditionalItem}
                  >
                    Add Material Line Manually
                  </Button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 text-[10px] uppercase tracking-wider">
                      <tr>
                        <th className="py-2 px-3 w-10 text-center">Select</th>
                        <th className="py-2 px-3 min-w-[180px]">Material & Specs</th>
                        <th className="py-2 px-3 text-right w-24">Required</th>
                        <th className="py-2 px-3 text-right w-24">Ordered</th>
                        <th className="py-2 px-3 text-right w-28 text-brand-700">Add Qty *</th>
                        <th className="py-2 px-3 w-20 text-center">UOM</th>
                        <th className="py-2 px-3 text-right w-28">Rate (₹)</th>
                        <th className="py-2 px-3 text-right w-20">Tax %</th>
                        <th className="py-2 px-3 text-right w-28">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {additionalPOItems.map((it, idx) => {
                        const q = Number(it.quantity) || 0;
                        const r = Number(it.rate) || 0;
                        const t = Number(it.tax_percent) || 5;
                        const lineNet = Math.round(q * r * (1 + t / 100) * 100) / 100;

                        return (
                          <tr key={idx} className={it.is_selected ? 'bg-brand-50/30' : 'opacity-70 hover:opacity-100'}>
                            <td className="py-2 px-3 text-center align-middle">
                              <input
                                type="checkbox"
                                checked={!!it.is_selected}
                                onChange={e => {
                                  const checked = e.target.checked;
                                  setAdditionalPOItems(prev => prev.map((item, i) => i === idx ? { ...item, is_selected: checked } : item));
                                }}
                                className="w-4 h-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500 cursor-pointer"
                              />
                            </td>
                            <td className="py-2 px-3 align-middle">
                              {it.is_custom ? (
                                <input
                                  type="text"
                                  value={it.item_description}
                                  onChange={e => {
                                    const val = e.target.value;
                                    setAdditionalPOItems(prev => prev.map((item, i) => i === idx ? { ...item, item_description: val } : item));
                                  }}
                                  placeholder="Enter material name..."
                                  className="w-full text-xs p-1 border border-slate-300 rounded font-medium focus:ring-1 focus:ring-brand-500"
                                />
                              ) : (
                                <div>
                                  <span className="font-bold text-slate-800 text-xs block">{it.item_description}</span>
                                  <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[10px] text-slate-500">
                                    {it.material_code && <span className="font-mono bg-slate-100 px-1 rounded">{it.material_code}</span>}
                                    {it.size && <span>Size: {it.size}</span>}
                                    {it.model && <span>Model: {it.model}</span>}
                                  </div>
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-slate-500 align-middle">
                              {it.required_quantity || '-'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-slate-500 align-middle">
                              {it.previously_ordered_quantity || '-'}
                            </td>
                            <td className="py-2 px-3 text-right align-middle">
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                value={it.quantity ?? ''}
                                disabled={!it.is_selected}
                                onChange={e => {
                                  const val = e.target.value === '' ? '' : Number(e.target.value);
                                  setAdditionalPOItems(prev => prev.map((item, i) => i === idx ? { ...item, quantity: val } : item));
                                }}
                                className="w-24 text-right p-1 text-xs font-mono font-bold border border-slate-300 rounded focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-3 text-center align-middle">
                              <input
                                type="text"
                                value={it.uom || 'PCS'}
                                disabled={!it.is_selected}
                                onChange={e => {
                                  const val = e.target.value;
                                  setAdditionalPOItems(prev => prev.map((item, i) => i === idx ? { ...item, uom: val } : item));
                                }}
                                className="w-16 text-center p-1 text-xs font-mono border border-slate-300 rounded focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-3 text-right align-middle">
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={it.rate ?? ''}
                                disabled={!it.is_selected}
                                onChange={e => {
                                  const val = e.target.value === '' ? '' : Number(e.target.value);
                                  setAdditionalPOItems(prev => prev.map((item, i) => i === idx ? { ...item, rate: val } : item));
                                }}
                                className="w-24 text-right p-1 text-xs font-mono border border-slate-300 rounded focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-3 text-right align-middle">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.5"
                                value={it.tax_percent ?? 5}
                                disabled={!it.is_selected}
                                onChange={e => {
                                  const val = e.target.value === '' ? 5 : Number(e.target.value);
                                  setAdditionalPOItems(prev => prev.map((item, i) => i === idx ? { ...item, tax_percent: val } : item));
                                }}
                                className="w-16 text-right p-1 text-xs font-mono border border-slate-300 rounded focus:ring-1 focus:ring-brand-500 disabled:bg-slate-100 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-bold text-slate-800 align-middle whitespace-nowrap">
                              {it.is_selected ? fmtCur(lineNet) : '-'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Remarks Field */}
            <FormField label="PO Remarks / Internal Notes">
              <input
                type="text"
                value={additionalPORemarks}
                onChange={e => setAdditionalPORemarks(e.target.value)}
                placeholder="e.g. Additional trim supply for final batch..."
                className="w-full text-xs p-2 border border-slate-300 rounded-lg focus:ring-1 focus:ring-brand-500"
              />
            </FormField>
          </div>
        </Modal>

        {/* Cancel PO & Reissue PO Modals */}
        {renderCancelModal()}
        {renderReissueModal()}

        {/* Dynamic PO Print / Template Modal */}
        <Modal
          open={!!printPO}
          onClose={() => setPrintPO(null)}
          title={`Purchase Order: ${printPO?.po_number}`}
          subtitle="Standard A4 Document Preview • Dynamic PO Template"
          size="4xl"
          footer={
            <div className="flex items-center justify-between w-full">
              <span className="text-xs text-slate-400">Layout driven dynamically by PO Template Settings</span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setPrintPO(null)}>Close</Button>
                <Button 
                  icon={<Printer className="w-3.5 h-3.5" />} 
                  onClick={() => {
                    const poNum = printPO?.po_number || 'PO';
                    const el = document.getElementById('printable-po-document');
                    if (el) {
                      printHtmlElement(el, poNum);
                    } else {
                      const origTitle = document.title;
                      document.title = poNum;
                      window.print();
                      setTimeout(() => { document.title = origTitle; }, 1000);
                    }
                  }}
                >
                  Print / Save A4 PDF
                </Button>
              </div>
            </div>
          }
        >
          {printPO && (
            <div className="overflow-y-auto max-h-[78vh] p-4 sm:p-6 bg-slate-200/90 rounded-lg flex justify-center">
              <div className="w-full flex justify-center shadow-lg rounded">
                <DynamicPOTemplate
                  settings={templateData?.settings || {}}
                  columns={templateData?.columns || []}
                  processFields={templateData?.process_fields || []}
                  terms={templateData?.terms || []}
                  signatures={templateData?.signatures || []}
                  poData={printPO}
                  categories={categories}
                  selectedCategoryId={printPO.category_id}
                  isPrintPreview={true}
                />
              </div>
            </div>
          )}
        </Modal>
      </div>
    );
  }

  // =========================================================================
  // MAIN VIEW: PURCHASE ORDERS TABLE LIST
  // =========================================================================
  return (
    <div className="flex flex-col h-full">
      <PageHeader
        title="Purchase Orders"
        subtitle="Manage supplier purchase orders and line items"
        breadcrumb={[{ label: 'Purchase' }, { label: 'Orders' }]}
        actions={
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button 
              onClick={load} 
              disabled={loading} 
              className="flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 text-xs border border-slate-200 rounded-md hover:bg-slate-50 bg-white"
              title="Refresh"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>

            {/* Direct navigation to Supplier Payments as requested - Desktop only */}
            <Button 
              variant="secondary" 
              icon={<CreditCard className="w-3.5 h-3.5 text-emerald-600" />} 
              onClick={() => navigate('/purchase/payments')}
              className="hidden lg:inline-flex"
            >
              Supplier Payments
            </Button>

            {/* Direct navigation to PO Template Settings - Desktop only */}
            <Button 
              variant="secondary" 
              icon={<FileSpreadsheet className="w-3.5 h-3.5 text-brand-600" />} 
              onClick={() => navigate('/settings/po-template')}
              className="hidden md:inline-flex"
            >
              PO Template Settings
            </Button>

            {/* Unordered BOM Items Button */}
            <Button 
              variant="secondary" 
              icon={<Package className="w-3.5 h-3.5 text-amber-600" />} 
              onClick={() => setUnorderedModalOpen(true)}
              className="relative border-amber-300 bg-amber-50/70 hover:bg-amber-100/80 text-amber-900 font-semibold shadow-2xs"
            >
              <span>Unordered BOM Items</span>
              {pendingUnorderedCount > 0 && (
                <span className="ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500 text-white animate-pulse">
                  {pendingUnorderedCount}
                </span>
              )}
            </Button>

            {/* Create Purchase Order Button */}
            <Button 
              icon={<Plus className="w-3.5 h-3.5 stroke-[2.5]" />} 
              onClick={handleOpenCreate}
              className="bg-brand-600 hover:bg-brand-700 text-white font-semibold shadow-xs"
            >
              <span className="hidden sm:inline">Create Purchase Order</span>
              <span className="sm:hidden font-bold">Create PO</span>
            </Button>
          </div>
        }
      />

      {/* Mobile Quick Action Banner (< sm) */}
      <div className="sm:hidden px-3 pt-3 pb-1">
        <button
          type="button"
          onClick={handleOpenCreate}
          className="w-full flex items-center justify-between gap-3 p-3 bg-gradient-to-r from-brand-600 to-brand-700 active:from-brand-700 active:to-brand-800 text-white rounded-xl shadow-md transition-all active:scale-[0.99]"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white/20 flex items-center justify-center shrink-0">
              <Plus className="w-5 h-5 text-white stroke-[2.5]" />
            </div>
            <div className="text-left min-w-0">
              <p className="text-xs font-bold leading-tight truncate">Create Purchase Order</p>
              <p className="text-[10px] text-brand-100 truncate">New supplier PO with item specs & tax</p>
            </div>
          </div>
          <span className="text-[11px] font-bold bg-white text-brand-700 px-2.5 py-1.5 rounded-lg shadow-xs shrink-0 flex items-center gap-1">
            <Plus className="w-3.5 h-3.5 stroke-[3]" />
            New PO
          </span>
        </button>
      </div>

      {/* Floating Action Button (FAB) for Mobile (< sm) */}
      <button
        type="button"
        onClick={handleOpenCreate}
        className="sm:hidden fixed bottom-20 right-4 z-40 flex items-center gap-1.5 bg-brand-600 hover:bg-brand-700 active:scale-95 text-white px-4 py-3 rounded-full shadow-2xl transition-all font-bold text-xs border border-white/20 ring-4 ring-brand-100/50"
        aria-label="Create Purchase Order"
      >
        <Plus className="w-4 h-4 stroke-[3]" />
        <span>Create PO</span>
      </button>

      {/* Mobile Card List (< sm) */}
      <div className="sm:hidden px-3 py-2 space-y-3 pb-24">
        {pos.length === 0 && !loading && (
          <div className="text-center py-12 bg-white rounded-2xl text-slate-400 text-xs shadow-xs border-0">
            No purchase orders found.
          </div>
        )}
        {pos.map((r: PurchaseOrder) => {
          const isDraft = (r.status || '').toLowerCase() === 'draft';
          return (
            <div
              key={r.id}
              onClick={() => setViewPO(r)}
              className="bg-white rounded-2xl p-4 shadow-xs hover:shadow-md transition-all border-0 cursor-pointer select-none space-y-3"
            >
              {/* Header: PO Number, Status, Category & Net Amount */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span className="text-xs font-bold font-mono text-brand-700 bg-brand-50 px-2 py-0.5 rounded-md shrink-0">
                    {r.po_number}
                  </span>
                  {isDraft ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700">
                      Draft
                    </span>
                  ) : (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700">
                      Ordered
                    </span>
                  )}
                  {r.category_name && (
                    <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md truncate max-w-[120px]">
                      {r.category_name}
                    </span>
                  )}
                </div>

                <div className="text-right shrink-0">
                  <span className="text-sm font-bold font-mono text-brand-700 block">
                    {fmtCur(r.net_amount || 0)}
                  </span>
                </div>
              </div>

              {/* Supplier Info */}
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
                  <Building2 className="w-3.5 h-3.5 text-brand-600" />
                </div>
                <div className="min-w-0">
                  <span className="text-xs font-bold text-slate-800 truncate block">
                    {r.supplier_name || 'Unknown Supplier'}
                  </span>
                </div>
              </div>

              {/* Dates & Items Bar */}
              <div className="grid grid-cols-2 gap-2 text-xs text-slate-500 bg-slate-50/70 p-2.5 rounded-xl">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">PO Date</span>
                  <span className="font-mono text-slate-700 text-[11px]">{r.po_date || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Delivery Due</span>
                  <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                    <span className="font-mono text-slate-700 text-[11px]">{r.delivery_due_date || '—'}</span>
                    <CountdownBadge info={getDeliveryCountdown(r.delivery_due_date)} />
                  </div>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="flex items-center gap-2 pt-1 border-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setViewPO(r);
                  }}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>View Details</span>
                </button>

                {['draft', 'ordered'].includes((r.status || '').toLowerCase()) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenEdit(r);
                    }}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-amber-50 hover:bg-amber-100 text-amber-700 rounded-lg transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                )}

                {(r.status || '').toLowerCase() === 'ordered' && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenCancelModal(r);
                    }}
                    className="flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg transition-colors"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Cancel</span>
                  </button>
                )}

                {(r.status || '').toLowerCase() === 'cancelled' && (
                  <>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenEdit(r);
                      }}
                      className="flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenReissueModal(r);
                      }}
                      className="flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reissue</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPrintPO(r);
                  }}
                  className="flex items-center justify-center gap-1.5 py-1.5 px-3 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop PO List Table (sm+) - Fixed Table Layout without horizontal roller */}
      <div className="hidden sm:block flex-1 overflow-hidden p-4 min-w-0">
        <DataTable
          fixedLayout={true}
          actionsWidth="108px"
          data={pos.map(p => ({
            ...p,
            delivery_due_in: getCalendarDaysDiff(p.delivery_due_date) ?? 999999
          }))}
          columns={columns}
          rowKey="id"
          onRowClick={(r: PurchaseOrder) => setViewPO(r)}
          actions={(r: PurchaseOrder) => {
            const st = (r.status || '').toLowerCase();
            const isDraft = st === 'draft';
            const isCancelled = st === 'cancelled';
            const isOrdered = st === 'ordered';
            return (
              <div className="flex items-center gap-0.5 justify-center">
                <button 
                  onClick={(e) => { e.stopPropagation(); setViewPO(r); }} 
                  className="p-1 text-slate-400 hover:text-brand-600 rounded hover:bg-slate-100"
                  title="View PO Details"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
                {(isDraft || isOrdered) && (
                  <button 
                    onClick={(e) => { e.stopPropagation(); handleOpenEdit(r); }} 
                    className="p-1 text-slate-400 hover:text-amber-600 rounded hover:bg-slate-100"
                    title={isOrdered ? "Edit Purchase Order (Ordered)" : "Edit Purchase Order (Draft)"}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
                {isCancelled && (
                  <>
                    <button 
                      onClick={(e) => { e.stopPropagation(); handleOpenEdit(r); }} 
                      className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-slate-100"
                      title="Edit Cancelled PO"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button 
                      onClick={(e) => { e.stopPropagation(); handleOpenReissueModal(r); }} 
                      className="p-1 text-slate-400 hover:text-emerald-600 rounded hover:bg-slate-100"
                      title="Reissue Purchase Order"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                {isOrdered && (
                  <button 
                    onClick={(e) => { e.stopPropagation(); handleOpenCancelModal(r); }} 
                    className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-slate-100"
                    title="Cancel Purchase Order"
                  >
                    <Ban className="w-3.5 h-3.5" />
                  </button>
                )}
                <button 
                  onClick={(e) => { e.stopPropagation(); setPrintPO(r); }} 
                  className="p-1 text-slate-400 hover:text-emerald-600 rounded hover:bg-slate-100"
                  title="Print PO Document"
                >
                  <Printer className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          }}
        />
      </div>



      {/* Dynamic PO Print / Template Modal */}
      <Modal
        open={!!printPO}
        onClose={() => setPrintPO(null)}
        title={`Purchase Order: ${printPO?.po_number}`}
        subtitle="Standard A4 Document Preview • Dynamic PO Template"
        size="4xl"
        footer={
          <div className="flex items-center justify-between w-full">
            <span className="text-xs text-slate-400">Layout driven dynamically by PO Template Settings</span>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPrintPO(null)}>Close</Button>
              <Button 
                icon={<Printer className="w-3.5 h-3.5" />} 
                onClick={() => {
                  const poNum = printPO?.po_number || 'PO';
                  const el = document.getElementById('printable-po-document');
                  if (el) {
                    printHtmlElement(el, poNum);
                  } else {
                    const origTitle = document.title;
                    document.title = poNum;
                    window.print();
                    setTimeout(() => { document.title = origTitle; }, 1000);
                  }
                }}
              >
                Print / Save A4 PDF
              </Button>
            </div>
          </div>
        }
      >
        {printPO && (
          <div className="overflow-y-auto max-h-[78vh] p-4 sm:p-6 bg-slate-200/90 rounded-lg flex justify-center">
            <div className="w-full flex justify-center shadow-lg rounded">
              <DynamicPOTemplate
                settings={templateData?.settings || {}}
                columns={templateData?.columns || []}
                processFields={templateData?.process_fields || []}
                terms={templateData?.terms || []}
                signatures={templateData?.signatures || []}
                poData={printPO}
                categories={categories}
                selectedCategoryId={printPO.category_id}
                isPrintPreview={true}
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Unordered Production BOM Materials Modal */}
      <Modal
        open={unorderedModalOpen}
        onClose={() => setUnorderedModalOpen(false)}
        title="Unordered Production BOM Materials"
        subtitle="Track, filter and issue purchase orders for pending BOM components across all active production orders."
        size="xl"
      >
        <UnorderedBOMItemsSection
          onOrderMaterial={(item) => {
            setUnorderedModalOpen(false);
            const matchedCat = categories.find(c => c.name.toLowerCase() === (item.category_name || '').toLowerCase());
            const catId = item.category_id ? String(item.category_id) : (matchedCat ? String(matchedCat.id) : (categories.length > 0 ? String(categories[0].id) : ''));
            const supId = item.supplier_id ? String(item.supplier_id) : (suppliers.length > 0 ? String(suppliers[0].id) : '');
            
            setForm(prev => ({
              ...prev,
              supplier_id: supId,
              category_id: catId,
              production_order_id: String(item.production_order_id),
              remarks: `PO for ${item.material_name} (Order ${item.production_order_number})`,
            }));
            if (catId) {
              applyCategorySelection(catId);
            }
            setItems([
              calcItem({
                order_no: item.production_order_number || 'ORD-001',
                material_id: item.material_id || undefined,
                material_code: item.material_code || undefined,
                item_code: item.material_code || undefined,
                item_description: item.material_name,
                description: item.material_name,
                accessory_name: item.material_name,
                size: item.size || '',
                model: item.model || '',
                length: item.length || '',
                thickness: item.thickness || '',
                quantity: Number(item.remaining_unordered_quantity) || 1,
                qty: Number(item.remaining_unordered_quantity) || 1,
                uom: item.uom || 'PCS',
                rate: Number(item.unit_cost) || 0,
                tax_percent: 5,
              })
            ]);
            setCreateOpen(true);
          }}
          onRefreshParent={() => {
            load();
          }}
        />
      </Modal>

      {/* Cancel PO & Reissue PO Modals for Listing */}
      {renderCancelModal()}
      {renderReissueModal()}
    </div>
  );
}
