# WA Pro - WhatsApp Enhancement Chrome Extension

A powerful Chrome extension that enhances WhatsApp Web with bulk messaging and contact management features.

## Features

- 🚀 **Bulk Messaging**: Send messages to multiple WhatsApp contacts at once
- 👥 **Contact Management**: Organize contacts with tags, notes, and categories  
- 📝 **Message Templates**: Create and reuse message templates
- 📊 **Campaign Tracking**: Track message campaigns and delivery status
- 🌙 **Dark Mode**: Beautiful dark theme support
- 🌍 **Internationalization**: Multi-language support (English, Chinese)
- 💾 **Local Storage**: All data stored securely in IndexedDB
- 🔒 **Privacy First**: No data sent to external servers

## Installation

### Development Setup

1. Clone this repository
2. Install dependencies:
   ```bash
   npm install
   ```

3. Build the extension:
   ```bash
   npm run build
   ```

4. Load the extension in Chrome:
   - Open Chrome and go to `chrome://extensions/`
   - Enable "Developer mode"
   - Click "Load unpacked" 
   - Select the `wa-plus-extension` folder

### Production Build

```bash
npm run build
```

### WA-JS bundle

`extension/content/wapro.js` is built from WA-JS. Update it with
`npm run update:wa-js`, as described in
[vendor/wa-js/README.md](vendor/wa-js/README.md).

To try a local WA-JS checkout, set `WA_JS_SOURCE_DIR` to its directory:

```bash
WA_JS_SOURCE_DIR=/absolute/path/to/wa-js npm run build
```

The build then compiles that checkout and uses its bundle in `dist` only. If the
directory is missing or invalid, the build uses the checked-in bundle.

### Version

The version is in both manifests and in the desktop package files. Builds never
change it. Set the next version in a pull request before a release:

```bash
npm run release:version -- patch
```

Each build writes its version, build time and environment to `dist/version.json`,
which the settings page shows.

## Usage

1. **Install the Extension**: Load the extension in Chrome as described above
2. **Visit Any Website**: The WA+ floating button will appear in the top-right corner
3. **Open the Panel**: Click the green WA+ button to open the sidebar
4. **Add Contacts**: Go to Contacts tab and add your WhatsApp contacts
5. **Create Messages**: Use the Bulk Message tab to compose and send messages
6. **WhatsApp Connection**: Make sure WhatsApp Web is open and connected

## Project Structure

```
wa-plus-extension/
├── manifest.json          # Extension manifest
├── assets/               # Icons and images
├── background/           # Service worker
├── content/             # Content scripts
├── panel/               # Built React app
├── src/                 # React source code
│   ├── components/      # Reusable components
│   ├── pages/          # Page components
│   ├── hooks/          # React hooks
│   ├── utils/          # Utilities
│   └── i18n/           # Internationalization
└── vendor/             # Third-party dependencies
```

## Architecture

- **Content Script**: Injects floating button and drawer into web pages
- **Background Script**: Handles extension lifecycle and storage
- **React Panel**: Main UI loaded in iframe for style isolation
- **IndexedDB**: Local database for contacts, messages, and campaigns
- **Vite**: Build tool for React development

## Key Components

### Dashboard
- Overview of contacts, campaigns, and connection status
- Quick actions and recent activity
- WhatsApp connection monitoring

### Contacts
- Add, edit, delete contacts
- Import/export contact lists
- Tag and organize contacts
- Search and filter functionality

### Bulk Message  
- Compose messages with templates
- Select contacts for campaigns
- Preview messages before sending
- Track sending progress and status

### Settings
- Theme selection (Light/Dark/System)
- Language preferences
- Notification settings
- Data backup and restore

## Development

### Scripts

- `npm run dev` - Development build with watch mode. Load `dist/` in Chrome. Its extension ID is the
  same in every folder, and it can reach the hosts set in `.env.development.local`. A desktop build
  replaces `dist/`, so run this again afterwards.
- `npm run build` - Production build
- `npm run preview` - Preview built files

### Technologies

- **React 18** - UI framework
- **Vite** - Build tool
- **TailwindCSS** - Styling
- **Dexie.js** - IndexedDB wrapper
- **Lucide React** - Icons
- **Chrome Extension Manifest V3** - Extension platform

## Privacy & Security

- All data is stored locally in the browser using IndexedDB
- No external servers or APIs are contacted
- Contacts and messages never leave your device
- Full data export/import capabilities for backup

## Browser Support

- Chrome 88+
- Edge 88+
- Other Chromium-based browsers

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## License

This project is licensed under the MIT License - see the LICENSE file for details.

## Disclaimer

This extension is not affiliated with WhatsApp or Meta. It is an independent tool that works with WhatsApp Web to enhance functionality. Use responsibly and in accordance with WhatsApp's Terms of Service.

## Support

For issues and feature requests, please use the GitHub Issues tab.
