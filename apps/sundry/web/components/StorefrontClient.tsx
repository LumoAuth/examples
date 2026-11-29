'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, Minus, Plus, ShoppingBag, Sparkles } from 'lucide-react';
import { CATALOG, formatMoney, type Product } from '@/lib/catalog';
import { useShop } from '@/app/providers';
import { HowThisWorks } from '@/components/HowThisWorks';

function ProductArtwork({ sku }: { sku: string }) {
  if (sku === 'kettle-gooseneck') {
    return (
      <svg viewBox="0 0 160 110" className="sn-art" aria-hidden="true">
        <rect x="0" y="0" width="160" height="110" rx="12" fill="#f3ede4" />
        <ellipse cx="78" cy="90" rx="34" ry="7" fill="#d6cdc0" />
        <path d="M52 44h48l6 42H46z" fill="#292524" />
        <rect x="58" y="34" width="36" height="10" rx="4" fill="#44403c" />
        <circle cx="76" cy="30" r="5" fill="#9a3412" />
        <path d="M52 72C34 72 32 42 22 36" fill="none" stroke="#292524" strokeWidth="6" strokeLinecap="round" />
        <path d="M100 48c16 0 20 26 2 30" fill="none" stroke="#292524" strokeWidth="6" strokeLinecap="round" />
      </svg>
    );
  }
  if (sku === 'mug-stoneware') {
    return (
      <svg viewBox="0 0 160 110" className="sn-art" aria-hidden="true">
        <rect x="0" y="0" width="160" height="110" rx="12" fill="#f3ede4" />
        <ellipse cx="76" cy="88" rx="30" ry="7" fill="#d6cdc0" />
        <rect x="48" y="34" width="52" height="52" rx="10" fill="#e7e0d4" stroke="#78716c" strokeWidth="2" />
        <rect x="48" y="72" width="52" height="14" rx="5" fill="#c27c5a" />
        <path d="M100 44c18 0 18 28 0 28" fill="none" stroke="#78716c" strokeWidth="6" strokeLinecap="round" />
        <circle cx="66" cy="50" r="2" fill="#78716c" />
        <circle cx="82" cy="58" r="1.5" fill="#78716c" />
        <circle cx="73" cy="63" r="1.5" fill="#78716c" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 160 110" className="sn-art" aria-hidden="true">
      <rect x="0" y="0" width="160" height="110" rx="12" fill="#f3ede4" />
      <ellipse cx="80" cy="92" rx="32" ry="6" fill="#d6cdc0" />
      <path d="M58 22h44l-8 22H66z" fill="#78716c" />
      <rect x="60" y="44" width="40" height="44" rx="8" fill="#1c1917" />
      <rect x="66" y="66" width="28" height="18" rx="4" fill="#44403c" />
      <circle cx="80" cy="54" r="5" fill="#9a3412" />
    </svg>
  );
}

export function StorefrontClient() {
  const { items, totalCount, subtotalCents, addItem, updateQty, steps, recordStep, clearSteps } =
    useShop();

  function handleAdd(product: Product) {
    addItem(product.sku);
    recordStep({
      id: 'basket-updated',
      title: `Added ${product.name} to the guest basket`,
      state: 'done',
      note: 'Basket state stays in the browser until you enter an email address at checkout.',
      docsHref: 'https://docs.lumoauth.dev/user-guide/authentication/magic-link',
    });
  }

  return (
    <div className="sn-shell">
      <div className="sn-main">
        <section className="sn-hero">
          <p className="sn-eyebrow">
            <Sparkles size={13} aria-hidden="true" />
            Passwordless retail storefront
          </p>
          <h1>Morning essentials, no sign-up wall.</h1>
          <p className="sn-muted">
            Add a kettle, stoneware mug, or burr grinder to your basket. At checkout, type an email
            address: LumoAuth sends a Sundry-branded sign-in link, converts your guest basket into a
            customer order, and asks for your name and phone number gradually on later visits.
          </p>
        </section>

        <section className="sn-grid" aria-label="Product catalogue">
          {CATALOG.map((product) => {
            const inBasket = items.find((entry) => entry.sku === product.sku);
            return (
              <article key={product.sku} className="sn-card sn-product">
                <ProductArtwork sku={product.sku} />
                <div className="sn-product-head">
                  <span className="sn-pill">{product.badge}</span>
                  <strong className="sn-price">{formatMoney(product.priceCents)}</strong>
                </div>
                <h2>{product.name}</h2>
                <p className="sn-muted sn-small">{product.subtitle}</p>
                <p className="sn-detail">{product.details}</p>

                <div className="sn-product-actions">
                  {inBasket ? (
                    <div className="sn-qty-row">
                      <button
                        type="button"
                        className="sn-icon-btn"
                        aria-label={`Remove one ${product.name}`}
                        onClick={() => updateQty(product.sku, -1)}
                      >
                        <Minus size={14} aria-hidden="true" />
                      </button>
                      <span className="sn-qty-val">{inBasket.quantity} in basket</span>
                      <button
                        type="button"
                        className="sn-icon-btn"
                        aria-label={`Add one more ${product.name}`}
                        onClick={() => handleAdd(product)}
                      >
                        <Plus size={14} aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="sn-btn sn-btn-primary"
                      onClick={() => handleAdd(product)}
                    >
                      <ShoppingBag size={15} aria-hidden="true" />
                      Add to basket
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>

        <section className="sn-card sn-basket-bar" aria-label="Basket summary">
          <div>
            <strong>
              {totalCount === 0
                ? 'Your basket is empty'
                : `${totalCount} item${totalCount === 1 ? '' : 's'} · ${formatMoney(subtotalCents)}`}
            </strong>
            <p className="sn-muted sn-small">
              {totalCount === 0
                ? 'Put the Electric Kettle in your basket to start the guest checkout flow.'
                : 'Proceed to email-first checkout to receive a single-use Sundry magic link.'}
            </p>
          </div>
          <Link href="/checkout" className="sn-btn sn-btn-primary">
            Go to checkout
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </section>
      </div>

      <div className="sn-aside">
        <HowThisWorks steps={steps} onClear={clearSteps} />
      </div>
    </div>
  );
}
