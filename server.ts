import express from "express";
import cors from "cors";
import multer from "multer";
import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));

// Set up multer for file uploads
const upload = multer({ 
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 } // 50MB limit
});

// Basic API Key Security Middleware
const requireApiKey = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const apiKey = req.headers['x-api-key'];
  const validKey = process.env.API_SECRET_KEY || 'default-dev-key-123';
  
  if (!apiKey || apiKey !== validKey) {
    res.status(401).json({ error: 'Unauthorized: Invalid or missing x-api-key header' });
    return;
  }
  next();
};

// ==========================================
// REST API ENDPOINTS
// ==========================================

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", version: "2.1.4" });
});

// Endpoint to get the current API secret key
app.get("/api/v1/config/api-key", (req, res) => {
  const currentKey = process.env.API_SECRET_KEY || 'default-dev-key-123';
  res.json({ apiKey: currentKey });
});

// Endpoint to update the API secret key
app.post("/api/v1/config/api-key", (req, res) => {
  try {
    const { apiKey } = req.body;
    if (!apiKey || typeof apiKey !== 'string') {
      res.status(400).json({ error: 'Invalid API key provided' });
      return;
    }

    const envPath = path.resolve(process.cwd(), '.env');
    let envContent = '';
    
    if (fs.existsSync(envPath)) {
      envContent = fs.readFileSync(envPath, 'utf-8');
    }

    // Update or append API_SECRET_KEY
    if (envContent.includes('API_SECRET_KEY=')) {
      envContent = envContent.replace(/API_SECRET_KEY=.*/g, `API_SECRET_KEY=${apiKey}`);
    } else {
      envContent += `\nAPI_SECRET_KEY=${apiKey}\n`;
    }

    fs.writeFileSync(envPath, envContent.trim() + '\n');
    
    // Update the current process env so it takes effect immediately
    process.env.API_SECRET_KEY = apiKey;

    res.json({ success: true, message: 'API key updated successfully' });
  } catch (error: any) {
    console.error('Error updating API key:', error);
    res.status(500).json({ error: 'Failed to update API key' });
  }
});

