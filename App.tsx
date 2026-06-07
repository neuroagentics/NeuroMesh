import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Upload, FileText, Cpu, Scan, CheckCircle, AlertCircle, X, ChevronDown, ChevronRight, FileCode, Download, FileSpreadsheet, FileJson, FileType, RefreshCw, Image as ImageIcon, Database, Webhook, Key } from 'lucide-react';
import { ProcessingStage, LogEntry, FileData, Intent, NeuroMeshOutput } from './types';
import { classifyIntent, extractData, validatePayload, convertDocument } from './services/geminiService';
import { applyGovernanceHarness } from './services/governanceService';
import ScanningOverlay from './components/ScanningOverlay';
import PdfPreview from './components/PdfPreview';
import TerminalLog from './components/TerminalLog';
import DataPipeline from './components/DataPipeline';
import { clsx } from 'clsx';

const convertImage = (url: string, format: string): Promise<string> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return reject(new Error('Failed to get canvas context'));
      ctx.drawImage(img, 0, 0);
      let mime = 'image/png';
      if (format === 'jpg') mime = 'image/jpeg';
      else if (format === 'webp') mime = 'image/webp';
      else if (format === 'gif') mime = 'image/gif';
      else if (format === 'bmp') mime = 'image/bmp';
      
      const dataUrl = canvas.toDataURL(mime, 0.9);
      resolve(dataUrl);
    };
    img.onerror = () => reject(new Error('Failed to load image for conversion'));
    img.src = url;
  });
};

