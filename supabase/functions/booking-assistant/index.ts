import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { createClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3.25.76";
import { GatewayError, streamResponse } from "npm:@lovable.dev/ai-gateway@0.4.1";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { notifyOwner } from "npm:@lovable.dev/email-js@0.21.0";

const HistoryMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(2000),
});

const AskBodySchema = z.object({
  action: z.literal("ask"),
  question: z.string().trim().min(2).max(1000),
  history: z.array(HistoryMessageSchema).max(8).default([]),
});

const EscalateBodySchema = z.object({
  action: z.literal("escalate"),
  question: z.string().trim().min(2).max(2000),
  email: z.string().trim().email().max(254),
  context: z.string().max(4000).optional(),
  website: z.string().max(200).optional(),
});

const RequestBodySchema = z.discriminatedUnion("action", [AskBodySchema, EscalateBodySchema]);

const AnswerSchema = z.object({
  answer: z.string().min(1),
  needsHuman: z.boolean(),
});

const responseJsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    answer: { type: "string" },
    needsHuman: { type: "boolean" },
  },
  required: ["answer", "needsHuman"],
};

const SITE_KNOWLEDGE = `
Junek Therapeutics provides telehealth-first diabetes management and weight wellness for truck drivers.

Booking and appointments:
- Visitors book through the appointment widget on the booking page.
- The site describes the initial assessment as a free consultation by phone or video, scheduled around the driver's route.
- Telehealth appointments can be video or phone. A driver needs a phone or tablet with signal, and appointments can work around routes and time zone changes.
- The process described on the site is: book a consultation, receive a personalized health plan, then stay on track with regular telehealth check-ins and monitoring.

Services:
- Driver Health Assessment: blood sugar, blood pressure, BMI, and DOT readiness, designed around long-haul driving.
- Telehealth Follow-ups: video and phone appointments from a cab, rest stop, or anywhere with signal.
- HbA1c and Diabetes Monitoring: ongoing tracking and management related to CDL medical certification.
- Road-Ready Nutrition: practical meal guidance for truck stops and limited kitchens, including meals that can be made with a microwave, mini-fridge, or slow cooker.
- Weight Wellness: sustainable weight management and exercise routines that can be done at rest areas or in a cab.
- DOT Physical Preparation: help documenting and controlling diabetes and providing medical records examiners need.

Common questions answered on the site:
- With proper management and documentation, most drivers with Type 2 Diabetes can maintain their CDL. Junek Therapeutics helps drivers stay within FMCSA guidelines and prepare for DOT physicals.
- Blood sugar monitoring schedules depend on the treatment plan. The site says plans are made realistic for life behind the wheel and continuous glucose monitors can reduce finger sticks.

Contact:
- Phone: +1 (312) 544-9897
- Email: info@junektherapeutics.com

The site does not provide business hours, insurance details, cancellation policies, exact appointment availability, or pricing beyond the free initial assessment.
`;

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function buildPrompt(question: string, history: z.infer<typeof HistoryMessageSchema>[]) {
  const conversation = history.length
    ? history.map((message) => `${message.role === "user" ? "Visitor" : "Helper"}: ${message.content}`).join("\n")
    : "No previous conversation.";

  return `You are the appointment helper on the Junek Therapeutics booking page. Answer common appointment questions using only the site information below. Do not use outside knowledge or invent details.

Rules:
- Keep the answer warm, clear, and concise, normally 2 to 4 sentences.
- Answer only what the site information supports. If the answer is not there, set needsHuman to true and say the team can answer it.
- Do not provide personal medical advice, diagnose, or recommend treatment. For a personal medical concern, say it should be discussed in a consultation. Set needsHuman to false unless the visitor explicitly asks to be contacted.
- If the visitor may be experiencing an emergency, tell them to call 911.
- Never mention business hours, insurance, cancellation policies, exact availability, or prices unless they are explicitly listed in the site information.
- Return a JSON object with exactly two properties: answer (a string) and needsHuman (a boolean). The answer must not contain markdown links.

SITE INFORMATION:
${SITE_KNOWLEDGE}

RECENT CONVERSATION:
${conversation}

NEW VISITOR QUESTION:
${question}

Return JSON now.`;
}

async function handleAsk(data: z.infer<typeof AskBodySchema>) {
  try {
    const stream = await streamResponse({
      model: "openai/gpt-6-astra",
      reasoning: { effort: "low" },
      input: [{ role: "user", content: buildPrompt(data.question, data.history) }],
      text: {
        format: {
          type: "json_schema",
          name: "booking_assistant_answer",
          schema: responseJsonSchema,
          strict: true,
        },
      },
    });

    let output = "";
    let completed = false;
    let failure: string | null = null;

    for await (const event of stream) {
      if (event.type === "response.output_text.delta") {
        output += event.delta;
      } else if (event.type === "response.completed") {
        completed = true;
      } else if (event.type === "response.failed") {
        failure = event.response.error?.message ?? "The AI response failed.";
      } else if (event.type === "response.incomplete") {
        failure = "The AI response was incomplete.";
      } else if (event.type === "error") {
        failure = "message" in event ? event.message : event.error.message;
      }
    }

    if (failure) throw new Error(failure);
    if (!completed) throw new Error("The AI response did not complete.");

    const parsed = AnswerSchema.safeParse(JSON.parse(output));
    if (!parsed.success) throw new Error("The AI response was not in the expected format.");

    return jsonResponse(parsed.data);
  } catch (error) {
    if (error instanceof GatewayError) {
      console.error("Booking assistant gateway error", JSON.stringify({
        code: error.code,
        httpStatus: error.httpStatus,
        outcome: error.outcome,
        ids: error.ids,
      }));
    } else {
      console.error("Booking assistant answer error", error instanceof Error ? error.message : "Unknown error");
    }
    return jsonResponse({ error: "The booking helper is unavailable right now. Please try again or send your question to the team." }, 502);
  }
}

async function handleEscalation(data: z.infer<typeof EscalateBodySchema>) {
  if (data.website) return jsonResponse({ ok: true, ownerNotified: false });

  const id = crypto.randomUUID();
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");

  if (!supabaseUrl || !supabaseKey) {
    console.error("Booking assistant database configuration is missing");
    return jsonResponse({ error: "Your question could not be saved right now." }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
  const { error } = await supabase.from("booking_assistant_questions").insert({
    id,
    question: data.question,
    email: data.email,
    context: data.context ?? null,
  });

  if (error) {
    console.error("Booking assistant question could not be saved", error.code);
    return jsonResponse({ error: "Your question could not be saved right now." }, 500);
  }

  const notification = await notifyOwner(
    {
      subject: "New booking page question",
      text: `A visitor asked a question the booking helper could not answer.\n\nQuestion:\n${data.question}\n\nVisitor email: ${data.email}${data.context ? `\n\nRecent conversation:\n${data.context}` : ""}`,
      replyTo: data.email,
    },
    {
      apiKey: Deno.env.get("LOVABLE_API_KEY"),
      idempotencyKey: `booking-assistant-${id}`,
    },
  );
  console.log("owner notification", JSON.stringify(notification));

  return jsonResponse({ ok: true, ownerNotified: notification.sent });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    const parsed = RequestBodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return jsonResponse({ error: "Invalid request", fields: parsed.error.flatten().fieldErrors }, 400);
    }

    if (parsed.data.action === "ask") return await handleAsk(parsed.data);
    return await handleEscalation(parsed.data);
  } catch (error) {
    console.error("Booking assistant request error", error instanceof Error ? error.message : "Unknown error");
    return jsonResponse({ error: "Invalid request" }, 400);
  }
});
