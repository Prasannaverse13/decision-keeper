// Decision Keeper MCP server.
//
// Forge exposes MCP tools through the `rovo:mcp` module: each tool is an
// `action` module, so the tool handlers ARE the shared Rovo action handlers in
// ../rovo/actions.ts (one code path, no duplication). Once a site admin enables
// external exposure, any MCP client (Claude Desktop, Claude Code, Cursor) can
// connect to https://mcp.atlassian.com/forge/<appId> with OAuth 2.1.
//
// This file is the contract: tool name -> handler -> JSON schema. The manifest's
// `rovo:mcp.tools` list and `action.inputs` mirror it, and test/mcp.test.ts
// checks they stay in sync.
import { askWhy, checkDrift, getDecision, listDecisions, markSuperseded, recordDecision } from '../rovo/actions';

export interface McpToolContract {
  name: string; // action key, exposed as the MCP tool name
  handler: (payload: never, context?: never) => Promise<unknown>;
  description: string;
  input: Record<string, { type: 'string' | 'integer' | 'number' | 'boolean'; required: boolean; description: string }>;
}

export const MCP_TOOLS: McpToolContract[] = [
  {
    name: 'ask_why',
    handler: askWhy as McpToolContract['handler'],
    description: 'Answer "why did we choose X?" from the team decision log, with source links.',
    input: { question: { type: 'string', required: true, description: 'The question, e.g. "Why did we pick Postgres?"' } },
  },
  {
    name: 'list_decisions',
    handler: listDecisions as McpToolContract['handler'],
    description: 'List recorded team decisions, filtered by tag, status, product or free text.',
    input: {
      tag: { type: 'string', required: false, description: 'Topic tag such as database, auth, api, logging' },
      status: { type: 'string', required: false, description: 'active, superseded, reverted or proposed' },
      product: { type: 'string', required: false, description: 'confluence, jira, bitbucket or manual' },
      query: { type: 'string', required: false, description: 'Free text search' },
      limit: { type: 'integer', required: false, description: 'Max results, default 10' },
    },
  },
  {
    name: 'get_decision',
    handler: getDecision as McpToolContract['handler'],
    description: 'Get one decision with rationale, people, linked work, supersede chain, drift alerts and Teamwork Graph links.',
    input: { decisionId: { type: 'string', required: true, description: 'Decision id, starts with dk_' } },
  },
  {
    name: 'check_drift',
    handler: checkDrift as McpToolContract['handler'],
    description: 'Check whether a Jira work item or Bitbucket pull request goes against past team decisions.',
    input: {
      issueKey: { type: 'string', required: false, description: 'Jira issue key, e.g. DK-12' },
      prId: { type: 'string', required: false, description: 'Bitbucket pull request as repo#id, e.g. web-api#7' },
    },
  },
  {
    name: 'record_decision',
    handler: recordDecision as McpToolContract['handler'],
    description: 'Save a new team decision. Detects duplicates and supersedes the older decision it reverses.',
    input: {
      title: { type: 'string', required: true, description: 'Short name of the choice, e.g. "Use Postgres instead of MongoDB"' },
      rationale: { type: 'string', required: false, description: 'Why the team chose this' },
      alternatives: { type: 'string', required: false, description: 'Rejected options, comma separated' },
      tags: { type: 'string', required: false, description: 'Topic tags, comma separated' },
      sourceUrl: { type: 'string', required: false, description: 'Link to where it was decided' },
    },
  },
  {
    name: 'mark_superseded',
    handler: markSuperseded as McpToolContract['handler'],
    description: 'Mark an older decision as superseded by a newer one.',
    input: {
      decisionId: { type: 'string', required: true, description: 'Id of the old decision' },
      newDecisionId: { type: 'string', required: true, description: 'Id of the decision that replaces it' },
    },
  },
];
