import { GoogleGenAI, Type } from "@google/genai";
import { Intent, NeuroMeshOutput } from "../types";

const getGeminiClient = (customApiKey?: string) => {
  const apiKey = customApiKey?.trim() || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY environment variable is missing.");
  }
  return new GoogleGenAI({ apiKey });
};

export const classifyIntent = async (
  base64Data: string,
  mimeType: string,
  customApiKey?: string,
  customModelId?: string
): Promise<{ intent: Intent; confidence: number }> => {
  const ai = getGeminiClient(customApiKey);
  const modelId = customModelId || "gemini-3-flash-preview"; // Fast classification

  const systemInstruction = `
    You are the Intent Classification Node of NeuroMesh.
    Your job is to classify the provided document into one of the following intents:
    - "accounting_import": Invoices, receipts, financial statements.
    - "crm_entry": Business cards, contact lists, lead forms.
    - "context_graph": Articles, reports, unstructured text requiring entity/relationship extraction.

    Return strictly valid JSON matching the schema. Do not add commentary.
  `;

  const response = await ai.models.generateContent({
    model: modelId,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType,
            data: base64Data,
          },
        },
        { text: "Classify this document." },
      ],
    },
    config: {
      systemInstruction,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          intent: {
            type: Type.STRING,
            enum: ["accounting_import", "crm_entry", "context_graph"],
          },
          confidence: {
            type: Type.NUMBER,
            description: "Confidence score between 0.0 and 1.0",
          },
        },
        required: ["intent", "confidence"],
      },
    },
  });

  const text = response.text || "{}";
  try {
    const data = JSON.parse(text);
    return {
      intent: data.intent as Intent,
      confidence: data.confidence,
    };
  } catch (e) {
    return { intent: "context_graph", confidence: 0.5 };
  }
};

export const extractData = async (
  base64Data: string,
  mimeType: string,
  intent: Intent,
  customApiKey?: string,
  customModelId?: string
): Promise<any> => {
  const ai = getGeminiClient(customApiKey);
  const modelId = customModelId || "gemini-3.1-pro-preview";

  let schema: any = {};
  let instructions = "";

  if (intent === "accounting_import") {
    instructions = `Extract accounting data from the document. If there are multiple receipts/invoices, extract them all into the invoices array. Include field-level confidences (0.0 to 1.0).`;
    schema = {
      type: Type.OBJECT,
      properties: {
        invoices: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              vendor_name: { type: Type.STRING },
              invoice_number: { type: Type.STRING },
              invoice_date: { type: Type.STRING },
              due_date: { type: Type.STRING },
              currency: { type: Type.STRING },
              subtotal: { type: Type.NUMBER },
              tax: { type: Type.NUMBER },
              total: { type: Type.NUMBER },
              line_items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    description: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    unit_price: { type: Type.NUMBER },
                    line_total: { type: Type.NUMBER },
                  },
                },
              },
            }
          }
        },
        field_confidences: {
          type: Type.OBJECT,
          description: "Confidence score (0.0 to 1.0) for each extracted field key.",
        },
      },
    };
  } else if (intent === "crm_entry") {
    instructions = `Extract CRM contact data from the document. Include field-level confidences (0.0 to 1.0).`;
    schema = {
      type: Type.OBJECT,
      properties: {
        contact_name: { type: Type.STRING },
        email: { type: Type.STRING },
        phone: { type: Type.STRING },
        company: { type: Type.STRING },
        title: { type: Type.STRING },
        address: { type: Type.STRING },
        field_confidences: {
          type: Type.OBJECT,
          description: "Confidence score (0.0 to 1.0) for each extracted field key.",
        },
      },
    };
  } else {
    instructions = `Extract context graph entities and relationships from the document. Include field-level confidences (0.0 to 1.0).`;
    schema = {
      type: Type.OBJECT,
      properties: {
        entities: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              type: { type: Type.STRING },
              name: { type: Type.STRING },
            },
          },
        },
        relationships: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              source: { type: Type.STRING },
              target: { type: Type.STRING },
              relation: { type: Type.STRING },
            },
          },
        },
        document_summary: { type: Type.STRING },
        field_confidences: {
          type: Type.OBJECT,
          description: "Confidence score (0.0 to 1.0) for each extracted field key.",
        },
      },
    };
  }

  const systemInstruction = `
    You are the Extraction Engine of NeuroMesh.
    Your job is to extract structured data based on the "${intent}" schema.
    ${instructions}
    You must return strictly valid JSON matching the schema.
    Do not add commentary.
    Do not infer missing required fields.
    Return null if unknown.

    CRITICAL DATE CONVERSIONS: Any dates found in the document (such as "3.0/15", "3.01/15", "3/15", "03/15", or similar style formatted date indicators) must be formatted unambiguously. The best format is "MM/DD/YYYY" (e.g. "03/15/2026") or "MM/DD/YY". Do not let months/days be parsed into lists of numbers like "3, 4" or output as decimal values. Under no circumstances should "3.0/15" or similar become "3, 4" or any other sequence of numbers except "03/15/YYYY" or "03/15/YY" with correct inferred year.

    CRITICAL COLUMN CONSISTENCY: Keep the date, description, and amount of all transaction/ledger records in the same column names, aligning them in a single unified table structure if outputting to structured formats like CSV or Excel. Do not split debits and deposits into separate tables, separate blocks, or separate columns; they must share the SAME columns (e.g., columns "Date", "Description", "Amount") in a single table, with one row per transaction.

    CRITICAL TRANSACTION SIGN CONVENTION:
    - All debits, payments, withdrawals, purchases, and outgoing transactions (-) must ALWAYS have a negative value in the Amount column (e.g., -45.00, -100.25). Maintain the minus sign.
    - All deposits, credits, payrolls, transfer-ins, and incoming additions must ALWAYS have a positive value (e.g., 250.00, 1500.00). Do not prefix them with negative signs.
  `;

  const response = await ai.models.generateContent({
    model: modelId,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType,
            data: base64Data,
          },
        },
        { text: "Extract data." },
      ],
    },
    config: {
      systemInstruction,
      responseMimeType: "application/json",
      responseSchema: schema,
      thinkingConfig: {
        thinkingBudget: 32768,
      },
    },
  });

  const text = response.text || "{}";
  try {
    return JSON.parse(text);
  } catch (e) {
    return {};
  }
};

