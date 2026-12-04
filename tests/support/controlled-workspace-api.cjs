// Authentication is controlled here; each API suite exercises ownership and leases.
const Module = require('node:module');
const original = Module._load;
const location = require.resolve('../../src/shared/protocol/workspace-api.server.ts');
delete require.cache[location];
Module._load = function (name, ...args) {
  const loaded = original.call(this, name, ...args);
  if (name === '@/application/user-actor') return { ...loaded, withUserRequest: (_request, run) => run() };
  return loaded;
};
try { module.exports = require(location); }
finally { Module._load = original; delete require.cache[location]; }
