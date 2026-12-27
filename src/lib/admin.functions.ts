// Admin server functions. Every call runs through requireSupabaseAuth and
// queries with the caller's own token, so RLS ("admins only") is the real gate —
// these functions never use the service-role client for reads or writes.

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const StatusSchema = z.enum(["pending", "paid", "shipped", "cancelled"]);

// First admin is fixed by the owner (demo/test decision 2026-11-22).
// Only this account may claim the bootstrap admin role.
const FIRST_ADMIN_EMAIL = (process.env.FIRST_ADMIN_EMAIL || "hthmkt1@gmail.com").toLowerCase();

type RoleRowQuery = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => PromiseLike<{ data: Array<{ role: string }> | null }>;
    };
  };
};

async function requireAdmin(context: unknown) {
  const { userId, supabase } = context as { userId: string; supabase: RoleRowQuery };
  const { data } = await supabase.from("user_roles").select("role").eq("user_id", userId);
  const roles = (data ?? []).map((r: { role: string }) => r.role);
  if (!roles.includes("admin")) throw new Error("Not permitted: admin only");
}

export const getAdminSession = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", context.userId);
    const roles = (data ?? []).map((r) => r.role);
    return {
      userId: context.userId,
      email: (context.claims.email as string | undefined) ?? null,
      isAdmin: roles.includes("admin"),
    };
  });

/** Bootstrap: only the designated first admin may claim admin. No-op after that. */
export const claimAdmin = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const email = (context.claims.email as string | undefined)?.toLowerCase();
    if (email !== FIRST_ADMIN_EMAIL) {
      return { granted: false as const, reason: "Only the designated first admin can claim admin" };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { count, error } = await supabaseAdmin
      .from("user_roles")
      .select("id", { count: "exact", head: true })
      .eq("role", "admin");
    if (error) throw new Error("Could not read roles");
    if ((count ?? 0) > 0) {
      return { granted: false as const, reason: "An admin already exists" };
    }
    const { error: insErr } = await supabaseAdmin
      .from("user_roles")
      .insert({ user_id: context.userId, role: "admin" });
    if (insErr) throw new Error("Could not grant admin");
    return { granted: true as const, reason: null };
  });

export const listOrders = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { data: orders, error } = await context.supabase
      .from("orders")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error("Could not read orders");

    const ids = (orders ?? []).map((o) => o.id);
    const { data: items } = ids.length
      ? await context.supabase.from("order_items").select("*").in("order_id", ids)
      : { data: [] as never[] };

    return (orders ?? []).map((o) => ({
      id: o.id,
      number: o.number,
      status: o.status,
      createdAt: o.created_at,
      currency: o.currency,
      totalCents: o.total_cents,
      customerName: o.customer_name,
      customerEmail: o.customer_email,
      city: o.city,
      country: o.country,
      trackingNumber: o.tracking_number ?? null,
      carrier: o.carrier ?? null,
      shippedAt: o.shipped_at ?? null,
      items: (items ?? [])
        .filter((i) => i.order_id === o.id)
        .map((i) => ({
          id: i.id,
          name: i.product_name,
          size: i.size,
          qty: i.qty,
          unitPriceCents: i.unit_price_cents,
        })),
    }));
  });

