// Global page: Decision Log.
// Layout lock: header -> stats row -> "ask why" bar -> tabs -> filter toolbar
// above a dense table (GitHub roadmap / Linear list pattern) -> detail modal.
import React, { useMemo, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  Box,
  Button,
  ButtonGroup,
  DonutChart,
  DynamicTable,
  Heading,
  Inline,
  Link,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  TagGroup,
  Text,
  Textfield,
  User,
  UserGroup,
  xcss,
} from '@forge/react';
import type { Decision, DecisionStatus, DriftAlert, GraphContext, Stats } from '../core/types';
import { call, DecisionRow, DecisionTitle, Empty, ErrorNote, Loading, PRODUCT_LABEL, sectionLabel, renderEmpty, renderSeverity, renderStatus, SeverityLozenge, shortDate, SourceQuote, StatusLozenge, useResolver } from './components/ui';
import { RecordDecisionModal } from './components/RecordDecisionModal';

type Option = { label: string; value: string };

const page = xcss({ paddingBlock: 'space.300', paddingInline: 'space.400', maxWidth: '1280px' });
const tile = xcss({
  padding: 'space.200',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
  borderRadius: 'border.radius.200',
  backgroundColor: 'elevation.surface',
  minWidth: '180px',
  flexGrow: 1,
});
const askBox = xcss({ padding: 'space.200', backgroundColor: 'color.background.neutral.subtle', borderRadius: 'border.radius.200', borderWidth: 'border.width', borderStyle: 'solid', borderColor: 'color.border' });
const grow = xcss({ flexGrow: 1 });
const filterCell = xcss({ minWidth: '160px' });

const STATUS_OPTIONS: Option[] = [
  { label: 'Any status', value: '' },
  { label: 'Active', value: 'active' },
  { label: 'Superseded', value: 'superseded' },
  { label: 'Reverted', value: 'reverted' },
  { label: 'Proposed', value: 'proposed' },
];
const PRODUCT_OPTIONS: Option[] = [
  { label: 'Any source', value: '' },
  { label: 'Confluence', value: 'confluence' },
  { label: 'Jira', value: 'jira' },
  { label: 'Bitbucket', value: 'bitbucket' },
  { label: 'Recorded by hand', value: 'manual' },
];
const DATE_OPTIONS: Option[] = [
  { label: 'Any time', value: '' },
  { label: 'Last 30 days', value: '30' },
  { label: 'Last 90 days', value: '90' },
  { label: 'Last 12 months', value: '365' },
];