function App() {
  const [stage, setStage] = useState<ProcessingStage>(ProcessingStage.IDLE);
  const [workflowMode, setWorkflowMode] = useState<'auto' | 'extract' | 'convert' | 'data_pipeline'>('auto');
  const [targetFormat, setTargetFormat] = useState<string>('png');
  const [convertedImageUrl, setConvertedImageUrl] = useState<string | null>(null);
  const [convertedDocumentText, setConvertedDocumentText] = useState<string | null>(null);
  const [fileData, setFileData] = useState<FileData | null>(null);
  const [data, setData] = useState<NeuroMeshOutput | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [imageDimensions, setImageDimensions] = useState({ width: 0, height: 0 });
  const [showApiModal, setShowApiModal] = useState(false);
  const [showWebhookModal, setShowWebhookModal] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookKey, setWebhookKey] = useState('');
  const [isSendingWebhook, setIsSendingWebhook] = useState(false);
  const [apiSecretKey, setApiSecretKey] = useState('Loading...');
  const [isEditingApiKey, setIsEditingApiKey] = useState(false);
  const [newApiKey, setNewApiKey] = useState('');
  const [isSavingApiKey, setIsSavingApiKey] = useState(false);
  const [showByokModal, setShowByokModal] = useState(false);
  const [byokKey, setByokKey] = useState('');
  const [byokModel, setByokModel] = useState('gemini-3.1-pro-preview');
  const [timeRemaining, setTimeRemaining] = useState<number | null>(null);
  const [isOvertime, setIsOvertime] = useState(false);
  const isOvertimeRef = useRef(false);
  
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Fetch the current API key on mount
    fetch('/api/v1/config/api-key')
      .then(res => res.json())
      .then(data => {
        if (data.apiKey) {
          setApiSecretKey(data.apiKey);
          setNewApiKey(data.apiKey);
        }
      })
      .catch(err => console.error('Failed to fetch API key:', err));
  }, []);

  const saveApiKey = async () => {
    if (!newApiKey.trim()) return;
    setIsSavingApiKey(true);
    try {
      const res = await fetch('/api/v1/config/api-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: newApiKey.trim() })
      });
      if (res.ok) {
        setApiSecretKey(newApiKey.trim());
        setIsEditingApiKey(false);
        addLog('API Secret Key updated successfully', 'success');
      } else {
        throw new Error('Failed to update API key');
      }
    } catch (err: any) {
      addLog(`Error saving API key: ${err.message}`, 'error');
    } finally {
      setIsSavingApiKey(false);
    }
  };

  const sendToWebhook = async () => {
    if (!webhookUrl || !data) return;
    setIsSendingWebhook(true);
    addLog(`Sending data to webhook: ${webhookUrl}`, 'info');
    
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (webhookKey) {
        headers['Authorization'] = `Bearer ${webhookKey}`;
        headers['x-api-key'] = webhookKey;
      }

      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(data)
      });

      if (!response.ok) {
        throw new Error(`Webhook failed with status: ${response.status}`);
      }

      addLog(`Successfully sent data to webhook`, 'success');
      setShowWebhookModal(false);
    } catch (error: any) {
      addLog(`Webhook error: ${error.message}`, 'error');
    } finally {
      setIsSendingWebhook(false);
    }
  };

  const addLog = useCallback((message: string, type: LogEntry['type'] = 'info') => {
    const date = new Date();
    const timeStr = date.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute:'2-digit', second:'2-digit' });
    const ms = date.getMilliseconds().toString().padStart(3, '0').slice(0, 2);
    setLogs(prev => [...prev, {
      id: Math.random().toString(36).substring(2, 11),
      timestamp: `${timeStr}.${ms}`,
      message,
      type
    }]);
  }, []);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const isImage = file.type.startsWith('image/');
      
      const reader = new FileReader();
      reader.onload = (event) => {
        const base64 = (event.target?.result as string).split(',')[1];
        setFileData({
          file,
          previewUrl: URL.createObjectURL(file),
          base64,
          mimeType: file.type,
          isImage
        });
        setTargetFormat(isImage ? 'png' : 'csv');
        setStage(ProcessingStage.IDLE);
        setData(null);
        setConvertedImageUrl(null);
        setConvertedDocumentText(null);
        setLogs([]);
        addLog(`File loaded: ${file.name} (${(file.size / 1024).toFixed(2)} KB)`, 'success');
        if (!isImage) {
            addLog(`Document detected: ${file.type}. Thumbnail mode engaged.`, 'info');
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { width, height } = e.currentTarget.getBoundingClientRect();
    setImageDimensions({ width, height });
    addLog(`Image dimensions calibrated: ${Math.round(width)}x${Math.round(height)}px`, 'info');
  };

  // Mock dimensions for non-image/non-pdf files to ensure overlay works roughly
  useEffect(() => {
    if (fileData && !fileData.isImage && fileData.mimeType !== 'application/pdf' && containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        // Use a standard card size for non-image docs
        setImageDimensions({ width: rect.width - 64, height: 200 });
    }
  }, [fileData]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (stage === ProcessingStage.CLASSIFYING || stage === ProcessingStage.EXTRACTING || stage === ProcessingStage.VALIDATING || stage === ProcessingStage.GOVERNANCE_CHECK) {
      interval = setInterval(() => {
        setTimeRemaining(prev => {
          if (prev === null) return null;
          const next = prev - 1;
          if (next <= 0 && !isOvertimeRef.current) {
            isOvertimeRef.current = true;
            setIsOvertime(true);
          }
          return next;
        });
      }, 1000);
    } else {
      setTimeRemaining(null);
      setIsOvertime(false);
      isOvertimeRef.current = false;
    }
    return () => clearInterval(interval);
  }, [stage]);

  useEffect(() => {
    if (isOvertime) {
      addLog(`Process exceeding expected time. Analyzing bottleneck...`, 'warning');
      const timer = setTimeout(() => {
        addLog(`Neuro-Core API latency detected. Awaiting response from Gemini model...`, 'warning');
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [isOvertime, addLog]);

  const startProcessing = async () => {
    if (!fileData) return;

    try {
      // Educated guess based on file size
      let expectedSeconds = 5;
      if (fileData) {
        const sizeInMB = fileData.file.size / (1024 * 1024);
        expectedSeconds += Math.ceil(sizeInMB * 2) + 4;
      }
      setTimeRemaining(expectedSeconds);
      setIsOvertime(false);
      isOvertimeRef.current = false;

      // Determine actual mode
      let actualMode = workflowMode;
      if (actualMode === 'auto') {
          if (fileData.isImage) {
              actualMode = 'convert';
              addLog(`Auto-route: Image detected. Routing to Conversion Engine.`, 'info');
          } else {
              actualMode = 'extract';
              addLog(`Auto-route: Document detected. Routing to Extraction Engine.`, 'info');
          }
      }

      if (actualMode === 'convert') {
          setStage(ProcessingStage.EXTRACTING);
          addLog(`Initiating format conversion to ${targetFormat.toUpperCase()}...`, 'info');
          
          const isImageFormat = ['png', 'jpg', 'webp', 'gif', 'bmp'].includes(targetFormat);

          if (isImageFormat) {
              if (!fileData.isImage) {
                  setStage(ProcessingStage.ERROR);
                  addLog(`Error: Cannot convert document to image format directly.`, 'error');
                  return;
              }
              const converted = await convertImage(fileData.previewUrl, targetFormat);
              setConvertedImageUrl(converted);
              setStage(ProcessingStage.COMPLETE);
              addLog(`Conversion complete. Ready for download.`, 'success');
              return;
          } else {
              // Document conversion via Gemini
              addLog(`Engaging Gemini Conversion Engine...`, 'info');
              const convertedText = await convertDocument(fileData.base64, fileData.mimeType, targetFormat, byokKey, byokModel);
              
              // Let's create a new state for converted document text
              setConvertedDocumentText(convertedText);
              
              setStage(ProcessingStage.COMPLETE);
              addLog(`Conversion complete. Ready for download.`, 'success');
              return;
          }
      }

      // 1. Type Detection & Extraction (Extract Mode)
      setStage(ProcessingStage.CLASSIFYING);
      addLog('Initiating optical scan and type detection...', 'info');
      await new Promise(r => setTimeout(r, 1000)); 
      
      let processingBase64 = fileData.base64;
      let processingMimeType = fileData.mimeType;
      
      if (fileData.isImage) {
          addLog(`Detected unstructured image. Conversion engine engaged.`, 'info');
      } else if (fileData.mimeType === 'application/pdf') {
          addLog(`Detected PDF document. Layout extraction initialized.`, 'info');
      } else {
          addLog(`Detected structured document.`, 'info');
      }

      // 2. Intent Classification
      addLog('Classifying document intent...', 'info');
      const { intent, confidence: intentConfidence } = await classifyIntent(processingBase64, processingMimeType, byokKey, byokModel);
      addLog(`Intent classified as: ${intent} (Confidence: ${(intentConfidence * 100).toFixed(1)}%)`, 'success');

      // 3. Extraction & Validation Control Loop
      let payload = null;
      let validationStatus: "pass" | "requires_review" | "fail" = "fail";
      let validationConfidence = 0;
      let attempts = 0;
      const maxAttempts = 3;

      while (attempts < maxAttempts) {
          attempts++;
          setStage(ProcessingStage.EXTRACTING);
          addLog(`Extracting data using schema for ${intent} (Attempt ${attempts}/${maxAttempts})...`, 'info');
          
          payload = await extractData(processingBase64, processingMimeType, intent, byokKey, byokModel);
          
          setStage(ProcessingStage.VALIDATING);
          addLog('Validating extracted payload...', 'info');
          const { status, confidence } = validatePayload(intent, payload);
          validationStatus = status;
          validationConfidence = confidence;
          
          if (status === 'fail') {
              addLog(`Validation failed. Missing required fields.`, 'warning');
              if (attempts === maxAttempts) {
                  throw new Error("Payload validation failed after maximum attempts.");
              }
              addLog(`Re-engaging extraction mesh...`, 'info');
          } else {
              if (status === 'requires_review') {
                  addLog('Payload flagged for review due to low confidence or logical inconsistencies.', 'warning');
              } else {
                  addLog('Payload validation passed.', 'success');
              }
              break;
          }
      }

      // 4. Governance & Policy Harness
      setStage(ProcessingStage.GOVERNANCE_CHECK);
      addLog('Engaging Governance & Security Harness...', 'info');
      await new Promise(r => setTimeout(r, 800)); // Simulate harness processing time
      
      const governanceResult = applyGovernanceHarness(payload);
      
      if (governanceResult.status === 'redacted') {
          addLog(`Policy violation detected. Applied redactions: ${governanceResult.flags.join(', ')}`, 'warning');
      } else {
          addLog('Governance checks passed. Payload compliant.', 'success');
      }

      // 5. Output Packaging
      const finalOutput: NeuroMeshOutput = {
        neuro_mesh_version: "1.0",
        document_id: Math.random().toString(36).substring(2, 15),
        intent: intent,
        confidence: validationConfidence,
        validation_status: validationStatus,
        governance: {
            status: governanceResult.status,
            flags: governanceResult.flags
        },
        meta: {
          file_name: fileData.file.name,
          timestamp: new Date().toISOString(),
          source: "web_upload"
        },
        payload: governanceResult.sanitizedPayload
      };

      setData(finalOutput);
      setStage(ProcessingStage.COMPLETE);
      addLog('Processing complete. Ready for handoff.', 'success');

    } catch (error) {
      setStage(ProcessingStage.ERROR);
      addLog(`Failed: ${(error as Error).message}`, 'error');
    }
  };

  const reset = () => {
    setFileData(null);
    setData(null);
    setConvertedImageUrl(null);
    setConvertedDocumentText(null);
    setStage(ProcessingStage.IDLE);
    setLogs([]);
  };

  const downloadResult = () => {
      if (convertedImageUrl) {
          const a = document.createElement('a');
          a.href = convertedImageUrl;
          a.download = `converted_image.${targetFormat}`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          addLog(`File downloaded: converted_image.${targetFormat}`, 'success');
          return;
      }
      
      if (convertedDocumentText) {
          const blob = new Blob([convertedDocumentText], { type: 'text/plain' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `converted_document.${targetFormat}`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          addLog(`File downloaded: converted_document.${targetFormat}`, 'success');
          return;
      }
      
      if (!data) return;
      
      const content = JSON.stringify(data, null, 2);
      const blob = new Blob([content], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `neuromesh_payload_${data?.document_id || 'unknown'}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      addLog(`File downloaded: neuromesh_payload_${data?.document_id || 'unknown'}.json`, 'success');
  };

  const downloadNeo4jCSVs = () => {
      if (!data?.payload?.entities || !data?.payload?.relationships) return;

      // Helper to escape CSV fields
      const escapeCSV = (str: string) => {
          if (!str) return '""';
          return `"${str.replace(/"/g, '""')}"`;
      };

      // 1. Generate Nodes CSV
      let nodesCsv = "name,label,description\n";
      data?.payload?.entities?.forEach((ent: any) => {
          nodesCsv += `${escapeCSV(ent.name)},${escapeCSV(ent.type)},${escapeCSV(ent.description || '')}\n`;
      });

      // 2. Generate Relationships CSV
      let relsCsv = "source,target,type,description\n";
      data?.payload?.relationships?.forEach((rel: any) => {
          const safeType = rel.relation ? rel.relation.toUpperCase().replace(/\s+/g, '_') : 'RELATED_TO';
          relsCsv += `${escapeCSV(rel.source)},${escapeCSV(rel.target)},${escapeCSV(safeType)},${escapeCSV(rel.description || '')}\n`;
      });

      // Download Nodes
      const nodesBlob = new Blob([nodesCsv], { type: 'text/csv' });
      const nodesUrl = URL.createObjectURL(nodesBlob);
      const aNodes = document.createElement('a');
      aNodes.href = nodesUrl;
      aNodes.download = 'neo4j_nodes.csv';
      document.body.appendChild(aNodes);
      aNodes.click();
      document.body.removeChild(aNodes);
      URL.revokeObjectURL(nodesUrl);

      // Download Relationships (slight delay to ensure browser allows multiple downloads)
      setTimeout(() => {
          const relsBlob = new Blob([relsCsv], { type: 'text/csv' });
          const relsUrl = URL.createObjectURL(relsBlob);
          const aRels = document.createElement('a');
          aRels.href = relsUrl;
          aRels.download = 'neo4j_relationships.csv';
          document.body.appendChild(aRels);
          aRels.click();
          document.body.removeChild(aRels);
          URL.revokeObjectURL(relsUrl);
          addLog(`Neo4j CSVs downloaded`, 'success');
      }, 300);
  };

  const formats = [
    { id: 'csv', label: 'CSV', icon: FileSpreadsheet },
    { id: 'md', label: 'MD', icon: FileCode },
    { id: 'json', label: 'JSON', icon: FileJson },
    { id: 'html', label: 'HTML', icon: FileCode },
    { id: 'xml', label: 'XML', icon: FileCode },
    { id: 'txt', label: 'TXT', icon: FileText },
    { id: 'rtf', label: 'RTF (Word)', icon: FileText },
    { id: 'svg', label: 'SVG (Img)', icon: ImageIcon },
    { id: 'sql', label: 'SQL', icon: Database },
    { id: 'png', label: 'PNG', icon: ImageIcon },
    { id: 'jpg', label: 'JPG', icon: ImageIcon },
    { id: 'gif', label: 'GIF', icon: ImageIcon },
    { id: 'webp', label: 'WEBP', icon: ImageIcon },
    { id: 'bmp', label: 'BMP', icon: ImageIcon },
  ];

  const imageFormats = ['png', 'jpg', 'webp', 'gif', 'bmp'];
  const availableFormats = formats.filter(f => {
      if (!fileData) return true;
      const isImgFmt = imageFormats.includes(f.id);
      return fileData.isImage ? isImgFmt : !isImgFmt;
  });

  return (
    <div className="min-h-screen bg-cyber-black text-white font-sans selection:bg-cyber-neon selection:text-black flex flex-col">
      {/* Header */}
      <header className="h-16 border-b border-white/10 bg-cyber-dark/50 backdrop-blur-md flex items-center px-6 justify-between sticky top-0 z-50">
        <div className="flex items-center gap-3">
          <Cpu className="text-cyber-neon" size={24} />
          <h1 className="text-xl font-bold tracking-wider font-mono">
            NEURO<span className="text-cyber-neon">MESH</span>
          </h1>
        </div>
        <div className="flex items-center gap-4 text-xs font-mono text-white/50">
          <button 
            onClick={() => setShowByokModal(true)}
            className="flex items-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-1.5 rounded text-white transition-colors"
          >
            <Key size={14} />
            BYOK SETTINGS
          </button>
          <button 
            onClick={() => setShowApiModal(true)}
            className="flex items-center gap-2 bg-cyber-purple/20 hover:bg-cyber-purple/40 border border-cyber-purple/50 px-3 py-1.5 rounded text-cyber-neon transition-colors"
          >
            <Webhook size={14} />
            API & INTEGRATIONS
          </button>
          <span className="flex items-center gap-2">
            <span className={clsx("w-2 h-2 rounded-full animate-pulse", stage === ProcessingStage.ERROR ? "bg-red-500" : "bg-green-500")}></span>
            {stage === ProcessingStage.ERROR ? "SYSTEM ERROR" : "SYSTEM ONLINE"}
          </span>
          <span>V.2.1.4</span>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-6 lg:p-10 w-full max-w-7xl mx-auto flex flex-col gap-8">
        
        {/* Workflow Mode Tabs */}
        <div className="flex bg-cyber-panel rounded-lg p-1 border border-white/10 overflow-x-auto whitespace-nowrap w-full max-w-2xl mx-auto mb-4">
            <button 
                onClick={() => setWorkflowMode('auto')}
                className={clsx("flex-1 px-4 py-2 text-xs font-mono uppercase rounded transition-colors", workflowMode === 'auto' ? "bg-cyber-neon/20 text-cyber-neon" : "text-white/50 hover:text-white")}
            >
                Auto-Route
            </button>
            <button 
                onClick={() => setWorkflowMode('extract')}
                className={clsx("flex-1 px-4 py-2 text-xs font-mono uppercase rounded transition-colors", workflowMode === 'extract' ? "bg-cyber-neon/20 text-cyber-neon" : "text-white/50 hover:text-white")}
            >
                Extract
            </button>
            <button 
                onClick={() => setWorkflowMode('convert')}
                className={clsx("flex-1 px-4 py-2 text-xs font-mono uppercase rounded transition-colors", workflowMode === 'convert' ? "bg-cyber-neon/20 text-cyber-neon" : "text-white/50 hover:text-white")}
            >
                Convert
            </button>
            <button 
                onClick={() => setWorkflowMode('data_pipeline')}
                className={clsx("flex-1 px-4 py-2 text-xs font-mono uppercase rounded transition-colors", workflowMode === 'data_pipeline' ? "bg-cyber-neon/20 text-cyber-neon" : "text-white/50 hover:text-white")}
            >
                Data Pipeline
            </button>
        </div>

        {workflowMode === 'data_pipeline' ? (
            <DataPipeline apiKey={apiSecretKey} byokKey={byokKey} byokModel={byokModel} />
        ) : (
            <div className="flex flex-col lg:flex-row gap-8 items-start">
                
                {/* Left Column: Input (Sticky) */}
                <div className="w-full lg:w-5/12 lg:sticky lg:top-24 flex flex-col gap-4">
                    
                    {/* Input Area */}
                    <div className="bg-cyber-panel rounded-xl border border-white/10 relative overflow-hidden flex items-center justify-center group min-h-[300px]">
                    <div className="absolute inset-0 opacity-10 pointer-events-none" 
                        style={{ backgroundImage: 'radial-gradient(#ffffff 1px, transparent 1px)', backgroundSize: '20px 20px' }}>
                    </div>

                    {!fileData ? (
                    <div 
                        onClick={() => fileInputRef.current?.click()}
                        className="text-center p-12 w-full h-full flex flex-col items-center justify-center cursor-pointer hover:bg-white/5 transition-colors"
                    >
                        <input 
                        type="file" 
                        ref={fileInputRef} 
                        className="hidden" 
                        accept="image/*,application/pdf"
                        onChange={handleFileSelect}
                        />
                        <div className="w-24 h-24 rounded-full border-2 border-dashed border-white/20 flex items-center justify-center mb-6 group-hover:border-cyber-neon group-hover:shadow-[0_0_15px_rgba(0,240,255,0.3)] transition-all">
                            <Upload className="text-white/40 group-hover:text-cyber-neon transition-colors" size={32} />
                        </div>
                        <h3 className="text-lg font-medium text-white/80">Initiate Data Uplink</h3>
                        <p className="text-sm text-white/40 mt-2">Supports Images, PDF</p>
                    </div>
                    ) : (
                    <div ref={containerRef} className="relative w-full p-8 transition-all flex items-center justify-center">
                        <div className="relative rounded-lg overflow-hidden shadow-2xl shadow-cyber-black/50 border border-white/5 bg-black/40">
                            {fileData.isImage ? (
                                <img 
                                src={fileData.previewUrl} 
                                alt="Preview" 
                                className={clsx("max-h-64 object-contain transition-all duration-700", 
                                    stage === ProcessingStage.CLASSIFYING ? "brightness-125 saturate-150" : "brightness-100",
                                    stage === ProcessingStage.EXTRACTING ? "grayscale opacity-80" : ""
                                )}
                                onLoad={handleImageLoad}
                                />
                            ) : fileData.mimeType === 'application/pdf' ? (
                                <PdfPreview 
                                  fileUrl={fileData.previewUrl} 
                                  onLoad={(dims) => {
                                    setImageDimensions(dims);
                                    addLog(`PDF dimensions calibrated: ${Math.round(dims.width)}x${Math.round(dims.height)}px`, 'info');
                                  }}
                                  className={clsx("max-h-64 transition-all duration-700", 
                                    stage === ProcessingStage.CLASSIFYING ? "brightness-125 saturate-150" : "brightness-100",
                                    stage === ProcessingStage.EXTRACTING ? "grayscale opacity-80" : ""
                                  )}
                                />
                            ) : (
                                <div className="w-64 h-64 flex flex-col items-center justify-center bg-cyber-dark/80 p-6 text-center">
                                    <FileText size={64} className="text-cyber-neon mb-4 opacity-80" />
                                    <p className="text-sm font-mono text-white/80 break-all">{fileData.file.name}</p>
                                    <p className="text-xs text-white/40 mt-2 uppercase">{fileData.mimeType.split('/')[1]}</p>
                                </div>
                            )}
                            
                            {/* The Overlay Layer */}
                            <ScanningOverlay 
                            stage={stage} 
                            width={imageDimensions.width} 
                            height={imageDimensions.height} 
                            meshPoints={data?.payload?.mesh}
                            />
                        </div>

                        {/* Reset Button */}
                        {stage === ProcessingStage.IDLE || stage === ProcessingStage.COMPLETE || stage === ProcessingStage.ERROR ? (
                             <button 
                                onClick={reset}
                                className="absolute top-2 right-2 p-2 bg-black/60 rounded-full hover:bg-red-500/80 transition-colors z-30 border border-white/10"
                                title="Clear"
                            >
                                <X size={14} />
                            </button>
                        ) : null}
                    </div>
                    )}
                </div>

                {/* Control Panel */}
                <div className="bg-cyber-panel rounded-xl border border-white/10 p-5 shadow-lg flex flex-col gap-4">
                    
                    {/* Status & Mode Toggle */}
                    <div className="flex items-center justify-between">
                         <div className="flex items-center gap-4">
                            <div className={clsx("h-10 w-10 rounded-lg flex items-center justify-center transition-all duration-300 border border-white/10", 
                                stage === ProcessingStage.IDLE && fileData ? "bg-cyber-neon/10 border-cyber-neon/50 text-cyber-neon" : "bg-white/5 text-white/20",
                                (stage === ProcessingStage.CLASSIFYING || stage === ProcessingStage.EXTRACTING || stage === ProcessingStage.VALIDATING || stage === ProcessingStage.GOVERNANCE_CHECK) && "animate-pulse border-cyber-neon text-cyber-neon"
                            )}>
                                {stage === ProcessingStage.COMPLETE ? <CheckCircle size={20} /> : <Scan size={20} />}
                            </div>
                            <div>
                                <div className="text-sm font-bold text-white/90 font-mono tracking-wide flex items-center gap-2">
                                    {stage === ProcessingStage.IDLE ? "READY" : stage.replace('_', ' ')}
                                    {timeRemaining !== null && (
                                        <span className={clsx("text-xs px-2 py-0.5 rounded", isOvertime ? "bg-red-500/20 text-red-400" : "bg-cyber-neon/20 text-cyber-neon")}>
                                            {isOvertime ? "+" : ""}{Math.abs(timeRemaining)}s
                                        </span>
                                    )}
                                </div>
                                <div className="text-xs text-white/40 font-mono">
                                    {fileData ? "TARGET LOCKED" : "IDLE"}
                                </div>
                            </div>
                         </div>
                         
                         {/* Target Format Selector (Only for Convert mode) */}
                         {(workflowMode === 'convert' || (workflowMode === 'auto' && fileData?.isImage)) && (
                             <div className="flex items-center gap-2">
                                 <span className="text-xs font-mono text-white/50 uppercase">Target:</span>
                                 <select 
                                     value={targetFormat}
                                     onChange={(e) => setTargetFormat(e.target.value)}
                                     className="bg-black/50 border border-white/10 rounded px-2 py-1 text-xs font-mono text-white/80 focus:outline-none focus:border-cyber-neon"
                                 >
                                     {availableFormats.map(f => (
                                         <option key={f.id} value={f.id}>{f.label}</option>
                                     ))}
                                 </select>
                             </div>
                         )}
                    </div>

                    <button 
                    disabled={!fileData || stage !== ProcessingStage.IDLE}
                    onClick={startProcessing}
                    className={clsx(
                        "w-full py-3 rounded font-bold font-mono tracking-wider uppercase transition-all flex items-center justify-center gap-2",
                        stage === ProcessingStage.COMPLETE 
                            ? "bg-cyber-green text-black cursor-default shadow-[0_0_15px_rgba(0,255,157,0.3)]"
                            : clsx(
                                "bg-gradient-to-r from-cyber-purple to-indigo-500 text-white",
                                (!fileData || stage !== ProcessingStage.IDLE) 
                                    ? "opacity-50 cursor-not-allowed" 
                                    : "hover:from-cyber-purple/90 hover:shadow-[0_0_20px_rgba(176,38,255,0.4)]"
                            )
                    )}
                    >
                    {stage === ProcessingStage.COMPLETE 
                        ? "COMPLETED" 
                        : stage === ProcessingStage.IDLE 
                            ? "START INGESTION" 
                            : "PROCESSING..."}
                    </button>
                </div>
            </div>

            {/* Right Column: Data Output */}
            <div className="w-full lg:w-7/12 flex flex-col gap-6">
                
                {/* Header for Data Section */}
                <div className="flex items-center justify-between border-b border-white/10 pb-4">
                    <h2 className="text-2xl font-bold font-mono text-white/90 flex items-center gap-3">
                        <FileText className="text-cyber-purple" />
                        {(convertedImageUrl || convertedDocumentText) ? "CONVERTED OUTPUT" : "NEUROMESH PAYLOAD"}
                    </h2>
                    {(data || convertedImageUrl || convertedDocumentText) && (
                        <div className="flex items-center gap-3">
                            {data && (data.payload?.entities || data.payload?.relationships) && (
                                <button 
                                    onClick={downloadNeo4jCSVs}
                                    className="flex items-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-1.5 rounded text-xs font-mono transition-colors text-blue-400 hover:border-blue-400/50"
                                >
                                    <Database size={14} />
                                    NEO4J CSV
                                </button>
                            )}
                            {data && (
                                <button 
                                    onClick={() => setShowWebhookModal(true)}
                                    className="flex items-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-1.5 rounded text-xs font-mono transition-colors text-cyber-purple hover:border-cyber-purple/50"
                                >
                                    <Webhook size={14} />
                                    SEND TO API
                                </button>
                            )}
                            <button 
                                onClick={downloadResult}
                                className="flex items-center gap-2 bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-1.5 rounded text-xs font-mono transition-colors text-cyber-green hover:border-cyber-green/50"
                            >
                                <Download size={14} />
                                {(convertedImageUrl || convertedDocumentText) ? `DOWNLOAD ${targetFormat.toUpperCase()}` : "DOWNLOAD JSON"}
                            </button>
                        </div>
                    )}
                </div>

                {!data && !convertedImageUrl && !convertedDocumentText ? (
                    <div className="h-96 border border-dashed border-white/10 rounded-xl flex flex-col items-center justify-center text-white/20 bg-white/5">
                        <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center mb-4">
                            <FileText size={32} />
                        </div>
                        <p className="font-mono text-sm">Awaiting payload generation...</p>
                    </div>
                ) : convertedImageUrl ? (
                    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-8 duration-700">
                        <div className="bg-cyber-panel border border-white/10 rounded-xl p-6 shadow-lg flex flex-col items-center justify-center min-h-[300px]">
                            <img src={convertedImageUrl} alt="Converted" className="max-h-96 object-contain rounded" />
                        </div>
                    </div>
                ) : convertedDocumentText ? (
                    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-8 duration-700">
                        <div className="bg-cyber-panel border border-white/10 rounded-xl overflow-hidden flex flex-col">
                            <div className="bg-white/5 p-2 flex items-center justify-between border-b border-white/10">
                                <div className="flex items-center gap-2 px-2">
                                    <FileCode size={14} className="text-cyber-neon" />
                                    <span className="text-xs font-mono text-white/60 uppercase">converted_document.{targetFormat}</span>
                                </div>
                            </div>
                            <div className="p-4 overflow-auto max-h-[500px] bg-black/40">
                                <pre className="text-xs font-mono text-white/80 whitespace-pre-wrap">
                                    {convertedDocumentText}
                                </pre>
                            </div>
                        </div>
                    </div>
                ) : data ? (
                    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-8 duration-700">
                        
                        {/* Summary Card */}
                        <div className="bg-cyber-panel border border-white/10 rounded-xl p-6 shadow-lg relative overflow-hidden">
                            <div className="absolute top-0 right-0 p-4 opacity-10">
                                <FileText size={100} />
                            </div>
                            <label className="text-xs text-cyber-neon font-mono uppercase tracking-widest mb-2 block">Payload Metadata</label>
                            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mt-4">
                                <div>
                                    <span className="text-xs font-mono text-white/40 block">INTENT</span>
                                    <span className="text-sm text-white/80">{data?.intent || 'N/A'}</span>
                                </div>
                                <div>
                                    <span className="text-xs font-mono text-white/40 block">CONFIDENCE</span>
                                    <span className="text-sm text-white/80">{((data?.confidence || 0) * 100).toFixed(1)}%</span>
                                </div>
                                <div>
                                    <span className="text-xs font-mono text-white/40 block">VALIDATION</span>
                                    <span className={clsx("text-sm", data?.validation_status === 'pass' ? 'text-cyber-green' : data?.validation_status === 'requires_review' ? 'text-yellow-400' : 'text-red-500')}>
                                        {data?.validation_status?.toUpperCase() || 'N/A'}
                                    </span>
                                </div>
                                <div>
                                    <span className="text-xs font-mono text-white/40 block">GOVERNANCE</span>
                                    <span className={clsx("text-sm", data?.governance?.status === 'compliant' ? 'text-cyber-green' : 'text-yellow-400')}>
                                        {data?.governance?.status?.toUpperCase() || 'N/A'}
                                    </span>
                                </div>
                                <div>
                                    <span className="text-xs font-mono text-white/40 block">DOCUMENT ID</span>
                                    <span className="text-sm text-white/80">{data?.document_id || 'N/A'}</span>
                                </div>
                            </div>
                        </div>

                        {/* Raw JSON View */}
                        <div className="bg-cyber-panel border border-white/10 rounded-xl overflow-hidden flex flex-col">
                            <div className="bg-white/5 p-2 flex items-center justify-between border-b border-white/10">
                                <div className="flex items-center gap-2 px-2">
                                    <FileJson size={14} className="text-yellow-400" />
                                    <span className="text-xs font-mono text-white/60 uppercase">payload.json</span>
                                </div>
                            </div>
                            <div className="p-4 overflow-auto max-h-[500px] bg-black/40">
                                <pre className="text-xs font-mono text-white/80 whitespace-pre-wrap">
                                    {JSON.stringify(data, null, 2)}
                                </pre>
                            </div>
                        </div>
                    </div>
                ) : null}
            </div>
        </div>
        )}

        {/* Bottom Section: Logs - Reduced Height */}
        <div className="border-t border-white/10 pt-4 mt-4">
             <div className="h-32 w-full transition-all hover:h-48">
                <TerminalLog logs={logs} />
             </div>
        </div>
      </main>

      {/* API & Integrations Modal */}
      {showApiModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-cyber-dark border border-white/10 rounded-xl w-full max-w-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between p-4 border-b border-white/10 bg-white/5">
              <h2 className="text-xl font-bold font-mono text-white flex items-center gap-2">
                <Webhook className="text-cyber-neon" />
                API & INTEGRATIONS
              </h2>
              <button 
                onClick={() => setShowApiModal(false)}
                className="text-white/50 hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            
            <div className="p-6 overflow-y-auto flex-1 space-y-6">
              <div className="bg-cyber-panel border border-cyber-purple/30 rounded-lg p-4">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-mono text-cyber-purple uppercase tracking-widest flex items-center gap-2">
                    <Key size={16} />
                    Your API Key
                  </h3>
                  {!isEditingApiKey && (
                    <button 
                      onClick={() => setIsEditingApiKey(true)}
                      className="text-xs font-mono text-cyber-neon hover:text-white transition-colors"
                    >
                      EDIT
                    </button>
                  )}
                </div>
                <p className="text-xs text-white/60 mb-3">
                  Use this key to authenticate your requests to the NeuroMesh API. Keep it secure.
                </p>
                <div className="flex items-center gap-2">
                  {isEditingApiKey ? (
                    <div className="flex-1 flex gap-2">
                      <input 
                        type="text" 
                        value={newApiKey}
                        onChange={(e) => setNewApiKey(e.target.value)}
                        className="flex-1 bg-black/50 border border-cyber-purple/50 rounded p-2 text-sm font-mono text-white focus:outline-none"
                        placeholder="Enter new API key"
                      />
                      <button 
                        onClick={saveApiKey}
                        disabled={isSavingApiKey || !newApiKey.trim()}
                        className="px-4 py-2 bg-cyber-purple text-white text-xs font-mono rounded hover:bg-cyber-purple/80 disabled:opacity-50 transition-colors"
                      >
                        {isSavingApiKey ? 'SAVING...' : 'SAVE'}
                      </button>
                      <button 
                        onClick={() => {
                          setIsEditingApiKey(false);
                          setNewApiKey(apiSecretKey);
                        }}
                        className="px-4 py-2 bg-white/10 text-white text-xs font-mono rounded hover:bg-white/20 transition-colors"
                      >
                        CANCEL
                      </button>
                    </div>
                  ) : (
                    <code className="flex-1 bg-black/50 border border-white/10 rounded p-2 text-sm font-mono text-cyber-neon select-all">
                      {apiSecretKey.length > 8 ? `${apiSecretKey.substring(0, 4)}••••••••••••${apiSecretKey.substring(apiSecretKey.length - 4)}` : '••••••••'}
                    </code>
                  )}
                </div>
              </div>

              <div>
                <h3 className="text-sm font-mono text-white/80 uppercase tracking-widest mb-3">REST API Usage</h3>
                <p className="text-xs text-white/60 mb-4">
                  Integrate NeuroMesh extraction and conversion capabilities directly into your applications.
                </p>
                
                <div className="space-y-4">
                  <div className="bg-black/40 border border-white/5 rounded-lg overflow-hidden">
                    <div className="bg-white/5 px-4 py-2 border-b border-white/5 text-xs font-mono text-white/50">
                      POST /api/v1/extract
                    </div>
                    <div className="p-4">
                      <pre className="text-xs font-mono text-white/80 whitespace-pre-wrap">
{`curl -X POST http://localhost:3000/api/v1/extract \\
  -H "x-api-key: ${apiSecretKey}" \\
  -F "file=@document.pdf" \\
  -F "prompt=Extract all invoice details"`}
                      </pre>
                    </div>
                  </div>

                  <div className="bg-black/40 border border-white/5 rounded-lg overflow-hidden">
                    <div className="bg-white/5 px-4 py-2 border-b border-white/5 text-xs font-mono text-white/50">
                      POST /api/v1/convert
                    </div>
                    <div className="p-4">
                      <pre className="text-xs font-mono text-white/80 whitespace-pre-wrap">
{`curl -X POST http://localhost:3000/api/v1/convert \\
  -H "x-api-key: default-dev-key-123" \\
  -F "file=@image.png" \\
  -F "targetFormat=csv"`}
                      </pre>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <h3 className="text-sm font-mono text-white/80 uppercase tracking-widest mb-3">MCP Integration</h3>
                <p className="text-xs text-white/60 mb-4">
                  Connect AI agents (like Claude or Cursor) to NeuroMesh via the Model Context Protocol.
                </p>
                <div className="bg-black/40 border border-white/5 rounded-lg p-4">
                  <p className="text-xs font-mono text-white/80 mb-2">
                    SSE Endpoint: <span className="text-cyber-neon">http://localhost:3000/mcp/sse</span>
                  </p>
                  <p className="text-xs text-white/50">
                    Provides the <code className="text-cyber-purple">extract_data</code> tool to external models.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Webhook Modal */}
      {showWebhookModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-cyber-dark border border-white/10 rounded-xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-white/10 bg-white/5">
              <h2 className="text-lg font-bold font-mono text-white flex items-center gap-2">
                <Webhook className="text-cyber-purple" size={18} />
                SEND TO EXTERNAL API
              </h2>
              <button 
                onClick={() => setShowWebhookModal(false)}
                className="text-white/50 hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            
            <div className="p-6 space-y-4">
              <div>
                <label className="text-xs font-mono text-white/60 uppercase tracking-widest mb-2 block">Endpoint URL</label>
                <input 
                  type="url" 
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://api.example.com/webhook"
                  className="w-full bg-black/50 border border-white/10 rounded p-3 text-sm font-mono text-white focus:outline-none focus:border-cyber-purple/50 transition-colors"
                />
              </div>
              <div>
                <label className="text-xs font-mono text-white/60 uppercase tracking-widest mb-2 block">API Key / Bearer Token (Optional)</label>
                <input 
                  type="password" 
                  value={webhookKey}
                  onChange={(e) => setWebhookKey(e.target.value)}
                  placeholder="Enter secret key..."
                  className="w-full bg-black/50 border border-white/10 rounded p-3 text-sm font-mono text-white focus:outline-none focus:border-cyber-purple/50 transition-colors"
                />
              </div>
              
              <button 
                onClick={sendToWebhook}
                disabled={!webhookUrl || isSendingWebhook}
                className={clsx(
                  "w-full py-3 rounded font-bold font-mono tracking-wider uppercase transition-all flex items-center justify-center gap-2 mt-4",
                  (!webhookUrl || isSendingWebhook)
                    ? "bg-white/10 text-white/30 cursor-not-allowed"
                    : "bg-cyber-purple text-white hover:bg-cyber-purple/90 hover:shadow-[0_0_15px_rgba(176,38,255,0.4)]"
                )}
              >
                {isSendingWebhook ? "TRANSMITTING..." : "TRANSMIT DATA"}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* BYOK Modal */}
      {showByokModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-cyber-dark border border-white/10 rounded-xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col">
            <div className="flex items-center justify-between p-4 border-b border-white/10 bg-white/5">
              <h2 className="text-lg font-bold font-mono text-white flex items-center gap-2">
                <Key className="text-cyber-neon" size={18} />
                BRING YOUR OWN KEY
              </h2>
              <button 
                onClick={() => setShowByokModal(false)}
                className="text-white/50 hover:text-white transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            
            <div className="p-6 space-y-4">
              <div>
                <label className="text-xs font-mono text-white/60 uppercase tracking-widest mb-2 block">Gemini API Key</label>
                <input 
                  type="password" 
                  value={byokKey}
                  onChange={(e) => setByokKey(e.target.value)}
                  placeholder="Enter your Gemini API key..."
                  className="w-full bg-black/50 border border-white/10 rounded p-3 text-sm font-mono text-white focus:outline-none focus:border-cyber-neon/50 transition-colors"
                />
                <p className="text-[10px] text-white/40 mt-1">Leave blank to use the default system key.</p>
              </div>
              <div>
                <label className="text-xs font-mono text-white/60 uppercase tracking-widest mb-2 block">Model Selection</label>
                <select 
                  value={byokModel}
                  onChange={(e) => setByokModel(e.target.value)}
                  className="w-full bg-black/50 border border-white/10 rounded p-3 text-sm font-mono text-white focus:outline-none focus:border-cyber-neon/50 transition-colors"
                >
                  <option value="gemini-3.1-pro-preview">Gemini 3.1 Pro Preview (Best for Vision/Extraction)</option>
                  <option value="gemini-3-flash-preview">Gemini 3 Flash Preview (Fastest)</option>
                  <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
                  <option value="gemini-2.5-pro">Gemini 2.5 Pro</option>
                  <option value="gemini-2.0-flash">Gemini 2.0 Flash</option>
                  <option value="gemini-2.0-pro-exp-02-05">Gemini 2.0 Pro Experimental</option>
                </select>
              </div>
              
              <div className="flex gap-2 mt-4">
                <button 
                  onClick={() => setShowByokModal(false)}
                  className="flex-1 py-3 rounded font-bold font-mono tracking-wider uppercase transition-all bg-white/10 text-white hover:bg-white/20"
                >
                  CANCEL
                </button>
                <button 
                  onClick={() => setShowByokModal(false)}
                  className="flex-1 py-3 rounded font-bold font-mono tracking-wider uppercase transition-all bg-cyber-neon text-black hover:bg-cyber-neon/90 hover:shadow-[0_0_15px_rgba(0,240,255,0.4)]"
                >
                  SAVE
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;