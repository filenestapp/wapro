import { applyEndpointHosts } from './apply-endpoint-hosts.mjs';

// The manifest of the Chrome development build. The key gives it the same extension ID in every
// folder, which Google sign-in needs: Google accepts the redirect of a registered ID only.
// Production builds must not get the key, because the Chrome Web Store assigns their ID.
export const createDevelopmentManifest = (manifest, desktopManifest, endpoints) => {
  if (!desktopManifest.key) throw new Error('manifest.desktop.json has no key');
  return applyEndpointHosts({ ...manifest, key: desktopManifest.key }, endpoints);
};
