'use client';

import * as React from 'react';
import { LumoAuthNextProvider } from '@lumoauth/nextjs';
import {
  readPendingOrder,
  readStoredBasket,
  writePendingOrder,
  writeStoredBasket,
  type BasketItem,
  type PendingGuestOrder,
} from '@/lib/basket';
import { CATALOG } from '@/lib/catalog';
import type { FlowStep } from '@/components/HowThisWorks';

interface ShopContextValue {
  items: BasketItem[];
  totalCount: number;
  subtotalCents: number;
  addItem: (sku: string) => void;
  updateQty: (sku: string, delta: number) => void;
  clearBasket: () => void;
  pendingOrder: PendingGuestOrder | null;
  setPendingOrder: (order: PendingGuestOrder | null) => void;
  steps: FlowStep[];
  recordStep: (step: FlowStep) => void;
  clearSteps: () => void;
}

const ShopContext = React.createContext<ShopContextValue | null>(null);

export function useShop(): ShopContextValue {
  const ctx = React.useContext(ShopContext);
  if (!ctx) throw new Error('useShop must be used inside Providers');
  return ctx;
}

function ShopStateProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = React.useState<BasketItem[]>([]);
  const [pendingOrder, setPendingOrderState] = React.useState<PendingGuestOrder | null>(null);
  const [steps, setSteps] = React.useState<FlowStep[]>([
    {
      id: 'storefront-ready',
      title: 'Browse the catalogue as a guest',
      state: 'done',
      note: 'No sign-up form is shown while shopping. Add an item and head to checkout.',
      docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/magic-link',
    },
  ]);

  React.useEffect(() => {
    setItems(readStoredBasket());
    setPendingOrderState(readPendingOrder());
  }, []);

  const addItem = React.useCallback((sku: string) => {
    setItems((prev) => {
      const existing = prev.find((entry) => entry.sku === sku);
      const next = existing
        ? prev.map((entry) =>
            entry.sku === sku ? { ...entry, quantity: entry.quantity + 1 } : entry,
          )
        : [...prev, { sku, quantity: 1 }];
      writeStoredBasket(next);
      return next;
    });
  }, []);

  const updateQty = React.useCallback((sku: string, delta: number) => {
    setItems((prev) => {
      const next = prev
        .map((entry) =>
          entry.sku === sku ? { ...entry, quantity: entry.quantity + delta } : entry,
        )
        .filter((entry) => entry.quantity > 0);
      writeStoredBasket(next);
      return next;
    });
  }, []);

  const clearBasket = React.useCallback(() => {
    setItems([]);
    writeStoredBasket([]);
  }, []);

  const setPendingOrder = React.useCallback((order: PendingGuestOrder | null) => {
    setPendingOrderState(order);
    writePendingOrder(order);
  }, []);

  const recordStep = React.useCallback((step: FlowStep) => {
    setSteps((prev) => {
      const idx = prev.findIndex((s) => s.id === step.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = step;
        return copy;
      }
      return [...prev, step];
    });
  }, []);

  const clearSteps = React.useCallback(() => setSteps([]), []);

  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const subtotalCents = items.reduce((sum, item) => {
    const product = CATALOG.find((p) => p.sku === item.sku);
    return sum + (product ? product.priceCents * item.quantity : 0);
  }, 0);

  const value = React.useMemo<ShopContextValue>(
    () => ({
      items,
      totalCount,
      subtotalCents,
      addItem,
      updateQty,
      clearBasket,
      pendingOrder,
      setPendingOrder,
      steps,
      recordStep,
      clearSteps,
    }),
    [
      items,
      totalCount,
      subtotalCents,
      addItem,
      updateQty,
      clearBasket,
      pendingOrder,
      setPendingOrder,
      steps,
      recordStep,
      clearSteps,
    ],
  );

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export function Providers({
  children,
  configured,
}: {
  children: React.ReactNode;
  configured: boolean;
}) {
  const orgId = process.env.NEXT_PUBLIC_LUMOAUTH_ORG_ID;
  const clientId = process.env.NEXT_PUBLIC_LUMOAUTH_CLIENT_ID;
  const domain = process.env.NEXT_PUBLIC_LUMOAUTH_DOMAIN;

  if (!configured || !orgId || !clientId) {
    return <ShopStateProvider>{children}</ShopStateProvider>;
  }

  return (
    <LumoAuthNextProvider domain={domain} orgId={orgId} clientId={clientId} basePath="/api/auth">
      <ShopStateProvider>{children}</ShopStateProvider>
    </LumoAuthNextProvider>
  );
}