// Endpoint to suggest pipeline configuration based on user intent
app.post("/api/v1/pipeline/suggest", requireApiKey, async (req, res) => {
  try {
    const { intent } = req.body;
    if (!intent) {
      res.status(400).json({ error: 'Intent is required' });
      return;
    }

    const customKey = (req.headers['x-byok-key'] as string)?.trim();
    const customModel = (req.headers['x-byok-model'] as string)?.trim();
    const apiKey = customKey || process.env.GEMINI_API_KEY;
    const modelName = customModel || 'gemini-2.5-flash';

    if (!apiKey) {
      res.status(400).json({ error: 'No Gemini API key available. Please configure BYOK Settings.' });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    
    const systemInstruction = `You are NeuroMesh Pipeline Architect, an AI that translates user intents into data pipeline configurations.
    The user will describe what they want to extract from a document and what calculations or formatting they want.
    
    You must return a JSON object with exactly these fields:
    - "extractionPrompt": A clear, specific prompt for the extraction AI to pull the required fields as raw numbers or clean strings. Give specific key names to use (e.g., "Name the keys: field_1, field_2").
    - "jsonataExpression": A valid JSONata expression that reshapes the extracted JSON (which has a "fields" object) into the final desired structure, including any requested math or calculations.
    - "targetFormat": The best output format based on the request (choose from: "xlsx", "csv", "json", "yaml"). If they mention spreadsheets, use "xlsx".
    - "explanation": A brief, friendly explanation of what this pipeline will do.
    
    Example output:
    {
      "extractionPrompt": "Extract the utility costs. Format as raw numbers. Use keys: conda_2026, house_2026, house_2024.",
      "jsonataExpression": "{\\n  \\"Conda\\": fields.conda_2026,\\n  \\"Difference\\": (fields.conda_2026 + fields.house_2026) - fields.house_2024\\n}",
      "targetFormat": "xlsx",
      "explanation": "I will extract the three costs and calculate the difference for your spreadsheet."
    }`;

    const response = await ai.models.generateContent({
      model: modelName,
      contents: [intent],
      config: {
        systemInstruction,
        responseMimeType: "application/json",
      }
    });

    const text = response.text || "{}";
    const data = JSON.parse(text);
    
    res.json({ success: true, data });
  } catch (error: any) {
    console.error('Pipeline Suggestion API Error:', error);
    res.status(500).json({ error: error.message || 'Internal server error during suggestion' });
  }
});

// Endpoint to extract data from a document
app.post("/api/v1/extract", requireApiKey, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }

    const { prompt } = req.body;
    const fileBase64 = req.file.buffer.toString('base64');
    const mimeType = req.file.mimetype;

    const customKey = (req.headers['x-byok-key'] as string)?.trim();
    const customModel = (req.headers['x-byok-model'] as string)?.trim();
    const apiKey = customKey || process.env.GEMINI_API_KEY;
    const modelName = customModel || 'gemini-3.1-pro-preview';

    if (!apiKey) {
      res.status(400).json({ error: 'No Gemini API key available. Please configure BYOK Settings.' });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    
    const systemInstruction = `You are NeuroMesh, an advanced data extraction and memory-structuring AI. 
    You utilize a "Mesh" extraction technique: you first mentally apply a spatial mesh over the document to identify and cling to all words, numbers, and entities, mapping their coordinates before extracting them.
    
    Analyze the provided document meticulously and extract highly structured, comprehensive data suitable for a knowledge graph and vector database.
    CRITICAL INSTRUCTION: You must perform a deep, exhaustive read of the document. Do not summarize or skip financial figures. 
    Explicitly extract ALL monetary values, including but not limited to: monthly payments, total term amounts, deposits, move-in fees, surcharges (e.g., pet fees, utility fees), taxes, and line-item breakdowns.
    Ensure labels are highly accurate and reflect the exact nature of the charge.
    
    If the document contains multiple pages of receipts or bills, you MUST extract the data for EACH individual receipt/bill. Do not just extract the first one. Look for distinct dates, amounts, and confirmation numbers to separate them.
    
    CRITICAL DATE CONVERSIONS: Any dates found in the document (such as "3.0/15", "3.01/15", "3/15", "03/15", or similar style formatted date indicators) must be formatted unambiguously. The best format is "MM/DD/YYYY" (e.g. "03/15/2026") or "MM/DD/YY". Do not let months/days be parsed into lists of numbers like "3, 4" or output as decimal values. Under no circumstances should "3.0/15" or similar become "3, 4" or any other sequence of numbers except "03/15/YYYY" or "03/15/YY" with correct inferred year.

    CRITICAL COLUMN CONSISTENCY: Keep the date, description, and amount of all transaction/ledger records in the same column names, aligning them in a single unified table structure if outputting to structured formats like CSV or Excel. Do not split debits and deposits into separate tables, separate blocks, or separate columns; they must share the SAME columns (e.g., columns "Date", "Description", "Amount") in a single table, with one row per transaction.

    CRITICAL TRANSACTION SIGN CONVENTION:
    - All debits, payments, withdrawals, purchases, and outgoing transactions (-) must ALWAYS have a negative value in the Amount column (e.g., -45.00, -100.25). Maintain the minus sign.
    - All deposits, credits, payrolls, transfer-ins, and incoming additions must ALWAYS have a positive value (e.g., 250.00, 1500.00). Do not prefix them with negative signs.

    Return ONLY a valid JSON object with the following structure:
    {
      "summary": "A concise summary of the document's core context and purpose",
      "docType": "The specific type of document (e.g., Invoice, Lease, Contract)",
      "confidenceScore": 95,
      "entities": [
        { "name": "Entity Name", "type": "Person|Organization|Location|Product|etc", "description": "Brief context" }
      ],
      "relationships": [
        { "source": "Entity A", "target": "Entity B", "type": "BILLED_TO|WORKS_FOR|MENTIONS|etc", "description": "Nature of relationship" }
      ],
      "metadata": {
        "dates": ["list of important dates"],
        "keyAmounts": ["list of ALL monetary values, totals, and fees found in the document"]
      },
      "fields": {
        "key1": "value1 (exhaustive extraction of all granular key-value pairs, especially financial terms, rent, surcharges, and totals)"
      },
      "mesh": [
        { "label": "Extracted Field Name", "value": "Extracted Value", "boundingBox": "[ymin, xmin, ymax, xmax] (normalized 0-1000)" }
      ]
    }
    Ensure all extracted data is highly accurate, nothing is missed, and it is formatted for direct ingestion into a graph/memory system.`;

    const response = await ai.models.generateContent({
      model: modelName,
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                data: fileBase64,
                mimeType: mimeType
              }
            },
            { text: prompt || "Extract all relevant fields and data from this document." }
          ]
        }
      ],
      config: {
        systemInstruction,
        responseMimeType: "application/json",
      }
    });

    const text = response.text || "{}";
    const data = JSON.parse(text);
    
    res.json({ success: true, data });
  } catch (error: any) {
    console.error('Extraction API Error:', error);
    res.status(500).json({ error: error.message || 'Internal server error during extraction' });
  }
});

