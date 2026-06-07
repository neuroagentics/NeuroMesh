import React, { useEffect, useState } from 'react';
import { ProcessingStage } from '../types';
import { motion, AnimatePresence } from 'framer-motion';

interface ScanningOverlayProps {
  stage: ProcessingStage;
  width: number;
  height: number;
  meshPoints?: { label: string; value: string; boundingBox: string | number[] }[];
}

const ScanningOverlay: React.FC<ScanningOverlayProps> = ({ stage, width, height, meshPoints }) => {
  const [nodes, setNodes] = useState<{ x: number; y: number; id: number }[]>([]);
  const [forceCleanup, setForceCleanup] = useState(false);
  
  // Failsafe: Automatically kill all animations 3 seconds after completion
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    if (stage === ProcessingStage.COMPLETE) {
      timer = setTimeout(() => {
        setForceCleanup(true);
      }, 3000);
    } else if (stage === ProcessingStage.CLASSIFYING || stage === ProcessingStage.EXTRACTING || stage === ProcessingStage.VALIDATING) {
      // Reset cleanup flag when starting a new process
      setForceCleanup(false);
    }
    return () => clearTimeout(timer);
  }, [stage]);

  // Generate random mesh nodes
  useEffect(() => {
    if (width > 0 && height > 0) {
      const newNodes = [];
      const cols = 8;
      const rows = 12;
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          const offsetX = (Math.random() - 0.5) * (width / cols) * 0.5;
          const offsetY = (Math.random() - 0.5) * (height / rows) * 0.5;
          newNodes.push({
            id: i * rows + j,
            x: (i / cols) * width + (width / cols / 2) + offsetX,
            y: (j / rows) * height + (height / rows / 2) + offsetY,
          });
        }
      }
      setNodes(newNodes);
    }
  }, [width, height]);

  const isScanning = stage === ProcessingStage.CLASSIFYING;
  const isMeshing = (stage === ProcessingStage.EXTRACTING || stage === ProcessingStage.VALIDATING);
  const isComplete = stage === ProcessingStage.COMPLETE;

  // Strict Safety: If idle or error is triggered, render nothing
  if (stage === ProcessingStage.IDLE || stage === ProcessingStage.ERROR) return null;

  const renderActualMesh = () => {
    if (!meshPoints || meshPoints.length === 0) return null;
    
    return meshPoints.map((point, index) => {
      let ymin = 0, xmin = 0, ymax = 0, xmax = 0;
      
      try {
        let boxArray: number[] = [];
        if (typeof point.boundingBox === 'string') {
          boxArray = JSON.parse(point.boundingBox);
        } else if (Array.isArray(point.boundingBox)) {
          boxArray = point.boundingBox;
        }
        
        if (boxArray.length === 4) {
          [ymin, xmin, ymax, xmax] = boxArray;
        }
      } catch (e) {
        return null;
      }

      // Normalize from 0-1000 to actual pixels
      const top = (ymin / 1000) * height;
      const left = (xmin / 1000) * width;
      const boxHeight = ((ymax - ymin) / 1000) * height;
      const boxWidth = ((xmax - xmin) / 1000) * width;

      return (
        <motion.div
          key={`mesh-point-${index}`}
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: index * 0.1, duration: 0.3 }}
          className="absolute border border-cyber-neon bg-cyber-neon/10 z-30 flex items-start justify-start overflow-hidden group hover:bg-cyber-neon/30 hover:border-white transition-colors cursor-crosshair"
          style={{
            top: `${top}px`,
            left: `${left}px`,
            width: `${boxWidth}px`,
            height: `${boxHeight}px`
          }}
        >
          <div className="bg-cyber-neon text-black text-[10px] font-mono px-1.5 py-0.5 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap absolute -top-5 left-0 shadow-lg z-40 rounded-t-sm">
            {point.label}: {point.value}
          </div>
        </motion.div>
      );
    });
  };

  return (
    <div className="absolute inset-0 pointer-events-none overflow-hidden rounded-lg">
      
      {/* Scan Line - Vertical Sweep */}
      <AnimatePresence mode="wait">
        {isScanning && (
          <motion.div
            key="scan-line"
            initial={{ top: '-10%', opacity: 1 }}
            animate={{ top: '110%' }}
            exit={{ opacity: 0, transition: { duration: 0.2, repeat: 0 } }}
            transition={{ duration: 1.5, ease: "linear", repeat: Infinity }}
            className="absolute left-0 right-0 h-1 bg-cyber-neon shadow-[0_0_20px_rgba(0,240,255,0.8)] z-20"
          >
             <div className="absolute inset-0 bg-gradient-to-b from-cyber-neon/50 to-transparent h-12 -mt-12" />
          </motion.div>
        )}
      </AnimatePresence>

      {/* The Mesh Layer */}
      <div className="absolute inset-0 z-10">
        <svg width="100%" height="100%" className="opacity-60">
           {isMeshing && (
               <defs>
                <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
                    <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(0, 240, 255, 0.1)" strokeWidth="0.5"/>
                </pattern>
               </defs>
           )}
           {isMeshing && <rect width="100%" height="100%" fill="url(#grid)" />}
          
          <AnimatePresence>
            {isMeshing && nodes.map((node, i) => (
              <React.Fragment key={node.id}>
                 {/* Connection Lines */}
                 {i % 12 !== 11 && (
                     <motion.line
                        initial={{ pathLength: 0, opacity: 0 }}
                        animate={{ pathLength: 1, opacity: 0.3 }}
                        exit={{ opacity: 0 }}
                        x1={node.x}
                        y1={node.y}
                        x2={nodes[i+1]?.x || node.x}
                        y2={nodes[i+1]?.y || node.y}
                        stroke="#b026ff"
                        strokeWidth="1"
                     />
                 )}
                 
                 {/* Nodes */}
                 <motion.circle
                    initial={{ r: 0, opacity: 0 }}
                    animate={{ 
                        r: 2, 
                        opacity: 1,
                        cx: node.x + (Math.random() * 10 - 5), // Jitter effect
                        cy: node.y + (Math.random() * 10 - 5)
                    }}
                    exit={{ r: 0, opacity: 0 }}
                    transition={{ duration: 0.5, delay: Math.random() * 0.5 }}
                    cx={node.x}
                    cy={node.y}
                    fill="#00f0ff"
                 />
              </React.Fragment>
            ))}
          </AnimatePresence>
        </svg>
      </div>

      {/* Actual Mesh Points (Bounding Boxes) */}
      <div className="absolute inset-0 z-30 pointer-events-auto">
        <AnimatePresence>
          {isComplete && renderActualMesh()}
        </AnimatePresence>
      </div>

      {/* Complete State - Flash Green then disappear */}
      <AnimatePresence>
        {isComplete && !forceCleanup && (
            <motion.div 
                key="complete-flash"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.5 }}
                className="absolute inset-0 border-2 border-cyber-green/50 shadow-[0_0_15px_rgba(0,255,157,0.2)] rounded-lg bg-cyber-green/5 pointer-events-none"
            />
        )}
      </AnimatePresence>
    </div>
  );
};

export default ScanningOverlay;