import { useMemo } from 'react';
import { generateQrCodeMatrix } from '../utils/qrCodeGenerator';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  marginModules?: number;
  className?: string;
  label?: string;
}

export function QrCodeSvg({
  value,
  size = 160,
  marginModules = 2,
  className = '',
  label = 'QR Code for public read-only online inspection report',
}: QrCodeSvgProps) {
  const { count, totalModules, pathData } = useMemo(() => {
    const matrix = generateQrCodeMatrix(value || ' ', 'M');
    const n = matrix.length;
    const total = n + marginModules * 2;
    const parts: string[] = [];
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (matrix[r][c]) {
          parts.push(`M${c + marginModules},${r + marginModules}h1v1h-1z`);
        }
      }
    }
    return {
      count: n,
      totalModules: total,
      pathData: parts.join(''),
    };
  }, [value, marginModules]);

  void count;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${totalModules} ${totalModules}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
      className={`bg-white select-none ${className}`}
    >
      <rect width={totalModules} height={totalModules} fill="#ffffff" />
      <path d={pathData} fill="#0f172a" />
    </svg>
  );
}
