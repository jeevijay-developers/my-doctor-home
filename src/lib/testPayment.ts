import { supabase } from "@/integrations/supabase/client";

// Test payments: there is no payment gateway and no money moves. The server signs the order
// (mock-simulate-payment) and the normal verify step accepts it, so every booking, plan and seat
// flow runs through its real code path with an automatically approved payment.
export type TestPaymentResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };

export type TestPaymentResult = { ok: true; response: TestPaymentResponse } | { ok: false; message: string };

/** Approves the order with this payment id. Never throws. */
export async function approveTestPayment(paymentId: string): Promise<TestPaymentResult> {
  try {
    const { data, error } = await supabase.functions.invoke("mock-simulate-payment", { body: { payment_id: paymentId, result: "success" } });
    if (error || !data?.razorpay_payment_id || !data?.razorpay_signature) {
      return { ok: false, message: "The test payment could not be approved. Please try again." };
    }
    return {
      ok: true,
      response: {
        razorpay_order_id: data.razorpay_order_id,
        razorpay_payment_id: data.razorpay_payment_id,
        razorpay_signature: data.razorpay_signature,
      },
    };
  } catch {
    return { ok: false, message: "The test payment could not be approved. Please try again." };
  }
}
