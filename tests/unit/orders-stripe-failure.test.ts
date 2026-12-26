import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Route } from "@/routes/api/orders";

const { rpc, createStripeSession, sendEmail } = vi.hoisted(() => ({
  rpc: vi.fn(),
  createStripeSession: vi.fn(),
  sendEmail: vi.fn(),
}));

const productId = "11111111-1111-4111-8111-111111111111";
const orderId = "22222222-2222-4222-8222-222222222222";

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        in: async () => ({
          data: [
            {
              id: productId,
              slug: "red",
              name: "Red Cap",
              price_cents: 4500,
              currency: "EUR",
              in_stock: true,
              sizes: ["M", "XL"],
            },
          ],
          error: null,
        }),
      }),
    }),
    rpc,
  },
}));
vi.mock("@/lib/stripe.server", () => ({ createStripeSession }));
vi.mock("@/lib/email.server", () => ({ sendOrderConfirmationEmail: sendEmail }));

describe("POST /api/orders payment init", () => {
  let releaseError: { message: string } | null;

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ORDER_TOKEN_SECRET", "test-order-token-secret-1234567890");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.clearAllMocks();
    releaseError = null;
    rpc.mockImplementation((name: string) =>
      name === "create_order_tx"
        ? {
            single: async () => ({
              data: { id: orderId, number: "FRK-123456", created_at: "2026-01-01T00:00:00Z" },
              error: null,
            }),
          }
        : Promise.resolve({ data: !releaseError, error: releaseError }),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const handler = Route.options.server!.handlers!.POST!;
  const post = (size = "M") =>
    handler({
      request: new Request("http://localhost:3000/api/orders", {
        method: "POST",
        body: JSON.stringify({
          items: [{ productId, size, qty: 2 }],
          customer: {
            name: "Player One",
            email: "player1@arcade.shop",
            address: "1 Main St",
            city: "Porto",
            postalCode: "4000",
            country: "PT",
          },
        }),
      }),
    } as unknown as Parameters<typeof handler>[0]) as Promise<Response>;

  it("releases the order and sends no email when Stripe fails", async () => {
    createStripeSession.mockRejectedValue(new Error("stripe down"));
    const res = await post();
    expect(res.status).toBe(502);
    expect(rpc).toHaveBeenCalledWith("release_order_tx", { p_order_id: orderId });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("still returns 502 when the release itself fails", async () => {
    createStripeSession.mockRejectedValue(new Error("stripe down"));
    releaseError = { message: "db down" };
    expect((await post()).status).toBe(502);
  });

  it("keeps the reservation and sends the email when Stripe succeeds", async () => {
    createStripeSession.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.com/x" });
    const res = await post();
    expect(res.status).toBe(201);
    expect(rpc).not.toHaveBeenCalledWith("release_order_tx", expect.anything());
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledOnce());
  });

  it("accepts an XL order", async () => {
    createStripeSession.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.com/x" });
    expect((await post("XL")).status).toBe(201);
  });
});
