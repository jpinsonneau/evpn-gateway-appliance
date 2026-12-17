// Phase ribbon: one segment per PLAY, clickable to seek the replay there.

import React from 'react';

export const PhaseRibbon = ({ phases, currentPhase, onSeek, count }) => {
  if (phases.length === 0) {
    return <div className="ega-ribbon" />;
  }
  return (
    <div className="ega-ribbon">
      {phases.map((p, i) => (
        <div
          key={i}
          className={`ega-ribbon-segment${i === currentPhase ? ' ega-current' : i < currentPhase ? ' ega-done' : ''}`}
          title={p.name}
          onClick={() => onSeek(p.startIndex)}
        >
          {p.name}
        </div>
      ))}
    </div>
  );
};
