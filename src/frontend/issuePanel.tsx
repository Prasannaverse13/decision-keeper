// Jira issue panel: drift alerts first (warning), then related decisions with
// their source quotes, a Run drift check button and Record a decision.
import React, { useState } from 'react';
import ForgeReconciler, { Box, Button, ButtonGroup, Inline, Link, LoadingButton, SectionMessage, Stack, Text, xcss } from '@forge/react';
import type { Decision, DriftAlert, DriftResult } from '../core/types';
import { call, DecisionRow, Empty, ErrorNote, Loading, sectionLabel, SeverityLozenge, shortDate, useResolver } from './components/ui';
import { RecordDecisionModal } from './components/RecordDecisionModal';

interface PanelData {
  issueKey: string;
  title: string;
  alerts: DriftAlert[];
  related: Decision[];
  logUrl?: string;
}

const alertRow = xcss({ paddingBlock: 'space.075' });

function AlertItem({ alert, onChange }: { alert: DriftAlert; onChange: (a: DriftAlert) => void }) {
  const [busy, setBusy] = useState<string>();
  const set = async (state: 'acknowledged' | 'dismissed') => {
    setBusy(state);
    const r = await call<DriftAlert>('setAlertState', { alertId: alert.id, state });
    setBusy(undefined);
    if (r.data) onChange(r.data);
  };
  return (
    <Box xcss={alertRow}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <SeverityLozenge severity={alert.severity} />
          {alert.decisionUrl ? (
            <Link href={alert.decisionUrl} openNewTab>
              {alert.decisionTitle}
            </Link>
          ) : (
            <Text weight="semibold">{alert.decisionTitle}</Text>
          )}
        </Inline>
        <Text size="small">{alert.reason}</Text>
        {alert.state === 'acknowledged' ? (
          <Text size="small" color="color.text.subtlest">
            Acknowledged · flagged {shortDate(alert.createdAt)}
          </Text>
        ) : (
          <ButtonGroup label="Alert actions">
            <LoadingButton spacing="compact" isLoading={busy === 'acknowledged'} onClick={() => set('acknowledged')}>
              Acknowledge
            </LoadingButton>
            <LoadingButton spacing="compact" appearance="subtle" isLoading={busy === 'dismissed'} onClick={() => set('dismissed')}>
              Dismiss
            </LoadingButton>
          </ButtonGroup>
        )}
      </Stack>
    </Box>
  );
}

function App() {
  const panel = useResolver<PanelData>('issuePanel');
  const [checking, setChecking] = useState(false);
  const [lastCheck, setLastCheck] = useState<DriftResult>();
  const [checkError, setCheckError] = useState<string>();
  const [recordOpen, setRecordOpen] = useState(false);
  const [notice, setNotice] = useState<string>();

  const runCheck = async () => {
    setChecking(true);
    setCheckError(undefined);
    const r = await call<{ result: DriftResult; panel: PanelData }>('runDriftCheck');
    setChecking(false);
    if (r.error || !r.data) return setCheckError(r.error || 'Drift check failed');
    setLastCheck(r.data.result);
    panel.setData(r.data.panel);
  };

  if (panel.loading && !panel.data) return <Loading label="Checking past decisions" />;
  if (panel.error) return <ErrorNote message={panel.error} onRetry={panel.reload} />;
  const data = panel.data!;
  const open = data.alerts.filter((a) => a.state === 'open');
  const acknowledged = data.alerts.filter((a) => a.state === 'acknowledged');

  const updateAlert = (a: DriftAlert) => panel.setData({ ...data, alerts: data.alerts.map((x) => (x.id === a.id ? a : x)).filter((x) => x.state !== 'dismissed') });

  return (
    <Stack space="space.200">
      {open.length ? (
        <SectionMessage appearance="warning" title={`May go against ${open.length} past decision${open.length > 1 ? 's' : ''}`}>
          <Stack space="space.050">
            {open.map((a) => (
              <AlertItem key={a.id} alert={a} onChange={updateAlert} />
            ))}
          </Stack>
        </SectionMessage>
      ) : null}

      {lastCheck && !open.length ? (
        <SectionMessage appearance={lastCheck.conflicts.length ? 'information' : 'success'}>
          <Text>
            {lastCheck.conflicts.length
              ? `Found ${lastCheck.conflicts.length} possible conflict(s), already flagged or below the alert threshold.`
              : `No conflicts. Checked ${lastCheck.candidates.length} related decision${lastCheck.candidates.length === 1 ? '' : 's'}${lastCheck.graphContext.available ? ` and ${lastCheck.graphContext.relatedWork.length} linked item(s) from the Teamwork Graph` : ''}.`}
          </Text>
        </SectionMessage>
      ) : null}
      {checkError ? <ErrorNote message={checkError} /> : null}
      {notice ? (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}

      <Inline space="space.100" alignBlock="center" spread="space-between">
        {sectionLabel('Related decisions')}
        <ButtonGroup label="Panel actions">
          <LoadingButton spacing="compact" isLoading={checking} onClick={runCheck}>
            Run drift check
          </LoadingButton>
          <Button spacing="compact" appearance="subtle" onClick={() => setRecordOpen(true)}>
            Record
          </Button>
        </ButtonGroup>
      </Inline>

      {data.related.length ? (
        <Stack space="space.0">
          {data.related.map((d) => (
            <DecisionRow key={d.id} decision={d} />
          ))}
        </Stack>
      ) : (
        <Empty header="No related decisions yet" description="Nothing in the decision log matches this work item. If it settles a lasting choice, record it so the next person knows why." />
      )}

      {acknowledged.length ? (
        <Stack space="space.050">
          {sectionLabel('Acknowledged')}
          {acknowledged.map((a) => (
            <AlertItem key={a.id} alert={a} onChange={updateAlert} />
          ))}
        </Stack>
      ) : null}

      {data.logUrl ? (
        <Link href={data.logUrl} openNewTab>
          Open the Decision Log
        </Link>
      ) : null}

      <RecordDecisionModal
        isOpen={recordOpen}
        onClose={() => setRecordOpen(false)}
        onSaved={(r) => {
          setNotice(r.duplicateOf ? `Already recorded as “${r.duplicateOf.title}”.` : `Recorded “${r.decision.title}”.${r.superseded ? ` It supersedes “${r.superseded.title}”.` : ''}`);
          void panel.reload();
        }}
      />
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
