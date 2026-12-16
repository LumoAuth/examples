// Cartwise specialty coffee catalog, per-Session shopping carts, per-account
// orders, OpenAPI description, and shop task list.
//
// State is stored in memory for the walkthrough:
//   - Carts are keyed by LumoAuth's `session.id` (works signed out or signed in).
//   - Orders are keyed by `account.sub` (never by the agent's self-chosen `userId`).

import { randomBytes } from 'node:crypto';

export const CATALOG = [
  {
    sku: 'ethiopia-yirgacheffe-340g',
    name: 'Ethiopia Yirgacheffe Whole Bean (340g)',
    roaster: 'Northwind Roasters',
    roast: 'light',
    tasting_notes: ['jasmine', 'bergamot', 'peach'],
    price_usd: 21.0,
    in_stock: true,
  },
  {
    sku: 'northwind-house-espresso-1kg',
    name: 'Northwind House Espresso Blend (1kg)',
    roaster: 'Northwind Roasters',
    roast: 'medium',
    tasting_notes: ['dark chocolate', 'hazelnut', 'caramel'],
    price_usd: 46.0,
    in_stock: true,
  },
  {
    sku: 'colombia-huila-filter-340g',
    name: 'Colombia Huila Washed Filter (340g)',
    roaster: 'Acme Coffee Collective',
    roast: 'medium-light',
    tasting_notes: ['red plum', 'panela', 'citrus'],
    price_usd: 19.5,
    in_stock: true,
  },
  {
    sku: 'decaf-mountain-water-340g',
    name: 'Mountain Water Decaf Whole Bean (340g)',
    roaster: 'Globex Roastery',
    roast: 'medium',
    tasting_notes: ['milk chocolate', 'toasted almond'],
    price_usd: 18.0,
    in_stock: true,
  },
];

const catalogBySku = new Map(CATALOG.map((item) => [item.sku, item]));

// Session id (number from req.poppy.session.id) -> Map<sku, quantity>
const cartsBySession = new Map();

// Account subject (req.poppy.account.sub) -> Order[]
const ordersByAccount = new Map();

// `${accountSub}:${idempotencyKey}` -> Order (makes retried writes safe)
const ordersByIdempotencyKey = new Map();

export function findProduct(sku) {
  return catalogBySku.get(String(sku || '').trim()) ?? null;
}

export function getCart(sessionId) {
  const map = cartsBySession.get(sessionId);
  if (!map || map.size === 0) {
    return { items: [], subtotal_usd: 0 };
  }
  const items = [];
  let subtotal = 0;
  for (const [sku, quantity] of map.entries()) {
    const product = catalogBySku.get(sku);
    if (!product) continue;
    const lineTotal = Number((product.price_usd * quantity).toFixed(2));
    subtotal += lineTotal;
    items.push({
      sku: product.sku,
      name: product.name,
      quantity,
      unit_price_usd: product.price_usd,
      line_total_usd: lineTotal,
    });
  }
  return { items, subtotal_usd: Number(subtotal.toFixed(2)) };
}

export function addToCart(sessionId, sku, quantity = 1) {
  const product = findProduct(sku);
  if (!product) return { error: `Unknown SKU "${sku}".` };
  const qty = Number.isInteger(quantity) && quantity > 0 && quantity <= 20 ? quantity : null;
  if (!qty) return { error: 'Quantity must be an integer between 1 and 20.' };

  let map = cartsBySession.get(sessionId);
  if (!map) {
    map = new Map();
    cartsBySession.set(sessionId, map);
  }
  map.set(product.sku, Math.min(20, (map.get(product.sku) ?? 0) + qty));
  return { cart: getCart(sessionId) };
}

export function clearCart(sessionId) {
  cartsBySession.delete(sessionId);
  return { items: [], subtotal_usd: 0 };
}

export function ordersOf(accountSub) {
  if (!ordersByAccount.has(accountSub)) {
    ordersByAccount.set(accountSub, [
      {
        id: 'ord_cw_1042',
        status: 'delivered',
        created_at: '2026-11-12T15:30:00Z',
        placed_by_agent: null,
        items: [
          {
            sku: 'ethiopia-yirgacheffe-340g',
            name: 'Ethiopia Yirgacheffe Whole Bean (340g)',
            quantity: 1,
            unit_price_usd: 21.0,
            line_total_usd: 21.0,
          },
        ],
        total_usd: 21.0,
      },
      {
        id: 'ord_cw_1089',
        status: 'shipped',
        created_at: '2026-11-22T09:15:00Z',
        placed_by_agent: null,
        items: [
          {
            sku: 'colombia-huila-filter-340g',
            name: 'Colombia Huila Washed Filter (340g)',
            quantity: 2,
            unit_price_usd: 19.5,
            line_total_usd: 39.0,
          },
        ],
        total_usd: 39.0,
      },
    ]);
  }
  return ordersByAccount.get(accountSub);
}

/**
 * Place a coffee order for an authenticated account.
 * Accepts explicit items, a single sku/quantity, or falls back to the Session's cart.
 */
