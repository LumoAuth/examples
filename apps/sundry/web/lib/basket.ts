export interface BasketItem {
  sku: string;
  quantity: number;
}

export interface PendingGuestOrder {
  orderId: string;
  email: string;
  guestClaimToken: string;
  totalCents: number;
  createdAt: string;
}

const BASKET_KEY = 'sundry_basket_v1';
const PENDING_ORDER_KEY = 'sundry_pending_order_v1';

export function readStoredBasket(): BasketItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(BASKET_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is BasketItem =>
        Boolean(item) && typeof item.sku === 'string' && typeof item.quantity === 'number' && item.quantity > 0,
    );
  } catch {
    return [];
  }
}

export function writeStoredBasket(items: BasketItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BASKET_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors in restricted browsing contexts.
  }
}

export function readPendingOrder(): PendingGuestOrder | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PENDING_ORDER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingGuestOrder;
    return parsed?.orderId && parsed?.email ? parsed : null;
  } catch {
    return null;
  }
}

export function writePendingOrder(order: PendingGuestOrder | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!order) {
      window.localStorage.removeItem(PENDING_ORDER_KEY);
    } else {
      window.localStorage.setItem(PENDING_ORDER_KEY, JSON.stringify(order));
    }
  } catch {
    // Ignore storage errors.
  }
}
