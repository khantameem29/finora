// Start-up helpers: pick a free port and open the browser.
const { exec } = require('child_process');

function listenWithFallback(server, port, onReady, tries = 10) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && tries > 1) {
      console.log(`  Port ${port} is busy, trying ${port + 1}...`);
      listenWithFallback(server, port + 1, onReady, tries - 1);
    } else {
      console.error(err.message);
      process.exit(1);
    }
  });
  server.listen(port, () => onReady(port));
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

module.exports = { listenWithFallback, openBrowser };
