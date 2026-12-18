// Shared UI Kit pieces. Design lock (from Refero research, see docs/DESIGN.md):
// Linear-style compact properties rows, color only for state, and the exact
// source sentence shown as a left-ruled quote under every decision.
import React, { useCallback, useEffect, useState } from 'react';
import { Box, EmptyState, Inline, Link, Lozenge, SectionMessage, SectionMessageAction, Spinner, Stack, Strike, Text, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { Decision, DecisionStatus, Severity } from '../../core/types';

// ---------------------------------------------------------------- data hook
export interface Resource<T> {
  data?: T;
  error?: string;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (d: T) => void;
}

export function useResolver<T>(name: string, payload: Record<string, unknown> = {}, deps: unknown[] = []): Resource<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    const res = await call<T>(name, payload);
    if (res.error) setError(res.error);
    else {
      setError(undefined);
      setData(res.data);
    }
    setLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

/** invoke() wrapper: resolvers return { error } instead of throwing. */
export async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<{ data?: T; error?: string }> {
  try {
    const res = (await invoke(name, payload)) as T & { error?: string };
    if (res && typeof res === 'object' && 'error' in res && res.error) return { error: res.error };
    return { data: res };
  } catch (e) {
    return { error: (e as Error).message || 'Request failed' };
  }
}

// ---------------------------------------------------------------- tokens
const STATUS: Record<DecisionStatus, { label: string; appearance: 'success' | 'moved' | 'removed' | 'new' }> = {
  active: { label: 'Active', appearance: 'success' },
  superseded: { label: 'Superseded', appearance: 'moved' },
  reverted: { label: 'Reverted', appearance: 'removed' },
  proposed: { label: 'Proposed', appearance: 'new' },
};

const SEVERITY: Record<Severity, { label: string; appearance: 'removed' | 'moved' | 'default' }> = {
  high: { label: 'High', appearance: 'removed' },
  medium: { label: 'Medium', appearance: 'moved' },
  low: { label: 'Low', appearance: 'default' },
};

export const PRODUCT_LABEL: Record<string, string> = {
  confluence: 'Confluence',
  jira: 'Jira',
  bitbucket: 'Bitbucket',
  manual: 'Recorded',
};

// IMPORTANT: elements passed as PROPS (DynamicTable cells, emptyView, actions) are
// serialized to the host without being reconciled, so they may only contain UI Kit
// primitives. Use these render* functions there instead of the custom components.
export function renderStatus(status: DecisionStatus) {
  const s = STATUS[status] || STATUS.active;
  return <Lozenge appearance={s.appearance}>{s.label}</Lozenge>;
}

export function renderSeverity(severity: Severity) {
  const s = SEVERITY[severity] || SEVERITY.medium;
  return (
    <Lozenge appearance={s.appearance} isBold={severity === 'high'}>
      {s.label}
    </Lozenge>
  );
}

export function renderEmpty(header: string, description: string) {
  return <EmptyState header={header} description={description} width="narrow" />;
}

export function StatusLozenge({ status }: { status: DecisionStatus }) {
  return renderStatus(status);
}

export function SeverityLozenge({ severity }: { severity: Severity }) {
  return renderSeverity(severity);
}

export function shortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

// ---------------------------------------------------------------- source quote
const quoteStyle = xcss({
  borderLeftWidth: 'border.width.outline',
  borderLeftStyle: 'solid',
  borderLeftColor: 'color.border.bold',
  paddingInlineStart: 'space.150',
  paddingBlock: 'space.025',
});

/** The exact sentence a decision came from, with its source link. The app's trust promise. */
export function SourceQuote({ decision, compact }: { decision: Decision; compact?: boolean }) {
  const label = `${PRODUCT_LABEL[decision.source.product] || decision.source.product}${decision.source.title ? ` · ${decision.source.title}` : decision.source.product === 'jira' ? ` · ${decision.source.id}` : ''}`;
  return (
    <Box xcss={quoteStyle}>
      <Stack space="space.050">
        {decision.source.excerpt && !compact ? (
          <Text size="small" color="color.text.subtle">
            “{decision.source.excerpt}”
          </Text>
        ) : null}
        {decision.source.url ? (
          <Link href={decision.source.url} openNewTab>
            {label}
          </Link>
        ) : (
          <Text size="small" color="color.text.subtlest">
            {label}
          </Text>
        )}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------- rows
const rowStyle = xcss({
  paddingBlock: 'space.100',
  borderBottomWidth: 'border.width',
  borderBottomStyle: 'solid',
  borderBottomColor: 'color.border',
});

export function DecisionTitle({ decision }: { decision: Decision }) {
  const struck = decision.status === 'superseded' || decision.status === 'reverted';
  return <Text weight="semibold">{struck ? <Strike>{decision.title}</Strike> : decision.title}</Text>;
}

/** Compact decision row used in the issue panel and byline popup. */
export function DecisionRow({ decision, showQuote = true }: { decision: Decision; showQuote?: boolean }) {
  return (
    <Box xcss={rowStyle}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <StatusLozenge status={decision.status} />
          <DecisionTitle decision={decision} />
        </Inline>
        {decision.rationale ? (
          <Text size="small">
            <Text size="small" weight="semibold" as="span">
              Why:{' '}
            </Text>
            {decision.rationale}
          </Text>
        ) : null}
        {showQuote ? <SourceQuote decision={decision} /> : null}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------- states
export function Loading({ label = 'Loading decisions' }: { label?: string }) {
  return (
    <Box xcss={xcss({ paddingBlock: 'space.300' })}>
      <Inline alignInline="center" space="space.100" alignBlock="center">
        <Spinner size="medium" label={label} />
        <Text color="color.text.subtle">{label}…</Text>
      </Inline>
    </Box>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const friendly = /permission|403|401/i.test(message)
    ? 'Decision Keeper does not have permission to read this. Ask an admin to check the app’s access.'
    : message;
  return (
    <SectionMessage appearance="error" title="Something went wrong" actions={onRetry ? [<SectionMessageAction key="retry" onClick={onRetry}>Try again</SectionMessageAction>] : undefined}>
      <Text>{friendly}</Text>
    </SectionMessage>
  );
}

export function Empty({ header, description }: { header: string; description: string }) {
  return <EmptyState header={header} description={description} width="narrow" />;
}

export const sectionLabel = (text: string) => (
  <Text size="small" weight="semibold" color="color.text.subtlest">
    {text.toUpperCase()}
  </Text>
);