// Endpoint to convert a document
app.post("/api/v1/convert", requireApiKey, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: 'No file uploaded' });
      return;
    }

    const { targetFormat } = req.body;
    if (!targetFormat) {
      res.status(400).json({ error: 'targetFormat is required' });
      return;
    }

    const fileBase64 = req.file.buffer.toString('base64');
    const mimeType = req.file.mimetype;

    const customKey = (req.headers['x-byok-key'] as string)?.trim();
    const customModel = (req.headers['x-byok-model'] as string)?.trim();
    const apiKey = customKey || process.env.GEMINI_API_KEY;
    const modelName = customModel || 'gemini-2.5-flash';

    if (!apiKey) {
      res.status(400).json({ error: 'No Gemini API key available. Please configure BYOK Settings.' });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    
    const systemInstruction = `You are NeuroMesh, an advanced file conversion AI.
    Convert the provided document into the requested format: ${targetFormat.toUpperCase()}.
    Return ONLY the raw converted content. Do not use markdown code blocks unless the requested format is markdown.
    If the format is JSON, return valid JSON. If CSV, return valid CSV.

    CRITICAL DATE CONVERSIONS: Any dates found in the document (such as "3.0/15", "3.01/15", "3/15", "03/15", or similar style formatted date indicators) must be formatted unambiguously. The best format is "MM/DD/YYYY" (e.g. "03/15/2026") or "MM/DD/YY". Do not let months/days be parsed into lists of numbers like "3, 4" or output as decimal values. Under no circumstances should "3.0/15" or similar become "3, 4" or any other sequence of numbers except "03/15/YYYY" or "03/15/YY" with correct inferred year.

    CRITICAL COLUMN CONSISTENCY: Keep the date, description, and amount of all transaction/ledger records in the same column names, aligning them in a single unified table structure if outputting to structured formats like CSV or Excel. Do not split debits and deposits into separate tables, separate blocks, or separate columns; they must share the SAME columns (e.g., columns "Date", "Description", "Amount") in a single table, with one row per transaction.

    CRITICAL TRANSACTION SIGN CONVENTION:
    - All debits, payments, withdrawals, purchases, and outgoing transactions (-) must ALWAYS have a negative value in the Amount column (e.g., -45.00, -100.25). Maintain the minus sign.
    - All deposits, credits, payrolls, transfer-ins, and incoming additions must ALWAYS have a positive value (e.g., 250.00, 1500.00). Do not prefix them with negative signs.`;

    const response = await ai.models.generateContent({
      model: modelName,
      contents: [
        {
          role: "user",
          parts: [
            {
              inlineData: {
                data: fileBase64,
                mimeType: mimeType
              }
            },
            { text: `Convert this document to ${targetFormat} format.` }
          ]
        }
      ],
      config: {
        systemInstruction,
      }
    });

    let convertedContent = response.text || "";
    
    // Strip markdown code blocks if present
    if (convertedContent.startsWith('```')) {
      const lines = convertedContent.split('\n');
      if (lines.length > 1) {
        lines.shift(); // remove first line (```format)
        if (lines[lines.length - 1].startsWith('```')) {
          lines.pop(); // remove last line (```)
        }
        convertedContent = lines.join('\n');
      }
    }

    res.json({ 
      success: true, 
      format: targetFormat,
      content: convertedContent 
    });
  } catch (error: any) {
    console.error('Conversion API Error:', error);
    res.status(500).json({ error: error.message || 'Internal server error during conversion' });
  }
});

// ==========================================
// MCP SERVER (Model Context Protocol)
// ==========================================
const mcpServer = new McpServer({
  name: "NeuroMesh MCP Server",
  version: "2.1.4"
});

