export enum ProcessingStage {
  IDLE = 'IDLE',
  CLASSIFYING = 'CLASSIFYING',
  EXTRACTING = 'EXTRACTING',
  VALIDATING = 'VALIDATING',
  GOVERNANCE_CHECK = 'GOVERNANCE_CHECK',
  COMPLETE = 'COMPLETE',
  ERROR = 'ERROR'
}

export type Intent = 'accounting_import' | 'crm_entry' | 'context_graph';

export interface NeuroMeshOutput {
  neuro_mesh_version: "1.0";
  document_id: string;
  intent: string;
  confidence: number;
  validation_status: "pass" | "requires_review" | "fail";
  governance: {
    status: "compliant" | "redacted" | "rejected";
    flags: string[];
  };
  meta: {
    file_name: string;
    timestamp: string;
    source: string;
  };
  payload: any;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
}

export interface FileData {
  file: File;
  previewUrl: string;
  base64: string;
  mimeType: string;
  isImage: boolean;
}
