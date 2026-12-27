// POST /api/webhooks/stripe
// Syncs Stripe payment status with Supabase `orders` table.
//
// Fail-closed: the Stripe signature is always required. Without a configured
// STRIPE_WEBHOOK_SECRET the endpoint refuses to run rather than trusting an
// unsigned body. Event ids are recorded in `stripe_events` so duplicate
// deliveries (Stripe retries / double-send) are no-ops.
//
// A checkout session only marks an order paid when Stripe says the payment
// actually succeeded AND the amount/currency match the order total. A
// failed update releases the idempotency claim so a Stripe retry can
// process the event again instead of the order being stuck pending forever.

import { createFileRoute } from "@tanstack/react-router";
import type { Currency } from "@/lib/api/types";
import { formatPrice } from "@/lib/i18n";
import { stripe } from "@/lib/stripe.server";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export const Route = createFileRoute("/api/webhooks/stripe")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const sig = request.headers.get("stripe-signature");
        const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

        if (!webhookSecret || !sig) {
          console.error(
            "[api/webhooks/stripe] Missing STRIPE_WEBHOOK_SECRET or stripe-signature header",
          );
          return json({ code: "bad_signature", message: "Webhook signature required" }, 400);
        }

        let event;
        const rawBody = await request.text();

        try {
          event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
        } catch (err) {
          console.error("[api/webhooks/stripe] Signature error", err);
          return json({ code: "bad_signature", message: (err as Error).message }, 400);
        }

        // Demo/test scope: refunds and failures are logged, not auto-applied.
        // No order status is changed by these events; refunds are handled
        // manually in the Stripe dashboard for now.
        if (
          event.type === "charge.refunded" ||
          event.type === "payment_intent.payment_failed" ||
          event.type === "charge.failed"
        ) {
          console.error("[api/webhooks/stripe] Payment failure/refund event received", {
            type: event.type,
            id: event.id,
          });
          return json({ received: true });
        }

        // The customer left without paying: cancel the order and return its stock.
        // release_order_tx only touches pending orders, so redelivery is harmless.
        if (event.type === "checkout.session.expired") {
          const session = event.data.object;
          const orderId = session.client_reference_id || session.metadata?.order_id;

          if (orderId) {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
            const { error } = await supabaseAdmin.rpc("release_order_tx", { p_order_id: orderId });
            if (error) {
              console.error("[api/webhooks/stripe] release_order_tx failed, stock still reserved", {
                orderId,
                error,
              });
              // A 5xx makes Stripe deliver the event again.
              return json({ code: "release_failed", message: "Could not release stock" }, 500);
            }
          }
          return json({ received: true });
        }

        if (event.type === "checkout.session.completed") {
          const session = event.data.object;
          const orderId = session.client_reference_id || session.metadata?.order_id;

          if (orderId) {
            const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

            // Verify the order and the payment before claiming/marking paid.
            const { data: order, error: orderErr } = await supabaseAdmin
              .from("orders")
              .select("id,total_cents,currency,status")
              .eq("id", orderId)
              .maybeSingle();

            if (orderErr || !order) {
              console.error("[api/webhooks/stripe] Order not found for session", {
                orderId,
                error: orderErr,
              });
              return json({ code: "order_not_found", message: "Order not found" }, 404);
            }

            if (session.payment_status && session.payment_status !== "paid") {
              console.error("[api/webhooks/stripe] Session not paid", {
                orderId,
                payment_status: session.payment_status,
              });
              return json(
                { code: "payment_not_paid", message: "Checkout session was not paid" },
                400,
              );
            }

            if (
              typeof session.amount_total === "number" &&
              session.amount_total !== order.total_cents
            ) {
              console.error("[api/webhooks/stripe] Amount mismatch", {
                orderId,
                amount_total: session.amount_total,
                total_cents: order.total_cents,
              });
              return json(
                { code: "amount_mismatch", message: "Paid amount does not match order total" },
                400,
              );
            }

            if (
              session.currency &&
              String(session.currency).toLowerCase() !== String(order.currency).toLowerCase()
            ) {
              console.error("[api/webhooks/stripe] Currency mismatch", {
                orderId,
                currency: session.currency,
                orderCurrency: order.currency,
              });
              return json(
                { code: "currency_mismatch", message: "Paid currency does not match order" },
                400,
              );
            }

            // Idempotency: claim the event first. A prior (or concurrent)
            // delivery already processed it, so return early as received.
            const { data: claimed } = await supabaseAdmin
              .from("stripe_events")
              .insert({ event_id: event.id, event_type: event.type })
              .select("event_id")
              .maybeSingle();

            if (!claimed) {
              return json({ received: true, duplicate: true });
            }

            const { data: updatedOrder, error } = await supabaseAdmin
              .from("orders")
              .update({ status: "paid" })
              .eq("id", orderId)
              .select("*, order_items(*)")
              .single();

            if (error) {
              console.error("[api/webhooks/stripe] DB update error", error);
              // Release the claim so a Stripe retry can process this event
              // again instead of hitting `duplicate: true` forever.
              await supabaseAdmin.from("stripe_events").delete().eq("event_id", event.id);
              return json({ code: "update_failed" }, 500);
            }

            // Dispatch confirmation email upon successful payment
            if (updatedOrder) {
              const { signOrderToken } = await import("@/lib/server-crypto");
              const { sendOrderConfirmationEmail } = await import("@/lib/email.server");
              const guestToken = signOrderToken(updatedOrder.id, updatedOrder.customer_email);
              const origin = new URL(request.url).origin;
              const trackingUrl = `${origin}/checkout/success/${updatedOrder.id}?token=${guestToken}`;

              const currency = updatedOrder.currency as Currency;
              try {
                await sendOrderConfirmationEmail({
                  to: updatedOrder.customer_email,
                  customerName: updatedOrder.customer_name,
                  orderNumber: updatedOrder.number,
                  orderId: updatedOrder.id,
                  guestToken,
                  items: (updatedOrder.order_items ?? []).map(
                    (it: {
                      product_name: string;
                      size: string;
                      qty: number;
                      unit_price_cents: number;
                    }) => ({
                      name: it.product_name,
                      size: it.size,
                      qty: it.qty,
                      price: formatPrice(it.unit_price_cents, currency),
                    }),
                  ),
                  subtotal: formatPrice(updatedOrder.subtotal_cents, currency),
                  shipping: formatPrice(updatedOrder.shipping_cents, currency),
                  total: formatPrice(updatedOrder.total_cents, currency),
                  trackingUrl,
                });
              } catch (emailErr) {
                console.error("[api/webhooks/stripe] Confirmation email failed", emailErr);
              }
            }
          }
        }

        return json({ received: true });
      },
    },
  },
});
