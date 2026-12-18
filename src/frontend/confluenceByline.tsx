// Confluence byline item: "N decisions on this page" popup with source quotes,
// Scan this page, and Record a decision (optionally from the selected text).
import React, { useState } from 'react';
import ForgeReconciler, { Box, Button, ButtonGroup, Inline, Link, LoadingButton, SectionMessage, Stack, Text, xcss } from '@forge/react';
import type { Decision } from '../core/types';
import { call, DecisionRow, Empty, ErrorNote, Loading, sectionLabel, useResolver } from './components/ui';
import { RecordDecisionModal } from './components/RecordDecisionModal';

interface BylineData {
  pageId: string;
  decisions: Decision[];
  logUrl?: string;
}

const frame = xcss({ padding: 'space.200', width: '420px', maxWidth: '100%' });

function App() {
  const byline = useResolver<BylineData>('byline');
  const [scanning, setScanning] = useState(false);
  const [message, setMessage] = useState<string>();
  const [recordOpen, setRecordOpen] = useState(false);

  const scan = async () => {
    setScanning(true);
    const r = await call<{ saved: number; superseded: number; skipped?: string; byline: BylineData }>('scanPage');
    setScanning(false);
    if (r.error || !r.data) return setMessage(r.error || 'Scan failed');
    byline.setData(r.data.byline);
    setMessage(r.data.saved ? `Found ${r.data.saved} decision${r.data.saved > 1 ? 's' : ''}${r.data.superseded ? `, superseded ${r.data.superseded} older one(s)` : ''}.` : 'No new decisions found on this page.');
  };

  if (byline.loading && !byline.data) return <Loading />;
  if (byline.error) return <ErrorNote message={byline.error} onRetry={byline.reload} />;
  const data = byline.data!;
  const n = data.decisions.length;

  return (
    <Box xcss={frame}>
      <Stack space="space.150">
        <Inline spread="space-between" alignBlock="center">
          <Text weight="bold">{n ? `${n} decision${n > 1 ? 's' : ''} on this page` : 'Decisions on this page'}</Text>
          <ButtonGroup label="Byline actions">
            <LoadingButton spacing="compact" isLoading={scanning} onClick={scan}>
              Scan page
            </LoadingButton>
            <Button spacing="compact" appearance="subtle" onClick={() => setRecordOpen(true)}>
              Record
            </Button>
          </ButtonGroup>
        </Inline>
        {message ? (
          <SectionMessage appearance="information">
            <Text>{message}</Text>
          </SectionMessage>
        ) : null}
        {n ? (
          <Stack space="space.0">
            {sectionLabel('Recorded from this page')}
            {data.decisions.map((d) => (
              <DecisionRow key={d.id} decision={d} showQuote />
            ))}
          </Stack>
        ) : (
          <Empty header="No decisions recorded here" description="Decision Keeper reads this page when it changes. Use Scan page to check now, or Record to save one by hand." />
        )}
        {data.logUrl ? (
          <Link href={data.logUrl} openNewTab>
            Open the Decision Log
          </Link>
        ) : null}
      </Stack>
      <RecordDecisionModal
        isOpen={recordOpen}
        onClose={() => setRecordOpen(false)}
        onSaved={(r) => {
          setMessage(r.duplicateOf ? `Already recorded as “${r.duplicateOf.title}”.` : `Recorded “${r.decision.title}”.`);
          void byline.reload();
        }}
      />
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
