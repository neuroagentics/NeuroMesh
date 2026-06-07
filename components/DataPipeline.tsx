import React, { useState, useRef, useCallback } from 'react';
import { Upload, FileText, Cpu, CheckCircle, AlertCircle, Download, FileSpreadsheet, FileJson, Database, Settings, Play, Folder, Sparkles } from 'lucide-react';
import { clsx } from 'clsx';
import Papa from 'papaparse';
import YAML from 'yaml';
import * as TOML from '@iarna/toml';
import * as XLSX from 'xlsx';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import jsonata from 'jsonata';

// Optional: parquet-wasm and jq-web can be dynamically imported if needed, 
// but we'll try to use standard parsing for now.

export default function DataPipeline({ apiKey, byokKey, byokModel }: { apiKey?: string, byokKey?: string, byokModel?: string }) {
  const [files, setFiles] = useState<File[]>([]);
  const [targetFormat, setTargetFormat] = useState<string>('json');
  const [filterExpression, setFilterExpression] = useState<string>('');
  const [extractionPrompt, setExtractionPrompt] = useState<string>('');
  const [aiIntent, setAiIntent] = useState<string>('');
  const [isAskingAi, setIsAskingAi] = useState(false);
  const [mergeOutput, setMergeOutput] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState<{message: string, type: 'info'|'error'|'success'}[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dirInputRef = useRef<HTMLInputElement>(null);

  const addLog = (message: string, type: 'info'|'error'|'success' = 'info') => {
    setLogs(prev => [...prev, { message, type }]);
  };

  const askAiToConfigurePipeline = async () => {
    if (!aiIntent.trim()) return;
    setIsAskingAi(true);
    addLog('Asking AI to configure pipeline...', 'info');
    
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-api-key': apiKey || 'default-dev-key-123'
      };
      if (byokKey) headers['x-byok-key'] = byokKey;
      if (byokModel) headers['x-byok-model'] = byokModel;

      const res = await fetch('/api/v1/pipeline/suggest', {
        method: 'POST',
        headers,
        body: JSON.stringify({ intent: aiIntent })
      });
      
      const responseText = await res.text();
      let json;
      try {
        json = JSON.parse(responseText);
      } catch (err) {
        throw new Error(`Server returned non-JSON response (possibly waking up or timing out).`);
      }

      if (!res.ok) {
        throw new Error(json?.error || `Failed to get AI suggestion (Status: ${res.status})`);
      }
      
      const config = json.data;
      
      if (config.extractionPrompt) setExtractionPrompt(config.extractionPrompt);
      if (config.jsonataExpression) setFilterExpression(config.jsonataExpression);
      if (config.targetFormat) setTargetFormat(config.targetFormat);
      
      addLog(`AI Configuration Applied: ${config.explanation}`, 'success');
      setAiIntent(''); // Clear the input after success
    } catch (err: any) {
      addLog(`AI Configuration Error: ${err.message}`, 'error');
    } finally {
      setIsAskingAi(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setFiles(Array.from(e.target.files));
      addLog(`Selected ${e.target.files.length} files for processing.`, 'info');
    }
  };

  const parseFile = async (file: File): Promise<any> => {
    const ext = file.name.split('.').pop()?.toLowerCase();
    
    // If it's a PDF or Image, run it through the extraction API first
    if (ext === 'pdf' || ext === 'png' || ext === 'jpg' || ext === 'jpeg') {
      addLog(`Extracting data from ${file.name} using NeuroMesh AI...`, 'info');
      const formData = new FormData();
      formData.append('file', file);
      if (extractionPrompt.trim()) {
        formData.append('prompt', extractionPrompt);
      }
      
      const headers: Record<string, string> = {
        'x-api-key': apiKey || 'default-dev-key-123'
      };
      if (byokKey) headers['x-byok-key'] = byokKey;
      if (byokModel) headers['x-byok-model'] = byokModel;

      const res = await fetch('/api/v1/extract', {
        method: 'POST',
        headers,
        body: formData
      });
      
      const responseText = await res.text();
      let json;
      try {
        json = JSON.parse(responseText);
      } catch (err) {
        throw new Error(`Server returned non-JSON response (possibly waking up, timing out, or proxy error). Preview: ${responseText.substring(0, 100)}`);
      }

      if (!res.ok) {
        throw new Error(`Extraction failed: ${json?.error || res.statusText}`);
      }
      return json?.data || {};
    }

    const text = await file.text();
    
    try {
      if (ext === 'json') return JSON.parse(text);
      if (ext === 'csv') {
        return new Promise((resolve, reject) => {
          Papa.parse(text, {
            header: true,
            dynamicTyping: true,
            complete: (results) => resolve(results.data),
            error: (err) => reject(err)
          });
        });
      }
      if (ext === 'yaml' || ext === 'yml') return YAML.parse(text);
      if (ext === 'toml') return TOML.parse(text);
      if (ext === 'xlsx' || ext === 'xls') {
        const arrayBuffer = await file.arrayBuffer();
        const workbook = XLSX.read(arrayBuffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        return XLSX.utils.sheet_to_json(worksheet);
      }
      // Fallback
      return { content: text };
    } catch (err: any) {
      throw new Error(`Failed to parse ${file.name}: ${err.message}`);
    }
  };

  const formatData = (data: any, format: string): string | ArrayBuffer => {
    if (format === 'json') return JSON.stringify(data, null, 2);
    if (format === 'csv') return Papa.unparse(data);
    if (format === 'yaml') return YAML.stringify(data);
    if (format === 'toml') return TOML.stringify(data);
    if (format === 'xlsx') {
      const worksheet = XLSX.utils.json_to_sheet(Array.isArray(data) ? data : [data]);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Sheet1");
      return XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    }
    return JSON.stringify(data);
  };

  const processFiles = async () => {
    if (files.length === 0) return;
    setIsProcessing(true);
    setProgress(0);
    setLogs([]);
    addLog(`Starting batch conversion of ${files.length} files...`, 'info');

    const zip = new JSZip();
    let processedCount = 0;

    // Compile JSONata expression if provided
    let compiledExpr: jsonata.Expression | null = null;
    if (filterExpression.trim()) {
      try {
        compiledExpr = jsonata(filterExpression);
        addLog('Successfully compiled JSONata filter expression.', 'success');
      } catch (err: any) {
        addLog(`Invalid JSONata expression: ${err.message}`, 'error');
        setIsProcessing(false);
        return;
      }
    }

    let mergedDataArray: any[] = [];

    // Process sequentially (1 at a time) to avoid API rate limits, memory, or proxy timeouts
    const chunkSize = 1;
    for (let i = 0; i < files.length; i += chunkSize) {
      const chunk = files.slice(i, i + chunkSize);
      
      await Promise.all(chunk.map(async (file) => {
        try {
          // 1. Read & Parse
          let data = await parseFile(file);
          
          // 2. Filter & Reshape
          if (compiledExpr) {
            data = await compiledExpr.evaluate(data);
          }
          
          if (mergeOutput) {
            if (Array.isArray(data)) {
              mergedDataArray.push(...data);
            } else if (data && typeof data === 'object') {
              // If it's an object with an array inside (e.g. { invoices: [...] }), try to flatten
              const keys = Object.keys(data);
              const arrayKeys = keys.filter(k => Array.isArray(data[k]));
              if (arrayKeys.length === 1) {
                mergedDataArray.push(...data[arrayKeys[0]]);
              } else {
                mergedDataArray.push(data);
              }
            } else {
              mergedDataArray.push(data);
            }
            addLog(`Processed and prepared ${file.name} for merging`, 'success');
          } else {
            // 3. Format
            const formattedData = formatData(data, targetFormat);
            
            // 4. Add to ZIP
            const baseName = file.name.substring(0, file.name.lastIndexOf('.')) || file.name;
            const newName = `${baseName}.${targetFormat}`;
            
            zip.file(newName, formattedData);
            addLog(`Processed ${file.name} -> ${newName}`, 'success');
          }
        } catch (err: any) {
          addLog(`Error processing ${file.name}: ${err.message}`, 'error');
        } finally {
          processedCount++;
          setProgress((processedCount / files.length) * 100);
        }
      }));
    }

    if (mergeOutput) {
      addLog('Merging data into a single file...', 'info');
      try {
        let finalData = mergedDataArray;
        // Basic heuristic: sort if a date key is present
        if (finalData.length > 0 && typeof finalData[0] === 'object') {
           const dateKey = Object.keys(finalData[0]).find(k => k.toLowerCase().includes('date'));
           if (dateKey) {
               finalData.sort((a, b) => new Date(a[dateKey]).getTime() - new Date(b[dateKey]).getTime());
               addLog('Sorted merged data chronologically by date.', 'info');
           }
        }

        const formattedData = formatData(finalData, targetFormat);
        const blob = new Blob([formattedData as any], { type: 'text/plain' });
        saveAs(blob, `merged_data.${targetFormat}`);
        addLog(`Batch merge complete. Merged file downloaded.`, 'success');
      } catch (err: any) {
        addLog(`Failed to merge and download data: ${err.message}`, 'error');
      }
    } else {
      addLog('Generating ZIP archive...', 'info');
      try {
        const content = await zip.generateAsync({ type: 'blob' });
        saveAs(content, 'converted_data.zip');
        addLog('Batch conversion complete. ZIP downloaded.', 'success');
      } catch (err: any) {
        addLog(`Failed to generate ZIP: ${err.message}`, 'error');
      }
    }

    setIsProcessing(false);
  };

  return (
    <div className="flex flex-col h-full bg-cyber-black text-white p-6 overflow-y-auto">
      <div className="max-w-6xl mx-auto w-full space-y-8">
        
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold text-cyber-neon mb-2 flex items-center gap-3">
              <Database className="w-8 h-8" />
              Data Pipeline Engine
            </h1>
            <p className="text-white/60">Batch conversion, reshaping, and filtering for structured data.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Column: Controls */}
          <div className="lg:col-span-1 space-y-6">
            
            {/* Input Selection */}
            <div className="bg-cyber-dark/50 border border-white/10 p-6 rounded-xl space-y-4">
              <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                <Upload className="w-5 h-5 text-cyber-neon" />
                Input Source
              </h2>
              
              <div className="flex gap-2">
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg py-3 flex flex-col items-center justify-center transition-colors"
                >
                  <FileText className="w-6 h-6 mb-2 text-white/60" />
                  <span className="text-sm">Select Files</span>
                </button>
                <button 
                  onClick={() => dirInputRef.current?.click()}
                  className="flex-1 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg py-3 flex flex-col items-center justify-center transition-colors"
                >
                  <Folder className="w-6 h-6 mb-2 text-white/60" />
                  <span className="text-sm">Select Directory</span>
                </button>
              </div>
              
              <input 
                type="file" 
                multiple 
                ref={fileInputRef} 
                onChange={handleFileSelect} 
                className="hidden" 
                accept=".json,.csv,.yaml,.yml,.toml,.xlsx,.xls,.parquet,.pdf,.png,.jpg,.jpeg"
              />
              <input 
                type="file" 
                // @ts-ignore
                webkitdirectory="true" 
                directory="true" 
                multiple 
                ref={dirInputRef} 
                onChange={handleFileSelect} 
                className="hidden" 
              />
              
              {files.length > 0 && (
                <div className="text-sm text-cyber-neon bg-cyber-neon/10 p-2 rounded border border-cyber-neon/20">
                  {files.length} file(s) selected ready for processing.
                </div>
              )}
            </div>

            {/* Configuration */}
            <div className="bg-cyber-dark/50 border border-white/10 p-6 rounded-xl space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                  <Settings className="w-5 h-5 text-cyber-neon" />
                  Pipeline Config
                </h2>
              </div>

              {/* AI Assistant Box */}
              <div className="bg-cyber-purple/10 border border-cyber-purple/30 rounded-lg p-4 mb-4">
                <label className="block text-xs text-cyber-purple uppercase tracking-wider mb-2 flex items-center gap-2">
                  <Sparkles size={14} />
                  AI Pipeline Assistant
                </label>
                <div className="flex gap-2">
                  <input 
                    type="text"
                    value={aiIntent}
                    onChange={(e) => setAiIntent(e.target.value)}
                    placeholder="e.g. Extract the 3 utility costs and calculate the difference..."
                    className="flex-1 bg-black/50 border border-white/10 rounded px-3 py-2 text-sm text-white focus:outline-none focus:border-cyber-purple"
                    onKeyDown={(e) => e.key === 'Enter' && askAiToConfigurePipeline()}
                  />
                  <button 
                    onClick={askAiToConfigurePipeline}
                    disabled={isAskingAi || !aiIntent.trim()}
                    className="bg-cyber-purple text-white px-4 py-2 rounded text-sm font-bold disabled:opacity-50 hover:bg-cyber-purple/80 transition-colors"
                  >
                    {isAskingAi ? 'THINKING...' : 'MAGIC CONFIG'}
                  </button>
                </div>
                <p className="text-[10px] text-white/40 mt-2">Tell the AI what you want to extract and calculate, and it will configure the pipeline below.</p>
              </div>
              
              <div>
                <label className="block text-xs text-white/60 uppercase tracking-wider mb-2">Target Format</label>
                <select 
                  value={targetFormat}
                  onChange={(e) => setTargetFormat(e.target.value)}
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-cyber-neon"
                >
                  <option value="json">JSON</option>
                  <option value="csv">CSV</option>
                  <option value="yaml">YAML</option>
                  <option value="toml">TOML</option>
                  <option value="xlsx">Excel (.xlsx)</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="mergeOutput"
                  checked={mergeOutput}
                  onChange={(e) => setMergeOutput(e.target.checked)}
                  className="w-4 h-4 rounded border-white/10 bg-black/50 accent-cyber-neon"
                />
                <label htmlFor="mergeOutput" className="text-sm text-white/80 select-none cursor-pointer">
                  Merge output into a single file
                </label>
              </div>

              <div>
                <label className="block text-xs text-white/60 uppercase tracking-wider mb-2">
                  Extraction Prompt (For PDFs/Images)
                </label>
                <textarea 
                  value={extractionPrompt}
                  onChange={(e) => setExtractionPrompt(e.target.value)}
                  placeholder="e.g. Extract only the utility costs from the first page..."
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-white font-mono text-sm h-16 focus:outline-none focus:border-cyber-neon"
                />
              </div>

              <div>
                <label className="block text-xs text-white/60 uppercase tracking-wider mb-2">
                  JSONata Filter / Reshape Expression
                </label>
                <textarea 
                  value={filterExpression}
                  onChange={(e) => setFilterExpression(e.target.value)}
                  placeholder="e.g. payload.entities[type='PERSON']"
                  className="w-full bg-black/50 border border-white/10 rounded-lg px-4 py-2 text-white font-mono text-sm h-24 focus:outline-none focus:border-cyber-neon"
                />
                <p className="text-xs text-white/40 mt-1">Use JSONata syntax for advanced querying and reshaping.</p>
              </div>
            </div>

            <button
              onClick={processFiles}
              disabled={isProcessing || files.length === 0}
              className={clsx(
                "w-full py-4 rounded-xl font-bold tracking-wider flex items-center justify-center gap-2 transition-all",
                isProcessing || files.length === 0
                  ? "bg-white/5 text-white/40 cursor-not-allowed"
                  : "bg-cyber-neon text-black hover:bg-cyber-neon/90 hover:shadow-[0_0_20px_rgba(0,255,157,0.4)]"
              )}
            >
              {isProcessing ? (
                <>
                  <div className="w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                  PROCESSING...
                </>
              ) : (
                <>
                  <Play className="w-5 h-5" />
                  START PIPELINE
                </>
              )}
            </button>
            
            {isProcessing && (
              <div className="w-full bg-white/10 rounded-full h-2 mt-4 overflow-hidden">
                <div 
                  className="bg-cyber-neon h-full transition-all duration-300" 
                  style={{ width: `${progress}%` }}
                />
              </div>
            )}
          </div>

          {/* Right Column: Logs & Output */}
          <div className="lg:col-span-2 bg-black/80 border border-white/10 rounded-xl p-6 font-mono text-sm flex flex-col h-[600px]">
            <div className="flex items-center gap-2 mb-4 pb-4 border-b border-white/10">
              <Cpu className="w-5 h-5 text-cyber-neon" />
              <span className="text-white/80">Pipeline Execution Log</span>
            </div>
            
            <div className="flex-1 overflow-y-auto space-y-2 pr-2">
              {logs.length === 0 ? (
                <div className="text-white/20 italic">Awaiting pipeline execution...</div>
              ) : (
                logs.map((log, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <span className="text-white/40">[{new Date().toLocaleTimeString()}]</span>
                    <span className={clsx(
                      log.type === 'error' && "text-red-400",
                      log.type === 'success' && "text-cyber-green",
                      log.type === 'info' && "text-white/80"
                    )}>
                      {log.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
          
        </div>
      </div>
    </div>
  );
}
