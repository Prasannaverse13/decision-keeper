// graph:connector lifecycle. An org admin connects Decision Keeper to the
// Teamwork Graph in Atlassian Administration > Connected apps > Connections.
// We keep the connectionId and push every decision as an atlassian:document.
import { types } from '@forge/teamwork-graph';
import { setGraphConnection } from '../core/config';
import { resyncGraph } from '../core/service';

interface ConnectionRequest {
  name: string;
  connectionId?: string;
  action?: 'CREATED' | 'UPDATED' | 'DELETED';
  configProperties?: Record<string, unknown>;
}

export async function validateConnection(): Promise<types.ValidateConnectionResponse> {
  // Decision Keeper's data source is the app's own decision store: nothing external to validate.
  return { success: true };
}

export async function onConnectionChange(req: ConnectionRequest): Promise<{ success: boolean; message?: string }> {
  try {
    if (req.action === 'DELETED') {
      await setGraphConnection(undefined);
      return { success: true, message: 'Disconnected' };
    }
    if (!req.connectionId) return { success: false, message: 'Missing connectionId' };
    await setGraphConnection({ connectionId: req.connectionId, name: req.name, connectedAt: new Date().toISOString() });
    // Backfill existing decisions into the graph.
    const r = await resyncGraph();
    console.log(`[decision-keeper] graph connection ${req.action}: synced ${r.synced}, failed ${r.failed}`);
    return { success: true, message: `Connected. Synced ${r.synced} decision(s).` };
  } catch (e) {
    console.error('[decision-keeper] onConnectionChange failed', (e as Error).message);
    return { success: false, message: 'Connection change failed' };
  }
}
