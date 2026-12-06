import cluster from 'node:cluster';
import fs from 'node:fs';
import { runCluster } from '../../clusterRunner.ts';

// Forked with an IPC channel, like an app under a process manager in fork
// mode. Its metrics hook listens for messages, and that listener keeps the
// channel, and so the primary, alive.
if (cluster.isPrimary) {
  process.on('message', () => {});
}

await runCluster(
  () => {
    // Idle until the primary forwards the shutdown signal.
    setInterval(() => {}, 60_000);
    fs.writeSync(1, `WORKER_READY:${process.pid}\n`);
  },
  {
    workers: 2,
    onEvent: (event) => {
      fs.writeSync(1, `CLUSTER_EVENT:${event.type}:${event.message}\n`);
    },
  },
);

if (cluster.isPrimary) {
  // The turn that resolves `runCluster` can still use the channel.
  process.send?.('PRIMARY_FINISHED');
}
