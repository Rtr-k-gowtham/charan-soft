// src/components/production/StageOrderSwitcher.tsx
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { ProductionOrder } from '../../types';

interface StageOrderSwitcherProps {
  currentOrderId: number | string;
  stageBasePath: string; // e.g. '/production/po', '/production/dyeing'
  preserveQuery?: string; // e.g. '?create=true'
}

export default function StageOrderSwitcher({
  currentOrderId,
  stageBasePath,
  preserveQuery = '',
}: StageOrderSwitcherProps) {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<ProductionOrder[]>([]);

  useEffect(() => {
    api.getProductionOrders()
      .then((res: any) => {
        const list = Array.isArray(res) ? res : (res?.data || []);
        setOrders(list);
      })
      .catch(() => setOrders([]));
  }, []);

  if (orders.length === 0) return null;

  return (
    <div className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1 shadow-2xs">
      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Order:</span>
      <select
        value={String(currentOrderId)}
        onChange={(e) => {
          const nextId = e.target.value;
          if (nextId && nextId !== String(currentOrderId)) {
            navigate(`${stageBasePath}/${nextId}${preserveQuery}`);
          }
        }}
        className="text-xs font-semibold text-brand-700 bg-transparent focus:outline-none max-w-[210px] truncate cursor-pointer"
        title="Switch Production Order"
      >
        {orders.map((o) => (
          <option key={o.id} value={String(o.id)}>
            {o.order_number} — {o.title}
          </option>
        ))}
      </select>
    </div>
  );
}
