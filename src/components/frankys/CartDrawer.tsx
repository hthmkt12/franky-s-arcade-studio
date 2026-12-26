import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";

import { computeTotals, formatPrice, getFreeShippingProgress, getProducts } from "@/lib/api/shop";
import { trackEvent } from "@/lib/analytics";
import { arcadeAudio } from "@/lib/audio/arcade-audio";
import { useCart } from "@/lib/cart/cart-context";
import { useQuery } from "@tanstack/react-query";

import { ErrorState } from "./ErrorState";
import { PixelHorse } from "./PixelHorse";

export function CartDrawer() {
  const cart = useCart();
  const panelRef = useRef<HTMLElement | null>(null);
  const {
    data: products,
    isError,
    isPending,
    refetch,
  } = useQuery({ queryKey: ["products"], queryFn: getProducts });

  // Escape closes; focus moves into the drawer so keyboard users are not stranded.
  useEffect(() => {
    if (!cart.isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cart.close();
      if (e.key !== "Tab" || !panelRef.current) return;
      const nodes = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    panelRef.current?.querySelector<HTMLElement>("button")?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [cart]);

  // Find upsell candidates not yet in cart (prioritize pins, then totes).
  // Computed before any early return so hook order stays stable across renders.
  const upsellProduct = useMemo(() => {
    if (!products || cart.lines.length === 0) return null;
    const cartProductIds = new Set(cart.lines.map((l) => l.productId));
    const pin = products.find(
      (p) => p.category === "pins" && !cartProductIds.has(p.id) && p.inStock,
    );
    if (pin) return pin;
    return (
      products.find((p) => p.category === "totes" && !cartProductIds.has(p.id) && p.inStock) ?? null
    );
  }, [products, cart.lines]);

  const items = products ? cart.buildView(products) : [];
  const totals = products ? computeTotals(cart.lines, products) : null;
  const totalQty = cart.lines.reduce((acc, l) => acc + l.qty, 0);
  const subtotalCents = totals?.subtotalCents ?? 0;

  useEffect(() => {
    if (cart.isOpen) {
      trackEvent("view_cart", {
        itemCount: totalQty,
        subtotalCents,
      });
    }
  }, [cart.isOpen, totalQty, subtotalCents]);

  if (!cart.isOpen) return null;

  const handleQuickAdd = (productId: string) => {
    cart.addItem(productId, "ONE", 1);
    const p = products?.find((item) => item.id === productId);
    trackEvent("add_to_cart", {
      productId,
      name: p?.name,
      size: "ONE",
      qty: 1,
      priceCents: p?.priceCents,
    });
    arcadeAudio.playAddCart();
    toast.success("★ 1-UP! ADDED TO CART ★");
  };

  const handleRemove = (productId: string, size: (typeof cart.lines)[0]["size"]) => {
    trackEvent("remove_from_cart", { productId, size });
    cart.removeItem(productId, size);
  };

  const handleProceedCheckout = () => {
    trackEvent("begin_checkout", {
      itemCount: cart.lines.reduce((acc, l) => acc + l.qty, 0),
      totalCents: totals?.totalCents ?? 0,
    });
    cart.close();
  };

  return (
    <div className="fixed inset-0 z-40 flex" onClick={cart.close}>
      <div className="flex-1" style={{ background: "rgba(0,0,0,0.55)" }} />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Your cart"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-cream border-l-2 border-ink flex flex-col shadow-arcade-modal"
        style={{ fontFamily: "var(--font-arcade)" }}
      >
        <div className="bg-marquee border-b-2 border-ink flex items-center justify-between px-4 h-14">
          <span style={{ fontSize: 11, fontWeight: 700 }} className="text-ink tracking-wider">
            ★ YOUR CART [{cart.itemCount}]
          </span>
          <button
            onClick={cart.close}
            aria-label="Close cart"
            className="w-11 h-11 rounded-btn border-2 border-ink bg-cream text-ink font-bold shadow-arcade-sm arcade-btn-active flex items-center justify-center text-xs hover:bg-ink hover:text-cream"
          >
            ✕
          </button>
        </div>

        {isError ? (
          <div className="flex-1 flex items-center justify-center p-4">
            <ErrorState
              compact
              message="COULD NOT LOAD YOUR CART ITEMS."
              onRetry={() => void refetch()}
            />
          </div>
        ) : isPending ? (
          <div className="flex-1 flex flex-col gap-3 p-4" aria-busy="true" aria-live="polite">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="border-2 border-pixel rounded-btn h-20 checker-bg opacity-40 animate-pulse"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div
            className="flex-1 flex flex-col items-center justify-center gap-4 p-8 text-center"
            style={{ fontSize: 11 }}
          >
            <PixelHorse size={6} />
            <p className="font-bold tracking-wider">EMPTY CART — INSERT COIN</p>
            <Link
              to="/shop"
              onClick={cart.close}
              className="bg-ink text-cream py-3 px-6 rounded-btn border-2 border-ink shadow-arcade-sm arcade-btn-active hover:bg-marquee hover:text-ink transition-colors font-bold"
              style={{ fontSize: 10, letterSpacing: 1 }}
            >
              KEEP SHOPPING
            </Link>
          </div>
        ) : (
          <>
            <ul className="flex-1 overflow-auto p-4 flex flex-col gap-3">
              {items.map((it) => (
                <li
                  key={`${it.productId}-${it.size}`}
                  className="border-2 border-ink rounded-card p-3 flex items-center gap-3 bg-cream shadow-arcade-sm"
                >
                  <img
                    src={it.product.image.url}
                    alt={it.product.image.alt}
                    width={56}
                    height={56}
                    className="w-14 h-14 object-contain border-2 border-ink rounded-btn bg-white/60 p-1"
                    loading="lazy"
                  />
                  <div className="flex-1 min-w-0 flex flex-col gap-1" style={{ fontSize: 10 }}>
                    <span style={{ fontWeight: 700 }} className="truncate max-w-[180px]">
                      {it.product.name}
                    </span>
                    <span className="text-muted font-bold text-[9px]">SIZE: {it.size}</span>
                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                      <button
                        onClick={() => cart.updateQty(it.productId, it.size, it.qty - 1)}
                        className="w-11 h-11 border-2 border-ink rounded-btn shadow-arcade-sm arcade-btn-active bg-cream hover:bg-marquee flex items-center justify-center font-bold"
                        aria-label={`Decrease quantity of ${it.product.name}`}
                      >
                        −
                      </button>
                      <span
                        className="w-6 text-center font-bold"
                        style={{ fontFamily: "VT323, monospace", fontSize: 20 }}
                      >
                        {it.qty}
                      </span>
                      <button
                        onClick={() =>
                          cart.updateQty(it.productId, it.size, Math.min(9, it.qty + 1))
                        }
                        className="w-11 h-11 border-2 border-ink rounded-btn shadow-arcade-sm arcade-btn-active bg-cream hover:bg-marquee flex items-center justify-center font-bold"
                        aria-label={`Increase quantity of ${it.product.name}`}
                      >
                        +
                      </button>
                      <button
                        onClick={() => handleRemove(it.productId, it.size)}
                        className="ml-auto px-2 h-11 border border-destructive text-destructive rounded-btn hover:bg-destructive hover:text-white transition-colors flex items-center justify-center font-bold"
                        style={{ fontSize: 8 }}
                        aria-label={`Remove ${it.product.name} from cart`}
                      >
                        REMOVE
                      </button>
                    </div>
                  </div>
                  <span style={{ fontSize: 11, fontWeight: 700 }} className="font-bold shrink-0">
                    {formatPrice(it.lineTotalCents)}
                  </span>
                </li>
              ))}
            </ul>

            <div
              className="border-t-2 border-ink p-4 flex flex-col gap-2 bg-cream"
              style={{ fontSize: 10 }}
            >
              {upsellProduct && (
                <div className="mb-2 border-2 border-dashed border-ink rounded-card p-2.5 bg-white/70 flex items-center justify-between gap-2 shadow-arcade-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <img
                      src={upsellProduct.image.url}
                      alt={upsellProduct.image.alt}
                      width={36}
                      height={36}
                      className="w-10 h-10 object-contain border border-ink rounded-btn bg-cream p-0.5 shrink-0"
                      loading="lazy"
                    />
                    <div className="flex flex-col min-w-0" style={{ fontSize: 9 }}>
                      <span className="text-marquee font-bold">★ QUICK ATTACH</span>
                      <span style={{ fontWeight: 700 }} className="truncate">
                        {upsellProduct.name}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => handleQuickAdd(upsellProduct.id)}
                    className="bg-buy text-white px-3 py-2 rounded-btn border-2 border-ink shadow-arcade-sm arcade-btn-active text-center shrink-0 hover:bg-buy/90 transition-colors font-bold"
                    style={{ fontSize: 9 }}
                  >
                    + {formatPrice(upsellProduct.priceCents)}
                  </button>
                </div>
              )}

              <FreeShippingBar subtotalCents={totals?.subtotalCents ?? 0} />
              <div className="flex flex-col gap-1 mt-1">
                <Row label="SUBTOTAL" value={formatPrice(totals?.subtotalCents ?? 0)} />
                <Row label="SHIPPING" value={formatPrice(totals?.shippingCents ?? 0)} />
                <div className="border-t border-ink border-dashed my-1" />
                <Row label="TOTAL" value={formatPrice(totals?.totalCents ?? 0)} bold />
              </div>

              <Link
                to="/checkout"
                onClick={handleProceedCheckout}
                className="mt-3 bg-buy text-white py-3.5 rounded-btn border-2 border-ink shadow-arcade arcade-btn-active text-center font-bold tracking-wider hover:bg-buy/90 flex items-center justify-center min-h-[44px]"
                style={{ fontSize: 12, letterSpacing: 2 }}
              >
                PROCEED TO CHECKOUT →
              </Link>
            </div>
          </>
        )}
      </aside>
    </div>
  );
}

function FreeShippingBar({ subtotalCents }: { subtotalCents: number }) {
  const { thresholdCents, remainingCents, progressPercent, unlocked } =
    getFreeShippingProgress(subtotalCents);

  return (
    <div
      className="border border-pixel rounded-btn p-2 flex flex-col gap-1 bg-white"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center justify-between" style={{ fontSize: 9, letterSpacing: 1 }}>
        <span>FREE SHIPPING</span>
        <span className={unlocked ? "text-buy font-bold" : "text-muted"}>
          {unlocked
            ? "UNLOCKED ✓"
            : `${formatPrice(thresholdCents - remainingCents)} / ${formatPrice(thresholdCents)}`}
        </span>
      </div>
      <div
        className="h-3 border border-ink rounded-btn overflow-hidden checker-bg"
        role="progressbar"
        aria-valuenow={progressPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Free shipping progress"
      >
        <div
          className="h-full bg-buy origin-left transition-transform duration-300"
          style={{ transform: `scaleX(${progressPercent / 100})` }}
        />
      </div>
      <p
        className={unlocked ? "text-buy font-bold" : "text-muted"}
        style={{ fontSize: 9, letterSpacing: 0.5 }}
      >
        {unlocked
          ? "★ 1-UP! FREE SHIPPING UNLOCKED ★"
          : `ADD ${formatPrice(remainingCents)} MORE FOR FREE SHIPPING`}
      </p>
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex justify-between" style={{ fontWeight: bold ? 700 : 400 }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
