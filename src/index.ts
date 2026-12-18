// Decision Keeper: every Forge function handler is exported from here.
// All of them call the one shared service layer in src/core.

// UI resolvers (issue panel, Confluence byline, Decision Log, settings)
export { handler } from './resolvers';

// Product event triggers + scheduled backfill + queue consumer
export { onConfluencePage } from './triggers/onConfluencePage';
export { onJiraIssue } from './triggers/onJiraIssue';
export { onJiraComment } from './triggers/onJiraComment';
export { onBitbucketPR } from './triggers/onBitbucketPR';
export { scheduledScan } from './triggers/scheduledScan';
export { scanConsumer } from './triggers/scanConsumer';

// Rovo actions: shared by the rovo:agent, rovo:skill modules and the rovo:mcp server
export { askWhy, listDecisions, getDecision, checkDrift, recordDecision, markSuperseded } from './rovo/actions';

// Assignable agent bridge (rovo:agentConnector -> remote A2A server -> this web trigger)
export { agentBridge } from './agentConnector/assigned';

// Teamwork Graph connector lifecycle
export { validateConnection, onConnectionChange } from './graphConnector/connector';
