import { Server } from 'node:http';

// A Vitest setup file. Node's HTTP server closes a connection that was idle for 5 seconds. On a slow
// CI runner, setting up the database between two tests takes about that long, and `fetch` then sends
// the next request on a connection that is just being closed (ECONNRESET). Servers of a spec
// therefore keep idle connections open; `server.close()` still closes them.
const listen: Server['listen'] = Server.prototype.listen;

Server.prototype.listen = function (this: Server, ...args: unknown[]): Server {
  this.keepAliveTimeout = 0;
  return Reflect.apply(listen, this, args);
};
