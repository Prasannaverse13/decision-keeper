// Admin page: Decision Keeper settings. Linear-style settings sections:
// title + one-line description + a compact bordered card of rows.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  Heading,
  HelperMessage,
  Inline,
  Label,
  LoadingButton,
  Lozenge,
  Range,
  SectionMessage,
  Select,
  Stack,
  Text,
  Textfield,
  Toggle,
  xcss,
} from '@forge/react';
import type { Settings, Severity, Stats } from '../core/types';
import { call, ErrorNote, Loading, useResolver } from './components/ui';

interface AdminInfo {
  settings: Settings;
  graph?: { connectionId: string; name?: string; connectedAt: string };
  site: { baseUrl?: string; cloudId?: string };
  bitbucketConnected: boolean;
  bitbucketWebhook: string;
  agentBridge: string;
  agentSecret: string;
  stats: Stats;
}

type Option = { label: string; value: string };

const page = xcss({ paddingBlock: 'space.300', paddingInline: 'space.400', maxWidth: '880px' });
const card = xcss({ padding: 'space.250', borderWidth: 'border.width', borderStyle: 'solid', borderColor: 'color.border', borderRadius: 'border.radius.200' });
const MODELS: Option[] = [
  { label: 'Claude Haiku 5.5 (fast, low cost)', value: 'claude-haiku-5-5' },
  { label: 'Claude Sonnet 5.5 (balanced)', value: 'claude-sonnet-5-5' },
  { label: 'Claude Opus 5.5 (most careful)', value: 'claude-opus-5-5' },
];
const SEVERITIES: Option[] = [
  { label: 'Medium and high', value: 'medium' },
  { label: 'High only', value: 'high' },
  { label: 'Every conflict', value: 'low' },
];

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <Stack space="space.150">
      <Stack space="space.050">
        <Heading size="small" as="h2">
          {title}
        </Heading>
        <Text color="color.text.subtle">{description}</Text>
      </Stack>
      <Box xcss={card}>
        <Stack space="space.200">{children}</Stack>
      </Box>
    </Stack>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <Inline spread="space-between" alignBlock="center" space="space.200" shouldWrap>
      <Stack space="space.025">
        <Text weight="semibold">{label}</Text>
        {hint ? (
          <Text size="small" color="color.text.subtlest">
            {hint}
          </Text>
        ) : null}
      </Stack>
      {children}
    </Inline>
  );
}

