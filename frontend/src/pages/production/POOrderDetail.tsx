import React, { useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useStageBackNavigation } from '../../utils/navigation';
import { api } from '../../lib/api';
import StageOrderSwitcher from '../../components/production/StageOrderSwitcher';
import { ProductionOrder, ProductionOrderBOMReport, ProductionStage, PurchaseOrder } from '../../types';
import PageHeader from '../../components/ui/PageHeader';
import StatusBadge from '../../components/ui/StatusBadge';
import Button from '../../components/ui/Button';
import BuyerAvatar from '../../components/ui/BuyerAvatar';
import Modal from '../../components/ui/Modal';
import FormField from '../../components/ui/FormField';
import CategoryPOIssuer from '../../components/production/CategoryPOIssuer';
import PendingApprovalBanner from '../../components/production/PendingApprovalBanner';
import StageModificationModal from '../../components/production/StageModificationModal';
import {
  ArrowLeft,
  ShoppingCart,
  RefreshCw,
  Printer,
  CheckCircle2,
  AlertTriangle,
  Package,
  Layers,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Calendar,
  DollarSign,
  AlertCircle,
  Scissors,
  CheckCheck,
  Building2,
  FileText,
  Send,
  Boxes,
  ExternalLink,
  Edit3
} from 'lucide-react';

const fmt = (n: number, decimals = 0) =>
  new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(n || 0);

const fmtCurrency = (n: number) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(n || 0);

