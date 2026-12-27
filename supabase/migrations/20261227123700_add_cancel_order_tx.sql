-- Staff cancellation: cancel an order and return its stock in one transaction.
-- Pending and paid orders still have their goods in the shop, so both go through
-- release_order_tx. Shipped goods have left, so only the status changes.
-- Returns true when stock was returned. Needs release_order_tx.
CREATE OR REPLACE FUNCTION public.cancel_order_tx(p_order_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Also locks the row, so a payment arriving now waits for this to finish.
  UPDATE public.orders SET status = 'pending'
   WHERE id = p_order_id AND status IN ('pending', 'paid');
  IF FOUND THEN
    RETURN public.release_order_tx(p_order_id);
  END IF;

  UPDATE public.orders SET status = 'cancelled'
   WHERE id = p_order_id AND status = 'shipped';
  RETURN false;
END;
$function$;

REVOKE ALL ON FUNCTION public.cancel_order_tx(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_order_tx(uuid) TO service_role;
