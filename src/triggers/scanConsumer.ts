// Async event consumer: one scan job per invocation.
import { checkDriftForIssue, scanBitbucketPR, scanConfluencePage, scanJiraIssueComments } from '../core/service';
import { logError, type ScanJob } from './common';
import { planScan } from './scheduledScan';

export async function scanConsumer(event: { body?: ScanJob } & Partial<ScanJob>): Promise<void> {
  const job = (event.body || event) as ScanJob;
  try {
    switch (job.kind) {
      case 'confluence-page': {
        const r = await scanConfluencePage(job.pageId, { force: job.force });
        console.log(`[decision-keeper] page ${job.pageId}: saved ${r.saved.length}, superseded ${r.superseded.length}${r.skipped ? ` (${r.skipped})` : ''}`);
        break;
      }
      case 'jira-comments': {
        const r = await scanJiraIssueComments(job.issueKey);
        console.log(`[decision-keeper] ${job.issueKey} comments: saved ${r.saved.length}`);
        break;
      }
      case 'jira-drift': {
        const r = await checkDriftForIssue(job.issueKey);
        console.log(`[decision-keeper] ${job.issueKey} drift: ${r.conflicts.length} conflict(s), ${r.alertsCreated} new alert(s), comment ${r.commentPosted}`);
        break;
      }
      case 'bitbucket-pr': {
        const r = await scanBitbucketPR(job.repo, job.prId);
        console.log(`[decision-keeper] PR ${job.repo}#${job.prId}: saved ${r.ingest.saved.length}, conflicts ${r.drift?.conflicts.length ?? 0}`);
        break;
      }
      case 'full-scan': {
        await planScan(job.days);
        break;
      }
      default:
        console.warn('[decision-keeper] unknown scan job', JSON.stringify(job));
    }
  } catch (e) {
    logError(`scan job ${JSON.stringify(job)}`, e);
  }
}
