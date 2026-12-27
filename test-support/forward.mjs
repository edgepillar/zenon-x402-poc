// A program in a container loads this, because it only takes a node of its own computer. The address of the
// node of the test then leads out of the container. FORWARD has its port there and its port outside, and
// can have more of these pairs.
import { connect, createServer } from 'node:net';

for (const pair of process.env.FORWARD.split(',')) {
  const [inside, outside] = pair.split(':').map(Number);
  createServer(socket => {
    const target = connect(outside, 'host.docker.internal');
    for (const [from, to] of [[socket, target], [target, socket]]) from.unref().on('error', () => to.destroy()).pipe(to);
  }).on('error', () => { /* A second program in the same container uses the one of the first. */ }).listen(inside, '127.0.0.1').unref();
}
