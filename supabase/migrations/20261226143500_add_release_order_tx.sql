-- Undo create_order_tx when payment could not be started: cancel the order and
-- return its reserved stock in one transaction. Only a pending order can be
-- released, so a repeated call never returns the same stock twice.
CREATE OR REPLACE FUNCTION public.release_order_tx(p_order_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  UPDATE public.orders SET status = 'cancelled'
   WHERE id = p_order_id AND status = 'pending';
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Sum first: one order can hold the same product in several sizes, and
  -- UPDATE ... FROM applies only one matching row per product.
  UPDATE public.products p
     SET stock_qty = p.stock_qty + r.qty,
         in_stock  = (p.stock_qty + r.qty) > 0
    FROM (
      SELECT product_id, SUM(qty)::int AS qty
        FROM public.order_items
       WHERE order_id = p_order_id
       GROUP BY product_id
    ) r
   WHERE p.id = r.product_id;

  RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.release_order_tx(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_order_tx(uuid) TO service_role;