mcpServer.tool("extract_data",
  "Extract structured data from a base64 encoded document",
  {
    fileBase64: z.string().describe("Base64 encoded file content"),
    mimeType: z.string().describe("MIME type of the file (e.g., application/pdf, image/jpeg)"),
    prompt: z.string().optional().describe("Optional specific extraction instructions")
  },
  async ({ fileBase64, mimeType, prompt }) => {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const systemInstruction = `You are NeuroMesh, an advanced data extraction and memory-structuring AI. 
      You utilize a "Mesh" extraction technique: you first mentally apply a spatial mesh over the document to identify and cling to all words, numbers, and entities, mapping their coordinates before extracting them.
      
      Analyze the provided document meticulously and extract highly structured, comprehensive data suitable for a knowledge graph and vector database.
      CRITICAL INSTRUCTION: You must perform a deep, exhaustive read of the document. Do not summarize or skip financial figures. 
      Explicitly extract ALL monetary values, including but not limited to: monthly payments, total term amounts, deposits, move-in fees, surcharges (e.g., pet fees, utility fees), taxes, and line-item breakdowns.
      Ensure labels are highly accurate and reflect the exact nature of the charge.
      
      CRITICAL DATE CONVERSIONS: Any dates found in the document (such as "3.0/15", "3.01/15", "3/15", "03/15", or similar style formatted date indicators) must be formatted unambiguously. The best format is "MM/DD/YYYY" (e.g. "03/15/2026") or "MM/DD/YY". Do not let months/days be parsed into lists of numbers like "3, 4" or output as decimal values. Under no circumstances should "3.0/15" or similar become "3, 4" or any other sequence of numbers except "03/15/YYYY" or "03/15/YY" with correct inferred year.

      CRITICAL COLUMN CONSISTENCY: Keep the date, description, and amount of all transaction/ledger records in the same column names, aligning them in a single unified table structure if outputting to structured formats like CSV or Excel. Do not split debits and deposits into separate tables, separate blocks, or separate columns; they must share the SAME columns (e.g., columns "Date", "Description", "Amount") in a single table, with one row per transaction.

      CRITICAL TRANSACTION SIGN CONVENTION:
      - All debits, payments, withdrawals, purchases, and outgoing transactions (-) must ALWAYS have a negative value in the Amount column (e.g., -45.00, -100.25). Maintain the minus sign.
      - All deposits, credits, payrolls, transfer-ins, and incoming additions must ALWAYS have a positive value (e.g., 250.00, 1500.00). Do not prefix them with negative signs.

      Return ONLY a valid JSON object with the following structure:
      {
        "summary": "A concise summary of the document's core context and purpose",
        "docType": "The specific type of document",
        "confidenceScore": 95,
        "entities": [
          { "name": "Entity Name", "type": "Person|Organization|Location|Product|etc", "description": "Brief context" }
        ],
        "relationships": [
          { "source": "Entity A", "target": "Entity B", "type": "BILLED_TO|WORKS_FOR|MENTIONS|etc", "description": "Nature of relationship" }
        ],
        "metadata": {
          "dates": ["list of important dates"],
          "keyAmounts": ["list of ALL monetary values, totals, and fees found in the document"]
        },
        "fields": {
          "key1": "value1 (exhaustive extraction of all granular key-value pairs, especially financial terms, rent, surcharges, and totals)"
        },
        "mesh": [
          { "label": "Extracted Field Name", "value": "Extracted Value", "boundingBox": "[ymin, xmin, ymax, xmax] (normalized 0-1000)" }
        ]
      }
      Ensure all extracted data is highly accurate, nothing is missed, and it is formatted for direct ingestion into a graph/memory system.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.1-pro-preview',
        contents: [
          {
            role: "user",
            parts: [
              {
                inlineData: {
                  data: fileBase64,
                  mimeType: mimeType
                }
              },
              { text: prompt || "Extract all relevant fields and data from this document." }
            ]
          }
        ],
        config: { systemInstruction, responseMimeType: "application/json" }
      });

      return {
        content: [{ type: "text", text: response.text || "{}" }]
      };
    } catch (error: any) {
      return {
        content: [{ type: "text", text: `Error: ${error.message}` }],
        isError: true
      };
    }
  }
);

let sseTransport: SSEServerTransport | null = null;

app.get("/mcp/sse", async (req, res) => {
  sseTransport = new SSEServerTransport("/mcp/messages", res);
  await mcpServer.connect(sseTransport);
});

app.post("/mcp/messages", async (req, res) => {
  if (sseTransport) {
    await sseTransport.handlePostMessage(req, res);
  } else {
    res.status(400).send("SSE connection not established");
  }
});

// ==========================================
// VITE MIDDLEWARE & STARTUP
// ==========================================
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`REST API available at http://localhost:${PORT}/api/v1`);
    console.log(`MCP SSE endpoint available at http://localhost:${PORT}/mcp/sse`);
  });

  // Global error handler
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error('Unhandled Server Error:', err);
    res.status(500).json({ error: err.message || 'Internal Server Error' });
  });
}

startServer();
