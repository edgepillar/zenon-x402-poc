// A shop in a container loads this, because it only takes a node of its own computer. The address of the
// node of the test then leads out of the container. FORWARD has its port there and its port outside.
import { connect, createServer } from 'node:net';

const [inside, outside] = process.env.FORWARD.split(':').map(Number);
createServer(socket => {
  const node = connect(outside, 'host.docker.internal');
  for (const [from, to] of [[socket, node], [node, socket]]) from.unref().on('error', () => to.destroy()).pipe(to);
}).on('error', () => { /* A second program in the same container uses the one of the first. */ }).listen(inside, '127.0.0.1').unref();
