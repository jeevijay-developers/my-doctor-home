import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { handleErxAssist } from "../_shared/erxAi.ts";

// Rewrites the doctor's own medicine lines as plain-language patient instructions. Only de-identified medicine
// lines are meant to pass (_shared/erxAi.ts refuses text that looks identifying, but cannot spot every bare name), and only for a clinic where smart prescribing, the platform switch
// and the clinic's own switch are all on. The text goes back to the doctor to read and edit; nothing is saved,
// and nothing from the request or the answer is ever logged.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

serve((req) => handleErxAssist(req, admin, Deno.env.get("GEMINI_API_KEY")));
