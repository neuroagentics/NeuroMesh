import React, { useEffect, useRef } from 'react';
import { LogEntry } from '../types';
import { Terminal } from 'lucide-react';

interface TerminalLogProps {
  logs: LogEntry[];
}

const TerminalLog: React.FC<TerminalLogProps> = ({ logs }) => {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs]);

  return (
    <div className="bg-cyber-dark border border-white/10 rounded-md p-4 h-full flex flex-col font-mono text-xs overflow-hidden">
      <div className="flex items-center gap-2 mb-2 text-white/40 uppercase tracking-widest border-b border-white/5 pb-2">
        <Terminal size={12} />
        <span>System Log</span>
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-1">
        {logs.map((log) => (
          <div key={log.id} className="flex gap-3">
            <span className="text-white/30 whitespace-nowrap">[{log.timestamp}]</span>
            <span className={`
              ${log.type === 'info' ? 'text-blue-300' : ''}
              ${log.type === 'success' ? 'text-cyber-green' : ''}
              ${log.type === 'warning' ? 'text-yellow-400' : ''}
              ${log.type === 'error' ? 'text-red-500' : ''}
            `}>
              {log.message}
            </span>
          </div>
        ))}
        {logs.length === 0 && <span className="text-white/20 italic">Waiting for input...</span>}
      </div>
    </div>
  );
};

export default TerminalLog;