export const convertDocument = async (
  base64Data: string,
  mimeType: string,
  targetFormat: string,
  customApiKey?: string,
  customModelId?: string
): Promise<string> => {
  const ai = getGeminiClient(customApiKey);
  const modelId = customModelId || "gemini-3.1-pro-preview";

  const systemInstruction = `
    You are the Conversion Engine of NeuroMesh.
    Your job is to convert the provided document into ${targetFormat.toUpperCase()} format.
    Return ONLY the raw converted content. Do not include markdown code fences (like \`\`\`json or \`\`\`html) unless the target format is explicitly markdown.
    Do not add any conversational text or commentary.

    CRITICAL DATE CONVERSIONS: Any dates found in the document (such as "3.0/15", "3.01/15", "3/15", "03/15", or similar style formatted date indicators) must be formatted unambiguously. The best format is "MM/DD/YYYY" (e.g. "03/15/2026") or "MM/DD/YY". Do not let months/days be parsed into lists of numbers like "3, 4" or output as decimal values. Under no circumstances should "3.0/15" or similar become "3, 4" or any other sequence of numbers except "03/15/YYYY" or "03/15/YY" with correct inferred year.

    CRITICAL COLUMN CONSISTENCY: Keep the date, description, and amount of all transaction/ledger records in the same column names, aligning them in a single unified table structure if outputting to structured formats like CSV or Excel. Do not split debits and deposits into separate tables, separate blocks, or separate columns; they must share the SAME columns (e.g., columns "Date", "Description", "Amount") in a single table, with one row per transaction.

    CRITICAL TRANSACTION SIGN CONVENTION:
    - All debits, payments, withdrawals, purchases, and outgoing transactions (-) must ALWAYS have a negative value in the Amount column (e.g., -45.00, -100.25). Maintain the minus sign.
    - All deposits, credits, payrolls, transfer-ins, and incoming additions must ALWAYS have a positive value (e.g., 250.00, 1500.00). Do not prefix them with negative signs.
  `;

  const response = await ai.models.generateContent({
    model: modelId,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType: mimeType,
            data: base64Data,
          },
        },
        { text: `Convert this document to ${targetFormat.toUpperCase()}.` },
      ],
    },
    config: {
      systemInstruction,
      thinkingConfig: {
        thinkingBudget: 32768,
      },
    },
  });

  let text = response.text || "";
  
  // Clean up markdown fences if they were accidentally included
  if (targetFormat !== 'md') {
    const fenceRegex = new RegExp(`^\\s*\`\`\`(?:${targetFormat})?\\s*\\n([\\s\\S]*?)\\n\\s*\`\`\`\\s*$`, 'i');
    const match = text.match(fenceRegex);
    if (match) {
      text = match[1];
    } else {
      // Fallback: just remove any ``` at the start and end
      text = text.replace(/^\s*```[a-z]*\n/i, '').replace(/\n```\s*$/i, '');
    }
  }

  return text;
};

export const validatePayload = (intent: Intent, payload: any): { status: "pass" | "requires_review" | "fail"; confidence: number } => {
  let status: "pass" | "requires_review" | "fail" = "pass";
  
  // Calculate average confidence
  let totalConf = 0;
  let count = 0;
  if (payload.field_confidences) {
    for (const key in payload.field_confidences) {
      totalConf += payload.field_confidences[key];
      count++;
    }
  }
  const confidence = count > 0 ? totalConf / count : 1.0;

  if (confidence < 0.85) {
    status = "requires_review";
  }

  // Required field checks & Logical validation
  if (intent === "accounting_import") {
    if (!payload.invoices || payload.invoices.length === 0) {
      status = "fail";
    } else {
      // Check if at least one invoice has a vendor or total
      const hasValidInvoice = payload.invoices.some((inv: any) => inv.vendor_name || inv.total !== undefined);
      if (!hasValidInvoice) {
        status = "fail";
      }
    }
  } else if (intent === "crm_entry") {
    if (!payload.contact_name && !payload.email && !payload.phone) {
      status = "fail";
    }
  } else if (intent === "context_graph") {
    if (!payload.entities || payload.entities.length === 0) {
      status = "fail";
    }
  }

  return { status, confidence };
};
