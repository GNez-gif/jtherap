import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.25.76";

const BodySchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  firstName: z.string().trim().max(100).optional(),
  lastName: z.string().trim().max(100).optional(),
  phone: z.string().trim().max(40).optional(),
  message: z.string().max(5000).optional(),
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return json({ error: "Invalid request" }, 400);
  }

  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) {
    return json({ error: "Invalid request", fields: parsed.error.flatten().fieldErrors }, 400);
  }
  const { email, firstName, lastName, phone } = parsed.data;

  const apiKey = Deno.env.get("MAILCHIMP_API_KEY");
  const audienceId = Deno.env.get("MAILCHIMP_AUDIENCE_ID");
  if (!apiKey || !audienceId) {
    console.error("Mailchimp configuration is missing");
    return json({ error: "Sign-up is unavailable right now." }, 500);
  }

  try {
    // Data center is the suffix of the API key (e.g. "us21")
    const dc = apiKey.split("-").pop();
    const response = await fetch(`https://${dc}.api.mailchimp.com/3.0/lists/${audienceId}/members`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`anystring:${apiKey}`),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email_address: email,
        // "pending" = double opt-in: Mailchimp emails the address a confirmation
        // link, so nobody can be subscribed by someone else without agreeing.
        status: "pending",
        merge_fields: {
          FNAME: firstName || "",
          LNAME: lastName || "",
          PHONE: phone || "",
        },
      }),
    });

    if (response.ok) return json({ success: true, confirmationRequired: true });

    const data = await response.json().catch(() => ({}));
    if (data?.title === "Member Exists") {
      return json({ success: true, message: "Already on the list" });
    }
    console.error("Mailchimp API error", response.status, data?.title);
    if (response.status === 400) {
      return json({ error: "That email address could not be added." }, 400);
    }
    return json({ error: "Sign-up is unavailable right now." }, 502);
  } catch (error) {
    console.error("Mailchimp request failed", error instanceof Error ? error.message : "unknown");
    return json({ error: "Sign-up is unavailable right now." }, 500);
  }
});
