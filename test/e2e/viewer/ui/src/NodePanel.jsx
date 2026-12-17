// Details for the selected node: role, current status, badges, and the recent
// events that touched it.

import React from 'react';
import { Title, EmptyState, EmptyStateVariant, EmptyStateHeader, EmptyStateBody } from '@patternfly/react-core';

const STATUS_TEXT = {
  unknown: 'Not reached yet',
  provisioning: 'Provisioning',
  up: 'Up',
  degraded: 'Degraded (partial outage)',
  recovering: 'Recovering',
  down: 'Down',
};

export const NodePanel = ({ node, status, badges, events }) => {
  if (!node) {
    return (
      <EmptyState variant={EmptyStateVariant.sm}>
        <EmptyStateHeader titleText="No node selected" headingLevel="h4" />
        <EmptyStateBody>Select a node in the topology to see its role, live status and activity.</EmptyStateBody>
      </EmptyState>
    );
  }

  const recent = events
    .filter((ev) => (ev.type === 'result' || ev.type === 'retry') && (ev.host === node.id || ev.delegate === node.id))
    .slice(-8)
    .reverse();

  return (
    <div style={{ padding: '12px 16px', overflowY: 'auto' }}>
      <Title headingLevel="h3" size="xl">
        {node.label}
      </Title>
      <p style={{ color: '#c7c9cb', margin: '4px 0 12px' }}>{node.detail}</p>
      <dl className="ega-glossary">
        <dt>Status</dt>
        <dd>{STATUS_TEXT[status] ?? status}</dd>
        <dt>Role</dt>
        <dd>{node.role}</dd>
        {badges?.df ? (
          <>
            <dt>Designated Forwarder</dt>
            <dd>Currently the DF for the shared Ethernet Segment.</dd>
          </>
        ) : null}
        {badges?.crash ? (
          <>
            <dt>FRR crashed</dt>
            <dd>The FRR container was killed; systemd is bringing up a new instance.</dd>
          </>
        ) : null}
        <dt>Recent activity</dt>
        <dd>
          {recent.length === 0 ? (
            'No tasks recorded yet.'
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, fontFamily: 'monospace', fontSize: 12 }}>
              {recent.map((ev, i) => (
                <li key={i} style={{ padding: '2px 0' }}>
                  {ev.type === 'retry' ? '⟳' : ev.status} {ev.task?.slice(0, 72)}
                </li>
              ))}
            </ul>
          )}
        </dd>
      </dl>
    </div>
  );
};
