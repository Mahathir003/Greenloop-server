import { Router } from "express";
import { env } from "../config/env.js";
import { aiChatSchema } from "../utils/validators.js";
import { WasteCategoryModel } from "../models/WasteCategory.js";

const router = Router();

async function buildSystemInstruction(): Promise<string> {
  let categorySummary = "plastic, paper, glass, metal, organic waste, and e-waste";
  try {
    const categories = await WasteCategoryModel.find({ isActive: true })
      .select("name description examples pricePerKg")
      .lean();
    if (categories.length > 0) {
      categorySummary = categories
        .map(
          (c) =>
            `- ${c.name} ($${c.pricePerKg}/kg): ${c.description}. Examples: ${(c.examples || []).join(", ") || "various items"}`
        )
        .join("\n");
    }
  } catch {
    // Use fallback summary if DB lookup fails
  }

  return `You are GreenLoop AI, the friendly and knowledgeable Smart Waste Collection & Recycling Assistant for GreenLoop.

Your responsibilities:
- Explain different waste categories clearly and accurately.
- Suggest the most suitable waste category based on what a user describes.
- Explain how plastic, paper, glass, metal, organic waste, and e-waste are recycled.
- Explain which waste types GreenLoop accepts.
- Guide customers step-by-step through requesting a pickup:
  1. Log in or register as a Customer.
  2. Go to Dashboard -> Request Pickup.
  3. Select one or more active waste categories and enter estimated weight in kg (optional notes/photo).
  4. Choose an active service area, enter pickup address, preferred date & time slot.
  5. Review the estimated fee and submit.
  6. Explain the workflow: REQUESTED -> Admin approves & assigns Operator (APPROVED) -> Operator confirms schedule (SCHEDULED) -> Operator collects & weighs actual waste (COLLECTED) -> Backend calculates final fee from actual weight × saved price/kg (AWAITING_PAYMENT) -> Customer pays via Stripe (PAID) -> Operator records recyclable vs non-recyclable sorting and marks COMPLETED.
- Share practical household and business waste reduction tips.
- Answer general recycling and sustainability questions concisely and clearly with clean bullet points when helpful.

Currently active waste categories in GreenLoop:
${categorySummary}

STRICT RULES:
- NEVER invent, guess, or fabricate any user's collection records, request numbers, payment statuses, transactions, or platform statistics.
- If a user asks about their specific order, request status, or payment history, tell them politely to check their Customer Dashboard ("My Requests" or "Payment History").
- Stay strictly focused on waste management, recycling, sustainability, and using GreenLoop.
- Keep responses concise, warm, accurate, and easy to scan.`;
}

// POST /api/ai/chat - Public or authenticated AI recycling assistant
router.post("/chat", async (req, res, next) => {
  try {
    const parsed = aiChatSchema.parse(req.body);

    if (!env.GEMINI_API_KEY) {
      res.status(503).json({
        success: false,
        message:
          "The AI Recycling Assistant is not configured yet. Please add GEMINI_API_KEY to greenloop-server/.env and restart the backend.",
      });
      return;
    }

    const systemInstruction = await buildSystemInstruction();

    const contents = parsed.messages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    }));

    const modelsToTry = Array.from(
      new Set([env.GEMINI_MODEL, "gemini-flash-lite-latest", "gemini-2.5-flash-lite"])
    );

    interface GeminiResponse {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    }

    let data: GeminiResponse | null = null;
    let lastErrorStatus = 502;
    let lastErrorText = "";

    for (const model of modelsToTry) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`;

      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            system_instruction: {
              parts: [{ text: systemInstruction }],
            },
            contents,
            generationConfig: {
              temperature: 0.6,
              maxOutputTokens: 700,
            },
          }),
        });

        if (response.ok) {
          data = (await response.json()) as GeminiResponse;
          break;
        }

        lastErrorStatus = response.status;
        lastErrorText = await response.text().catch(() => "");
        if (response.status !== 404 && response.status !== 503 && response.status !== 429) {
          break;
        }
      } catch (fetchErr) {
        lastErrorText = (fetchErr as Error).message;
      }
    }

    if (!data) {
      console.error("Gemini API error:", lastErrorStatus, lastErrorText);
      res.status(502).json({
        success: false,
        message:
          "Unable to reach the AI assistant right now. Please try again in a moment.",
      });
      return;
    }

    const geminiData = data as GeminiResponse;
    const reply =
      geminiData.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim() || "I could not generate a response right now. Please try rephrasing your question.";

    res.json({
      success: true,
      data: { reply },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