export default function POOrderDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const handleBack = useStageBackNavigation('/production/po');

  const [order, setOrder] = useState<ProductionOrder | null>(null);
  const [bomReport, setBomReport] = useState<ProductionOrderBOMReport | null>(null);
  const [stages, setStages] = useState<ProductionStage[]>([]);
  const [existingPOs, setExistingPOs] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [modModalOpen, setModModalOpen] = useState(false);
  const [selectedRecordForMod, setSelectedRecordForMod] = useState<{
    type: string;
    id: number;
    identifier?: string;
    data?: any;
  } | null>(null);

  useEffect(() => {
    if (location.state?.successMessage) {
      setSuccessToast(location.state.successMessage);
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);


  // Advance to Inward Stage Modal
  const [moveOpen, setMoveOpen] = useState(false);
  const [selectedNextStageId, setSelectedNextStageId] = useState('3');
  const [moveNotes, setMoveNotes] = useState('Purchase Orders issued and ready for material inward.');
  const [savingMove, setSavingMove] = useState(false);

  const loadData = async () => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const [orderRes, bomData, stgData, poRes] = await Promise.all([
        api.getProductionOrder(Number(id)),
        api.getOrderMaterialRequirements(id).catch(() => null),
        api.getProductionStages().catch(() => []),
        api.getPurchaseOrders().catch(() => []),
      ]);

      const ord = (orderRes as any)?.data || orderRes;
      setOrder(ord);

      if (bomData) {
        const report = (bomData as any)?.data || (bomData as ProductionOrderBOMReport);
        try {
          const saved = localStorage.getItem(`cheran_order_bom_${id}`);
          if (saved) {
            const parsed = JSON.parse(saved);
            if (Array.isArray(parsed) && parsed.length > 0) {
              report.total_materials = parsed;
              report.summary = {
                ...report.summary,
                total_distinct_materials: parsed.length,
                total_estimated_cost: parsed.reduce(
                  (sum: number, it: any) => sum + (Number(it.total_required_qty || 0) * Number(it.unit_cost || 0)),
                  0
                ),
              };
            }
          }
        } catch (e) {}
        setBomReport(report);
      }

      setStages((stgData || []) as ProductionStage[]);

      const allPOs = (poRes || []) as PurchaseOrder[];
      const ordNum = ord?.order_number || '';
      const related = allPOs.filter(po => {
        if (po.production_order_id && String(po.production_order_id) === String(id)) return true;
        if (po.production_order_number && po.production_order_number === ordNum) return true;
        if (po.remarks && ordNum && po.remarks.includes(ordNum)) return true;
        if (Array.isArray(po.items) && ordNum && po.items.some((it: any) => it.order_no === ordNum)) return true;
        return false;
      });
      setExistingPOs(related);
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to load project PO stage details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [id]);

  useEffect(() => {
    if (successToast) {
      const timer = setTimeout(() => setSuccessToast(null), 3500);
      return () => clearTimeout(timer);
    }
  }, [successToast]);

  const handleAdvanceToNextStage = async () => {
    if (!order || !order.items || order.items.length === 0) return;
    setSavingMove(true);
    try {
      await Promise.all(
        order.items.map(it =>
          api.moveStage({
            order_item_id: it.id,
            to_stage_id: Number(selectedNextStageId),
            quantity_moved: it.total_quantity || it.current_stage_quantity || 1,
            remarks: moveNotes || 'Purchase Orders verified, advancing to Inward stage',
          })
        )
      );
      setSuccessToast(`Order ${order.order_number} successfully advanced to Stage 03: Inward!`);
      setMoveOpen(false);
      navigate(`/production/inward/${order.id}`);
    } catch (err: unknown) {
      setError((err as Error).message || 'Failed to advance order stage');
    } finally {
      setSavingMove(false);
    }
  };

  const totalGarments = order?.items?.reduce((sum, it) => sum + (it.total_quantity || 0), 0) || 0;
  const draftPOs = existingPOs.filter(p => (p.status || '').toLowerCase() === 'draft');
  const issuedPOs = existingPOs.filter(p => (p.status || '').toLowerCase() !== 'draft');
  const totalPOAmount = existingPOs.reduce((sum, p) => sum + Number(p.net_amount || 0), 0);

  const inwardStage = stages.find(s => s.code === 'INW' || s.name.toLowerCase().includes('inward')) || {
    id: 3,
    name: 'Inward',
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-slate-400">
        <RefreshCw className="w-8 h-8 animate-spin text-brand-600 mb-3" />
        <p className="text-xs font-semibold">Loading Stage 02: Purchase Order Workspace...</p>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="p-8 text-center bg-white rounded-xl border border-slate-200 m-4">
        <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-2" />
        <h3 className="text-sm font-bold text-slate-800">Order Not Found</h3>
        <p className="text-xs text-slate-500 mt-1">Unable to locate production order #{id}.</p>
        <Button onClick={handleBack} className="mt-4 text-xs">
          Return to PO Stage
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-screen bg-slate-50/50">
      {/* Toast Alert */}
      {successToast && (
        <div className="fixed top-4 right-4 z-50 bg-emerald-700 text-white px-4 py-2.5 rounded-lg shadow-lg text-xs font-semibold flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
          <CheckCircle2 className="w-4 h-4" />
          <span>{successToast}</span>
        </div>
      )}

      {/* Header */}
      <PageHeader
        title={`Stage 02: Purchase Orders — ${order.order_number}`}
        subtitle={`Order Title: ${order.title || 'Garment Production Order'} • Buyer: ${order.customer_name || 'Direct Buyer'}`}
        breadcrumb={[
          { label: 'Production', href: '/production/orders' },
          { label: '02. PO Stage', href: '/production/po' },
          { label: order.order_number },
        ]}
        actions={
          <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap w-full sm:w-auto">
            <StageOrderSwitcher currentOrderId={order.id} stageBasePath="/production/po" />
            <button
              onClick={handleBack}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition shadow-2xs min-h-[36px]"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Back to PO Stage</span>
              <span className="inline sm:hidden">Back</span>
            </button>

            <button
              onClick={loadData}
              title="Refresh POs"
              className="p-2 text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition shadow-2xs min-h-[36px] min-w-[36px] flex items-center justify-center"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <Button
              variant="outline"
              icon={<Edit3 className="w-3.5 h-3.5 text-slate-600" />}
              onClick={() => {
                setSelectedRecordForMod(null);
                setModModalOpen(true);
              }}
              className="text-xs font-semibold text-slate-700 border-slate-200 hover:bg-slate-50 min-h-[36px] px-3"
            >
              <span className="hidden sm:inline">Request Modification</span>
              <span className="inline sm:hidden">Edit</span>
            </Button>

            <Button
              icon={<ChevronRight className="w-4 h-4 stroke-[2.5]" />}
              onClick={() => setMoveOpen(true)}
              className="bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-xs whitespace-nowrap min-h-[36px] px-3.5"
            >
              <span className="hidden sm:inline">Advance to Stage 03: Inward</span>
              <span className="inline sm:hidden">To Inward</span>
            </Button>
          </div>
        }
      />

      <div className="p-3 sm:p-5 max-w-7xl mx-auto w-full space-y-3 sm:space-y-4">
        {/* Pending Approval Banner */}
        <PendingApprovalBanner orderId={Number(order.id)} stageId={2} />

        {/* Project Master Info Banner */}
        <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-2xs flex flex-col md:flex-row items-start md:items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-start sm:items-center gap-3 min-w-0 w-full md:w-auto">
            <BuyerAvatar
              buyer={{
                id: order.customer_id,
                code: order.customer_code,
                name: order.customer_name,
                avatar_style: order.customer_avatar_style,
                avatar_seed: order.customer_avatar_seed,
                avatar_config: order.customer_avatar_config,
              }}
              size="lg"
              shape="circle"
              className="shrink-0"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <span className="font-mono font-bold text-xs sm:text-sm text-brand-700 bg-brand-50 px-2 py-0.5 rounded border border-brand-200">
                  {order.order_number}
                </span>
                <span className="text-xs font-bold text-slate-800 truncate max-w-[150px] sm:max-w-none">
                  {order.customer_name || 'Direct Buyer'}
                </span>
                {order.customer_code && (
                  <span className="text-[10px] font-mono text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                    {order.customer_code}
                  </span>
                )}
                <StatusBadge status={order.priority || 'Medium'} />
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Current Stage: 02. PO
                </span>
              </div>
              <p className="text-xs font-medium text-slate-600 truncate mt-1">
                {order.title || 'Production Order'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4 text-xs shrink-0 self-stretch md:self-center border-t md:border-t-0 pt-2.5 md:pt-0 w-full md:w-auto justify-between md:justify-end">
            <div>
              <span className="text-[10px] text-slate-400 block font-medium uppercase tracking-wider">Target Delivery</span>
              <span className="text-xs font-semibold text-slate-700 flex items-center gap-1 mt-0.5">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                {order.target_delivery_date || '—'}
              </span>
            </div>
            <div>
              <span className="text-[10px] text-slate-400 block font-medium uppercase tracking-wider text-right md:text-left">Order Quantity</span>
              <span className="font-mono font-bold text-sm text-brand-700 block text-right md:text-left">
                {fmt(totalGarments)} <span className="text-xs font-normal text-slate-500">pcs</span>
              </span>
            </div>
          </div>
        </div>

        {/* 4 PO Workspace KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3">
          <div className="bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between min-w-0">
            <div className="min-w-0 flex-1 pr-1.5">
              <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 uppercase tracking-wider truncate">Total POs</p>
              <p className="text-base sm:text-lg font-bold text-slate-800 mt-0.5 truncate">
                {existingPOs.length}{' '}
                <span className="text-[10px] sm:text-xs font-normal text-slate-400">
                  ({issuedPOs.length} Issued)
                </span>
              </p>
            </div>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shrink-0">
              <ShoppingCart className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>

          <div className="bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between min-w-0">
            <div className="min-w-0 flex-1 pr-1.5">
              <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 uppercase tracking-wider truncate">PO Committed</p>
              <p className="text-base sm:text-lg font-bold text-emerald-600 mt-0.5 truncate">
                {fmtCurrency(totalPOAmount)}
              </p>
            </div>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 shrink-0">
              <DollarSign className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>

          <div className="bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between min-w-0">
            <div className="min-w-0 flex-1 pr-1.5">
              <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 uppercase tracking-wider truncate">Raw Materials</p>
              <p className="text-base sm:text-lg font-bold text-slate-800 mt-0.5 truncate">
                {bomReport?.total_materials?.length || 0}{' '}
                <span className="text-[10px] sm:text-xs font-normal text-slate-400">items</span>
              </p>
            </div>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-sky-50 border border-sky-100 flex items-center justify-center text-sky-600 shrink-0">
              <Layers className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>

          <div className="bg-white p-3 sm:p-3.5 rounded-xl border border-slate-200 shadow-2xs flex items-center justify-between min-w-0">
            <div className="min-w-0 flex-1 pr-1.5">
              <p className="text-[10px] sm:text-[11px] font-medium text-slate-500 uppercase tracking-wider truncate">Next Stage</p>
              <p className="text-xs sm:text-sm font-bold text-brand-700 mt-1 truncate">
                03. Inward
              </p>
            </div>
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-brand-50 border border-brand-100 flex items-center justify-center text-brand-600 shrink-0">
              <Boxes className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </div>
          </div>
        </div>

        {/* MAIN STAGE WORKSPACE: All POs, In-Stage PO Editor, Direct Issuance & Category PO Generator */}
        <CategoryPOIssuer
          orderId={order.id}
          orderNumber={order.order_number}
          orderTitle={order.title}
          targetDeliveryDate={order.target_delivery_date}
          materials={bomReport?.total_materials || []}
          onPOCreated={(poNum) => {
            setSuccessToast(`Purchase Order ${poNum} created successfully!`);
            loadData();
          }}
          onRequestRecordModification={(po) => {
            setSelectedRecordForMod({
              type: 'purchase_orders',
              id: po.id,
              identifier: `PO #${po.po_number || po.id}`,
              data: po,
            });
            setModModalOpen(true);
          }}
        />
      </div>

      {/* Advance to Inward Modal */}
      <Modal
        open={moveOpen}
        onClose={() => setMoveOpen(false)}
        title="Advance Order to Stage 03: Inward"
        subtitle={`All ${order.items?.length || 0} products in Order ${order.order_number} will move to the next stage.`}
      >
        <div className="space-y-4">
          <FormField label="Next Production Stage" required>
            <select
              value={selectedNextStageId}
              onChange={e => setSelectedNextStageId(e.target.value)}
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 font-medium focus:ring-1 focus:ring-brand-500"
            >
              {stages
                .filter(s => s.code !== 'PO' && s.code !== 'REQ')
                .map(s => (
                  <option key={s.id} value={s.id}>
                    Step {String(s.sequence_order).padStart(2, '0')}: {s.name}
                  </option>
                ))}
            </select>
          </FormField>

          <FormField label="Transfer Notes & Inward Instructions">
            <textarea
              rows={3}
              value={moveNotes}
              onChange={e => setMoveNotes(e.target.value)}
              placeholder="e.g. POs issued, fabrics arriving tomorrow, ready for inward verification."
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:ring-1 focus:ring-brand-500"
            />
          </FormField>

          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setMoveOpen(false)}
              className="px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg transition min-h-[36px] w-full sm:w-auto"
            >
              Cancel
            </button>
            <Button
              onClick={handleAdvanceToNextStage}
              loading={savingMove}
              className="bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs min-h-[36px] w-full sm:w-auto"
            >
              Confirm & Advance
            </Button>
          </div>
        </div>
      </Modal>

      {/* Stage 02 PO Modification Request Modal */}
      {order && (
        <StageModificationModal
          isOpen={modModalOpen}
          onClose={() => {
            setModModalOpen(false);
            setSelectedRecordForMod(null);
          }}
          orderId={Number(order.id)}
          orderNumber={order.order_number}
          orderTitle={order.title}
          stageId={2}
          stageName="02. PO"
          targetRecord={selectedRecordForMod}
          currentSnapshot={{
            order_title: order.title,
            target_delivery_date: order.target_delivery_date,
            priority: order.priority,
            purchase_orders: existingPOs,
            notes: order.notes,
          }}
          onSuccess={() => {
            setSuccessToast('Modification request submitted to Admin for approval!');
            loadData();
          }}
        />
      )}
    </div>
  );
}