function App() {
  const info = useResolver<AdminInfo>('adminInfo');
  const [s, setS] = useState<Settings>();
  const [spaces, setSpaces] = useState('');
  const [projects, setProjects] = useState('');
  const [repos, setRepos] = useState('');
  const [token, setToken] = useState('');
  const [days, setDays] = useState('30');
  const [busy, setBusy] = useState<string>();
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'information'; text: string }>();

  useEffect(() => {
    if (!info.data) return;
    setS(info.data.settings);
    setSpaces(info.data.settings.spaces.join(', '));
    setProjects(info.data.settings.projects.join(', '));
    setRepos(info.data.settings.bitbucket.repos.join(', '));
  }, [info.data]);

  if (info.loading && !info.data) return <Loading label="Loading settings" />;
  if (info.error) return <ErrorNote message={info.error} onRetry={info.reload} />;
  if (!s || !info.data) return null;
  const d = info.data;

  const run = async (name: string, payload: Record<string, unknown>, ok: (r: unknown) => string) => {
    setBusy(name);
    setMsg(undefined);
    const r = await call(name, payload);
    setBusy(undefined);
    if (r.error) setMsg({ tone: 'error', text: r.error });
    else setMsg({ tone: 'success', text: ok(r.data) });
  };

  const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
  const save = () =>
    run('saveSettings', { ...s, spaces: list(spaces), projects: list(projects), bitbucket: { ...s.bitbucket, repos: list(repos) } }, () => 'Settings saved.').then(() => info.reload());

  return (
    <Box xcss={page}>
      <Stack space="space.400">
        <Inline spread="space-between" alignBlock="center">
          <Stack space="space.050">
            <Text color="color.text.subtle">Choose where decisions are found, how drift is flagged, and connect Bitbucket, the Teamwork Graph and the assignable agent.</Text>
          </Stack>
          <LoadingButton appearance="primary" isLoading={busy === 'saveSettings'} onClick={save}>
            Save settings
          </LoadingButton>
        </Inline>

        {msg ? (
          <SectionMessage appearance={msg.tone}>
            <Text>{msg.text}</Text>
          </SectionMessage>
        ) : null}

        <Section title="Status" description="What is connected right now.">
          <Row label="Decisions recorded" hint={`${d.stats.activeDecisions} active · ${d.stats.openAlerts} open drift alerts`}>
            <Lozenge appearance="new">{String(d.stats.totalDecisions)}</Lozenge>
          </Row>
          <Row label="Teamwork Graph" hint={d.graph ? `Connected ${new Date(d.graph.connectedAt).toLocaleDateString()} · ${d.stats.graphSynced} decisions synced` : 'Atlassian Administration > Apps > Connected apps > Decision Keeper > Connections > Connect'}>
            <Lozenge appearance={d.graph ? 'success' : 'moved'}>{d.graph ? 'Connected' : 'Not connected'}</Lozenge>
          </Row>
          <Row label="Bitbucket" hint={d.bitbucketConnected ? `Workspace ${s.bitbucket.workspace || 'not set'}` : 'Add a workspace access token below'}>
            <Lozenge appearance={d.bitbucketConnected ? 'success' : 'default'}>{d.bitbucketConnected ? 'Connected' : 'Not connected'}</Lozenge>
          </Row>
          <Row label="Site" hint={d.site.cloudId ? `Cloud id ${d.site.cloudId}` : 'Learned on first use'}>
            <Text size="small">{d.site.baseUrl || '—'}</Text>
          </Row>
        </Section>

        <Section title="Sources" description="Where Decision Keeper looks for decisions. Leave spaces or projects empty to scan all of them.">
          <Row label="Confluence pages and comments">
            <Toggle id="src-confluence" isChecked={s.sources.confluence} onChange={() => setS({ ...s, sources: { ...s.sources, confluence: !s.sources.confluence } })} />
          </Row>
          <Row label="Jira comments and work items">
            <Toggle id="src-jira" isChecked={s.sources.jira} onChange={() => setS({ ...s, sources: { ...s.sources, jira: !s.sources.jira } })} />
          </Row>
          <Row label="Bitbucket pull requests">
            <Toggle id="src-bitbucket" isChecked={s.sources.bitbucket} onChange={() => setS({ ...s, sources: { ...s.sources, bitbucket: !s.sources.bitbucket } })} />
          </Row>
          <Stack space="space.050">
            <Label labelFor="spaces">Confluence spaces</Label>
            <Textfield id="spaces" placeholder="ENG, ARCH" value={spaces} onChange={(e) => setSpaces(e.target.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="projects">Jira projects</Label>
            <Textfield id="projects" placeholder="DK, WEB" value={projects} onChange={(e) => setProjects(e.target.value)} />
          </Stack>
        </Section>

        <Section title="Detection" description="How sure Decision Keeper must be before it records a decision, and when it comments on drifting work.">
          <Stack space="space.050">
            <Label labelFor="confidence">Confidence threshold: {Math.round(s.confidenceThreshold * 100)}%</Label>
            <Range id="confidence" min={30} max={95} step={5} value={Math.round(s.confidenceThreshold * 100)} onChange={(v: number) => setS({ ...s, confidenceThreshold: v / 100 })} />
            <HelperMessage>Higher means fewer, surer decisions. 60% is a good start.</HelperMessage>
          </Stack>
          <Row label="Comment on drifting work" hint="Posts one comment per new conflict. Never twice for the same decision and work item.">
            <Toggle id="post-comments" isChecked={s.postComments} onChange={() => setS({ ...s, postComments: !s.postComments })} />
          </Row>
          <Stack space="space.050">
            <Label labelFor="severity">Comment for</Label>
            <Select inputId="severity" options={SEVERITIES} value={SEVERITIES.find((o) => o.value === s.minCommentSeverity)} onChange={(o: Option) => o && setS({ ...s, minCommentSeverity: o.value as Severity })} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="model">Forge LLM model</Label>
            <Select inputId="model" options={MODELS} value={MODELS.find((o) => o.value === s.llmModel) || MODELS[0]} onChange={(o: Option) => o && setS({ ...s, llmModel: o.value })} />
            <HelperMessage>Runs on Atlassian-hosted models. A keyword filter runs first so most text never reaches the model.</HelperMessage>
          </Stack>
        </Section>

        <Section title="Bitbucket" description="Bitbucket is read through its REST API with a workspace or repository access token (scopes: pullrequest, pullrequest:write, repository).">
          <Stack space="space.050">
            <Label labelFor="ws">Workspace</Label>
            <Textfield id="ws" placeholder="my-team" value={s.bitbucket.workspace} onChange={(e) => setS({ ...s, bitbucket: { ...s.bitbucket, workspace: e.target.value.trim() } })} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="repos">Repositories to scan</Label>
            <Textfield id="repos" placeholder="web-api, mobile-app" value={repos} onChange={(e) => setRepos(e.target.value)} />
          </Stack>
          <Stack space="space.050">
            <Label labelFor="token">Access token</Label>
            <Inline space="space.100" alignBlock="center">
              <Box xcss={xcss({ flexGrow: 1 })}>
                <Textfield id="token" type="password" placeholder={d.bitbucketConnected ? 'Saved. Paste a new token to replace it.' : 'Paste the token'} value={token} onChange={(e) => setToken(e.target.value)} />
              </Box>
              <LoadingButton isLoading={busy === 'setBitbucketToken'} isDisabled={!token} onClick={() => run('setBitbucketToken', { token }, () => 'Bitbucket token saved in Forge secret storage.').then(() => { setToken(''); void info.reload(); })}>
                Save token
              </LoadingButton>
              {d.bitbucketConnected ? (
                <Button appearance="subtle" onClick={() => run('setBitbucketToken', { token: '' }, () => 'Bitbucket disconnected.').then(() => info.reload())}>
                  Disconnect
                </Button>
              ) : null}
            </Inline>
          </Stack>
          <Stack space="space.050">
            <Text weight="semibold">Webhook URL</Text>
            <Text size="small" color="color.text.subtlest">
              In Bitbucket: Repository settings &gt; Webhooks &gt; Add webhook. Triggers: Pull request created, updated, comment created.
            </Text>
            <Code>{d.bitbucketWebhook || 'Available after the app is deployed'}</Code>
          </Stack>
        </Section>

        <Section title="Assignable agent" description="Lets people assign Jira work items to Decision Keeper Reviewer. Set these two values on the remote agent service (see README).">
          <Stack space="space.050">
            <Text weight="semibold">DK_BRIDGE_URL</Text>
            <Code>{d.agentBridge || 'Available after the app is deployed'}</Code>
          </Stack>
          <Stack space="space.050">
            <Text weight="semibold">DK_BRIDGE_SECRET</Text>
            <Code>{d.agentSecret}</Code>
          </Stack>
          <Inline space="space.100">
            <LoadingButton appearance="subtle" isLoading={busy === 'rotateSecret'} onClick={() => run('rotateSecret', {}, () => 'Secret rotated. Update the remote service and the Bitbucket webhook URL.').then(() => info.reload())}>
              Rotate secret
            </LoadingButton>
          </Inline>
        </Section>

        <Section title="Maintenance" description="Backfill decisions from recent content and keep the Teamwork Graph in sync. A daily scan also runs on its own.">
          <Inline space="space.100" alignBlock="end">
            <Stack space="space.050">
              <Label labelFor="days">Look back (days)</Label>
              <Textfield id="days" type="number" value={days} onChange={(e) => setDays(e.target.value)} />
            </Stack>
            <LoadingButton appearance="primary" isLoading={busy === 'runFullScan'} onClick={() => run('runFullScan', { days: Number(days) }, () => `Full scan of the last ${days} days queued. Decisions appear in the log within a few minutes.`)}>
              Run full scan
            </LoadingButton>
            <LoadingButton isLoading={busy === 'resyncGraph'} onClick={() => run('resyncGraph', {}, (r) => { const x = r as { synced: number; failed: number; reason?: string }; return `Teamwork Graph: ${x.synced} synced, ${x.failed} failed${x.reason ? ` (${x.reason})` : ''}.`; })}>
              Resync Teamwork Graph
            </LoadingButton>
          </Inline>
        </Section>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
