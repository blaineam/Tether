// Tether QA: the Rust game cores, WASM-vs-native parity, the Swift package, the relay end-to-end (two clients through a
// local Worker), and a Hank browser smoke of the web guest client the relay serves.
export default {
  name: 'Tether',
  suites: {
    cargo: { type: 'cargo', cwd: '.', args: ['--workspace', '--no-fail-fast'], lease: 'build', description: 'every game core and the shared lobby core', tags: ['regression'] },
    parity: { type: 'cmd', cmd: 'sh', args: ['-c', 'scripts/build-wasm-node.sh && for t in web/*parity.mjs; do echo "== $t"; node "$t" || exit 1; done'], description: 'WASM engines produce the same rounds as the native cores', tags: ['regression'] },
    'swift-kit': { type: 'cmd', cmd: 'swift', args: ['test'], cwd: 'swift/TetherKit', lease: 'build', description: 'TetherKit package tests', tags: ['regression'] },
    'relay-e2e': { type: 'cmd', cmd: 'sh', args: ['-c', 'scripts/build-wasm-node.sh && scripts/relay-e2e.sh'], description: 'host + guest through a local relay, for every game', tags: ['regression'] },
    'seat-pure': { type: 'cmd', cmd: 'node', args: ['qa/seat-pure.mjs'], description: 'the browser seat page without a browser: pad geometry for every skin at phone and tablet sizes, touch routing, send rate, stall watchdog', tags: ['regression'] },
    'seat-page': { type: 'cmd', cmd: 'node', args: ['qa/seat-test.mjs'], description: 'the browser seat page: era-accurate pads for every system, touch routing, haptics toggle, stall watchdog (headless Chromium)', tags: ['regression'] },
    'hank-web': {
      tags: ['regression'], type: 'hank', flow: 'qa/guest.flow.json', out: 'soren-artifacts/hank-web', lease: 'web', cwd: 'relay',
      description: 'the web guest client served by the relay, opened in Chrome through Hank',
      serve: { cmd: 'npx', args: ['wrangler', 'dev', '--port', '{port}', '--ip', '127.0.0.1'], cwd: 'relay', url: 'http://127.0.0.1:{port}', ready: '/api/new', readyTimeoutMs: 120000 },
    },
  },
  release: { requireGreen: ['cargo', 'parity', 'swift-kit', 'relay-e2e'] },
};