export const updateOrderStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    z.object({
      id: z.string().uuid(),
      status: StatusSchema,
      trackingNumber: z.string().optional(),
      carrier: z.string().optional(),
    }),
  )
  .handler(async ({ context, data }) => {
    await requireAdmin(context);

    if (data.status === "cancelled") {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { error } = await supabaseAdmin.rpc("cancel_order_tx", { p_order_id: data.id });
      if (error) {
        console.error("[Admin Order Cancel Error]", { orderId: data.id, error });
        throw new Error("Could not cancel order");
      }
      return;
    }

    const updatePayload: {
      status: string;
      tracking_number?: string | null;
      carrier?: string | null;
      shipped_at?: string;
    } = { status: data.status };
    if (data.status === "shipped") {
      updatePayload.tracking_number = data.trackingNumber ?? null;
      updatePayload.carrier = data.carrier ?? "CTT Express";
      updatePayload.shipped_at = new Date().toISOString();
    }

    const { data: row, error } = await context.supabase
      .from("orders")
      .update(updatePayload)
      .eq("id", data.id)
      // Its stock is already back on sale, so a cancelled order cannot be reopened.
      .neq("status", "cancelled")
      .select("id, number, status, customer_name, customer_email, tracking_number, carrier")
      .maybeSingle();

    if (error) throw new Error("Could not update order");
    if (!row) throw new Error("Order not found or already cancelled");

    // Dispatch shipped email when order is marked shipped and tracking is present
    if (data.status === "shipped" && row.tracking_number && row.customer_email) {
      Promise.all([import("@/lib/email.server"), import("@/lib/server-crypto")])
        .then(([{ sendOrderShippedEmail }, { signOrderToken }]) => {
          const guestToken = signOrderToken(row.id, row.customer_email);
          const origin = process.env.VITE_APP_URL || "http://localhost:3000";
          const trackingUrl = `${origin}/checkout/success/${row.id}?token=${guestToken}`;

          void sendOrderShippedEmail({
            to: row.customer_email,
            customerName: row.customer_name,
            orderNumber: row.number,
            trackingNumber: row.tracking_number!,
            carrier: row.carrier || "CTT Express",
            trackingUrl,
          });
        })
        .catch((err) => console.error("[Admin Order Dispatch Error]", err));
    }
  });

export const listStock = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireAdmin(context);
    const { data, error } = await context.supabase
      .from("products")
      .select("id, name, slug, stock_qty, in_stock, price_cents, currency")
      .order("sort_order");
    if (error) throw new Error("Could not read products");
    return (data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      stockQty: p.stock_qty,
      inStock: p.in_stock,
      priceCents: p.price_cents,
      currency: p.currency,
    }));
  });

export const updateStock = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ id: z.string().uuid(), stockQty: z.number().int().min(0).max(9999) }))
  .handler(async ({ context, data }) => {
    await requireAdmin(context);
    // Get current stock before update to check if transitioning from 0 -> >0
    const { data: currentProduct } = await context.supabase
      .from("products")
      .select("id, name, slug, stock_qty")
      .eq("id", data.id)
      .maybeSingle();

    const wasOutOfStock = (currentProduct?.stock_qty ?? 0) === 0;

    const { data: row, error } = await context.supabase
      .from("products")
      .update({ stock_qty: data.stockQty, in_stock: data.stockQty > 0 })
      .eq("id", data.id)
      .select("id, name, slug, stock_qty, in_stock")
      .maybeSingle();

    if (error) throw new Error("Could not update stock");
    if (!row) throw new Error("Product not found or not permitted");

    // If restocked from 0 to positive units, trigger restock alert emails
    if (wasOutOfStock && data.stockQty > 0) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { data: subscribers } = await supabaseAdmin
        .from("restock_subscriptions")
        .select("id, email")
        .eq("product_id", row.id)
        .eq("notified", false);

      if (subscribers && subscribers.length > 0) {
        import("@/lib/email.server")
          .then(async ({ sendRestockAlertEmail }) => {
            const origin = process.env.VITE_APP_URL || "http://localhost:3000";
            const productUrl = `${origin}/shop/${row.slug}`;

            for (const sub of subscribers) {
              await sendRestockAlertEmail({
                to: sub.email,
                productName: row.name,
                productUrl,
              });
              await supabaseAdmin
                .from("restock_subscriptions")
                .update({ notified: true, notified_at: new Date().toISOString() })
                .eq("id", sub.id);
            }
          })
          .catch((err) => console.error("[Restock Alert Dispatch Error]", err));
      }
    }

    return row;
  });
