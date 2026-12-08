-- A purchase order must be marked sent before stock can be received against it.
-- The screen already hides Receive on a draft; this makes the database refuse it too (PO_NOT_SENT),
-- so a direct call cannot receive against an order that was never sent to the supplier.
-- Same function as 20261204160000 plus one check. Receiving without a PO is unchanged.
BEGIN;

CREATE OR REPLACE FUNCTION public.receive_grn_with_invoice(
  _po_id uuid, _supplier_id uuid, _lines jsonb, _invoice_number text, _invoice_date date
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_clinic uuid := public.pharmacy_caller_clinic('pharmacy.purchase');
  v_inv text := NULLIF(btrim(left(COALESCE(_invoice_number, ''), 60)), '');
  v_po_status text;
  v_grn uuid;
  v_line jsonb;
BEGIN
  IF _invoice_date IS NOT NULL AND _invoice_date > public.pharmacy_today() THEN
    RAISE EXCEPTION 'INVOICE_DATE_IN_FUTURE';
  END IF;
  IF v_inv IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.pharmacy_grn WHERE doctor_id = v_clinic AND supplier_id = _supplier_id
       AND lower(btrim(supplier_invoice_number)) = lower(v_inv)) THEN
    RAISE EXCEPTION 'DUPLICATE_INVOICE';
  END IF;
  IF _po_id IS NOT NULL THEN
    SELECT status INTO v_po_status FROM public.pharmacy_purchase_orders WHERE id = _po_id AND doctor_id = v_clinic;
    IF v_po_status = 'closed_short' THEN RAISE EXCEPTION 'PO_CLOSED'; END IF;
    IF v_po_status = 'draft' THEN RAISE EXCEPTION 'PO_NOT_SENT'; END IF;
  END IF;
  IF _lines IS NOT NULL AND jsonb_typeof(_lines) = 'array' THEN
    FOR v_line IN SELECT * FROM jsonb_array_elements(_lines) LOOP
      IF char_length(btrim(COALESCE(v_line->>'shelf_location', ''))) > 40 THEN
        RAISE EXCEPTION 'SHELF_TOO_LONG';
      END IF;
    END LOOP;
  END IF;
  v_grn := public.receive_grn(_po_id, _supplier_id, _lines);
  UPDATE public.pharmacy_grn SET supplier_invoice_number = v_inv, supplier_invoice_date = _invoice_date WHERE id = v_grn;
  RETURN v_grn;
END;
$$;
REVOKE ALL ON FUNCTION public.receive_grn_with_invoice(uuid, uuid, jsonb, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receive_grn_with_invoice(uuid, uuid, jsonb, text, date) TO authenticated;

COMMIT;