export function placeOrder({ accountSub, sessionId, agentClientId, body, idempotencyKey }) {
  const idemKey = idempotencyKey ? `${accountSub}:${idempotencyKey}` : null;
  if (idemKey && ordersByIdempotencyKey.has(idemKey)) {
    return { order: ordersByIdempotencyKey.get(idemKey), replayed: true };
  }

  let requested = [];
  let usedCart = false;

  if (Array.isArray(body?.items) && body.items.length > 0) {
    requested = body.items;
  } else if (typeof body?.sku === 'string' && body.sku.trim() !== '') {
    requested = [{ sku: body.sku.trim(), quantity: body.quantity ?? 1 }];
  } else {
    const cart = getCart(sessionId);
    if (cart.items.length > 0) {
      requested = cart.items.map((item) => ({ sku: item.sku, quantity: item.quantity }));
      usedCart = true;
    }
  }

  if (requested.length === 0) {
    return {
      error: 'Order needs at least one item: add a SKU to the cart first or send { "sku": "ethiopia-yirgacheffe-340g", "quantity": 1 }.',
    };
  }

  const lineItems = [];
  let total = 0;
  for (const entry of requested) {
    const product = findProduct(entry?.sku);
    if (!product) {
      return { error: `Unknown SKU "${entry?.sku}".` };
    }
    const quantity = entry.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      return { error: 'Quantity must be an integer between 1 and 20.' };
    }
    const lineTotal = Number((product.price_usd * quantity).toFixed(2));
    total += lineTotal;
    lineItems.push({
      sku: product.sku,
      name: product.name,
      quantity,
      unit_price_usd: product.price_usd,
      line_total_usd: lineTotal,
    });
  }

  const order = {
    id: `ord_cw_${randomBytes(3).toString('hex')}`,
    status: 'confirmed',
    created_at: new Date().toISOString(),
    placed_by_agent: agentClientId,
    items: lineItems,
    total_usd: Number(total.toFixed(2)),
  };

  ordersOf(accountSub).unshift(order);
  if (usedCart) {
    clearCart(sessionId);
  }
  if (idemKey) {
    ordersByIdempotencyKey.set(idemKey, order);
  }

  return { order, replayed: false };
}

export function cancelOrder(accountSub, orderId) {
  const order = ordersOf(accountSub).find((candidate) => candidate.id === orderId);
  if (!order) return null;
  if (order.status === 'delivered') {
    return { error: 'Delivered orders cannot be cancelled.' };
  }
  order.status = 'cancelled';
  return { order };
}

export function buildShopTasks({ companyDomain, hostedTasksEndpoint, hostedFeedbackEndpoint }) {
  return {
    shop: 'Cartwise',
    supported_tasks: [
      {
        task: 'Browse the coffee catalog',
        endpoint: 'GET /api/catalog',
        scope_required: null,
        notes: 'Works in a signed-out Session.',
      },
      {
        task: 'Add coffee to a Session cart',
        endpoint: 'POST /api/cart',
        scope_required: null,
        notes: 'Cart state is stored under LumoAuth session.id.',
      },
      {
        task: 'List customer coffee orders',
        endpoint: 'GET /api/orders',
        scope_required: 'orders:read',
      },
      {
        task: 'Place or cancel a coffee order',
        endpoint: 'POST /api/orders',
        scope_required: 'orders:write',
      },
    ],
    excluded_tasks: [
      { task: 'Close an account' },
      {
        task: 'Pay with a gift card',
        alternative: {
          instructions: 'Gift cards are redeemed at checkout on the Cartwise website.',
          references: [{ type: 'web', url: `https://${companyDomain}/checkout` }],
        },
      },
    ],
    hosted_tasks_endpoint: hostedTasksEndpoint,
    feedback: hostedFeedbackEndpoint ? { endpoint: hostedFeedbackEndpoint } : null,
  };
}

export function buildOpenApiSpec(publicOrigin) {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Cartwise Shop API',
      version: '1.0.0',
      description: 'Specialty coffee catalog, Session cart, and customer orders protected by LumoAuth Personal Agent Protocol 1.0.',
    },
    servers: [{ url: publicOrigin }],
    paths: {
      '/api/catalog': {
        get: {
          operationId: 'listCatalog',
          summary: 'List specialty coffees and the current Session cart (works signed out).',
          responses: { 200: { description: 'Catalog and Session cart' } },
        },
      },
      '/api/cart': {
        get: {
          operationId: 'getCart',
          summary: 'Inspect the current Session cart.',
          responses: { 200: { description: 'Current Session cart' } },
        },
        post: {
          operationId: 'addToCart',
          summary: 'Add a coffee SKU to the current Session cart.',
          responses: { 200: { description: 'Updated Session cart' } },
        },
      },
      '/api/orders': {
        get: {
          operationId: 'listOrders',
          summary: 'List orders for the signed-in customer account.',
          'x-required-scope': 'orders:read',
          responses: { 200: { description: 'Customer orders' }, 401: { description: 'Sign-in required' } },
        },
        post: {
          operationId: 'placeOrder',
          summary: 'Place a new coffee order for the signed-in customer account.',
          'x-required-scope': 'orders:write',
          responses: { 201: { description: 'Created order' }, 401: { description: 'Sign-in required' }, 403: { description: 'Missing orders:write scope' } },
        },
      },
      '/api/orders/{id}/cancel': {
        post: {
          operationId: 'cancelOrder',
          summary: 'Cancel an unshipped or shipped order.',
          'x-required-scope': 'orders:write',
          responses: { 200: { description: 'Updated order' }, 404: { description: 'Order not found' } },
        },
      },
      '/api/tasks': {
        get: {
          operationId: 'listTasks',
          summary: 'Inspect tasks that Cartwise supports and excludes.',
          responses: { 200: { description: 'Supported and excluded tasks' } },
        },
      },
    },
  };
}
