import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorker from 'pdfjs-dist/build/pdf.worker.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

interface PdfPreviewProps {
  fileUrl: string;
  onLoad: (dimensions: { width: number; height: number }) => void;
  className?: string;
}

const PdfPreview: React.FC<PdfPreviewProps> = ({ fileUrl, onLoad, className }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  const onLoadRef = useRef(onLoad);

  useEffect(() => {
    onLoadRef.current = onLoad;
  }, [onLoad]);

  useEffect(() => {
    let renderTask: pdfjsLib.RenderTask | null = null;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let isMounted = true;

    const renderPdf = async () => {
      try {
        loadingTask = pdfjsLib.getDocument(fileUrl);
        const pdf = await loadingTask.promise;
        if (!isMounted) return;

        const page = await pdf.getPage(1);
        if (!isMounted) return;

        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = canvasRef.current;
        if (!canvas) return;

        const context = canvas.getContext('2d');
        if (!context) return;

        canvas.height = viewport.height;
        canvas.width = viewport.width;

        const renderContext = {
          canvasContext: context,
          viewport: viewport,
        };

        renderTask = page.render(renderContext);
        await renderTask.promise;

        // Give the browser a moment to apply CSS layout
        setTimeout(() => {
          if (isMounted && canvasRef.current) {
            const { width, height } = canvasRef.current.getBoundingClientRect();
            onLoadRef.current({ width, height });
          }
        }, 50);
      } catch (err: any) {
        if (!isMounted) return;
        console.error('Error rendering PDF:', err);
        if (err.name !== 'RenderingCancelledException') {
          setError(err.message);
        }
      }
    };

    renderPdf();

    return () => {
      isMounted = false;
      if (renderTask) {
        renderTask.cancel();
      }
      if (loadingTask) {
        loadingTask.destroy();
      }
    };
  }, [fileUrl]);

  if (error) {
    return (
      <div className={`flex items-center justify-center bg-cyber-dark/80 text-red-500 p-4 ${className}`}>
        Failed to load PDF preview: {error}
      </div>
    );
  }

  return (
    <canvas 
      ref={canvasRef} 
      className={`max-w-full h-auto object-contain ${className || ''}`}
    />
  );
};

export default PdfPreview;
