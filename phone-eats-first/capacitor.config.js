// Capacitor config for the iOS shell. The app loads from the server (same-origin) so the session
// cookie and CSRF origin check keep working. PEF_SERVER_URL=https://your.host npx cap sync ios
// Simulator dev: PEF_SERVER_URL=http://localhost:3000 (cleartext is only allowed for http URLs).
const url = process.env.PEF_SERVER_URL;

module.exports = {
  appId: 'com.phoneeatsfirst.app',
  appName: 'Phone Eats First',
  webDir: 'public',
  ios: { contentInset: 'always' },
  ...(url ? { server: { url, cleartext: url.startsWith('http://') } } : {}),
};
