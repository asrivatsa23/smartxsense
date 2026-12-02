import React from 'react';

export function SkeletonBox({ width = '100%', height = 16, radius = 8, style = {} }) {
  return (
    <div
      className="sx-skeleton"
      aria-hidden="true"
      style={{ width, height, borderRadius: radius, ...style }}
    />
  );
}

export function KpiGridSkeleton({ count = 4 }) {
  return (
    <div className="sx-kpi-grid" aria-busy="true" aria-label="Loading metrics">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="sx-card" style={{ padding: 18 }}>
          <SkeletonBox width="45%" height={11} />
          <SkeletonBox width="62%" height={24} style={{ marginTop: 12 }} />
          <SkeletonBox width="78%" height={11} style={{ marginTop: 10 }} />
        </div>
      ))}
    </div>
  );
}

export function CardSkeleton({ height = 220 }) {
  return (
    <div className="sx-card" style={{ padding: 20 }} aria-busy="true" aria-label="Loading content">
      <SkeletonBox width="36%" height={15} />
      <SkeletonBox width="58%" height={12} style={{ marginTop: 8 }} />
      <SkeletonBox width="100%" height={Math.max(80, height - 80)} radius={10} style={{ marginTop: 16 }} />
    </div>
  );
}

export default SkeletonBox;