function StatTile({ label, value, hint, tone }: { label: string; value: number | string; hint?: string; tone?: 'danger' }) {
  return (
    <Box xcss={tile}>
      <Stack space="space.050">
        <Text size="small" color="color.text.subtle">
          {label}
        </Text>
        <Heading size="large" as="h3">
          {String(value)}
        </Heading>
        {hint ? (
          <Text size="small" color={tone === 'danger' ? 'color.text.danger' : 'color.text.subtlest'}>
            {hint}
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
}

// ------------------------------------------------------------------- detail
interface Detail {
  decision: Decision;
  olderChain: Decision[];
  newer?: Decision;
  alerts: DriftAlert[];
  graphObject: { found: boolean; indexStatus?: string; reason?: string };
  graph: GraphContext;
}

function DetailModal({ id, all, onClose, onChanged }: { id: string; all: Decision[]; onClose: () => void; onChanged: () => void }) {
  const detail = useResolver<Detail>('getDecision', { id }, [id]);
  const [busy, setBusy] = useState<string>();
  const [replacement, setReplacement] = useState<Option | null>(null);
  const [error, setError] = useState<string>();

  const act = async (name: string, payload: Record<string, unknown>) => {
    setBusy(name);
    setError(undefined);
    const r = await call(name, payload);
    setBusy(undefined);
    if (r.error) return setError(r.error);
    await detail.reload();
    onChanged();
  };

  const d = detail.data?.decision;
  const candidates = all.filter((x) => x.id !== id && x.status === 'active').map((x) => ({ label: x.title, value: x.id }));

  return (
    <Modal onClose={onClose} width="x-large">
      <ModalHeader>
        <ModalTitle>{d ? d.title : 'Decision'}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        {detail.loading && !detail.data ? <Loading label="Loading decision" /> : null}
        {detail.error ? <ErrorNote message={detail.error} onRetry={detail.reload} /> : null}
        {d && detail.data ? (
          <Stack space="space.300">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <StatusLozenge status={d.status} />
              <Text color="color.text.subtle">
                Decided {shortDate(d.decidedAt)} · from {PRODUCT_LABEL[d.source.product]} · confidence {Math.round(d.confidence * 100)}%
              </Text>
            </Inline>
            {error ? <ErrorNote message={error} /> : null}

            <Stack space="space.100">
              {sectionLabel('Summary')}
              <Text>{d.summary || d.title}</Text>
            </Stack>

            <Stack space="space.100">
              {sectionLabel('Why')}
              <Text>{d.rationale || 'No reason was written down. Add one by recording the decision again with a rationale.'}</Text>
            </Stack>

            <Stack space="space.100">
              {sectionLabel('Source')}
              <SourceQuote decision={d} />
            </Stack>

            <Inline space="space.600" shouldWrap>
              <Stack space="space.100">
                {sectionLabel('Rejected options')}
                {d.alternatives.length ? (
                  <TagGroup>
                    {d.alternatives.map((a) => (
                      <Tag key={a} text={a} />
                    ))}
                  </TagGroup>
                ) : (
                  <Text color="color.text.subtlest">None recorded</Text>
                )}
              </Stack>
              <Stack space="space.100">
                {sectionLabel('Tags')}
                <TagGroup>
                  {d.tags.map((t) => (
                    <Tag key={t} text={t} color="blueLight" />
                  ))}
                </TagGroup>
              </Stack>
              <Stack space="space.100">
                {sectionLabel('Decided by')}
                {d.decidedBy.length ? (
                  <UserGroup>
                    {d.decidedBy.map((a) => (
                      <User key={a} accountId={a} />
                    ))}
                  </UserGroup>
                ) : (
                  <Text color="color.text.subtlest">Not known</Text>
                )}
              </Stack>
            </Inline>

            <Stack space="space.100">
              {sectionLabel('Linked work')}
              {d.linkedWork.length ? (
                <Stack space="space.050">
                  {d.linkedWork.map((w) => (
                    <Inline key={`${w.product}:${w.id}`} space="space.100" alignBlock="center">
                      <Lozenge>{PRODUCT_LABEL[w.product] || w.product}</Lozenge>
                      {w.url ? (
                        <Link href={w.url} openNewTab>
                          {w.title ? `${w.id} · ${w.title}` : w.id}
                        </Link>
                      ) : (
                        <Text>{w.id}</Text>
                      )}
                    </Inline>
                  ))}
                </Stack>
              ) : (
                <Text color="color.text.subtlest">No other pages, work items or pull requests mention this decision yet.</Text>
              )}
            </Stack>

            <Stack space="space.100">
              {sectionLabel('History')}
              {detail.data.newer || detail.data.olderChain.length ? (
                <Stack space="space.075">
                  {detail.data.newer ? (
                    <Inline space="space.100" alignBlock="center">
                      <Lozenge appearance="success">Replaced by</Lozenge>
                      <Text weight="semibold">{detail.data.newer.title}</Text>
                      <Text size="small" color="color.text.subtlest">
                        {shortDate(detail.data.newer.decidedAt)}
                      </Text>
                    </Inline>
                  ) : null}
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance="inprogress">This decision</Lozenge>
                    <Text>{d.title}</Text>
                  </Inline>
                  {detail.data.olderChain.map((o) => (
                    <Inline key={o.id} space="space.100" alignBlock="center">
                      <Lozenge appearance="moved">Replaced</Lozenge>
                      <DecisionTitle decision={o} />
                      <Text size="small" color="color.text.subtlest">
                        {shortDate(o.decidedAt)}
                      </Text>
                    </Inline>
                  ))}
                </Stack>
              ) : (
                <Text color="color.text.subtlest">First decision on this topic. Nothing replaced it so far.</Text>
              )}
            </Stack>

            <Stack space="space.100">
              {sectionLabel('Drift alerts')}
              {detail.data.alerts.length ? (
                <Stack space="space.075">
                  {detail.data.alerts.map((a) => (
                    <Inline key={a.id} space="space.100" alignBlock="center" shouldWrap>
                      <SeverityLozenge severity={a.severity} />
                      <Link href={a.target.url} openNewTab>
                        {a.target.id}
                        {a.target.title ? ` · ${a.target.title}` : ''}
                      </Link>
                      <Text size="small" color="color.text.subtlest">
                        {a.state}
                      </Text>
                    </Inline>
                  ))}
                </Stack>
              ) : (
                <Text color="color.text.subtlest">No work has gone against this decision.</Text>
              )}
            </Stack>

            <Stack space="space.100">
              {sectionLabel('Teamwork Graph')}
              {detail.data.graphObject.found ? (
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance="success">In the graph</Lozenge>
                  <Text size="small">{d.graphId}</Text>
                  {detail.data.graphObject.indexStatus ? <Lozenge>{detail.data.graphObject.indexStatus.toLowerCase()}</Lozenge> : null}
                </Inline>
              ) : (
                <Text size="small" color="color.text.subtlest">
                  {d.graphId ? `Synced as ${d.graphId}.` : detail.data.graphObject.reason || 'Not synced yet.'}
                </Text>
              )}
              {detail.data.graph.available ? (
                <Stack space="space.050">
                  {detail.data.graph.people.length ? (
                    <Inline space="space.100" alignBlock="center">
                      <Text size="small" color="color.text.subtle">
                        People linked in the graph
                      </Text>
                      <UserGroup>
                        {detail.data.graph.people.slice(0, 8).map((p) => (
                          <User key={p.id} accountId={p.id} />
                        ))}
                      </UserGroup>
                    </Inline>
                  ) : null}
                  {detail.data.graph.relatedWork.slice(0, 5).map((w) => (
                    <Text key={w.id} size="small">
                      {w.type.replace(/([a-z])([A-Z])/g, '$1 $2')}: {w.title}
                    </Text>
                  ))}
                </Stack>
              ) : null}
            </Stack>

            <Stack space="space.100">
              {sectionLabel('Change status')}
              <Inline space="space.100" alignBlock="center" shouldWrap>
                {d.status !== 'active' ? (
                  <LoadingButton isLoading={busy === 'active'} onClick={() => act('setDecisionStatus', { id: d.id, status: 'active' })}>
                    Mark active
                  </LoadingButton>
                ) : null}
                {d.status === 'active' ? (
                  <LoadingButton isLoading={busy === 'setDecisionStatus'} onClick={() => act('setDecisionStatus', { id: d.id, status: 'reverted' })}>
                    Mark reverted
                  </LoadingButton>
                ) : null}
                <Box xcss={xcss({ minWidth: '280px' })}>
                  <Select
                    inputId="supersede-select"
                    placeholder="Superseded by…"
                    options={candidates}
                    value={replacement}
                    onChange={(o: Option | null) => setReplacement(o)}
                    isClearable
                  />
                </Box>
                <LoadingButton isDisabled={!replacement} isLoading={busy === 'markSuperseded'} onClick={() => replacement && act('markSuperseded', { oldId: d.id, newId: replacement.value })}>
                  Supersede
                </LoadingButton>
              </Inline>
            </Stack>
          </Stack>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <Button appearance="primary" onClick={onClose}>
          Done
        </Button>
      </ModalFooter>
    </Modal>
  );
}

// ------------------------------------------------------------------- page
function App() {
  const stats = useResolver<Stats>('stats');
  const list = useResolver<Decision[]>('listDecisions', {});
  const alerts = useResolver<DriftAlert[]>('openAlerts');
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<Option | null>(null);
  const [status, setStatus] = useState<Option>(STATUS_OPTIONS[0]);
  const [product, setProduct] = useState<Option>(PRODUCT_OPTIONS[0]);
  const [since, setSince] = useState<Option>(DATE_OPTIONS[0]);
  const [openId, setOpenId] = useState<string>();
  const [recordOpen, setRecordOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<{ answer: string; decisions: Decision[] }>();
  const [notice, setNotice] = useState<string>();

  const all = list.data || [];
  const tagOptions = useMemo(() => [...new Set(all.flatMap((d) => d.tags))].sort().map((t) => ({ label: t, value: t })), [all]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sinceIso = since.value ? new Date(Date.now() - Number(since.value) * 86400000).toISOString() : '';
    return all.filter(
      (d) =>
        (!q || `${d.title} ${d.summary} ${d.rationale} ${d.alternatives.join(' ')} ${d.tags.join(' ')}`.toLowerCase().includes(q)) &&
        (!tag || d.tags.includes(tag.value)) &&
        (!status.value || d.status === status.value) &&
        (!product.value || d.source.product === product.value) &&
        (!sinceIso || d.decidedAt >= sinceIso),
    );
  }, [all, query, tag, status, product, since]);

  const ask = async () => {
    if (!question.trim()) return;
    setAsking(true);
    const r = await call<{ answer: string; decisions: Decision[] }>('askWhy', { question });
    setAsking(false);
    setAnswer(r.data || { answer: r.error || 'No answer', decisions: [] });
  };

  const refresh = () => {
    void list.reload();
    void stats.reload();
    void alerts.reload();
  };

  const head = {
    cells: [
      { key: 'title', content: 'Decision', isSortable: true, width: 46 },
      { key: 'status', content: 'Status', isSortable: true, width: 12 },
      { key: 'source', content: 'Source', isSortable: true, width: 16 },
      { key: 'decided', content: 'Decided', isSortable: true, width: 12 },
      { key: 'graph', content: 'Graph', width: 8 },
    ],
  };
  const rows = filtered.map((d) => ({
    key: d.id,
    cells: [
      {
        key: d.title,
        content: (
          <Stack space="space.025">
            <Button appearance="subtle" spacing="none" onClick={() => setOpenId(d.id)}>
              {d.title}
            </Button>
            <Text size="small" color="color.text.subtlest">
              {d.tags.join(' · ')}
              {d.alternatives.length ? `  ·  rejected ${d.alternatives.join(', ')}` : ''}
            </Text>
          </Stack>
        ),
      },
      { key: d.status, content: renderStatus(d.status as DecisionStatus) },
      {
        key: d.source.product,
        content: d.source.url ? (
          <Link href={d.source.url} openNewTab>
            {PRODUCT_LABEL[d.source.product]}
          </Link>
        ) : (
          <Text>{PRODUCT_LABEL[d.source.product]}</Text>
        ),
      },
      { key: d.decidedAt, content: <Text size="small">{shortDate(d.decidedAt)}</Text> },
      { key: d.graphId ? '1' : '0', content: d.graphId ? <Lozenge appearance="success">Synced</Lozenge> : <Text color="color.text.subtlest">—</Text> },
    ],
  }));

  const s = stats.data;
  const openAlerts = alerts.data || [];

  return (
    <Box xcss={page}>
      <Stack space="space.300">
        <Inline spread="space-between" alignBlock="start" shouldWrap>
          {/* Jira already renders the page title "Decision Log" above the app. */}
          <Text color="color.text.subtle">Every choice your team made, why it was made, and where it was decided.</Text>
          <ButtonGroup label="Log actions">
            <Button onClick={refresh}>Refresh</Button>
            <Button appearance="primary" onClick={() => setRecordOpen(true)}>
              Record decision
            </Button>
          </ButtonGroup>
        </Inline>

        {notice ? (
          <SectionMessage appearance="success">
            <Text>{notice}</Text>
          </SectionMessage>
        ) : null}

        {stats.error ? <ErrorNote message={stats.error} onRetry={stats.reload} /> : null}
        <Inline space="space.200" shouldWrap>
          <StatTile label="Decisions" value={s ? s.totalDecisions : '–'} hint={s ? `${s.activeDecisions} active` : undefined} />
          <StatTile label="Open drift alerts" value={s ? s.openAlerts : '–'} hint={s && s.openAlerts ? 'Work that may undo a decision' : 'Nothing drifting'} tone={s && s.openAlerts ? 'danger' : undefined} />
          <StatTile label="Superseded this month" value={s ? s.supersededThisMonth : '–'} hint="Decisions the team moved on from" />
          <StatTile label="In the Teamwork Graph" value={s ? s.graphSynced : '–'} hint="Linked to people and work" />
        </Inline>

        <Box xcss={askBox}>
          <Stack space="space.150">
            <Inline space="space.100" alignBlock="center">
              <Box xcss={grow}>
                <Textfield
                  name="question"
                  aria-label="Ask why"
                  placeholder="Ask why… for example “why did we pick Postgres?”"
                  onChange={(e) => setQuestion(e.target.value)}
                />
              </Box>
              <LoadingButton appearance="primary" isLoading={asking} onClick={ask}>
                Ask
              </LoadingButton>
            </Inline>
            {answer ? (
              <Stack space="space.100">
                {/* Source links are on each decision below, so drop raw URLs from the sentence. */}
                <Text>{answer.answer.split('\n')[0].replace(/\[([^\]]*)\]\(https?:\/\/[^)\s]+\)/g, '').replace(/\s*\(?https?:\/\/[^\s)]+\)?/g, '').replace(/\s*\(\s*\)/g, '').replace(/\s+([.,;])/g, '$1').trim()}</Text>
                {answer.decisions.slice(0, 3).map((d) => (
                  <DecisionRow key={d.id} decision={d} />
                ))}
              </Stack>
            ) : null}
          </Stack>
        </Box>

        <Tabs id="dk-tabs">
          <TabList>
            <Tab>Decisions</Tab>
            <Tab>{`Drift alerts${openAlerts.length ? ` (${openAlerts.length})` : ''}`}</Tab>
            <Tab>Insights</Tab>
          </TabList>
          <TabPanel>
            <Stack space="space.200">
              <Box xcss={xcss({ paddingTop: 'space.200' })}>
                <Inline space="space.150" alignBlock="end" shouldWrap>
                  <Box xcss={xcss({ minWidth: '260px', flexGrow: 1 })}>
                    <Textfield name="search" aria-label="Search decisions" placeholder="Search titles, reasons, rejected options" onChange={(e) => setQuery(e.target.value)} />
                  </Box>
                  <Box xcss={filterCell}>
                    <Select inputId="tag" placeholder="Any tag" options={tagOptions} value={tag} onChange={(o: Option | null) => setTag(o)} isClearable />
                  </Box>
                  <Box xcss={filterCell}>
                    <Select inputId="status" options={STATUS_OPTIONS} value={status} onChange={(o: Option) => setStatus(o || STATUS_OPTIONS[0])} />
                  </Box>
                  <Box xcss={filterCell}>
                    <Select inputId="product" options={PRODUCT_OPTIONS} value={product} onChange={(o: Option) => setProduct(o || PRODUCT_OPTIONS[0])} />
                  </Box>
                  <Box xcss={filterCell}>
                    <Select inputId="since" options={DATE_OPTIONS} value={since} onChange={(o: Option) => setSince(o || DATE_OPTIONS[0])} />
                  </Box>
                </Inline>
              </Box>
              {list.error ? <ErrorNote message={list.error} onRetry={list.reload} /> : null}
              <Text size="small" color="color.text.subtlest">
                {list.loading ? 'Loading…' : `${filtered.length} of ${all.length} decisions`}
              </Text>
              <DynamicTable
                caption="Team decisions"
                head={head}
                rows={rows}
                isLoading={list.loading}
                rowsPerPage={15}
                defaultSortKey="decided"
                defaultSortOrder="DESC"
                emptyView={
                  all.length ? (
                    renderEmpty("No decisions match these filters", "Clear a filter or search for a different word.")
                  ) : (
                    renderEmpty("No decisions yet", "Decision Keeper fills this log from Confluence pages, Jira comments and Bitbucket pull requests. An admin can run a full scan from Settings, or you can record one now.")
                  )
                }
              />
            </Stack>
          </TabPanel>
          <TabPanel>
            <Box xcss={xcss({ paddingTop: 'space.200' })}>
              {alerts.error ? <ErrorNote message={alerts.error} onRetry={alerts.reload} /> : null}
              {alerts.loading && !alerts.data ? (
                <Loading label="Loading drift alerts" />
              ) : openAlerts.length ? (
                <DynamicTable
                  caption="Open drift alerts"
                  head={{
                    cells: [
                      { key: 'sev', content: 'Severity', width: 10 },
                      { key: 'work', content: 'Work', width: 30 },
                      { key: 'decision', content: 'Goes against', width: 30 },
                      { key: 'reason', content: 'Why it was flagged', width: 30 },
                    ],
                  }}
                  rows={openAlerts.map((a) => ({
                    key: a.id,
                    cells: [
                      { key: 'sev', content: renderSeverity(a.severity) },
                      {
                        key: 'work',
                        content: (
                          <Link href={a.target.url} openNewTab>
                            {a.target.id}
                            {a.target.title ? ` · ${a.target.title}` : ''}
                          </Link>
                        ),
                      },
                      {
                        key: 'decision',
                        content: (
                          <Button appearance="subtle" spacing="none" onClick={() => setOpenId(a.decisionId)}>
                            {a.decisionTitle}
                          </Button>
                        ),
                      },
                      { key: 'reason', content: <Text size="small">{a.reason}</Text> },
                    ],
                  }))}
                  rowsPerPage={20}
                />
              ) : (
                <Empty header="No work is drifting" description="When a new work item or pull request goes against a recorded decision, it shows up here and in the work item's Decision Keeper panel." />
              )}
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={xcss({ paddingTop: 'space.200' })}>
              {s && s.totalDecisions ? (
                <Inline space="space.400" shouldWrap>
                  <Box xcss={xcss({ minWidth: '420px', flexGrow: 1 })}>
                    <BarChart data={s.byTag} xAccessor="tag" yAccessor="count" title="Decisions by topic" />
                  </Box>
                  <Box xcss={xcss({ minWidth: '320px', flexGrow: 1 })}>
                    <DonutChart
                      data={Object.entries(s.byProduct).map(([k, v]) => ({ source: PRODUCT_LABEL[k] || k, count: v }))}
                      labelAccessor="source"
                      valueAccessor="count"
                      colorAccessor="source"
                      title="Where decisions were made"
                    />
                  </Box>
                </Inline>
              ) : (
                <Empty header="Nothing to chart yet" description="Insights appear once a few decisions are recorded." />
              )}
            </Box>
          </TabPanel>
        </Tabs>
      </Stack>

      <ModalTransition>{openId ? <DetailModal id={openId} all={all} onClose={() => setOpenId(undefined)} onChanged={refresh} /> : null}</ModalTransition>
      <RecordDecisionModal
        isOpen={recordOpen}
        onClose={() => setRecordOpen(false)}
        onSaved={(r) => {
          setNotice(r.duplicateOf ? `Already recorded as “${r.duplicateOf.title}”.` : `Recorded “${r.decision.title}”.${r.superseded ? ` It supersedes “${r.superseded.title}”.` : ''}`);
          refresh();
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
